// The start file for a PC that shows its screens in the web browser (src/startFile.mjs, public/start-screens.cmd): the
// addresses in it, and what it decides when monitors come and go. The window itself is tested by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { startFile } from '../src/startFile.mjs';

const addresses = (text) => /set "CC_ADDRESSES=(.*)"/.exec(text)[1];

test('the address people used comes first, then the name of the PC', () => {
  assert.equal(addresses(startFile('http://192.168.1.54:8800', 'SIM-PC')), 'http://192.168.1.54:8800 http://sim-pc.local:8800');
  assert.equal(addresses(startFile('http://sim-pc.local:8811', 'SIM-PC')), 'http://sim-pc.local:8811', 'not twice');
});

test('only plain names and addresses get into the script', () => {
  assert.equal(addresses(startFile('http://192.168.1.54:8800', 'PC "& calc')), 'http://192.168.1.54:8800');
  assert.equal(addresses(startFile('http://192.168.1.54:8800', 'Büro')), 'http://192.168.1.54:8800');
  assert.equal(startFile('http://[fe80::1]:8800', 'Büro'), null, 'no address another PC could use');
});

test('a script cmd.exe can read: Windows line ends, plain letters', () => {
  const text = startFile('http://192.168.1.54:8800', 'SIM-PC');
  assert.doesNotMatch(text, /[^\r]\n/);
  assert.doesNotMatch(text, /[^\x00-\x7f]/);
  assert.doesNotMatch(text, /@ADDRESSES@/);
  assert.match(text, /^@echo off\r\n/);
});

// The PowerShell part, without its window.
const windows = { skip: process.platform !== 'win32' && 'needs PowerShell' };
function run(script) {
  const text = startFile('http://192.168.1.54:8800', 'SIM-PC');
  const functions = text.slice(text.indexOf('#POWERSHELL'), text.indexOf('#WINDOW'));
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { input: `& {\n${functions}\n${script}\n}\n\n`, encoding: 'utf8' });
  return out.trim().split(/\r?\n/);
}

test('all of the PowerShell part can be read', windows, () => {
  const text = startFile('http://192.168.1.54:8800', 'SIM-PC').split('#POWERSHELL').at(-1);
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$e = $null; $null = [Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(), [ref]$null, [ref]$e); "$($e.Count) errors $e"'], { input: text, encoding: 'utf8' });
  assert.equal(out.trim(), '0 errors');
});

test('monitors that come, go, move and are not wanted', windows, () => {
  const lines = run(`
    function Monitor($id, $x) { [pscustomobject]@{ Id = $id; X = $x; Y = 0; W = 1920; H = 1080 } }
    function Show($name, $now, $off, $open, $closed) { $c = Get-Change $now $off $open $closed; "$name close=$(($c.Close | Sort-Object) -join ',') open=$($c.Open.Id -join ',')" }
    $a = Monitor 'a' 0; $b = Monitor 'b' 1920; $c = Monitor 'c' 3840
    $ab = @{ a = '0,0,1920,1080'; b = '1920,0,1920,1080' }
    Show 'first' @($a, $b, $c) @() @{} @()
    Show 'same' @($a, $b) @() $ab @()
    Show 'one' @(,$a) @() @{} @()
    Show 'unticked' @($a, $b, $c) @('b') $ab @()
    Show 'gone' @(,$a) @() $ab @()
    Show 'back' @($a, $b) @() @{ a = '0,0,1920,1080' } @()
    Show 'moved' @($a, (Monitor 'b' -1920)) @() $ab @()
    Show 'closed' @($a, $b) @() @{ a = '0,0,1920,1080' } @('b')
    Show 'replaced' @($a, $c) @() $ab @()`);
  assert.deepEqual(lines, [
    'first close= open=a,b,c', 'same close= open=', 'one close= open=a', 'unticked close=b open=c', 'gone close=b open=', 'back close= open=b',
    'moved close=b open=b', 'closed close= open=', 'replaced close=b open=c',
  ]);
});

