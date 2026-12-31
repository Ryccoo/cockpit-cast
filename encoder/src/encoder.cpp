// cockpitcast-encoder: encodes one glass display as a low-latency H.264 video stream on the graphics card.
//
// It reads the display from the shared GPU textures the capture DLL publishes (capture/src/localshare.h):
// no readback, nothing in the sim's process. On the same graphics card it copies the newest frame,
// converts it to NV12 with the video processor and hands it to the card's own H.264 encoder through
// Media Foundation (a hardware encoder: AMD, NVIDIA or Intel), set up for low latency: no B-frames,
// constant bitrate, one frame in, one frame out.
//
//   cockpitcast-encoder --display pfd [--fps 30] [--kbps 4000]
//
// The host (host/src/video.mjs) runs one per display that devices watch as video:
//   stdout: messages [u32 length, little-endian][u8 type][payload]; length counts type + payload.
//     1 info   JSON: {"width":1024,"height":768,"encoder":"..."}, once the encoder works: right after the
//              first video message, which is the keyframe the rest builds on
//     2 video  u8 flags (1 = keyframe), u32 frame number, then one H.264 access unit (Annex B)
//   stdin: lines. "key": make the next frame a keyframe (a device joined or lost frames). End of input:
//     stop.
//   exit code: 0 stopped, 2 display not shared (yet, or any more), 3 no working hardware encoder,
//     4 the display changed size (start again).
//   stderr: log lines.
// For trying it out: --display test (a generated moving picture, no sim needed), --out file.h264 (the
// stream as a plain H.264 file instead of stdout), --seconds N (stop after N seconds).
//
// Windows lists one hardware encoder per graphics adapter and driver, and may not say which adapter each
// belongs to. Some never produce output for frames from another adapter, so each candidate is tried in
// turn: the first that gives a frame back within a second is kept.

#include <windows.h>
#include <d3d11.h>
#include <d3d11_4.h>
#include <dxgi1_2.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <mftransform.h>
#include <codecapi.h>
#include <strmif.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <string>
#include <thread>
#include <vector>

#include "../../capture/src/localshare.h"

