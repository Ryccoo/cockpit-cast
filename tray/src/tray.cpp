// CockpitCast tray icon (Windows): shows that the host is running (the logo, with a status dot).
//
//   click            open the layout editor in the default browser
//   right-click      menu: layout editor, the layout of each screen, current status, install an update, quit the host
//
// Two ways to run:
//   started by the host (npm start): talks to the host over its own stdin/stdout, and goes away when
//                    the host exits (stdin closes).
//   launcher         started by itself (Start menu, sign-in): starts the host (node, no console window)
//                    and talks to it over the host's stdin/stdout. Restarts the host if it stops
//                    unexpectedly. A second launcher only opens the editor.
// One UTF-8 line per message:
//   host -> tray   "editor <url>", "monitor <url>", "support <url>" (donations; menu item shown when
//                  given), "status <idle|sim|live> <text, lines split by \n>",
//                  "update <version>" (a newer version can be installed: menu item and a notification),
//                  "install <installer path>" (stop the host, run that installer silently, exit),
//                  "swap <cockpitcast.exe of the new version>" (the same without an installer, see Swap)
//                  "screens <fields between tabs>" (the menu of each screen, see Choice)
//   tray -> host   "quit", "update" (install the newer version), "turn <screen id> <layout id>" (show this
//                  layout there; without a layout: what it shows normally)

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <windowsx.h>
#include <shellapi.h>
#include <objidl.h>
#include <gdiplus.h>
#include <wrl.h>
#include <WebView2.h>

#include <string>
#include <vector>

namespace {

constexpr UINT WM_TRAY = WM_APP + 1;   // notifications from the tray icon
constexpr UINT WM_LINE = WM_APP + 2;   // a line from the host (lParam: std::string*)
constexpr UINT WM_HOSTGONE = WM_APP + 3;  // the host's output closed (it exited)
constexpr UINT WM_SHOWAPP = WM_APP + 4;   // from a second copy started by the user: show the app window
constexpr UINT_PTR TIMER_RESTART = 1, TIMER_KILL = 2;
constexpr int MAX_RESTARTS = 3;
constexpr UINT ICON_ID = 1;
constexpr UINT CMD_EDITOR = 1, CMD_MONITOR = 2, CMD_QUIT = 3, CMD_SUPPORT = 4, CMD_UPDATE = 5, CMD_LOGS = 6, CMD_LOCAL = 7;
constexpr UINT CMD_SCREENS = 1000;  // and up: the lines of g_screens

HWND g_wnd = nullptr;
UINT g_taskbarCreated = 0;
HICON g_icon = nullptr;
std::wstring g_editor = L"http://localhost:8800/editor";
std::wstring g_monitor = L"http://localhost:8800/";
std::wstring g_support;  // donation page, from the host
std::wstring g_local;     // local screens: L"none" (no menu item), L"on" or L"off"
// A line of the screens' menus: "<kind><mark>|<turn>|<text>". kind: s a screen (mark '-': grey), and after it i a layout
// for it, m one under "More layouts" (mark '*': shown now). turn: the answer to the host after "turn ".
struct Choice { wchar_t kind, mark; std::wstring turn, text; };
std::vector<Choice> g_screens;
std::wstring g_update;   // newer version that can be installed, from the host
std::wstring g_installer;  // set by "install" and "swap": run it once the host has stopped
bool g_swap = false;       // it is the new version's cockpitcast.exe, not the installer
HANDLE g_single = nullptr; // the single-instance mutex (the installer checks it)
std::wstring g_level = L"idle";
// Started by the user (not with --background, as the sign-in shortcut and updates do): show the app
// window once the host is up (its first "editor" line: the host sends it after its server listens).
bool g_openOnStart = false;
std::wstring g_status = L"CockpitCast host";

// The host's channel: our stdin/stdout when the host started us; pipes to the node process in launcher mode.
HANDLE g_fromHost = nullptr, g_toHost = nullptr;
bool g_launcher = false;
bool g_quitting = false;
int g_restarts = 0;
PROCESS_INFORMATION g_host{};
std::wstring g_node, g_script, g_hostDir;

std::string Narrow(const std::wstring& w) {
  std::string s(WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), s.data(), static_cast<int>(s.size()), nullptr, nullptr);
  return s;
}

std::wstring Widen(const std::string& s) {
  if (s.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0);
  std::wstring w(n, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), w.data(), n);
  return w;
}

std::vector<std::wstring> Lines(const std::wstring& s, wchar_t end = L'\n') {
  std::vector<std::wstring> out;
  size_t a = 0;
  for (;;) {
    size_t b = s.find(end, a);
    out.push_back(s.substr(a, b == std::wstring::npos ? std::wstring::npos : b - a));
    if (b == std::wstring::npos) break;
    a = b + 1;
  }
  return out;
}