test('a whole day of screens: what is opened, closed and left alone', windows, () => {
  const lines = run(`
    function Monitor($id, $x) { [pscustomobject]@{ Id = $id; X = $x; Y = 0; W = 1920; H = 1080 } }
    function Ends($id, $code, $ran) { $p = $s.Browsers[$id]; $p.HasExited = $true; $p.ExitCode = $code; $p.ExitTime = $p.StartTime.AddSeconds($ran) }
    function New-Process { [pscustomobject]@{ HasExited = $false; ExitCode = $null; StartTime = Get-Date; ExitTime = $null } }
    function Open-Screen($m) { if ($m.Id -eq $t.broken) { throw 'no browser' }; $t.did += "+$($m.Id)"; $s.Open[$m.Id] = Get-Place $m; $s.Browsers[$m.Id] = New-Process }
    function Close-Screen($id) { $t.did += "-$id"; $s.Open.Remove($id); $s.Browsers.Remove($id) }
    function Find-Browser($id) { $t.again }
    function Find-SimPc { $t.asked++; if ($t.sim) { $s.Base = 'http://pc:8800' } }
    function Look($name, $now) { $t.did = @(); $t.asked = 0; Step-Screens $s $now; "$($name): $(($t.did | Sort-Object) -join ' ')$(if ($t.asked) { ' asked' })$(if ($s.Waiting) { ' waiting' })$(if (-not $s.Running) { ' stopped' })" }
    $t = @{ sim = $false; again = $null; broken = ''; did = @(); asked = 0 }
    $a = Monitor 'a' 0; $b = Monitor 'b' 1920
    $s = @{ Off = @(); Running = $true; Open = @{}; Browsers = @{}; Closed = @(); Later = @{}; Waiting = $false; Base = $null; Errors = @{} }
    Look 'sim PC off' @($a, $b)
    $t.sim = $true
    Look 'sim PC on' @($a, $b)
    Look 'nothing new' @($a, $b)
    Look 'b off' @(,$a)
    $t.sim = $false
    Look 'b on, sim PC off' @($a, $b)
    $t.sim = $true
    Look 'sim PC on again' @($a, $b)
    Look 'both off' @(,(Monitor 'other' -5000))
    $s.Off = @('other')
    Look 'only one nobody wants' @(,(Monitor 'other' -5000))
    Look 'both on' @($a, $b)
    Ends 'a' 0 500
    Look 'a closed' @($a, $b)
    Look 'a stays closed' @($a, $b)
    Ends 'b' 5 500
    Look 'b crashed' @($a, $b)
    Ends 'b' 0 500; $t.again = New-Process
    Look 'b updated itself' @($a, $b)
    "b watched: $([object]::ReferenceEquals($t.again, $s.Browsers['b']))"; $t.again = $null
    Ends 'b' 5 3
    Look 'b cannot start' @($a, $b)
    "error: $($s.Errors['open'])"
    Look 'b waits' @($a, $b)
    $s.Later['b'] = Get-Date
    Look 'b again' @($a, $b)
    "errors: $($s.Errors.Count)"
    Ends 'b' 0 3
    Look 'b closed at once' @($a, $b)
    $s.Running = $true; $s.Closed = @(); $t.broken = 'a'
    Look 'a fails' @($a, $b)
    "error: $($s.Errors['open'])"`);
  assert.deepEqual(lines, [
    'sim PC off:  asked waiting', 'sim PC on: +a +b asked', 'nothing new: ', 'b off: -b', 'b on, sim PC off:  asked waiting', 'sim PC on again: +b asked',
    'both off: +other -a -b asked', 'only one nobody wants: -other', 'both on: +a +b asked', 'a closed: ', 'a stays closed: ', 'b crashed: +b asked',
    'b updated itself: ', 'b watched: True', 'b cannot start: ',
    'error: The browser stopped right after it started (code 5). The next try is 30 seconds later.', 'b waits: ', 'b again: +b asked', 'errors: 0',
    'b closed at once:  stopped', 'a fails: +b asked', 'error: no browser',
  ]);
});

test('which address: the name only when the address is silent twice', windows, () => {
  const lines = run(`
    $two = 'address', 'name'
    "1 $(Get-Base $two @($true, $true) $null)"
    "2 $(Get-Base $two @($false, $true) $null)"
    "3 $(Get-Base $two @($false, $true) @($false, $false))"
    "4 $(Get-Base $two @($false, $true) @($false, $true))"
    "5 $(Get-Base $two @($true, $true) @($false, $true))"
    "6 $(Get-Base @(,'address') @(,$false) @(,$false))"`);
  assert.deepEqual(lines, ['1 address', '2 ', '3 ', '4 name', '5 address', '6']);
});

test('the browser: a folder and a place for each monitor, in real pixels', windows, () => {
  const [chrome, edge] = run(`
    $m = [pscustomobject]@{ Id = 'b'; X = -2560; Y = 12; W = 2560; H = 1440 }
    (Get-Arguments 'C:\\x\\chrome.exe' $m 'C:\\my data\\b' 'http://pc:8800/view?pc') -join ' '
    (Get-Arguments 'C:\\x\\msedge.exe' $m 'C:\\my data\\b' 'http://pc:8800/view?pc') -join ' '`);
  assert.match(chrome, /^--user-data-dir="C:\\my data\\b" .*--force-device-scale-factor=1 --window-position=-2560,12 --window-size=2560,1440 --kiosk http:\/\/pc:8800\/view\?pc$/);
  assert.match(edge, /--window-size=2560,1440 --app=http:\/\/pc:8800\/view\?pc --start-fullscreen$/);
  // Edge signs in with the Windows account by itself otherwise, and copies that person's data to the cockpit PC.
  assert.match(edge, /msImplicitSignin --allow-browser-signin=false --disable-sync /);
});