namespace {

template <class T> void SafeRelease(T*& p) { if (p) { p->Release(); p = nullptr; } }

bool g_quiet = false;  // probing: the parent says how it went

void Log(const char* fmt, ...) {
    if (g_quiet) return;
    va_list a;
    va_start(a, fmt);
    vfprintf(stderr, fmt, a);
    va_end(a);
    fputc('\n', stderr);
    fflush(stderr);
}

double NowMs() {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

#define CHECK(x, what) do { HRESULT hr_ = (x); if (FAILED(hr_)) { Log("%s failed (0x%08lx)", what, hr_); return false; } } while (0)

enum Exit { kStopped = 0, kNotShared = 2, kNoEncoder = 3, kResized = 4 };
// How often a picture is encoded again when no new one follows it, and how long after it: longer than from one picture of
// the sim to the next, or a new one could wait for it.
const int kAgain = 4;
const double kAgainMs = 75;
const double kStillMs = 550;  // a picture so long after the last one is most likely the same, and gets one: a display that
                              // stands still is copied every 0.6 s (capture.cpp)

// ---------------- output to the host ----------------
HANDLE g_stdout = INVALID_HANDLE_VALUE;
FILE* g_file = nullptr;  // --out: the plain stream instead
std::atomic<bool> g_outBroken{false};

void WriteAll(const void* p, DWORD n) {
    const BYTE* b = static_cast<const BYTE*>(p);
    while (n && !g_outBroken) {
        DWORD w = 0;
        if (!WriteFile(g_stdout, b, n, &w, nullptr)) { g_outBroken = true; return; }
        b += w;
        n -= w;
    }
}

void SendMessage(BYTE type, const void* head, DWORD headLen, const void* body, DWORD bodyLen) {
    if (g_file) {
        if (type == 2) fwrite(body, 1, bodyLen, g_file);
        return;
    }
    const UINT32 len = 1 + headLen + bodyLen;
    BYTE pre[5];
    memcpy(pre, &len, 4);
    pre[4] = type;
    WriteAll(pre, 5);
    if (headLen) WriteAll(head, headLen);
    if (bodyLen) WriteAll(body, bodyLen);
}

// ---------------- the shared block ----------------
localshare::Header* g_share = nullptr;

bool OpenShare() {
    HANDLE m = OpenFileMappingW(FILE_MAP_READ, FALSE, localshare::kMapName);
    if (!m) return false;
    g_share = static_cast<localshare::Header*>(MapViewOfFile(m, FILE_MAP_READ, 0, 0, sizeof(localshare::Header)));
    return g_share && g_share->magic == localshare::kMagic && g_share->version == localshare::kVersion;
}

int FindEntry(const std::string& id) {
    // The sim has closed (the viewer of local screens keeps this block open).
    if (GetTickCount() - DWORD(g_share->heartbeat) > 3000) return -1;
    for (int i = 0; i < localshare::kMaxDisplays; ++i) {
        const auto& e = g_share->displays[i];
        if (e.active && id == std::string(e.id, strnlen(e.id, sizeof e.id))) return i;
    }
    return -1;
}

// ---------------- Direct3D 11 on the sim's graphics card ----------------
ID3D11Device* g_dev = nullptr;
ID3D11Device1* g_dev1 = nullptr;
ID3D11DeviceContext* g_ctx = nullptr;
ID3D11VideoDevice* g_vdev = nullptr;
ID3D11VideoContext* g_vctx = nullptr;

bool CreateDevice(LUID want) {
    IDXGIFactory1* f = nullptr;
    CHECK(CreateDXGIFactory1(IID_PPV_ARGS(&f)), "CreateDXGIFactory1");
    IDXGIAdapter1* adapter = nullptr;
    IDXGIAdapter1* a = nullptr;
    for (UINT i = 0; f->EnumAdapters1(i, &a) != DXGI_ERROR_NOT_FOUND; ++i) {
        DXGI_ADAPTER_DESC1 d;
        a->GetDesc1(&d);
        if (d.AdapterLuid.LowPart == want.LowPart && d.AdapterLuid.HighPart == want.HighPart) {
            adapter = a;
            Log("graphics card: %ls", d.Description);
            break;
        }
        a->Release();
    }
    f->Release();
    if (!adapter) { Log("the sim's graphics card was not found"); return false; }
    D3D_FEATURE_LEVEL levels[] = {D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0};
    HRESULT hr = D3D11CreateDevice(adapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                                   levels, ARRAYSIZE(levels), D3D11_SDK_VERSION, &g_dev, nullptr, &g_ctx);
    adapter->Release();
    CHECK(hr, "D3D11CreateDevice");
    // Media Foundation's encoder uses the device from its own threads.
    ID3D10Multithread* mt = nullptr;
    if (SUCCEEDED(g_dev->QueryInterface(IID_PPV_ARGS(&mt)))) { mt->SetMultithreadProtected(TRUE); mt->Release(); }
    CHECK(g_dev->QueryInterface(IID_PPV_ARGS(&g_dev1)), "ID3D11Device1");
    CHECK(g_dev->QueryInterface(IID_PPV_ARGS(&g_vdev)), "ID3D11VideoDevice");
    CHECK(g_ctx->QueryInterface(IID_PPV_ARGS(&g_vctx)), "ID3D11VideoContext");
    return true;
}

// ---------------- the source textures and the conversion to NV12 ----------------
struct Source {
    long gen = -1;
    UINT w = 0, h = 0;      // source size
    UINT ew = 0, eh = 0;    // encoded size (even)
    DXGI_FORMAT fmt = DXGI_FORMAT_UNKNOWN;
    ID3D11Texture2D* slot[localshare::kSlots] = {};
    ID3D11Texture2D* rgb = nullptr;  // our own typed copy of the newest frame
    ID3D11VideoProcessorEnumerator* en = nullptr;
    ID3D11VideoProcessor* vp = nullptr;
    ID3D11VideoProcessorInputView* in = nullptr;
    static constexpr int kPool = 4;
    ID3D11Texture2D* nv12[kPool] = {};
    ID3D11VideoProcessorOutputView* out[kPool] = {};
    int next = 0;
} g_src;

// entry < 0: test mode, a generated 1024x768 picture instead of a shared display.
bool OpenSource(int entry, int fps) {
    if (entry >= 0) {
        const auto& e = g_share->displays[entry];
        g_src.gen = e.gen;
        g_src.w = e.width;
        g_src.h = e.height;
        g_src.fmt = e.dxgiFormat == DXGI_FORMAT_B8G8R8A8_TYPELESS ? DXGI_FORMAT_B8G8R8A8_UNORM : DXGI_FORMAT_R8G8B8A8_UNORM;
        for (int k = 0; k < localshare::kSlots; ++k)
            CHECK(g_dev1->OpenSharedResourceByName(e.names[k], DXGI_SHARED_RESOURCE_READ, IID_PPV_ARGS(&g_src.slot[k])), "OpenSharedResourceByName");
    } else {
        g_src.w = 1024;
        g_src.h = 768;
        g_src.fmt = DXGI_FORMAT_B8G8R8A8_UNORM;
    }
    g_src.ew = g_src.w & ~1u;
    g_src.eh = g_src.h & ~1u;
    D3D11_TEXTURE2D_DESC td{};
    td.Width = g_src.w;
    td.Height = g_src.h;
    td.MipLevels = td.ArraySize = 1;
    td.Format = g_src.fmt;
    td.SampleDesc.Count = 1;
    td.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
    CHECK(g_dev->CreateTexture2D(&td, nullptr, &g_src.rgb), "CreateTexture2D rgb");

    D3D11_VIDEO_PROCESSOR_CONTENT_DESC cd{};
    cd.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    cd.InputFrameRate = {UINT(fps), 1};
    cd.InputWidth = g_src.w;
    cd.InputHeight = g_src.h;
    cd.OutputFrameRate = {UINT(fps), 1};
    cd.OutputWidth = g_src.ew;
    cd.OutputHeight = g_src.eh;
    cd.Usage = D3D11_VIDEO_USAGE_OPTIMAL_SPEED;
    CHECK(g_vdev->CreateVideoProcessorEnumerator(&cd, &g_src.en), "CreateVideoProcessorEnumerator");
    CHECK(g_vdev->CreateVideoProcessor(g_src.en, 0, &g_src.vp), "CreateVideoProcessor");
    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC iv{};
    iv.ViewDimension = D3D11_VPIV_DIMENSION_TEXTURE2D;
    CHECK(g_vdev->CreateVideoProcessorInputView(g_src.rgb, g_src.en, &iv, &g_src.in), "CreateVideoProcessorInputView");
    // Full-range RGB in, BT.709 studio-range YUV out (what the H.264 stream says it is).
    D3D11_VIDEO_PROCESSOR_COLOR_SPACE ics{};
    ics.RGB_Range = 0;
    g_vctx->VideoProcessorSetStreamColorSpace(g_src.vp, 0, &ics);
    D3D11_VIDEO_PROCESSOR_COLOR_SPACE ocs{};
    ocs.YCbCr_Matrix = 1;
    ocs.Nominal_Range = D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235;
    g_vctx->VideoProcessorSetOutputColorSpace(g_src.vp, &ocs);
    g_vctx->VideoProcessorSetStreamAutoProcessingMode(g_src.vp, 0, FALSE);

    td.Width = g_src.ew;
    td.Height = g_src.eh;
    td.Format = DXGI_FORMAT_NV12;
    td.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC ov{};
    ov.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;
    for (int k = 0; k < Source::kPool; ++k) {
        CHECK(g_dev->CreateTexture2D(&td, nullptr, &g_src.nv12[k]), "CreateTexture2D nv12");
        CHECK(g_vdev->CreateVideoProcessorOutputView(g_src.nv12[k], g_src.en, &ov, &g_src.out[k]), "CreateVideoProcessorOutputView");
    }
    Log("source: %ux%u, encoding %ux%u", g_src.w, g_src.h, g_src.ew, g_src.eh);
    return true;
}

// Copies the newest frame and converts it into the next NV12 texture of the pool; returns that texture.
ID3D11Texture2D* Convert(int slot) {
    if (slot >= 0) g_ctx->CopyResource(g_src.rgb, g_src.slot[slot]);
    const int k = g_src.next;
    g_src.next = (k + 1) % Source::kPool;
    D3D11_VIDEO_PROCESSOR_STREAM st{};
    st.Enable = TRUE;
    st.pInputSurface = g_src.in;
    if (FAILED(g_vctx->VideoProcessorBlt(g_src.vp, g_src.out[k], 0, 1, &st))) return nullptr;
    g_ctx->Flush();  // submit the copy and conversion now: the encoder works from its own queue
    return g_src.nv12[k];
}

// Test mode: a moving bar over a grey gradient, written into the source texture.
void DrawTestPattern(int frame) {
    static std::vector<uint32_t> px;
    px.resize(size_t(g_src.w) * g_src.h);
    const UINT bar = UINT(frame * 8) % g_src.w;
    for (UINT y = 0; y < g_src.h; ++y)
        for (UINT x = 0; x < g_src.w; ++x) {
            const uint32_t v = (x + y) * 255 / (g_src.w + g_src.h);
            px[size_t(y) * g_src.w + x] = (x >= bar && x < bar + 40) ? 0xFFFFFFFFu : (0xFF000000u | v << 16 | v << 8 | v);
        }
    g_ctx->UpdateSubresource(g_src.rgb, 0, nullptr, px.data(), g_src.w * 4, 0);
}

// ---------------- the hardware H.264 encoder ----------------
struct Encoder {
    IMFTransform* mft = nullptr;
    IMFMediaEventGenerator* events = nullptr;
    ICodecAPI* codec = nullptr;
    DWORD inId = 0, outId = 0;
    std::wstring name;
    void Release() { SafeRelease(codec); SafeRelease(events); SafeRelease(mft); }
} g_enc;

IMFDXGIDeviceManager* g_mgr = nullptr;
IMFActivate** g_acts = nullptr;
UINT32 g_actCount = 0;
std::vector<UINT32> g_order;  // candidates to try, the frames' adapter first

void SetCodec(const GUID& api, UINT32 v) {
    if (!g_enc.codec) return;
    VARIANT var;
    VariantInit(&var);
    var.vt = VT_UI4;
    var.ulVal = v;
    HRESULT hr = g_enc.codec->SetValue(&api, &var);
    if (FAILED(hr)) Log("encoder setting not taken (0x%08lx)", hr);
}

bool ListEncoders() {
    MFT_REGISTER_TYPE_INFO in{MFMediaType_Video, MFVideoFormat_NV12}, out{MFMediaType_Video, MFVideoFormat_H264};
    CHECK(MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER, &in, &out, &g_acts, &g_actCount), "MFTEnumEx");
    if (g_actCount == 0) { Log("this PC has no hardware H.264 encoder"); return false; }
    LUID dev{};
    IDXGIDevice* dx = nullptr;
    IDXGIAdapter* ad = nullptr;
    if (SUCCEEDED(g_dev->QueryInterface(IID_PPV_ARGS(&dx))) && SUCCEEDED(dx->GetAdapter(&ad))) { DXGI_ADAPTER_DESC d; ad->GetDesc(&d); dev = d.AdapterLuid; }
    SafeRelease(ad);
    SafeRelease(dx);
    std::vector<UINT32> same, unknown;
    for (UINT32 i = 0; i < g_actCount; ++i) {
        UINT64 l = 0;
        if (FAILED(g_acts[i]->GetUINT64(MFT_ENUM_ADAPTER_LUID, &l))) unknown.push_back(i);
        else if (DWORD(l & 0xFFFFFFFF) == dev.LowPart && LONG(l >> 32) == dev.HighPart) same.push_back(i);
        // An encoder known to be on another adapter is left out.
    }
    g_order = same;
    g_order.insert(g_order.end(), unknown.begin(), unknown.end());
    if (g_order.empty()) { Log("no hardware H.264 encoder on the sim's graphics card"); return false; }
    return true;
}

bool StartEncoder(UINT32 index, UINT w, UINT h, int fps, int kbps) {
    WCHAR nm[128] = L"?";
    g_acts[index]->GetString(MFT_FRIENDLY_NAME_Attribute, nm, ARRAYSIZE(nm), nullptr);
    g_enc.name = nm;
    CHECK(g_acts[index]->ActivateObject(IID_PPV_ARGS(&g_enc.mft)), "ActivateObject");

    IMFAttributes* attrs = nullptr;
    CHECK(g_enc.mft->GetAttributes(&attrs), "GetAttributes");
    attrs->SetUINT32(MF_TRANSFORM_ASYNC_UNLOCK, TRUE);
    attrs->SetUINT32(MF_LOW_LATENCY, TRUE);
    attrs->Release();
    CHECK(g_enc.mft->QueryInterface(IID_PPV_ARGS(&g_enc.events)), "IMFMediaEventGenerator");
    g_enc.mft->QueryInterface(IID_PPV_ARGS(&g_enc.codec));
    CHECK(g_enc.mft->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, reinterpret_cast<ULONG_PTR>(g_mgr)), "SET_D3D_MANAGER");

