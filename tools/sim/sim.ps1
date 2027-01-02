# Starts MSFS 2024, flies a chosen aircraft and touches CockpitCast's windows, for tests by hand or by a
# coding agent on the developer's own PC. Load it in each new shell:   . .\tools\sim\sim.ps1
#
# The sim's menus have no API: these functions click at fixed places. They were made for the English menus
# on a 16:9 main monitor; look at the picture each step saves (Save-Screen) before you trust the next one.
# Places are in a picture 1600 pixels wide. Pictures go to $SimOut.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if (-not ('SimWin' -as [type])) {
  Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public class SimWin {
  public struct R { public int l, t, r, b; }
  public struct P { public int x, y; }
  public delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, IntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool EnumWindows(F p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref P p);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int c, uint f);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  // The first large visible window of a process.
  public static IntPtr Find(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { uint q; GetWindowThreadProcessId(h, out q); R c; if (q == pid && IsWindowVisible(h) && GetClientRect(h, out c) && c.r > 200) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  // Touch injection: what a touch monitor sends.
  [StructLayout(LayoutKind.Sequential)] public struct PointerInfo { public int type; public uint id, frame, flags; public IntPtr src, hwnd; public int x, y, hx, hy, rx, ry, rhx, rhy; public uint time, history; public int input; public uint keys; public ulong perf; public int button; }
  [StructLayout(LayoutKind.Sequential)] public struct Touch { public PointerInfo p; public uint flags, mask; public int l, t, r, b, rl, rt, rr, rb; public uint orientation, pressure; }
  [DllImport("user32.dll", SetLastError = true)] public static extern bool InitializeTouchInjection(uint n, uint mode);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool InjectTouchInput(uint n, Touch[] t);
  public const uint Down = 0x10006, Update = 0x20006, Up = 0x40000;
  public static Touch Finger(uint id, int x, int y, uint f) {
    var t = new Touch(); t.p.type = 2; t.p.id = id; t.p.x = x; t.p.y = y; t.p.flags = f; t.mask = 7;
    t.l = x - 2; t.r = x + 2; t.t = y - 2; t.b = y + 2; t.orientation = 90; t.pressure = 32000; return t;
  }
  public static void Send(params Touch[] t) { if (!InjectTouchInput((uint)t.Length, t)) throw new Exception("touch injection failed: " + Marshal.GetLastWin32Error()); }
}
'@
}
$null = [SimWin]::SetProcessDPIAware()
$null = [SimWin]::InitializeTouchInjection(5, 3)
$SimTools = $PSScriptRoot
$SimOut = Join-Path $env:TEMP 'cockpitcast-sim-test'
$null = New-Item -ItemType Directory -Force $SimOut

# ---------------- the sim ----------------

function Get-SimPages { try { (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:19999/pagelist.json -TimeoutSec 3).Content } catch { '' } }

# The main monitor, 1600 pixels wide.
function Save-Screen($Name) {
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $i = New-Object Drawing.Bitmap $b.Width, $b.Height
  $g = [Drawing.Graphics]::FromImage($i)
  $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
  $o = New-Object Drawing.Bitmap $i, 1600, ([int](1600 * $b.Height / $b.Width))
  $o.Save("$SimOut\$Name.jpg", [Drawing.Imaging.ImageFormat]::Jpeg)
  $g.Dispose(); $i.Dispose(); $o.Dispose()
  "picture: $SimOut\$Name.jpg"
}

