@echo off
rem CockpitCast screens: shows CockpitCast screens in the web browser, in full screen on each monitor of this PC.
rem It can start them when you sign in to Windows. It needs no administrator, and it writes only to its own folder
rem (%LOCALAPPDATA%\CockpitCast screens) and, when you tick "Start when I sign in", one small file in your Startup folder.
rem
rem Your sim PC made this file: its address is below. (In the project: host/public/start-screens.cmd, host/src/startFile.mjs)
set "CC_ADDRESSES=@ADDRESSES@"
set "CC_FILE=%~f0"
set "CC_DO=%~1"
start "" /min "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -WindowStyle Hidden -Command "$t = [IO.File]::ReadAllText($env:CC_FILE); & ([scriptblock]::Create($t.Substring($t.IndexOf('#' + 'POWERSHELL'))))"
exit /b
#POWERSHELL
$ErrorActionPreference = 'Stop'

# What to close and what to open. $now: the monitors there are. $off: the ids people do not want. $open: id -> where its
# window was put. $closed: the ids whose window people closed. A monitor that is gone takes its window with it (Windows
# would put it over the screen of another monitor), and one that moved or changed its size gets a new window.
function Get-Change($now, $off, $open, $closed) {
  $want = @{}
  foreach ($m in $now) { if ($off -notcontains $m.Id) { $want[$m.Id] = Get-Place $m } }
  @{
    Close = @($open.Keys | Where-Object { $open[$_] -ne $want[$_] })
    Open = @($now | Where-Object { $want[$_.Id] -and $open[$_.Id] -ne $want[$_.Id] -and $closed -notcontains $_.Id })
  }
}
function Get-Place($m) { "$($m.X),$($m.Y),$($m.W),$($m.H)" }

# One look at the screens. $s: what the window knows (below); $now: the monitors there are. What it does to the PC is in
# functions of the window: Open-Screen, Close-Screen, Find-Browser and Find-SimPc.
function Step-Screens($s, $now) {
  $closed = $false
  foreach ($id in @($s.Browsers.Keys)) {
    $p = $s.Browsers[$id]
    if (-not $p.HasExited) { continue }
    $next = Find-Browser $id # (a browser that was updated starts itself again)
    if ($next) { $s.Browsers[$id] = $next; continue }
    $s.Open.Remove($id); $s.Browsers.Remove($id)
    if ($p.ExitCode -eq 0) { $s.Closed += $id; $closed = $true } # people closed it; one that crashed gets a new window
    elseif (($p.ExitTime - $p.StartTime).TotalSeconds -lt 30) { $s.Later[$id] = (Get-Date).AddSeconds(30); $s.Code = $p.ExitCode } # (the graphics driver may not be ready at sign-in)
  }
  $ids = @($now | ForEach-Object { $_.Id })
  $s.Closed = @($s.Closed | Where-Object { $ids -contains $_ })
  $later = @($ids | Where-Object { $s.Later[$_] -gt (Get-Date) })
  $s.Again = $later.Count -gt 0
  $change = Get-Change $now $s.Off $s.Open ($s.Closed + $later)
  foreach ($id in $change.Close) { Close-Screen $id }
  $s.Waiting = $change.Open.Count -gt 0
  if ($s.Waiting) {
    # Only when the sim PC answers now: the browser's own page for an address that does not answer would stay for long.
    Find-SimPc
    if (-not $s.Base) { return }
    $s.Errors.Remove('open')
    foreach ($m in $change.Open) { try { Open-Screen $m } catch { $s.Errors['open'] = $_.Exception.Message } }
    $s.Waiting = $false
  } elseif ($closed -and -not $s.Open.Count -and -not $s.Again) { $s.Running = $false } # people closed the last one (a monitor that is off comes back)
  $s.Base = $null; $s.Asked = $null; $s.Last = $null # an answer of now says nothing about later
}

# The sim PC's address to use, from one round of asking ($ok: which addresses answered, in order). The first one is the one
# that worked when this file was made, so another is used only when that one is silent twice (the sim PC may just be
# starting): the browser keeps what people chose per address. $last: the same from the round before.
function Get-Base($addresses, $ok, $last) {
  for ($i = 0; $i -lt $addresses.Count; $i++) { if ($ok[$i] -and ($i -eq 0 -or ($last -and $last[$i]))) { return $addresses[$i] } }
}