    DWORD ni = 0, no = 0;
    g_enc.inId = g_enc.outId = 0;
    if (SUCCEEDED(g_enc.mft->GetStreamCount(&ni, &no)) && ni == 1 && no == 1) {
        if (g_enc.mft->GetStreamIDs(1, &g_enc.inId, 1, &g_enc.outId) == E_NOTIMPL) g_enc.inId = g_enc.outId = 0;
    }

    // Low latency: constant bitrate, no B-frames, a keyframe every 2 seconds (and on request).
    SetCodec(CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_CBR);
    SetCodec(CODECAPI_AVEncCommonMeanBitRate, UINT32(kbps) * 1000);
    SetCodec(CODECAPI_AVLowLatencyMode, TRUE);
    SetCodec(CODECAPI_AVEncMPVDefaultBPictureCount, 0);
    SetCodec(CODECAPI_AVEncMPVGOPSize, UINT32(fps * 2));
    // One reference frame: the stream's header then says decoders need to hold at most 1 frame (with
    // the default 4, older Android decoders hold up to 4 decoded frames back, about 130 ms at 30 fps).
    SetCodec(CODECAPI_AVEncVideoMaxNumRefFrame, 1);

    IMFMediaType* t = nullptr;
    CHECK(MFCreateMediaType(&t), "MFCreateMediaType");
    t->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    t->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_H264);
    t->SetUINT32(MF_MT_AVG_BITRATE, UINT32(kbps) * 1000);
    MFSetAttributeSize(t, MF_MT_FRAME_SIZE, w, h);
    MFSetAttributeRatio(t, MF_MT_FRAME_RATE, fps, 1);
    MFSetAttributeRatio(t, MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    t->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    t->SetUINT32(MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_Main);
    t->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709);
    t->SetUINT32(MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235);
    HRESULT hr = g_enc.mft->SetOutputType(g_enc.outId, t, 0);
    t->Release();
    CHECK(hr, "SetOutputType");

    CHECK(MFCreateMediaType(&t), "MFCreateMediaType");
    t->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    t->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12);
    MFSetAttributeSize(t, MF_MT_FRAME_SIZE, w, h);
    MFSetAttributeRatio(t, MF_MT_FRAME_RATE, fps, 1);
    t->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    hr = g_enc.mft->SetInputType(g_enc.inId, t, 0);
    t->Release();
    CHECK(hr, "SetInputType");

    CHECK(g_enc.mft->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0), "BEGIN_STREAMING");
    CHECK(g_enc.mft->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0), "START_OF_STREAM");
    return true;
}

