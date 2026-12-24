"""Waits for a crash of one of our own programs and prints where it happened (function, file, line).

    python tools/sim/crash-stack.py <process id> <folder with its .pdb>

Start it, then do what makes the program crash. It stops after 60 quiet seconds; the program goes on.
"""
import ctypes as C
import ctypes.wintypes as W
import sys

if len(sys.argv) != 3:
    sys.exit(__doc__)
kernel = C.WinDLL("kernel32", use_last_error=True)
dbghelp = C.WinDLL("dbghelp", use_last_error=True)
pid, pdbs = int(sys.argv[1]), sys.argv[2]

EXCEPTION, EXIT = 1, 5
ACCESS_VIOLATION = 0xC0000005
BREAKPOINTS = (0x80000003, 0x4000001F)  # attaching causes one
CONTINUE, NOT_HANDLED = 0x10002, 0x80010001


class Record(C.Structure):
    _fields_ = [("code", W.DWORD), ("flags", W.DWORD), ("next", C.c_void_p), ("address", C.c_uint64), ("n", W.DWORD), ("info", C.c_uint64 * 15)]


class Event(C.Structure):
    _fields_ = [("code", W.DWORD), ("pid", W.DWORD), ("tid", W.DWORD), ("pad", W.DWORD), ("record", Record), ("first", W.DWORD), ("rest", C.c_byte * 64)]


class Symbol(C.Structure):
    _fields_ = [("size", W.ULONG), ("type", W.ULONG), ("reserved", C.c_uint64 * 2), ("index", W.ULONG), ("length", W.ULONG), ("module", C.c_uint64), ("flags", W.ULONG),
                ("value", C.c_uint64), ("address", C.c_uint64), ("register", W.ULONG), ("scope", W.ULONG), ("tag", W.ULONG), ("nameLength", W.ULONG), ("maxName", W.ULONG), ("name", C.c_char * 500)]


class Line(C.Structure):
    _fields_ = [("size", W.DWORD), ("key", C.c_void_p), ("line", W.DWORD), ("file", C.c_char_p), ("address", C.c_uint64)]


kernel.OpenProcess.restype = kernel.OpenThread.restype = C.c_void_p
dbghelp.SymFunctionTableAccess64.restype = C.c_void_p
dbghelp.SymGetModuleBase64.restype = C.c_uint64
process = C.c_void_p(kernel.OpenProcess(0x1FFFFF, False, pid))
if not process or not kernel.DebugActiveProcess(pid):
    sys.exit(f"cannot attach to process {pid}: error {C.get_last_error()}")
kernel.DebugSetProcessKillOnExit(False)
print("attached", flush=True)


def name_of(address):
    s, offset, text = Symbol(size=88, maxName=499), C.c_uint64(), "?"
    if dbghelp.SymFromAddr(process, C.c_uint64(address), C.byref(offset), C.byref(s)):
        text = f"{s.name.decode()}+{offset.value:#x}"
    line, column = Line(size=C.sizeof(Line)), W.DWORD()
    if dbghelp.SymGetLineFromAddr64(process, C.c_uint64(address), C.byref(column), C.byref(line)):
        text += f"  {line.file.decode()}:{line.line}"
    return text


def print_stack(tid):
    thread = C.c_void_p(kernel.OpenThread(0x1FFFFF, False, tid))
    raw = (C.c_byte * (1232 + 16))()  # CONTEXT for x64, on a 16 byte border
    context = (C.addressof(raw) + 15) & ~15
    C.c_uint32.from_address(context + 0x30).value = 0x10000B
    kernel.GetThreadContext(thread, C.c_void_p(context))
    frame = (C.c_byte * 264)()  # STACKFRAME64: address, frame and stack start from Rip, Rbp and Rsp
    for at, register in ((0, 0xF8), (32, 0xA0), (48, 0x98)):
        C.c_uint64.from_buffer(frame, at).value = C.c_uint64.from_address(context + register).value
        C.c_uint32.from_buffer(frame, at + 12).value = 3
    for _ in range(30):
        if not dbghelp.StackWalk64(0x8664, process, thread, frame, C.c_void_p(context), None, dbghelp.SymFunctionTableAccess64, dbghelp.SymGetModuleBase64, None):
            break
        address = C.c_uint64.from_buffer(frame, 0).value
        if not address:
            break
        print("  ", name_of(address), flush=True)


event, ready = Event(), False
while kernel.WaitForDebugEvent(C.byref(event), 60000):
    status = CONTINUE
    if event.code == EXIT:
        print("the program ended", flush=True)
        break
    if event.code == EXCEPTION:
        r = event.record
        if r.code not in BREAKPOINTS:
            status = NOT_HANDLED
        if r.code == ACCESS_VIOLATION or not event.first:
            if not ready:
                dbghelp.SymSetOptions(0x12)
                dbghelp.SymInitialize(process, pdbs.encode(), True)
                ready = True
            print(f"{r.code:#x} ({'first chance' if event.first else 'not handled'}) at {name_of(r.address)}, address {r.info[1]:#x}", flush=True)
            print_stack(event.tid)
    kernel.ContinueDebugEvent(event.pid, event.tid, status)
