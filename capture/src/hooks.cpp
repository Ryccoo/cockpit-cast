// D3D12/DXGI hooks by function-table (vtable) patching.
//
// The addresses come from throwaway objects: a D3D12 device, queue and command list. Their implementation classes are the same ones the sim uses, so patching
// their function tables hooks the sim's objects too:
//   ID3D12CommandQueue::ExecuteCommandLists  (slot 10): find the sim's main queue
//   ID3D12GraphicsCommandList::ResourceBarrier (slot 26): spot textures being drawn into
//
// No DXGI objects: an extra swap chain created inside the sim (to find Present) made the Steam overlay
// hook itself a second time; it then called itself until the sim crashed. Capture runs from
// ExecuteCommandLists instead (capture.cpp).
//
// Every hook body runs under a structured-exception guard: if our code ever faults, capture is
// switched off for good and the hooks only pass calls through. A thread-local depth counter keeps
// us from re-entering ourselves.

#include "common.h"

#include <d3d12.h>

#include <type_traits>

PFN_ECL g_origExecuteCommandLists = nullptr;

namespace {

using PFN_RB = void(STDMETHODCALLTYPE*)(ID3D12GraphicsCommandList*, UINT, const D3D12_RESOURCE_BARRIER*);

PFN_RB g_origResourceBarrier = nullptr;

thread_local int t_depth = 0;

// ---- exception guard ----
bool SehCall(void (*fn)(void*), void* ctx) {
    __try {
        fn(ctx);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
}

template <class F>
void Trampoline(void* p) {
    (*static_cast<F*>(p))();
}

template <class F>
void Guarded(const char* where, F&& f) {
    if (g_disabled || t_depth > 0) return;
    ++t_depth;
    using FT = std::remove_reference_t<F>;
    bool ok = SehCall(&Trampoline<FT>, (void*)&f);
    --t_depth;
    if (!ok && !g_disabled.exchange(true)) Log("exception in the %s hook: capture switched off, the sim continues normally", where);
}

// ---- hooks ----
void STDMETHODCALLTYPE HookExecuteCommandLists(ID3D12CommandQueue* q, UINT n, ID3D12CommandList* const* lists) {
    g_origExecuteCommandLists(q, n, (void* const*)lists);
    Guarded("ExecuteCommandLists", [&] { OnExecuteCommandLists(q, n, lists); });
}

void STDMETHODCALLTYPE HookResourceBarrier(ID3D12GraphicsCommandList* list, UINT n, const D3D12_RESOURCE_BARRIER* b) {
    Guarded("ResourceBarrier", [&] { OnResourceBarrier(list, n, b); });
    g_origResourceBarrier(list, n, b);
}

bool Patch(void** vtable, int index, void* hook, void** original, const char* name) {
    if (vtable[index] == hook) return true;  // already ours
    DWORD old = 0;
    if (!VirtualProtect(&vtable[index], sizeof(void*), PAGE_EXECUTE_READWRITE, &old)) {
        Log("cannot unprotect the %s slot (error %lu)", name, GetLastError());
        return false;
    }
    *original = vtable[index];
    // An aligned pointer-sized store is atomic: other threads see either the old or the new function.
    InterlockedExchangePointer(&vtable[index], hook);
    VirtualProtect(&vtable[index], sizeof(void*), old, &old);
    HMODULE mod = nullptr;
    char modName[MAX_PATH] = "?";
    if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)*original, &mod))
        GetModuleFileNameA(mod, modName, MAX_PATH);
    const char* base = strrchr(modName, '\\');
    LogFileOnly("hooked %s (slot %d); original in %s", name, index, base ? base + 1 : modName);
    return true;
}

template <class T>
void SafeRelease(T*& p) {
    if (p) p->Release();
    p = nullptr;
}

}  // namespace

void GuardedCall(const char* where, void (*f)()) { Guarded(where, f); }

bool InstallHooks() {
    ID3D12Device* device = nullptr;
    ID3D12CommandQueue* queue = nullptr;
    ID3D12CommandAllocator* alloc = nullptr;
    ID3D12GraphicsCommandList* list = nullptr;
    bool ok = false;
    do {
        HRESULT hr = D3D12CreateDevice(nullptr, D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&device));
        if (FAILED(hr)) { Log("D3D12CreateDevice failed (0x%08lx)", hr); break; }
        D3D12_COMMAND_QUEUE_DESC qd{};
        qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
        if (FAILED(hr = device->CreateCommandQueue(&qd, IID_PPV_ARGS(&queue)))) { Log("CreateCommandQueue failed (0x%08lx)", hr); break; }
        if (FAILED(hr = device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&alloc)))) { Log("CreateCommandAllocator failed (0x%08lx)", hr); break; }
        if (FAILED(hr = device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, alloc, nullptr, IID_PPV_ARGS(&list)))) { Log("CreateCommandList failed (0x%08lx)", hr); break; }
        list->Close();

        void** queueVt = *reinterpret_cast<void***>(queue);
        void** listVt = *reinterpret_cast<void***>(list);
        ok = Patch(queueVt, 10, (void*)&HookExecuteCommandLists, (void**)&g_origExecuteCommandLists, "ID3D12CommandQueue::ExecuteCommandLists") &&
             Patch(listVt, 26, (void*)&HookResourceBarrier, (void**)&g_origResourceBarrier, "ID3D12GraphicsCommandList::ResourceBarrier");
    } while (false);

    SafeRelease(list);
    SafeRelease(alloc);
    SafeRelease(queue);
    SafeRelease(device);
    return ok;
}