# The sim ignores a click unless it is in front, and a button must see the mouse move first.
function Send-SimClick($X, $Y) {
  $w = (Get-Process FlightSimulator2024 -ErrorAction Stop).MainWindowHandle
  $null = [SimWin]::SetForegroundWindow($w); Start-Sleep -Milliseconds 500
  if ([SimWin]::GetForegroundWindow() -ne $w) { throw 'the sim is not in front: nothing clicked' }
  $k = [Windows.Forms.Screen]::PrimaryScreen.Bounds.Width / 1600
  $null = [SimWin]::SetCursorPos([int]($X * $k) - 4, [int]($Y * $k))
  [SimWin]::mouse_event(1, 4, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 400
  [SimWin]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 120
  [SimWin]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
}
function Send-SimKeys($Keys) {
  $w = (Get-Process FlightSimulator2024 -ErrorAction Stop).MainWindowHandle
  $null = [SimWin]::SetForegroundWindow($w); Start-Sleep -Milliseconds 500
  if ([SimWin]::GetForegroundWindow() -ne $w) { throw 'the sim is not in front: no keys sent' }
  [Windows.Forms.SendKeys]::SendWait($Keys)
}

# Are these words in the sim's menu now?
function Test-Menu($Words) { "$(node "$SimTools\page.mjs" eval mainUi 'document.body.innerText')" -match $Words }

# To the main menu; about 3 minutes.
function Start-Sim {
  if (Get-Process FlightSimulator2024 -ErrorAction SilentlyContinue) { throw 'the sim runs already' }
  Start-Process 'steam://rungameid/2537590'
  for ($i = 0; (Get-SimPages) -notmatch 'mainUi'; $i++) { if ($i -ge 60) { throw 'the sim did not start in 5 minutes' }; Start-Sleep 5 }
  Start-Sleep 60
  Send-SimClick 1420 838; Start-Sleep 25  # "Continue"
  Save-Screen 'main-menu'
}

# Closes the sim as its window's X does, and waits until it is gone.
function Stop-Sim {
  $p = Get-Process FlightSimulator2024 -ErrorAction SilentlyContinue
  if (-not $p) { return 'the sim does not run' }
  $null = [SimWin]::PostMessage($p.MainWindowHandle, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
  if ($p.WaitForExit(120000)) { 'the sim is closed' } else { throw 'the sim is still running after 2 minutes' }
}

# From the main menu into the cockpit on a runway. Aircraft: part of its name, as in the sim's search field.
function Start-Flight([Parameter(Mandatory)]$Aircraft, [Parameter(Mandatory)]$Airport) {
  # Free Flight. The menu takes no clicks for a while after the start: look which one is open.
  for ($i = 0; -not (Test-Menu 'Flight Conditions'); $i++) {
    if ($i -ge 5) { throw 'the sim is not in its main menu, or it does not react' }
    Send-SimClick 480 560; Start-Sleep 10
  }
  Send-SimClick 600 172; Start-Sleep 1; Send-SimKeys $Airport; Start-Sleep 4
  Send-SimClick 500 237; Start-Sleep 3                        # the first airport found
  Send-SimClick 200 155; Start-Sleep 8                        # the aircraft page
  Send-SimClick 690 221; Start-Sleep 1; Send-SimKeys ('{END}{BS 25}' + $Aircraft); Start-Sleep 5; Save-Screen 'aircraft'
  Send-SimClick 628 320; Start-Sleep 4                        # the first aircraft found
  # Back to the map (its button does not always take a click; the first Escape may only leave the search field).
  for ($i = 0; -not (Test-Menu 'Flight Conditions'); $i++) { if ($i -ge 6) { throw 'the aircraft page does not close: see the pictures' }; Send-SimKeys '{ESC}'; Start-Sleep 4 }
  Save-Screen 'map'
  Send-SimClick 1400 862                                      # Start
  for ($i = 0; (Get-SimPages) -notmatch 'VCockpit\d'; $i++) { if ($i -ge 40) { throw 'no cockpit after 200 s: see the pictures' }; Start-Sleep 5 }
  # Ready to fly: a large aircraft takes longer to get there.
  for ($i = 0; -not (Test-Menu 'Ready to fly'); $i++) { if ($i -ge 40) { throw 'the flight does not get ready: see the pictures' }; Start-Sleep 5 }
  # The words can go away for a moment while the button appears: the flight has begun when they are gone twice in a row. Sometimes
  # the button takes no click, only the space bar.
  for ($i = $gone = 0; $gone -lt 2 -and $i -lt 10; $i++) { if (Test-Menu 'Ready to fly') { $gone = 0; Send-SimClick 1420 862; Start-Sleep 2; if (Test-Menu 'Ready to fly') { Send-SimKeys ' ' } } else { $gone++ }; Start-Sleep 6 }
  Save-Screen 'cockpit'
}

# Back to the main menu.
function Stop-Flight {
  Send-SimKeys '{ESC}'; Start-Sleep 5
  Send-SimClick 1400 551; Start-Sleep 4                       # Quit to the main menu
  Send-SimClick 800 513; Start-Sleep 35                       # Yes
  Save-Screen 'main-menu'
}

# ---------------- CockpitCast's windows ----------------

function Get-Viewer { [SimWin]::Find((Get-Process cockpitcast-screens -ErrorAction Stop).Id) }  # the local screen

# The display app from this repository, in a window. Its own profile: the user's settings stay as they are.
function Start-App($Display) {
  $p = Start-Process "$SimTools\..\..\client\build\windows\x64\runner\Release\cockpitcast.exe" -ArgumentList '--host', '127.0.0.1', '--displays', $Display, '--windowed', '--profile', 'simtest' -PassThru
  Start-Sleep 12
  $p
}

function Save-Window($Window, $Name) {
  $c = New-Object SimWin+R; $null = [SimWin]::GetClientRect($Window, [ref]$c)
  $p = New-Object SimWin+P; $null = [SimWin]::ClientToScreen($Window, [ref]$p)
  $i = New-Object Drawing.Bitmap ([int]$c.r), ([int]$c.b)
  $g = [Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($p.x, $p.y, 0, 0, $i.Size)
  $i.Save("$SimOut\$Name.png"); $g.Dispose(); $i.Dispose()
  "picture: $SimOut\$Name.png"
}

# Where a place of the picture (0 to 1) is on the desktop, with the window in front.
function Get-Place($Window, $X, $Y, $Width = 1280, $Height = 768) {
  $null = [SimWin]::SetWindowPos($Window, [IntPtr](-1), 0, 0, 0, 0, 0x13)
  $c = New-Object SimWin+R; $null = [SimWin]::GetClientRect($Window, [ref]$c)
  $k = [Math]::Min($c.r / $Width, $c.b / $Height)
  $p = New-Object SimWin+P
  $p.x = [int](($c.r - $Width * $k) / 2 + $X * $Width * $k); $p.y = [int](($c.b - $Height * $k) / 2 + $Y * $Height * $k)
  $null = [SimWin]::ClientToScreen($Window, [ref]$p); Start-Sleep -Milliseconds 200
  if ([SimWin]::GetAncestor([SimWin]::WindowFromPoint($p), 2) -ne $Window) { throw 'another window covers that place' }
  $p
}

function Get-Buttons($Page) { node "$SimTools\page.mjs" buttons $Page }

# Presses a touch controller's button in a CockpitCast window and says which buttons the sim shows then.
# -Finger: a touch monitor's finger, else the mouse. -Hold: how long, in milliseconds.
function Test-Tap($Window, $Page, $Button, [switch]$Finger, $Hold = 80) {
  $q = (node "$SimTools\page.mjs" button $Page $Button) -split ' '
  if ($q.Count -ne 2) { throw "no button '$Button'" }
  $p = Get-Place $Window ([double]$q[0]) ([double]$q[1])
  if ($Finger) {
    [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Down))
    for ($t = 0; $t -lt $Hold; $t += 40) { Start-Sleep -Milliseconds 40; [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Update)) }  # Windows drops a finger that says nothing
    [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Up))
  } else {
    $null = [SimWin]::SetCursorPos($p.x, $p.y); Start-Sleep -Milliseconds 100
    [SimWin]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds $Hold; [SimWin]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
  }
  Start-Sleep 2
  "$Button -> $(Get-Buttons $Page)"
}