// The CockpitCast logo (the program's icon, icon.rc) with a status dot in the lower right corner:
//   idle: grey (host only)   sim: blue (sim running)   live: green (glass displays captured)
HICON MakeIcon(const std::wstring& level) {
  int size = GetSystemMetrics(SM_CXSMICON);
  UINT dpi = GetDpiForWindow(g_wnd);
  if (dpi) size = GetSystemMetricsForDpi(SM_CXSMICON, dpi);
  // The logo at this exact size from the .ico (its small sizes are drawn for small sizes), drawn into
  // a 32-bit bitmap that keeps its transparency. LoadImageW, not LoadIconWithScaleDown: that one is
  // only in Common Controls 6, which this program doesn't ask for, so Windows refused to start it.
  HICON logo = static_cast<HICON>(LoadImageW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1), IMAGE_ICON, size, size, LR_DEFAULTCOLOR));
  BITMAPINFO bi{};
  bi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bi.bmiHeader.biWidth = size;
  bi.bmiHeader.biHeight = -size;
  bi.bmiHeader.biPlanes = 1;
  bi.bmiHeader.biBitCount = 32;
  bi.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HBITMAP dib = CreateDIBSection(nullptr, &bi, DIB_RGB_COLORS, &bits, nullptr, 0);
  HDC dc = CreateCompatibleDC(nullptr);
  HGDIOBJ prev = SelectObject(dc, dib);
  if (logo) DrawIconEx(dc, 0, 0, logo, size, size, 0, nullptr, DI_NORMAL);
  GdiFlush();
  Gdiplus::Bitmap drawn(size, size, size * 4, PixelFormat32bppPARGB, static_cast<BYTE*>(bits));
  Gdiplus::Bitmap bmp(size, size, PixelFormat32bppARGB);
  Gdiplus::Graphics g(&bmp);
  g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
  g.Clear(Gdiplus::Color(0, 0, 0, 0));
  g.DrawImage(&drawn, 0, 0, size, size);
  Gdiplus::Color dot = level == L"live" ? Gdiplus::Color(255, 46, 204, 113)
                     : level == L"sim"  ? Gdiplus::Color(255, 52, 152, 219)
                                        : Gdiplus::Color(255, 150, 156, 164);
  const float s = (float)size, d = s * 0.44f, edge = s * 0.08f;
  Gdiplus::SolidBrush outline(Gdiplus::Color(255, 14, 15, 18));
  g.FillEllipse(&outline, s - d, s - d, d, d);
  Gdiplus::SolidBrush fill(dot);
  g.FillEllipse(&fill, s - d + edge, s - d + edge, d - 2 * edge, d - 2 * edge);
  SelectObject(dc, prev);
  DeleteDC(dc);
  DeleteObject(dib);
  if (logo) DestroyIcon(logo);
  HICON icon = nullptr;
  bmp.GetHICON(&icon);
  return icon;
}

void FillTip(NOTIFYICONDATAW& nid) {
  wcsncpy_s(nid.szTip, g_status.c_str(), _TRUNCATE);
}

void AddIcon() {
  NOTIFYICONDATAW nid{sizeof(nid)};
  nid.hWnd = g_wnd;
  nid.uID = ICON_ID;
  nid.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP | NIF_SHOWTIP;
  nid.uCallbackMessage = WM_TRAY;
  nid.hIcon = g_icon;
  FillTip(nid);
  Shell_NotifyIconW(NIM_ADD, &nid);
  nid.uVersion = NOTIFYICON_VERSION_4;
  Shell_NotifyIconW(NIM_SETVERSION, &nid);
}

void UpdateIcon() {
  NOTIFYICONDATAW nid{sizeof(nid)};
  nid.hWnd = g_wnd;
  nid.uID = ICON_ID;
  nid.uFlags = NIF_ICON | NIF_TIP | NIF_SHOWTIP;
  nid.hIcon = g_icon;
  FillTip(nid);
  Shell_NotifyIconW(NIM_MODIFY, &nid);
}

void RemoveIcon() {
  NOTIFYICONDATAW nid{sizeof(nid)};
  nid.hWnd = g_wnd;
  nid.uID = ICON_ID;
  Shell_NotifyIconW(NIM_DELETE, &nid);
}

void Open(const std::wstring& url) {
  ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
}

// ---------------- the app window: editor and monitor in a window of our own (WebView2) ----------------
// One "CockpitCast" window that shows the host's pages with Microsoft's WebView2 (Edge's engine, part of
// Windows 10/11), instead of a new browser tab per click. Showing it again brings it to the front; it keeps
// its size and place (%LOCALAPPDATA%\CockpitCast\app-window.bin) and its WebView2 data in
// %LOCALAPPDATA%\CockpitCast\webview. Links to other sites open in the normal browser. Without WebView2,
// the pages open in the browser as before. Closing the window frees it (it is created again when needed).
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

HWND g_app = nullptr;
ComPtr<ICoreWebView2Controller> g_wvc;
ComPtr<ICoreWebView2> g_wv;
std::wstring g_appUrl;      // page to show once WebView2 is ready
bool g_wvFailed = false;    // no WebView2 on this PC: use the browser

std::wstring AppPath(const wchar_t* name) {
  wchar_t p[MAX_PATH] = L"";
  ExpandEnvironmentStringsW((std::wstring(L"%LOCALAPPDATA%\\CockpitCast\\") + name).c_str(), p, MAX_PATH);
  return p;
}