void StopEncoder(UINT32 index) {
    if (g_enc.mft) g_enc.mft->ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0);
    g_enc.Release();
    g_acts[index]->ShutdownObject();
}

// ---------------- the loop ----------------
struct Stats {
    int frames = 0, keys = 0;
    size_t bytes = 0;
    double latSum = 0, latMax = 0;
} g_stats;

double g_inAt[64] = {};  // by frame number % 64: when it went into the encoder
UINT32 g_outCount = 0;

// Takes one finished frame from the encoder and sends it. False on an error.
bool TakeOutput() {
    MFT_OUTPUT_DATA_BUFFER ob{};
    ob.dwStreamID = g_enc.outId;
    MFT_OUTPUT_STREAM_INFO si{};
    g_enc.mft->GetOutputStreamInfo(g_enc.outId, &si);
    if (!(si.dwFlags & (MFT_OUTPUT_STREAM_PROVIDES_SAMPLES | MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES))) {
        IMFMediaBuffer* b = nullptr;
        MFCreateMemoryBuffer(si.cbSize ? si.cbSize : 4 << 20, &b);
        MFCreateSample(&ob.pSample);
        ob.pSample->AddBuffer(b);
        b->Release();
    }
    DWORD status = 0;
    HRESULT hr = g_enc.mft->ProcessOutput(0, 1, &ob, &status);
    if (hr == MF_E_TRANSFORM_NEED_MORE_INPUT) { SafeRelease(ob.pSample); return true; }
    if (hr == MF_E_TRANSFORM_STREAM_CHANGE) {
        // The encoder settled its output type: take it again.
        IMFMediaType* t = nullptr;
        if (SUCCEEDED(g_enc.mft->GetOutputAvailableType(g_enc.outId, 0, &t))) { g_enc.mft->SetOutputType(g_enc.outId, t, 0); t->Release(); }
        SafeRelease(ob.pSample);
        return true;
    }
    if (FAILED(hr)) { Log("ProcessOutput failed (0x%08lx)", hr); SafeRelease(ob.pSample); return false; }
    SafeRelease(ob.pEvents);
    if (!ob.pSample) return true;
    LONGLONG time = 0;
    ob.pSample->GetSampleTime(&time);
    const BYTE flags = MFGetAttributeUINT32(ob.pSample, MFSampleExtension_CleanPoint, 0) ? 1 : 0;
    const UINT32 number = g_outCount++;
    IMFMediaBuffer* buf = nullptr;
    if (SUCCEEDED(ob.pSample->ConvertToContiguousBuffer(&buf))) {
        BYTE* p = nullptr;
        DWORD len = 0;
        if (SUCCEEDED(buf->Lock(&p, nullptr, &len))) {
            BYTE head[5];
            head[0] = flags;
            memcpy(head + 1, &number, 4);
            SendMessage(2, head, 5, p, len);
            g_stats.bytes += len;
            buf->Unlock();
        }
        buf->Release();
    }
    ob.pSample->Release();
    const double at = g_inAt[size_t(time) % 64];
    if (at > 0) {
        const double lat = NowMs() - at;
        g_stats.latSum += lat;
        if (lat > g_stats.latMax) g_stats.latMax = lat;
    }
    g_stats.frames++;
    if (flags) g_stats.keys++;
    return true;
}