# Full screen without anything around the page. Scale 1: then places and sizes are in real pixels, also when the
# monitors have different scaling. A folder for each monitor: it keeps its own screen, and gets a window of its own.
# No sign-in: Edge would sign in with the Windows account by itself, and copy that person's favourites and passwords here.
function Get-Arguments($exe, $m, $folder, $url) {
  $full = if ($exe -like '*msedge.exe') { "--app=$url", '--start-fullscreen' } else { '--kiosk', $url } # (Edge's own kiosk mode forgets everything)
  @("--user-data-dir=`"$folder`"", '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', '--disable-features=Translate,msImplicitSignin',
    '--allow-browser-signin=false', '--disable-sync', '--disable-background-mode', '--force-device-scale-factor=1', "--window-position=$($m.X),$($m.Y)", "--window-size=$($m.W),$($m.H)") + $full
}
#WINDOW
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Net.Http
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class CcMonitor { public string Id; public int X, Y, W, H; public bool Main; }
public static class Cc {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info {
    public int Size; public Rect Area, Work; public int Flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Device {
    public int Size; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Text;
    public int State; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key; }
  delegate bool Each(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, Each each, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref Info info);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevices(string adapter, int index, ref Device device, int flags);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint state);
  /// The monitors from left to right, in real pixels. Their id stays the same while they are on the same connector.
  public static CcMonitor[] Monitors() {
    var list = new List<CcMonitor>();
    var before = SetThreadDpiAwarenessContext(new IntPtr(-4)); // (each monitor's own pixels)
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (monitor, dc, rect, data) => {
      var i = new Info(); i.Size = Marshal.SizeOf(i);
      if (!GetMonitorInfo(monitor, ref i)) return true;
      var d = new Device(); d.Size = Marshal.SizeOf(d);
      var id = i.Name;
      for (var n = 0; EnumDisplayDevices(i.Name, n, ref d, 1); n++) if ((d.State & 1) != 0 && d.Id != "") { id = d.Id.Split('{')[0]; break; } // (the one in use)
      id = id.Trim('\\', '?', '.', '#');
      list.Add(new CcMonitor { Id = id, X = i.Area.L, Y = i.Area.T, W = i.Area.R - i.Area.L, H = i.Area.B - i.Area.T, Main = (i.Flags & 1) != 0 });
      return true;
    }, IntPtr.Zero);
    SetThreadDpiAwarenessContext(before);
    list.Sort((a, b) => a.X != b.X ? a.X.CompareTo(b.X) : a.Y.CompareTo(b.Y));
    return list.ToArray();
  }
}
'@
  $null = [Cc]::SetProcessDPIAware()
  [Windows.Forms.Application]::EnableVisualStyles()

  # Opened again (a new file from the sim PC, or to change something): the copy that runs closes its screens and ends.
  $quit = New-Object Threading.EventWaitHandle $false, 'AutoReset', 'Local\CockpitCast screens: quit'
  $only = New-Object Threading.Mutex $false, 'Local\CockpitCast screens'
  function Wait-Only($ms) { try { $only.WaitOne($ms) } catch [Threading.AbandonedMutexException] { $true } } # (that copy was ended hard: it is ours)
  if (-not (Wait-Only 0)) { $null = $quit.Set(); if (-not (Wait-Only 30000)) { throw 'The copy that runs already did not close. Sign out of Windows and sign in again.' } }
  $null = $quit.Reset()

  $addresses = $env:CC_ADDRESSES -split ' '
  $folder = Join-Path $env:LOCALAPPDATA 'CockpitCast screens'
  $copy = Join-Path $folder 'CockpitCast screens.cmd'
  $offFile = Join-Path $folder 'monitors not used.txt'
  $startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'CockpitCast screens.cmd'
  $first = -not (Test-Path -LiteralPath $copy)
  $null = New-Item -ItemType Directory -Force $folder
  $browser = foreach ($name in 'chrome.exe', 'msedge.exe') { foreach ($root in 'HKCU', 'HKLM') {
    (Get-ItemProperty "${root}:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$name" -ErrorAction SilentlyContinue).'(default)' } }
  $browser = $browser | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
  $http = New-Object Net.Http.HttpClient (New-Object Net.Http.HttpClientHandler -Property @{ UseProxy = $false })
  $http.Timeout = [TimeSpan]::FromSeconds(4)

  $s = @{
    Off = @(if (Test-Path -LiteralPath $offFile) { Get-Content -LiteralPath $offFile })
    Running = $browser -and $env:CC_DO -eq 'start'; Monitors = @(); Seen = ''; Shown = ''
    Open = @{}; Browsers = @{}; Closed = @(); Later = @{} # id -> where its window was put; id -> its process; ids people closed; id -> not before
    Waiting = $false; Base = $null; Asked = $null; Last = $null # for the sim PC: its address, once it answered
    Again = $false; Code = 0                            # a browser stopped right after its start, with this code: a new try comes
    Errors = @{}
  }

  function New-Control($type, $with) { New-Object "Windows.Forms.$type" -Property (@{ AutoSize = $true; Margin = '0,4,0,4' } + $with) }
  $form = New-Control 'Form' @{ Text = 'CockpitCast screens'; AutoSizeMode = 'GrowAndShrink'; FormBorderStyle = 'FixedSingle'; MaximizeBox = $false; StartPosition = 'CenterScreen'; Padding = '16,12,16,12' }
  $form.Font = New-Object Drawing.Font 'Segoe UI', 10
  $page = New-Control 'FlowLayoutPanel' @{ FlowDirection = 'TopDown'; WrapContents = $false; Dock = 'Fill' }
  $list = New-Control 'FlowLayoutPanel' @{ FlowDirection = 'TopDown'; WrapContents = $false }
  $signIn = New-Control 'CheckBox' @{ Text = 'Start when I sign in to Windows'; Checked = $first -or (Test-Path -LiteralPath $startup) }
  $button = New-Control 'Button' @{ Padding = '12,4,12,4' }
  $status = New-Control 'Label' @{ MaximumSize = (New-Object Drawing.Size ([int](30 * $form.Font.Height)), 0) }
  $page.Controls.AddRange(@((New-Control 'Label' @{ Text = 'Show a CockpitCast screen on (from left to right):' }), $list, $signIn, $button, $status))
  $form.Controls.Add($page)

  function Set-SignIn {
    $s.Errors.Remove('sign-in')
    try {
      [IO.File]::WriteAllText($copy, $t) # ($t: this file, from the line that started this)
      if ($signIn.Checked) { [IO.File]::WriteAllText($startup, "@`"%LOCALAPPDATA%\CockpitCast screens\CockpitCast screens.cmd`" start`r`n") }
      elseif (Test-Path -LiteralPath $startup) { Remove-Item -LiteralPath $startup }
    } catch { $s.Errors['sign-in'] = $_.Exception.Message }
  }
  function Show-Monitors {
    $list.Controls.Clear()
    $n = 0
    foreach ($m in $s.Monitors) {
      $n++
      $box = New-Control 'CheckBox' @{ Text = "Monitor $n, $($m.W) x $($m.H)$(if ($m.Main) { ', main' })"; Checked = $s.Off -notcontains $m.Id; Tag = $m.Id }
      $box.add_CheckedChanged({ param($from)
        $id = $from.Tag
        $s.Off = @($s.Off | Where-Object { $_ -ne $id }) + @(if (-not $from.Checked) { $id })
        $s.Closed = @($s.Closed | Where-Object { $_ -ne $id }); $s.Later.Remove($id); $s.Errors.Remove('open')
        Set-Content -LiteralPath $offFile -Value $s.Off
      })
      $list.Controls.Add($box)
    }
  }
  function Close-Screen($id) {
    $p = $s.Browsers[$id]
    $s.Open.Remove($id); $s.Browsers.Remove($id)
    if (-not $p -or $p.HasExited) { return }
    $null = $p.CloseMainWindow()
    if (-not $p.WaitForExit(3000)) { $p.Kill(); $null = $p.WaitForExit(3000) } # (else the next one would be a second window of it)
  }
  function Get-Folder($id) { Join-Path $folder "$([IO.Path]::GetFileNameWithoutExtension($browser))-$($id -replace '[^A-Za-z0-9]+', '-')" }
  function Find-Browser($id) { # the one that runs with the folder of this monitor
    $own = [Management.Automation.WildcardPattern]::Escape((Get-Folder $id))
    $found = Get-CimInstance Win32_Process -Filter "Name='$(Split-Path $browser -Leaf)'" | Where-Object { $_.CommandLine -like "*$own`"*" -and $_.CommandLine -notlike '*--type=*' } | Select-Object -First 1
    if ($found) { $p = Get-Process -Id $found.ProcessId -ErrorAction SilentlyContinue; if ($p) { $null = $p.Handle; $p } }
  }
  function Open-Screen($m) {
    # A browser left over from a copy of this that was ended hard would take the new window over, and not put it in its place.
    $old = Find-Browser $m.Id
    if ($old) { $old.Kill(); $null = $old.WaitForExit(3000) }
    $p = Start-Process $browser (Get-Arguments $browser $m (Get-Folder $m.Id) "$($s.Base)/view?pc") -PassThru
    $null = $p.Handle # (else Windows forgets its exit code)
    $s.Browsers[$m.Id] = $p; $s.Open[$m.Id] = Get-Place $m
  }
  function Find-SimPc {
    if (-not $s.Asked) { $s.Asked = @($addresses | ForEach-Object { $http.GetStringAsync("$_/view") }); return }
    if ($s.Asked | Where-Object { -not $_.IsCompleted }) { return }
    $ok = @($s.Asked | ForEach-Object { $_.Status -eq 'RanToCompletion' -and $_.Result -match 'CockpitCast' })
    $s.Base = Get-Base $addresses $ok $s.Last
    $s.Last = $ok; $s.Asked = $null
  }
  function Set-Running($on) {
    $s.Running = $on; $s.Base = $null; $s.Asked = $null; $s.Last = $null; $s.Closed = @(); $s.Later = @{}; $s.Errors.Remove('open')
    foreach ($id in @($s.Open.Keys)) { Close-Screen $id }
  }
  function Step {
    if ($quit.WaitOne(0)) { return $form.Close() }
    # The same twice: while a monitor comes on, Windows arranges them more than once.
    $now = [Cc]::Monitors()
    $seen = ($now | ForEach-Object { "$($_.Id) $(Get-Place $_) $($_.Main)" }) -join '|'
    $settled = $seen -eq $s.Seen -and $now.Count
    $s.Seen = $seen
    if ($settled -and $s.Shown -ne $seen) { $s.Shown = $seen; $s.Monitors = $now; Show-Monitors }
    if ($s.Running -and $settled) {
      Step-Screens $s $s.Monitors
      if (-not $s.Running) { $form.Activate() }
    }
    # The monitors stay on, also before the sim PC is there: nobody can wake a PC without a keyboard.
    $null = [Cc]::SetThreadExecutionState($(if ($s.Running) { 2147483651 } else { 2147483648 }))
    $button.Text = if ($s.Running) { 'Close the screens' } else { 'Show the screens' }
    $button.Enabled = $s.Running -or ($browser -and @($s.Monitors | Where-Object { $s.Off -notcontains $_.Id }).Count -gt 0)
    $s.Errors.Remove('step')
  }
  function Show-Status {
    $status.Text = if ($s.Errors.Count) { "Something went wrong: $($s.Errors.Values -join ' ')" }
      elseif (-not $browser) { 'This needs Google Chrome or Microsoft Edge. Neither was found on this PC.' }
      elseif (-not $s.Running) { 'Each monitor asks once which screen it shows.' }
      elseif ($s.Again) { "The browser stopped right after it started (code $($s.Code)). The next try is 30 seconds later." }
      elseif ($s.Waiting) { "Waiting for the sim PC ($($addresses[0])). The screens open when CockpitCast runs there." }
      elseif ($s.Closed.Count) { 'A closed screen comes back when you untick its monitor and tick it again.' }
      elseif (-not $s.Open.Count) { 'No screen is open. One opens when its monitor is on and ticked.' }
      else { 'The screens are open. To close one, press Alt+F4 on it, or choose Close this screen in its menu. Close this window to close all of them.' }
  }
  function Step-Safely { try { Step } catch { $s.Errors['step'] = $_.Exception.Message }; Show-Status }

  $button.add_Click({ Set-Running (-not $s.Running); if ($s.Running) { Set-SignIn }; Step-Safely })
  $signIn.add_CheckedChanged({ if ($s.Running -or -not $signIn.Checked) { Set-SignIn; Show-Status } })
  $timer = New-Object Windows.Forms.Timer -Property @{ Interval = 1000 }
  $timer.add_Tick({ Step-Safely })
  $form.add_Shown({ Step-Safely; Step-Safely; $timer.Start() })
  $form.add_FormClosed({ $timer.Stop(); Set-Running $false })
  [Windows.Forms.Application]::Run($form)
  $only.ReleaseMutex()
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  $null = [Windows.Forms.MessageBox]::Show("CockpitCast screens cannot start: $($_.Exception.Message)", 'CockpitCast screens', 'OK', 'Error')
}