void SaveAppPlacement() {
  WINDOWPLACEMENT wp{sizeof wp};
  if (!g_app || !GetWindowPlacement(g_app, &wp)) return;
  CreateDirectoryW(AppPath(L"").c_str(), nullptr);
  HANDLE f = CreateFileW(AppPath(L"app-window.bin").c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
  if (f == INVALID_HANDLE_VALUE) return;
  DWORD n = 0;
  WriteFile(f, &wp, sizeof wp, &n, nullptr);
  CloseHandle(f);
}

// The saved place, if it is still on a monitor.
bool LoadAppPlacement(WINDOWPLACEMENT& wp) {
  HANDLE f = CreateFileW(AppPath(L"app-window.bin").c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
  if (f == INVALID_HANDLE_VALUE) return false;
  DWORD n = 0;
  bool ok = ReadFile(f, &wp, sizeof wp, &n, nullptr) && n == sizeof wp && wp.length == sizeof wp;
  CloseHandle(f);
  return ok && MonitorFromRect(&wp.rcNormalPosition, MONITOR_DEFAULTTONULL) != nullptr;
}

void ResizeWebView() {
  if (!g_app || !g_wvc) return;
  RECT r;
  GetClientRect(g_app, &r);
  g_wvc->put_Bounds(r);
}

// Same page without the #part: no need to load it again (it would lose unsaved edits).
std::wstring Page(const std::wstring& url) { return url.substr(0, url.find(L'#')); }

void NavigateApp(const std::wstring& url) {
  if (!g_wv) {
    g_appUrl = url;
    return;
  }
  LPWSTR cur = nullptr;
  bool same = SUCCEEDED(g_wv->get_Source(&cur)) && cur && Page(cur) == Page(url);
  if (cur) CoTaskMemFree(cur);
  if (!same) g_wv->Navigate(url.c_str());
}

void AppFailed() {
  g_wvFailed = true;
  std::wstring url = g_appUrl.empty() ? g_editor : g_appUrl;
  if (g_app) DestroyWindow(g_app);
  Open(url);
}

LRESULT CALLBACK AppProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
    case WM_SIZE:
      ResizeWebView();
      return 0;
    case WM_DPICHANGED: {
      auto* r = reinterpret_cast<RECT*>(lp);
      SetWindowPos(hwnd, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
      return 0;
    }
    case WM_CLOSE:
      SaveAppPlacement();
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      if (g_wvc) g_wvc->Close();
      g_wvc.Reset();
      g_wv.Reset();
      g_app = nullptr;
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

void CreateApp() {
  static bool registered = false;
  HINSTANCE inst = GetModuleHandleW(nullptr);
  if (!registered) {
    WNDCLASSW wc{};
    wc.lpfnWndProc = AppProc;
    wc.hInstance = inst;
    wc.lpszClassName = L"CockpitCastApp";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(15, 16, 18));  // the pages' background: no white flash
    RegisterClassW(&wc);
    registered = true;
  }
  g_app = CreateWindowExW(0, L"CockpitCastApp", L"CockpitCast", WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT, 1400, 900, nullptr, nullptr, inst, nullptr);
  if (!g_app) return;
  // The window shows the plain logo (the tray icon adds the status dot). LR_SHARED: Windows keeps one
  // copy per size, so reopening the window doesn't load (and leak) new icons each time.
  HICON iconBig = static_cast<HICON>(LoadImageW(inst, MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), LR_SHARED));
  HICON iconSmall = static_cast<HICON>(LoadImageW(inst, MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED));
  if (iconBig) SendMessageW(g_app, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(iconBig));
  if (iconSmall) SendMessageW(g_app, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(iconSmall));
  WINDOWPLACEMENT wp{sizeof wp};
  if (LoadAppPlacement(wp)) {
    if (wp.showCmd == SW_SHOWMINIMIZED || wp.showCmd == SW_MINIMIZE) wp.showCmd = SW_SHOWNORMAL;
    SetWindowPlacement(g_app, &wp);
  } else {
    ShowWindow(g_app, SW_SHOWNORMAL);
  }
  CreateDirectoryW(AppPath(L"").c_str(), nullptr);
  std::wstring data = AppPath(L"webview");
  HWND app = g_app;
  HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(nullptr, data.c_str(), nullptr,
    Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([app](HRESULT r, ICoreWebView2Environment* env) -> HRESULT {
      if (FAILED(r) || !env || g_app != app) {
        if (g_app == app) AppFailed();
        return S_OK;
      }
      return env->CreateCoreWebView2Controller(app, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
        [app](HRESULT r2, ICoreWebView2Controller* c) -> HRESULT {
          if (g_app != app) {  // closed meanwhile
            if (c) c->Close();
            return S_OK;
          }
          if (FAILED(r2) || !c) {
            AppFailed();
            return S_OK;
          }
          g_wvc = c;
          g_wvc->get_CoreWebView2(&g_wv);
          COREWEBVIEW2_COLOR bg{255, 15, 16, 18};
          ComPtr<ICoreWebView2Controller2> c2;
          if (SUCCEEDED(g_wvc.As(&c2))) c2->put_DefaultBackgroundColor(bg);
          ComPtr<ICoreWebView2Settings> s;
          if (SUCCEEDED(g_wv->get_Settings(&s))) s->put_IsStatusBarEnabled(FALSE);
          // Links that open a new window (Ko-fi, GitHub, ...): the normal browser.
          g_wv->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* a) -> HRESULT {
            LPWSTR uri = nullptr;
            if (SUCCEEDED(a->get_Uri(&uri)) && uri) {
              Open(uri);
              CoTaskMemFree(uri);
            }
            a->put_Handled(TRUE);
            return S_OK;
          }).Get(), nullptr);
          // The window title follows the page ("CockpitCast Editor", "CockpitCast Monitor").
          g_wv->add_DocumentTitleChanged(Callback<ICoreWebView2DocumentTitleChangedEventHandler>([](ICoreWebView2* w, IUnknown*) -> HRESULT {
            LPWSTR t = nullptr;
            if (g_app && SUCCEEDED(w->get_DocumentTitle(&t)) && t) {
              SetWindowTextW(g_app, *t ? t : L"CockpitCast");
              CoTaskMemFree(t);
            }
            return S_OK;
          }).Get(), nullptr);
          ResizeWebView();
          g_wv->Navigate((g_appUrl.empty() ? g_editor : g_appUrl).c_str());
          return S_OK;
        }).Get());
    }).Get());
  if (FAILED(hr)) AppFailed();  // no WebView2 runtime
}