// Tries encoder candidate `index` in a process of its own (cockpitcast-encoder --probe): one that does
// not work can leave the whole process unable to use any other encoder. Returns its exit code: 0 when it works.
int Probe(UINT32 index, const std::string& display) {
    WCHAR exe[MAX_PATH];
    GetModuleFileNameW(nullptr, exe, MAX_PATH);
    std::wstring cmd = L"\"" + std::wstring(exe) + L"\" --display " + std::wstring(display.begin(), display.end()) + L" --probe " + std::to_wstring(index);
    STARTUPINFOW si{sizeof si};
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = si.hStdOutput = nullptr;
    si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) return kNoEncoder;
    DWORD code = 1;
    if (WaitForSingleObject(pi.hProcess, 5000) == WAIT_TIMEOUT) TerminateProcess(pi.hProcess, 1);
    else GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    WCHAR nm[128] = L"?";
    g_acts[index]->GetString(MFT_FRIENDLY_NAME_Attribute, nm, ARRAYSIZE(nm), nullptr);
    Log("encoder %u (%ls): %s", index, nm, code == 0 ? "works" : code == kNotShared ? "not tried; the display went away" : "gives no frames back; skipped");
    return int(code);
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
    std::string display = "pfd";
    int fps = 30, kbps = 4000, seconds = 0;
    int probe = -1, chosen = -1;
    std::wstring outPath;
    for (int i = 1; i + 1 < argc; i += 2) {
        std::wstring k = argv[i], v = argv[i + 1];
        if (k == L"--display") { display.clear(); for (wchar_t ch : v) display += static_cast<char>(ch); }
        else if (k == L"--fps") fps = _wtoi(v.c_str());
        else if (k == L"--kbps") kbps = _wtoi(v.c_str());
        else if (k == L"--seconds") seconds = _wtoi(v.c_str());
        else if (k == L"--out") outPath = v;
        else if (k == L"--encoder") chosen = _wtoi(v.c_str());
        else if (k == L"--probe") probe = _wtoi(v.c_str());
    }
    g_quiet = probe >= 0;
    fps = fps < 1 ? 1 : fps > 60 ? 60 : fps;
    kbps = kbps < 200 ? 200 : kbps > 50000 ? 50000 : kbps;
    g_stdout = GetStdHandle(STD_OUTPUT_HANDLE);
    if (!outPath.empty() && _wfopen_s(&g_file, outPath.c_str(), L"wb") != 0) { Log("cannot write %ls", outPath.c_str()); return 1; }

    const bool test = display == "test";
    int entry = -1;
    LUID luid{};
    if (!test) {
        if (!OpenShare()) { Log("no shared displays (the sim is not running, or nothing asked for %s yet)", display.c_str()); return kNotShared; }
        entry = FindEntry(display);
        if (entry < 0) { Log("display %s is not shared right now", display.c_str()); return kNotShared; }
        luid = {g_share->adapterLuidLow, g_share->adapterLuidHigh};
    } else {
        IDXGIFactory1* f = nullptr;
        IDXGIAdapter1* a = nullptr;
        CreateDXGIFactory1(IID_PPV_ARGS(&f));
        if (f && SUCCEEDED(f->EnumAdapters1(0, &a))) { DXGI_ADAPTER_DESC1 d; a->GetDesc1(&d); luid = d.AdapterLuid; a->Release(); }
        if (f) f->Release();
    }
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET))) { Log("Media Foundation is not available"); return kNoEncoder; }
    if (!CreateDevice(luid) || !OpenSource(entry, fps)) return kNotShared;
    if (!ListEncoders()) return kNoEncoder;
    if (probe >= 0) {
        if (std::find(g_order.begin(), g_order.end(), UINT32(probe)) == g_order.end()) return kNoEncoder;
        g_order = {UINT32(probe)};
    } else if (chosen >= 0 && std::find(g_order.begin(), g_order.end(), UINT32(chosen)) != g_order.end()) {
        g_order = {UINT32(chosen)};  // the host remembers which one worked last time
    } else {
        chosen = -1;
        for (UINT32 i : g_order) {
            const int code = Probe(i, display);
            if (code == kNotShared) return code;  // (it says nothing about the encoder: the host asks again)
            if (code == 0) { chosen = int(i); break; }
        }
        if (chosen < 0) { Log("no hardware H.264 encoder works with this graphics card"); return kNoEncoder; }
        g_order = {UINT32(chosen)};
    }

    // Commands from the host, on a thread of their own (reading stdin blocks).
    std::atomic<bool> keyWanted{false}, stop{false};  // the first frame is a keyframe anyway
    std::thread([&] {
        HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
        std::string line;
        char c;
        DWORD n = 0;
        while (ReadFile(in, &c, 1, &n, nullptr) && n == 1) {
            if (c == '\r') continue;
            if (c != '\n') { line += c; continue; }
            if (line == "key") keyWanted = true;
            else if (line == "stop") break;
            line.clear();
        }
        if (!g_file) stop = true;  // the host went away; trying it out with --out: run on
    }).detach();

    static localshare::Display testEntry{};
    const auto& e = test ? testEntry : g_share->displays[entry];
    const UINT32 index = g_order[0];
    bool started = false;
    UINT token = 0;
    if (FAILED(MFCreateDXGIDeviceManager(&token, &g_mgr)) || FAILED(g_mgr->ResetDevice(g_dev, token))) { Log("no DXGI device manager"); return kNoEncoder; }
    if (!StartEncoder(index, g_src.ew, g_src.eh, fps, kbps)) { StopEncoder(index); return kNoEncoder; }
    // Probing: a generated picture, whatever the display shows.
    const bool pattern = test || probe >= 0;

    int needs = 0, exitCode = kStopped;
    long lastSeq = -1;
    const double start = NowMs(), interval = 1000.0 / fps;
    double lastIn = 0, lastNew = 0, lastReport = start, firstIn = 0, goneSince = 0;
    int again = 0;
    LONGLONG sampleTime = 0;
    while (!stop && !g_outBroken && (seconds <= 0 || NowMs() - start < seconds * 1000.0)) {
        bool idle = true;
        // The encoder's events: it wants a frame, or has one ready.
        for (;;) {
            IMFMediaEvent* ev = nullptr;
            HRESULT hr = g_enc.events->GetEvent(MF_EVENT_FLAG_NO_WAIT, &ev);
            if (hr == MF_E_NO_EVENTS_AVAILABLE) break;
            if (FAILED(hr) || !ev) { Log("encoder events failed (0x%08lx)", hr); stop = true; exitCode = kNoEncoder; break; }
            MediaEventType type = MEUnknown;
            ev->GetType(&type);
            ev->Release();
            idle = false;
            if (type == METransformNeedInput) needs++;
            else if (type == METransformHaveOutput) {
                if (!TakeOutput()) { stop = true; exitCode = kNoEncoder; break; }
                if (!started && g_stats.frames) {
                    started = true;
                    if (probe >= 0) { stop = true; break; }
                    char info[256];
                    const int n = snprintf(info, sizeof info, "{\"width\":%u,\"height\":%u,\"encoder\":\"%ls\",\"index\":%u}", g_src.ew, g_src.eh, g_enc.name.c_str(), index);
                    SendMessage(1, nullptr, 0, info, DWORD(n));
                    Log("encoding %s with %ls, %ux%u at %d fps, %d kbit/s", display.c_str(), g_enc.name.c_str(), g_src.ew, g_src.eh, fps, kbps);
                }
            }
        }
        if (stop) break;
        // An encoder that takes frames but gives nothing back within a second does not work here.
        if (!started && firstIn > 0 && NowMs() - firstIn > 1000) {
            Log("encoder %u gave no frames back", index);
            exitCode = kNoEncoder;
            break;
        }
        if (!test && probe < 0) {
            // The display stopped (the sim closed, or nobody wants it shared any more), or changed size.
            const bool gone = !e.active || GetTickCount() - DWORD(g_share->heartbeat) > 3000;
            if (gone) {
                if (!goneSince) goneSince = NowMs();
                if (NowMs() - goneSince > 3000) { Log("display %s is no longer shared", display.c_str()); exitCode = kNotShared; break; }
            } else goneSince = 0;
            if (e.gen != g_src.gen) { Log("display %s changed size; starting again", display.c_str()); exitCode = kResized; break; }
        }
        const long seq = pattern ? long((NowMs() - start) / interval) : e.seq, slot = pattern ? -1 : e.latest;
        // A new picture, when the encoder asks for one. The same picture again when a keyframe is asked for, and a few times
        // when no new one follows (a display that stands still): some decoders show a picture only when the next one comes,
        // and at a constant bitrate the first one after a big change is coarse. A new one never waits for those.
        const double now = NowMs();
        const bool fresh = seq != lastSeq && now - lastNew >= interval * 0.8;
        const bool same = seq == lastSeq && now - lastIn >= interval * 0.8 && (keyWanted || ((again > 0 || !started) && now - lastNew >= (std::max)(interval * 1.5, kAgainMs)));
        if (needs > 0 && (fresh || same) && (pattern || slot >= 0)) {
            idle = false;
            if (pattern) DrawTestPattern(int(seq));
            ID3D11Texture2D* nv12 = Convert(slot);
            IMFMediaBuffer* mb = nullptr;
            IMFSample* smp = nullptr;
            if (nv12 && SUCCEEDED(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), nv12, 0, FALSE, &mb)) && SUCCEEDED(MFCreateSample(&smp))) {
                DWORD len = 0;
                IMF2DBuffer* b2 = nullptr;
                if (SUCCEEDED(mb->QueryInterface(IID_PPV_ARGS(&b2)))) { b2->GetContiguousLength(&len); b2->Release(); }
                mb->SetCurrentLength(len);
                smp->AddBuffer(mb);
                smp->SetSampleTime(sampleTime);
                smp->SetSampleDuration(10'000'000 / fps);
                const bool key = keyWanted.exchange(false);  // (somebody starts to watch)
                if (key) SetCodec(CODECAPI_AVEncVideoForceKeyFrame, 1);
                g_inAt[size_t(sampleTime) % 64] = NowMs();
                HRESULT hr = g_enc.mft->ProcessInput(g_enc.inId, smp, 0);
                if (FAILED(hr)) Log("ProcessInput failed (0x%08lx)", hr);
                else {
                    needs--;
                    if (!firstIn) firstIn = NowMs();
                    sampleTime += 10'000'000 / fps;
                    lastSeq = seq;
                    lastIn = NowMs();
                    if (fresh) { again = !lastNew || lastIn - lastNew < kStillMs ? kAgain : 1; lastNew = lastIn; }
                    else if (again) --again;
                    if (key) again = kAgain;
                }
            }
            SafeRelease(smp);
            SafeRelease(mb);
        }
        if (idle) {
            // The encoder queues its own work on this device; nothing runs until the device is flushed.
            g_ctx->Flush();
            Sleep(1);
        }
        if (NowMs() - lastReport >= 60000 || (g_file && NowMs() - lastReport >= 2000)) {
            const double secs = (NowMs() - lastReport) / 1000;
            Log("%d frames (%.1f fps), %d keyframes, %.0f kbit/s, encoder delay avg %.1f ms, max %.1f ms", g_stats.frames, g_stats.frames / secs, g_stats.keys,
                g_stats.bytes * 8 / secs / 1000, g_stats.frames ? g_stats.latSum / g_stats.frames : 0, g_stats.latMax);
            g_stats = {};
            lastReport = NowMs();
        }
    }
    if (g_file) fclose(g_file);
    // An encoder that never gave frames back can hang when stopped: leave it to the process exit.
    if (started) {
        StopEncoder(index);
        MFShutdown();
    }
    ExitProcess(UINT(exitCode));
}
