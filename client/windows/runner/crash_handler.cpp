#include "crash_handler.h"

// clang-format off
#include <windows.h>
#include <dbghelp.h>
// clang-format on
#include <shlobj.h>

#include <csignal>
#include <cstdio>
#include <cwchar>
#include <string>
#include <vector>
#include <algorithm>

namespace {

constexpr int kKeepCrashes = 5;  // older crash files are deleted at start

wchar_t g_folder[MAX_PATH];  // %LOCALAPPDATA%\CockpitCast\logs, set at install (nothing allocated in a crash)
LONG g_handling = 0;         // only the first crash is recorded

struct CrashInfo {
  EXCEPTION_POINTERS* pointers;  // null for abort()
  DWORD thread;
};

// "flutter_windows.dll+0x1a2b3c" for an address, or "unknown module" when none holds it.
void ModuleOf(const void* address, wchar_t* out, size_t size) {
  HMODULE module = nullptr;
  wchar_t path[MAX_PATH] = L"";
  if (address &&
      ::GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           static_cast<LPCWSTR>(address), &module) &&
      ::GetModuleFileNameW(module, path, MAX_PATH)) {
    const wchar_t* name = wcsrchr(path, L'\\');
    swprintf(out, size, L"%ls+0x%llx", name ? name + 1 : path,
             static_cast<unsigned long long>(reinterpret_cast<const char*>(address) -
                                             reinterpret_cast<const char*>(module)));
  } else {
    swprintf(out, size, L"unknown module (address 0x%p)", address);
  }
}

// Writes the dump and the text file. Runs on its own thread: the crashed thread may have no stack left.
DWORD WINAPI WriteCrash(LPVOID param) {
  const CrashInfo* info = static_cast<const CrashInfo*>(param);
  SYSTEMTIME t;
  ::GetLocalTime(&t);
  const DWORD pid = ::GetCurrentProcessId();
  wchar_t base[MAX_PATH + 64];
  swprintf(base, MAX_PATH + 64, L"%ls\\crash-%04u%02u%02u-%02u%02u%02u-%lu", g_folder, t.wYear, t.wMonth, t.wDay,
           t.wHour, t.wMinute, t.wSecond, pid);

  wchar_t dumpPath[MAX_PATH + 80];
  swprintf(dumpPath, MAX_PATH + 80, L"%ls.dmp", base);
  bool dumped = false;
  HANDLE dump = ::CreateFileW(dumpPath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (dump != INVALID_HANDLE_VALUE) {
    MINIDUMP_EXCEPTION_INFORMATION exception = {info->thread, info->pointers, FALSE};
    const auto type = static_cast<MINIDUMP_TYPE>(MiniDumpNormal | MiniDumpWithThreadInfo | MiniDumpWithUnloadedModules);
    dumped = ::MiniDumpWriteDump(::GetCurrentProcess(), pid, dump, type, info->pointers ? &exception : nullptr,
                                 nullptr, nullptr) != FALSE;
    ::CloseHandle(dump);
    if (!dumped) ::DeleteFileW(dumpPath);
  }

  wchar_t what[MAX_PATH + 96];
  if (info->pointers) {
    const EXCEPTION_RECORD* r = info->pointers->ExceptionRecord;
    wchar_t where[MAX_PATH + 48];
    ModuleOf(r->ExceptionAddress, where, MAX_PATH + 48);
    swprintf(what, MAX_PATH + 96, L"exception 0x%08lX at %ls", r->ExceptionCode, where);
  } else {
    swprintf(what, MAX_PATH + 96, L"abort() was called");
  }
  const wchar_t* dumpName = wcsrchr(dumpPath, L'\\') + 1;
  wchar_t text[2 * MAX_PATH + 256];
  swprintf(text, 2 * MAX_PATH + 256, L"%ls, thread %lu, %04u-%02u-%02u %02u:%02u:%02u, pid %lu\r\ndump: %ls\r\n", what,
           info->thread, t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, pid,
           dumped ? dumpName : L"(could not be written)");

  wchar_t textPath[MAX_PATH + 80];
  swprintf(textPath, MAX_PATH + 80, L"%ls.txt", base);
  HANDLE file = ::CreateFileW(textPath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (file != INVALID_HANDLE_VALUE) {
    char utf8[4 * (2 * MAX_PATH + 256)];
    const int n = ::WideCharToMultiByte(CP_UTF8, 0, text, -1, utf8, sizeof(utf8), nullptr, nullptr);
    DWORD written = 0;
    if (n > 1) ::WriteFile(file, utf8, n - 1, &written, nullptr);
    ::CloseHandle(file);
  }
  return 0;
}

void Record(EXCEPTION_POINTERS* pointers) {
  if (!g_folder[0] || ::InterlockedExchange(&g_handling, 1) != 0) return;
  CrashInfo info = {pointers, ::GetCurrentThreadId()};
  HANDLE thread = ::CreateThread(nullptr, 0, WriteCrash, &info, 0, nullptr);
  if (thread) {
    ::WaitForSingleObject(thread, 30000);
    ::CloseHandle(thread);
  }
}

LONG WINAPI OnUnhandledException(EXCEPTION_POINTERS* pointers) {
  Record(pointers);
  return EXCEPTION_CONTINUE_SEARCH;  // Windows still ends the app and records the crash itself
}

void OnAbort(int) { Record(nullptr); }

// Keeps the newest kKeepCrashes crashes (their .dmp and .txt files).
void DeleteOldCrashes() {
  std::vector<std::wstring> names;
  WIN32_FIND_DATAW found;
  HANDLE find = ::FindFirstFileW((std::wstring(g_folder) + L"\\crash-*.txt").c_str(), &found);
  if (find == INVALID_HANDLE_VALUE) return;
  do {
    names.emplace_back(found.cFileName);
  } while (::FindNextFileW(find, &found));
  ::FindClose(find);
  if (names.size() <= kKeepCrashes) return;
  std::sort(names.begin(), names.end());  // crash-<yyyymmdd-hhmmss>-...: oldest first
  for (size_t i = 0; i + kKeepCrashes < names.size(); i++) {
    const std::wstring stem = std::wstring(g_folder) + L"\\" + names[i].substr(0, names[i].size() - 4);
    ::DeleteFileW((stem + L".txt").c_str());
    ::DeleteFileW((stem + L".dmp").c_str());
  }
}

}  // namespace

void InstallCrashHandler() {
  if (!g_folder[0]) {
    PWSTR local = nullptr;
    if (SUCCEEDED(::SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) {
      std::wstring folder = std::wstring(local) + L"\\CockpitCast";
      ::CreateDirectoryW(folder.c_str(), nullptr);
      folder += L"\\logs";
      ::CreateDirectoryW(folder.c_str(), nullptr);
      if (folder.size() < MAX_PATH) wcscpy_s(g_folder, folder.c_str());
    }
    ::CoTaskMemFree(local);
    if (!g_folder[0]) return;
    DeleteOldCrashes();
    signal(SIGABRT, OnAbort);
  }
  // Again on every call: a library loaded since may have set its own.
  ::SetUnhandledExceptionFilter(OnUnhandledException);
}