// Show the editor or the monitor in the app window (the browser if WebView2 is missing).
void ShowApp(const std::wstring& url) {
  if (g_wvFailed) return Open(url);
  if (!g_app) {
    g_appUrl = url;
    CreateApp();
    if (!g_app && !g_wvFailed) Open(url);
    return;
  }
  NavigateApp(url);
  if (IsIconic(g_app)) ShowWindow(g_app, SW_RESTORE);
  else if (!IsWindowVisible(g_app)) ShowWindow(g_app, SW_SHOW);  // e.g. started hidden by whoever started us
  SetForegroundWindow(g_app);
}

// %LOCALAPPDATA%\CockpitCast\logs: the host's logs, the capture DLL's, and the display app's on this PC.
void OpenLogs() {
  wchar_t dir[MAX_PATH] = L"";
  ExpandEnvironmentStringsW(L"%LOCALAPPDATA%\\CockpitCast\\logs", dir, MAX_PATH);
  CreateDirectoryW(dir, nullptr); // so Explorer opens it even before the first log
  ShellExecuteW(nullptr, L"open", dir, nullptr, nullptr, SW_SHOWNORMAL);
}

void SendToHost(const char* line) {
  DWORD n = 0;
  if (g_toHost) WriteFile(g_toHost, line, (DWORD)strlen(line), &n, nullptr);
}

void Notify(const wchar_t* title, const std::wstring& text, DWORD flags = NIIF_WARNING) {
  NOTIFYICONDATAW nid{sizeof(nid)};
  nid.hWnd = g_wnd;
  nid.uID = ICON_ID;
  nid.uFlags = NIF_INFO;
  wcsncpy_s(nid.szInfoTitle, title, _TRUNCATE);
  wcsncpy_s(nid.szInfo, text.c_str(), _TRUNCATE);
  nid.dwInfoFlags = flags;
  Shell_NotifyIconW(NIM_MODIFY, &nid);
}

// The screens, each with its layouts.
void AddScreens(HMENU m, const std::vector<Choice>& screens) {
  HMENU list = nullptr, more = nullptr;
  for (size_t i = 0; i < screens.size(); ++i) {
    const Choice& c = screens[i];
    if (c.kind == L's') {
      list = c.mark == L'-' ? nullptr : CreatePopupMenu();
      more = nullptr;
      AppendMenuW(m, list ? MF_POPUP : MF_GRAYED, reinterpret_cast<UINT_PTR>(list), c.text.c_str());
      continue;
    }
    if (!list) continue;
    if (c.kind == L'm' && !more) {
      more = CreatePopupMenu();
      AppendMenuW(list, MF_SEPARATOR, 0, nullptr);
      AppendMenuW(list, MF_POPUP, reinterpret_cast<UINT_PTR>(more), L"More layouts");
    }
    const HMENU to = c.kind == L'm' ? more : list;
    const UINT id = CMD_SCREENS + static_cast<UINT>(i);
    AppendMenuW(to, MF_STRING, id, c.text.c_str());
    if (c.mark == L'*') CheckMenuRadioItem(to, id, id, id, MF_BYCOMMAND);
  }
  if (!screens.empty()) AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
}