# Two fingers together: the menu, and nothing pressed in the cockpit. Close the menu with a tap elsewhere
# (Send-Finger), not with Escape: Escape also pauses the sim.
function Test-TwoFingers($Window, $Page) {
  $before = Get-Buttons $Page; $p = Get-Place $Window 0.5 0.5
  [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Down)); Start-Sleep -Milliseconds 40
  [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Update), [SimWin]::Finger(2, $p.x + 150, $p.y, [SimWin]::Down)); Start-Sleep -Milliseconds 60
  [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Up), [SimWin]::Finger(2, $p.x + 150, $p.y, [SimWin]::Up)); Start-Sleep 1
  Save-Window $Window 'two-fingers'
  "cockpit unchanged: $($before -eq (Get-Buttons $Page))"
}

# Two fingers around a place (0-1), moved $Times as far apart (0.5: together): zooms, and opens no menu.
function Send-Pinch($Window, $X, $Y, [double]$Times) {
  $p = Get-Place $Window $X $Y; $from = if ($Times -gt 1) { 150 } else { 450 }
  $pair = { param($d, $flag) [SimWin]::Send([SimWin]::Finger(1, $p.x - $d / 2, $p.y, $flag), [SimWin]::Finger(2, $p.x + $d / 2, $p.y, $flag)) }
  & $pair $from ([SimWin]::Down)
  foreach ($s in 1..15) { Start-Sleep -Milliseconds 30; & $pair ([int]($from * [Math]::Pow($Times, $s / 15))) ([SimWin]::Update) }
  & $pair ([int]($from * $Times)) ([SimWin]::Up); Start-Sleep 1
}

# The mouse wheel, $Notches away from the person (less than 0: towards).
function Send-Wheel($Window, $X, $Y, [int]$Notches) {
  $p = Get-Place $Window $X $Y; [void][SimWin]::SetCursorPos($p.x, $p.y); Start-Sleep -Milliseconds 200
  foreach ($n in 1..[Math]::Abs($Notches)) { [SimWin]::mouse_event(0x800, 0, 0, 120 * [Math]::Sign($Notches), [IntPtr]::Zero); Start-Sleep -Milliseconds 60 }
  Start-Sleep 1
}

function Send-Finger($Window, $X, $Y) {
  $p = Get-Place $Window $X $Y
  [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Down)); Start-Sleep -Milliseconds 60
  [SimWin]::Send([SimWin]::Finger(1, $p.x, $p.y, [SimWin]::Up)); Start-Sleep 1
}