void ShowMenu(int x, int y) {
  const std::vector<Choice> screens = g_screens;  // (the host can send others while the menu is open)
  HMENU m = CreatePopupMenu();
  // Short: everything else (status, help, logs, settings) is in the CockpitCast window.
  AppendMenuW(m, MF_STRING, CMD_EDITOR, L"Open CockpitCast");
  if (g_local == L"on" || g_local == L"off")
    AppendMenuW(m, MF_STRING | (g_local == L"on" ? MF_CHECKED : MF_UNCHECKED), CMD_LOCAL, L"Show local screens");
  AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
  AddScreens(m, screens);
  for (const auto& line : Lines(g_status)) AppendMenuW(m, MF_STRING | MF_GRAYED, 0, line.c_str());
  AppendMenuW(m, MF_SEPARATOR, 0, nullptr);
  if (!g_update.empty()) AppendMenuW(m, MF_STRING, CMD_UPDATE, (L"Install update " + g_update + L" and restart").c_str());
  if (!g_support.empty()) AppendMenuW(m, MF_STRING, CMD_SUPPORT, L"Support CockpitCast \u2665");
  AppendMenuW(m, MF_STRING, CMD_QUIT, L"Quit CockpitCast");
  SetMenuDefaultItem(m, CMD_EDITOR, FALSE);
  SetForegroundWindow(g_wnd); // so the menu closes when clicking elsewhere
  UINT cmd = TrackPopupMenu(m, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY, x, y, 0, g_wnd, nullptr);
  DestroyMenu(m);
  if (cmd == CMD_EDITOR) ShowApp(g_editor);
  else if (cmd == CMD_MONITOR) ShowApp(g_monitor);
  else if (cmd == CMD_SUPPORT) Open(g_support);
  else if (cmd == CMD_LOGS) OpenLogs();
  else if (cmd == CMD_LOCAL) SendToHost("local-toggle\n");
  else if (cmd >= CMD_SCREENS && cmd - CMD_SCREENS < screens.size()) SendToHost(("turn " + Narrow(screens[cmd - CMD_SCREENS].turn) + "\n").c_str());
  else if (cmd == CMD_UPDATE) {
    SendToHost("update\n");
    ShowApp(g_editor);  // it shows how far the update is
  }
  else if (cmd == CMD_QUIT) {
    SendToHost("quit\n");
    if (g_launcher) {
      g_quitting = true;
      SetTimer(g_wnd, TIMER_KILL, 5000, nullptr);  // the host did not stop by itself: end it
      if (!g_host.hProcess) DestroyWindow(g_wnd);
    }
  }
}

void OnLine(const std::wstring& line) {
  size_t sp = line.find(L' ');
  std::wstring cmd = line.substr(0, sp), rest = sp == std::wstring::npos ? L"" : line.substr(sp + 1);
  if (cmd == L"editor" && !rest.empty()) {
    g_editor = rest;
    if (g_openOnStart) {
      g_openOnStart = false;
      ShowApp(g_editor);
    }
  }
  else if (cmd == L"monitor" && !rest.empty()) g_monitor = rest;
  else if (cmd == L"support" && rest.rfind(L"https://", 0) == 0) g_support = rest;
  else if (cmd == L"local") g_local = rest;
  else if (cmd == L"screens") {
    g_screens.clear();
    for (const auto& f : Lines(rest, L'\t')) {
      const size_t a = f.find(L'|'), b = a == std::wstring::npos ? a : f.find(L'|', a + 1);
      if (a != 2 || b == std::wstring::npos) continue;
      std::wstring text = f.substr(b + 1);
      for (size_t i = 0; (i = text.find(L'&', i)) != std::wstring::npos; i += 2) text.insert(i, 1, L'&');  // (one alone underlines)
      g_screens.push_back({f[0], f[1], f.substr(a + 1, b - a - 1), text});
    }
  }
  else if (cmd == L"show") ShowApp(g_editor);  // e.g. "Open CockpitCast" in a local screen's menu
  else if (cmd == L"update" && !rest.empty() && rest.size() < 32) {
    if (rest != g_update) Notify(L"CockpitCast update", L"Version " + rest + L" is available. Right-click the CockpitCast icon to install it.", NIIF_INFO);
    g_update = rest;
  }
  else if ((cmd == L"install" || cmd == L"swap") && g_launcher && rest.size() > 4 && _wcsicmp(rest.c_str() + rest.size() - 4, L".exe") == 0) {
    g_installer = rest;
    g_swap = cmd == L"swap";
    g_quitting = true;
    SendToHost("quit\n");
    SetTimer(g_wnd, TIMER_KILL, 10000, nullptr);  // the host did not stop by itself: end it
  }
  else if (cmd == L"status") {
    size_t sp2 = rest.find(L' ');
    std::wstring level = rest.substr(0, sp2);
    std::wstring text = sp2 == std::wstring::npos ? L"CockpitCast host" : rest.substr(sp2 + 1);
    for (size_t i; (i = text.find(L"\\n")) != std::wstring::npos;) text.replace(i, 2, L"\n");
    g_status = text;
    if (level != g_level) {
      g_level = level;
      if (HICON old = g_icon) {
        g_icon = MakeIcon(g_level);
        UpdateIcon();
        DestroyIcon(old);
        return;
      }
    }
    UpdateIcon();
  }
}

bool StartHost();

std::wstring ExeDir() {
  wchar_t p[MAX_PATH];
  DWORD n = GetModuleFileNameW(nullptr, p, MAX_PATH);
  std::wstring s(p, n);
  return s.substr(0, s.find_last_of(L"\\/"));
}

std::wstring UpdateLog() {
  wchar_t p[MAX_PATH] = L"";
  ExpandEnvironmentStringsW(L"%LOCALAPPDATA%\\CockpitCast\\logs\\update-install.log", p, MAX_PATH);
  return p;
}

// Setup, or the swap of an update, is replacing CockpitCast right now.
bool Replacing() {
  HANDLE setup = OpenMutexW(SYNCHRONIZE, FALSE, L"Local\\CockpitCastSetup");
  if (setup) CloseHandle(setup);
  return setup != nullptr;
}

bool Start(const std::wstring& exe, std::wstring cmd, HANDLE* process = nullptr) {
  STARTUPINFOW si{sizeof(si)};
  PROCESS_INFORMATION pi{};
  if (!CreateProcessW(exe.c_str(), cmd.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi)) return false;
  CloseHandle(pi.hThread);
  if (process) *process = pi.hProcess;
  else CloseHandle(pi.hProcess);
  return true;
}

// Update without Setup, its last step (host/src/updateFolder.mjs): the new version, in <folder>.update-new, is
// complete, and CockpitCast is closing. We are its cockpitcast.exe, started with --swap: give the two folders each
// other's place and start CockpitCast, with its window when that was open. When the swap fails, the version before
// is still whole: it starts with its window, which tells (Updater.afterStart in host/src/updater.mjs).
int Swap(bool window) {
  const std::wstring next = ExeDir(), ending = L".update-new";
  if (next.size() <= ending.size() || next.compare(next.size() - ending.size(), ending.size(), ending) != 0) return 1;
  const std::wstring dir = next.substr(0, next.size() - ending.size()), old = dir + L".update-old";
  std::string text;
  auto move = [&](const std::wstring& from, const std::wstring& to, int seconds) {
    DWORD error = 0;
    for (ULONGLONG end = GetTickCount64() + seconds * 1000ull;;) {  // a file in use, or the working folder of a program
      if (MoveFileExW(from.c_str(), to.c_str(), 0)) break;
      error = GetLastError();
      if (GetTickCount64() > end) {
        text += Narrow(L"could not rename " + from + L" (error " + std::to_wstring(error) + L")\r\n");
        return false;
      }
      Sleep(100);
    }
    text += Narrow(L"renamed " + from + L" to " + to + L"\r\n");
    return true;
  };
  // As setup does: from here CockpitCast cannot start, and one that was started meanwhile is closed.
  HANDLE setup = CreateMutexW(nullptr, FALSE, L"Local\\CockpitCastSetup");
  for (int i = 0; i < 100; ++i) {
    HANDLE tray = OpenMutexW(SYNCHRONIZE, FALSE, L"Local\\CockpitCastTray");
    if (!tray) break;
    CloseHandle(tray);
    if (HWND w = FindWindowW(L"CockpitCastTray", nullptr)) PostMessageW(w, WM_CLOSE, 0, 0);
    Sleep(100);
  }
  bool ok = true;
  for (const wchar_t* need : {L"\\host\\src\\index.mjs", L"\\node\\node.exe"}) {
    if (GetFileAttributesW((next + need).c_str()) != INVALID_FILE_ATTRIBUTES) continue;
    ok = false;
    text += Narrow(next + need + L" is missing\r\n");
  }
  ok = ok && move(dir, old, 10);
  if (ok && !move(next, dir, 10)) {
    ok = false;
    move(old, dir, 60);
  }
  if (setup) CloseHandle(setup);
  const std::wstring exe = dir + L"\\cockpitcast.exe";
  const bool started = Start(exe, L"\"" + exe + (window || !ok ? L"\"" : L"\" --background"));
  if (!started) text += "could not start CockpitCast\r\n";
  HANDLE f = CreateFileW(UpdateLog().c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_ALWAYS, 0, nullptr);
  if (f != INVALID_HANDLE_VALUE) {
    DWORD n;
    WriteFile(f, text.data(), static_cast<DWORD>(text.size()), &n, nullptr);
    CloseHandle(f);
  }
  if (!started) MessageBoxW(nullptr, L"CockpitCast could not start after the update. Download CockpitCast-Host-Setup.exe and install it again: your layouts and settings stay.", L"CockpitCast", MB_ICONERROR);
  return ok ? 0 : 1;
}

// Update: start the new version, which swaps the folders (above), or run the installer silently. That shows its
// progress, closes what is still open, and starts CockpitCast again when done (/UPDATE=1; installer/host.iss).
void RunInstaller() {
  auto letGo = [] {
    if (g_single) CloseHandle(g_single);
    g_single = nullptr;
  };
  if (!g_swap) letGo();  // the installer refuses to run while this mutex exists
  if (g_app) SaveAppPlacement();  // (closing with us it does not save it)
  const std::wstring args = g_swap ? std::wstring(g_app ? L"--swap --window" : L"--swap")
                                   : L"/SILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /UPDATE=1 /LOG=\"" + UpdateLog() + L"\"";
  HANDLE next = nullptr;
  bool started = Start(g_installer, L"\"" + g_installer + L"\" " + args, &next);
  if (started && g_swap) {
    // Ours goes only when the swap has its own: a CockpitCast started in between would take the new folder for a
    // rest of a failed update, and remove it.
    for (int i = 0; i < 1000 && !Replacing() && WaitForSingleObject(next, 20) == WAIT_TIMEOUT; ++i) {}
    started = Replacing();
    if (!started) TerminateProcess(next, 1);
  }
  if (next) CloseHandle(next);
  letGo();
  if (started) return;
  if (g_swap) {  // e.g. security software stopped it: this version runs on, and its window tells (Updater.afterStart)
    const std::wstring exe = ExeDir() + L"\\cockpitcast.exe";
    Start(exe, L"\"" + exe + L"\"");
  } else {
    std::wstring msg = L"CockpitCast could not start the update:\n" + g_installer;
    MessageBoxW(nullptr, msg.c_str(), L"CockpitCast", MB_ICONERROR);
  }
}

LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == g_taskbarCreated && g_taskbarCreated) { // Explorer restarted: put the icon back
    AddIcon();
    return 0;
  }
  switch (msg) {
    case WM_TRAY:
      switch (LOWORD(lp)) {
        case NIN_SELECT:
        case NIN_KEYSELECT:
          ShowApp(g_editor);
          break;
        case WM_CONTEXTMENU:
          ShowMenu(GET_X_LPARAM(wp), GET_Y_LPARAM(wp));
          break;
      }
      return 0;
    case WM_SHOWAPP:
      ShowApp(g_editor);
      return 0;
    case WM_LINE: {
      auto* s = reinterpret_cast<std::string*>(lp);
      OnLine(Widen(*s));
      delete s;
      return 0;
    }
    case WM_HOSTGONE:
      g_screens.clear();  // nobody would answer; the next host sends its own
      if (!g_installer.empty()) {
        RunInstaller();
        DestroyWindow(hwnd);
      } else if (!g_launcher || g_quitting) {
        DestroyWindow(hwnd);
      } else if (++g_restarts <= MAX_RESTARTS) {
        Notify(L"CockpitCast", L"The host stopped unexpectedly; starting it again.");
        SetTimer(hwnd, TIMER_RESTART, 3000, nullptr);
      } else {
        g_level = L"idle";
        g_status = L"CockpitCast host stopped\nSee %LOCALAPPDATA%\\CockpitCast\\logs\\host.log";
        if (HICON old = g_icon) {
          g_icon = MakeIcon(g_level);
          DestroyIcon(old);
        }
        UpdateIcon();
        Notify(L"CockpitCast", L"The host keeps stopping (is another copy running?). Details in the host log.");
      }
      return 0;
    case WM_TIMER:
      KillTimer(hwnd, wp);
      if (wp == TIMER_RESTART && !g_quitting) StartHost();
      if (wp == TIMER_KILL && g_host.hProcess) TerminateProcess(g_host.hProcess, 0);
      return 0;
    case WM_DPICHANGED:
    case WM_SETTINGCHANGE:
      if (HICON old = g_icon) {
        g_icon = MakeIcon(g_level);
        UpdateIcon();
        DestroyIcon(old);
      }
      return 0;
    case WM_CLOSE:
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      RemoveIcon();
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

// Reads lines from the host until its output closes (it exited, or we were started by it and it exited).
DWORD WINAPI ReadHost(LPVOID param) {
  HANDLE in = static_cast<HANDLE>(param);
  std::string buf;
  char chunk[1024];
  DWORD n = 0;
  while (in && in != INVALID_HANDLE_VALUE && ReadFile(in, chunk, sizeof(chunk), &n, nullptr) && n > 0) {
    buf.append(chunk, n);
    for (size_t i; (i = buf.find('\n')) != std::string::npos;) {
      std::string line = buf.substr(0, i);
      if (!line.empty() && line.back() == '\r') line.pop_back();
      buf.erase(0, i + 1);
      PostMessageW(g_wnd, WM_LINE, 0, reinterpret_cast<LPARAM>(new std::string(std::move(line))));
    }
  }
  if (g_launcher) CloseHandle(in);  // our end of the pipe to the host
  PostMessageW(g_wnd, WM_HOSTGONE, 0, 0);
  return 0;
}

bool Exists(const std::wstring& p) { return GetFileAttributesW(p.c_str()) != INVALID_FILE_ATTRIBUTES; }

// The host: <dir>\host\src\index.mjs next to us (installed) or a few folders up (tray\build\Release in a
// checkout). Node: <dir>\node\node.exe if bundled, else node.exe from PATH.
bool FindHost() {
  std::wstring d = ExeDir();
  for (int up = 0; up < 5; ++up) {
    if (Exists(d + L"\\host\\src\\index.mjs")) {
      g_script = d + L"\\host\\src\\index.mjs";
      g_hostDir = d + L"\\host";
      g_node = Exists(d + L"\\node\\node.exe") ? d + L"\\node\\node.exe" : L"node.exe";
      return true;
    }
    size_t k = d.find_last_of(L"\\/");
    if (k == std::wstring::npos) break;
    d = d.substr(0, k);
  }
  return false;
}

void CloseHostHandles() {
  if (g_host.hProcess) CloseHandle(g_host.hProcess);
  if (g_host.hThread) CloseHandle(g_host.hThread);
  g_host = {};
  if (g_toHost) CloseHandle(g_toHost);
  g_toHost = nullptr;
}

// Launcher mode: start the host (no console window) with pipes for its stdin/stdout.
bool StartHost() {
  CloseHostHandles();
  SECURITY_ATTRIBUTES sa{sizeof(sa), nullptr, TRUE};
  HANDLE outR = nullptr, outW = nullptr, inR = nullptr, inW = nullptr;
  if (!CreatePipe(&outR, &outW, &sa, 0) || !CreatePipe(&inR, &inW, &sa, 0)) return false;
  SetHandleInformation(outR, HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(inW, HANDLE_FLAG_INHERIT, 0);
  HANDLE nul = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, nullptr);
  STARTUPINFOW si{sizeof(si)};
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = inR;
  si.hStdOutput = outW;
  si.hStdError = nul;
  std::wstring cmd = L"\"" + g_node + L"\" \"" + g_script + L"\"";
  SetEnvironmentVariableW(L"COCKPITCAST_TRAY_PARENT", L"1");  // the host talks to us over its stdin/stdout
  BOOL ok = CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, g_hostDir.c_str(), &si, &g_host);
  CloseHandle(inR);
  CloseHandle(outW);
  if (nul != INVALID_HANDLE_VALUE) CloseHandle(nul);
  if (!ok) {
    CloseHandle(outR);
    CloseHandle(inW);
    return false;
  }
  g_toHost = inW;
  CloseHandle(CreateThread(nullptr, 0, ReadHost, outR, 0, nullptr));
  return true;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR cmdLine, int) {
  // Not our own folder (the Start menu gives us that): it could not be renamed while a program that we start, such
  // as the web browser, still has it as its working folder.
  wchar_t system[MAX_PATH];
  if (GetSystemDirectoryW(system, MAX_PATH)) SetCurrentDirectoryW(system);
  int argc = 0;
  if (LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc)) {
    const bool swap = argc > 1 && !wcscmp(argv[1], L"--swap");
    LocalFree(argv);
    if (swap) return Swap(argc > 2);
  }
  const bool background = cmdLine && wcsstr(cmdLine, L"--background");
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  // Started by the host (its pipe on our stdin), or by itself (launcher).
  HANDLE stdIn = GetStdHandle(STD_INPUT_HANDLE);
  g_launcher = !stdIn || stdIn == INVALID_HANDLE_VALUE || GetFileType(stdIn) != FILE_TYPE_PIPE;
  if (g_launcher) {
    g_single = CreateMutexW(nullptr, TRUE, L"Local\\CockpitCastTray");
    if (GetLastError() == ERROR_ALREADY_EXISTS) {  // already running: it shows its editor window
      if (background) return 0;  // e.g. the sign-in shortcut while it already runs: nothing to show
      HWND first = FindWindowW(L"CockpitCastTray", nullptr);
      if (first) {
        DWORD pid = 0;
        GetWindowThreadProcessId(first, &pid);
        AllowSetForegroundWindow(pid);  // we were started by the user: let it come to the front
        PostMessageW(first, WM_SHOWAPP, 0, 0);
      } else {
        Open(g_editor);
      }
      return 0;
    }
    // Setup replaces the files right now: a copy that runs would stop it halfway. An update starts us when it is done.
    // (No message here: while it is open, this file is in use too. Setup shows its own window.)
    // (Checked after making our own mutex, as setup makes its own first: one of the two always sees the other.)
    if (Replacing()) {
      CloseHandle(g_single);
      return 0;
    }
    if (!FindHost()) {
      MessageBoxW(nullptr, L"CockpitCast: the host program (host\\src\\index.mjs) was not found next to this program.", L"CockpitCast", MB_ICONERROR);
      return 1;
    }
  } else {
    g_fromHost = stdIn;
    g_toHost = GetStdHandle(STD_OUTPUT_HANDLE);
  }

  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);  // WebView2 (the app window)
  Gdiplus::GdiplusStartupInput gsi;
  ULONG_PTR gdiplus = 0;
  Gdiplus::GdiplusStartup(&gdiplus, &gsi, nullptr);

  WNDCLASSW wc{};
  wc.lpfnWndProc = WndProc;
  wc.hInstance = inst;
  wc.lpszClassName = L"CockpitCastTray";
  RegisterClassW(&wc);
  // A hidden top-level window (not message-only: it must receive the TaskbarCreated broadcast).
  g_wnd = CreateWindowExW(0, wc.lpszClassName, L"CockpitCast", WS_OVERLAPPED, 0, 0, 0, 0, nullptr, nullptr, inst, nullptr);
  g_taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
  g_icon = MakeIcon(g_level);
  AddIcon();
  if (g_launcher) {
    g_openOnStart = !background;
    if (!StartHost()) {
      std::wstring msg = L"CockpitCast: could not start the host (" + g_node + L").";
      MessageBoxW(nullptr, msg.c_str(), L"CockpitCast", MB_ICONERROR);
      RemoveIcon();
      return 1;
    }
  } else {
    CloseHandle(CreateThread(nullptr, 0, ReadHost, g_fromHost, 0, nullptr));
  }

  MSG msg;
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  if (g_launcher && g_host.hProcess) {
    // Leaving while the host still runs (Explorer closing us, logoff): stop it too.
    SendToHost("quit\n");
    if (WaitForSingleObject(g_host.hProcess, 5000) != WAIT_OBJECT_0) TerminateProcess(g_host.hProcess, 0);
  }
  CloseHostHandles();
  if (g_icon) DestroyIcon(g_icon);
  Gdiplus::GdiplusShutdown(gdiplus);
  if (g_single) CloseHandle(g_single);
  return 0;
}
