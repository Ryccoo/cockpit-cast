; CockpitCast host installer (Inno Setup 6). Build with installer\build.ps1, which stages the files in
; installer\stage\host first.
;
; Installs per user (no admin rights): %LOCALAPPDATA%\Programs\CockpitCast, or the folder chosen in the wizard
;   cockpitcast.exe   tray icon and launcher: starts the host (bundled Node.js, no console window)
;   node\              Node.js runtime
;   host\              the host (JavaScript) with its packages
;   bin\               capture.dll and the injector
;   hook\              builds the Community hook from the sim's own BaseInstrument.js, on this PC
;   config\            built-in display table
; Learned displays, layouts and logs live in %LOCALAPPDATA%\CockpitCast (kept on uninstall unless chosen).

#ifndef AppVersion
  #define AppVersion "0.6.0-beta.13"
#endif

[Setup]
AppId={{DE835CCC-B853-46D3-AD4A-AEAD8762D9A5}
AppName=CockpitCast
AppVersion={#AppVersion}
AppVerName=CockpitCast {#AppVersion}
AppPublisher=CockpitCast contributors
DefaultDirName={code:InstallDir}
DefaultGroupName=CockpitCast
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=output
OutputBaseFilename=CockpitCast-Host-{#AppVersion}-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; The setup program's own icon: the CockpitCast logo.
SetupIconFile=..\branding\cockpitcast.ico
; No AppMutex: setup and the uninstaller close a running CockpitCast themselves (CloseCockpitCast in
; [Code]); AppMutex only told people to close it, which needs the tray icon's menu or Task Manager.
; InstallDir ([Code]) finds the folder of an earlier install.
UsePreviousAppDir=no
UsePreviousGroup=no
CloseApplications=yes
; Programs only: with the default filter (which includes *.dll) Windows' Restart Manager could offer to close
; the sim for bin\cockpitcast-capture.dll. The sim has only a copy of it loaded (host/src/injector.mjs, stage).
CloseApplicationsFilter=*.exe
UninstallDisplayIcon={app}\cockpitcast.exe
UninstallDisplayName=CockpitCast (host)
#ifexist "..\LICENSE"
LicenseFile=..\LICENSE
#endif

[InstallDelete]
; Up to 0.1.1 the project was called "Cockpit Link": remove that version's program folder and shortcuts
; (this install replaces it; the host moves learned displays and layouts on its first start).
Type: filesandordirs; Name: "{localappdata}\Programs\Cockpit Link"
Type: files; Name: "{userprograms}\Cockpit Link\Cockpit Link.lnk"
Type: files; Name: "{userprograms}\Cockpit Link\Repair Community hook.lnk"
Type: files; Name: "{userprograms}\Cockpit Link\Uninstall Cockpit Link.lnk"
Type: dirifempty; Name: "{userprograms}\Cockpit Link"
Type: files; Name: "{userstartup}\Cockpit Link.lnk"
; Capture DLLs that setup moved aside up to 0.6.0-beta.12.
Type: files; Name: "{app}\bin\*.old"

[Tasks]
; One box for each sim on this PC (the hook goes into the sims chosen here).
Name: hook; Description: "Install the Community hook (close the sim first)"
Name: hook\msfs2024; Description: "MSFS 2024"; Check: Wants2024
Name: hook\msfs2020; Description: "MSFS 2020"; Check: HasSim(True)
Name: startup; Description: "Start CockpitCast when I sign in to Windows"; Flags: unchecked

[Files]
; First the two programs that run: setup that cannot replace them stops before it has changed the rest. The new
; cockpitcast.exe does not start while setup runs; one from before that does, and is closed (CloseStarted).
Source: "stage\host\cockpitcast.exe"; DestDir: "{app}"; BeforeInstall: CloseStarted; Flags: ignoreversion
Source: "stage\host\node\node.exe"; DestDir: "{app}\node"; BeforeInstall: CloseStarted; Flags: ignoreversion
Source: "stage\host\*"; DestDir: "{app}"; Excludes: "\cockpitcast.exe,\node\node.exe"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\CockpitCast"; Filename: "{app}\cockpitcast.exe"; Comment: "Start CockpitCast (tray icon and its window). If it already runs: show its window."
Name: "{group}\Repair Community hook"; Filename: "{app}\node\node.exe"; Parameters: """{app}\hook\setup-hook.mjs"" --pause{code:RepairSim}"; WorkingDir: "{app}"; Comment: "Rebuild and reinstall the hook (after every MSFS update)"
Name: "{group}\Uninstall CockpitCast"; Filename: "{uninstallexe}"
; --background: at sign-in only the tray icon, no window. Not in an update: setup remembers the task, also when it was
; switched off in CockpitCast's Settings since.
Name: "{userstartup}\CockpitCast"; Filename: "{app}\cockpitcast.exe"; Parameters: "--background"; Tasks: startup; Check: not IsUpdate
; Switched on already (by setup or in Settings): it must start this copy, not one in another folder.
Name: "{userstartup}\CockpitCast"; Filename: "{app}\cockpitcast.exe"; Parameters: "--background"; Check: FileExists(ExpandConstant('{userstartup}\CockpitCast.lnk'))

[Run]
; runasoriginaluser: even if setup was started "as administrator", CockpitCast runs as the normal user
; (an elevated CockpitCast can be refused the MS Store sim's Community folder).
Filename: "{app}\cockpitcast.exe"; Description: "Start CockpitCast now"; Flags: postinstall nowait skipifsilent runasoriginaluser
; Updates from CockpitCast itself (/SILENT /UPDATE=1; host/src/updater.mjs): start it again when done.
Filename: "{app}\cockpitcast.exe"; Parameters: "--background"; Flags: nowait runasoriginaluser; Check: IsUpdate; BeforeInstall: LetStart

[UninstallRun]
Filename: "{app}\node\node.exe"; Parameters: """{app}\hook\install-hook.mjs"" --remove"; WorkingDir: "{app}"; Flags: runhidden; RunOnceId: "RemoveHook"
Filename: "{app}\node\node.exe"; Parameters: """{app}\hook\install-hook.mjs"" --sim 2020 --remove"; WorkingDir: "{app}"; Flags: runhidden; RunOnceId: "RemoveHook2020"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\hook\dist"
; The sign-in shortcut, also when CockpitCast's Settings made it (not setup).
Type: files; Name: "{userstartup}\CockpitCast.lnk"

[Code]
const
  WM_CLOSE = $0010;
  // The tray's single-instance mutexes and window classes (the second: the former name, up to 0.1.1).
  TrayMutexes = 'Local\CockpitCastTray,Local\CockpitLinkTray';
  // Exists while setup replaces the files: cockpitcast.exe does not start then (tray/src/tray.cpp).
  SetupMutexName = 'Local\CockpitCastSetup';

var
  SetupMutex: THandle;
  Unfinished: Boolean;  // CockpitCast's own update, and its files are not all in place

function CreateMutexW(Security: LongWord; Owner: BOOL; Name: String): THandle; external 'CreateMutexW@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): BOOL; external 'CloseHandle@kernel32.dll stdcall';

// Where CockpitCast is installed now, so that an update does not put a second copy into the default folder. Not the
// folder of the former name (up to 0.1.1), and not one that is gone or that setup may not write to.
function InstallDir(Param: String): String;
var
  Dir, Test: String;
begin
  Result := ExpandConstant('{localappdata}\Programs\CockpitCast');
  if not RegQueryStringValue(HKCU, ExpandConstant('Software\Microsoft\Windows\CurrentVersion\Uninstall\{#SetupSetting("AppId")}_is1'),
                             'Inno Setup: App Path', Dir) or
     (CompareText(Dir, ExpandConstant('{localappdata}\Programs\Cockpit Link')) = 0) then
    Exit;
  Test := AddBackslash(Dir) + 'setup-test.tmp';
  if SaveStringToFile(Test, '', False) then
  begin
    DeleteFile(Test);
    Result := Dir;
  end;
end;

// Started by CockpitCast's own updater.
function IsUpdate: Boolean;
begin
  Result := ExpandConstant('{param:UPDATE|0}') = '1';
end;

function TrayRunning: Boolean;
begin
  Result := CheckForMutexes(TrayMutexes);
end;

function WaitTrayGone(Seconds: Integer): Boolean;
var
  I: Integer;
begin
  for I := 1 to Seconds * 4 do
  begin
    if not TrayRunning then
      Break;
    Sleep(250);
  end;
  Result := not TrayRunning;
end;

// Ends a running CockpitCast host so its files can be replaced or removed. First the polite way: the
// tray's window gets WM_CLOSE, it stops the host (up to 5 s) and exits. If that does not work, the
// host's processes are ended: cockpitcast.exe next to a host\src\index.mjs (not the display app, which
// has the same name in another folder) and node.exe running host\src\index.mjs. Our own updater has
// already closed the tray (and released the mutex) before it starts setup, so nothing happens then.
function CloseCockpitCast: Boolean;
var
  Wnd: HWND;
  Code: Integer;
begin
  Result := True;
  if not TrayRunning then
    Exit;
  Wnd := FindWindowByClassName('CockpitCastTray');
  if Wnd <> 0 then
    PostMessage(Wnd, WM_CLOSE, 0, 0);
  Wnd := FindWindowByClassName('CockpitLinkTray');
  if Wnd <> 0 then
    PostMessage(Wnd, WM_CLOSE, 0, 0);
  if WaitTrayGone(10) then
    Exit;
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
       '-NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { ' +
       '($_.Name -eq ''node.exe'' -and $_.CommandLine -like ''*host\src\index.mjs*'') -or ' +
       '($_.Name -eq ''cockpitcast.exe'' -and $_.ExecutablePath -and ' +
       '(Test-Path (Join-Path (Split-Path $_.ExecutablePath) ''host\src\index.mjs''))) } | ' +
       'ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"',
       '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := WaitTrayGone(5);
end;

procedure CloseStarted;
begin
  CloseCockpitCast;
end;

function InitializeSetup: Boolean;
begin
  Unfinished := IsUpdate;
  Result := CloseCockpitCast;
  if not Result then
    SuppressibleMsgBox('CockpitCast is running and could not be closed. Right-click its tray icon, choose ' +
                       '"Quit CockpitCast host", then run setup again.', mbError, MB_OK, IDOK);
end;

function InitializeUninstall: Boolean;
begin
  Result := CloseCockpitCast;
  if not Result then
    MsgBox('CockpitCast is running and could not be closed. Right-click its tray icon, choose ' +
           '"Quit CockpitCast host", then uninstall again.', mbError, MB_OK);
end;

// The files are in place (or setup gives up): CockpitCast may start again.
procedure LetStart;
begin
  if SetupMutex <> 0 then
    CloseHandle(SetupMutex);
  SetupMutex := 0;
end;

// From here to the end of the copying CockpitCast cannot start, and one that was started since setup opened is
// closed: its files would be in use, and setup would stop halfway and take away the files it had added.
// (Called again after Back and Next.)
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if SetupMutex = 0 then
    SetupMutex := CreateMutexW(0, False, SetupMutexName);
  if not CloseCockpitCast then
  begin
    Result := 'CockpitCast is running and could not be closed. Right-click its tray icon, choose ' +
              '"Quit CockpitCast host", then run setup again.';
    LetStart;
  end;
end;

// CockpitCast's own update shows no messages (/SUPPRESSMSGBOXES): when it did not finish, this one tells it, and can
// start setup again. That one does show its messages.
procedure DeinitializeSetup;
var
  Code: Integer;
begin
  LetStart;
  if Unfinished and (MsgBox('The update of CockpitCast did not finish. It may not work until it is installed again.' + #13#10#13#10 +
                            'Install it again now?', mbError, MB_YESNO) = IDYES) then
    Exec(ExpandConstant('{srcexe}'), ExpandConstant('/SILENT /NORESTART /CLOSEAPPLICATIONS /UPDATE=1 /LOG="{localappdata}' +
         '\CockpitCast\logs\update-again-') + GetDateTimeString('hhnnss', #0, #0) + '.log"', '', SW_SHOWNORMAL, ewNoWait, Code);
end;

// ---- Community folder page: where the hook goes ----
// One folder per sim on this PC (MSFS 2024, MSFS 2020, or both; MSFS 2024 when none is found yet). Shown
// whenever the hook task is ticked (not in silent updates, which use the remembered folders), each filled
// in with the folder found in the same order as hook\install-hook.mjs: the folder chosen last time, the
// Community folder set in MSFS Addons Linker (MSFS 2024), the sim's packages folder (UserCfg.opt, Steam or
// MS Store), the default locations. Addons Linker keeps add-ons in its own library and links the enabled
// ones into the sim's real Community folder: the hook goes there, never into the library.
var
  CommunityPage: TInputDirWizardPage;
  Idx2024, Idx2020: Integer;            // the page's field for each sim, -1 when it has none
  Kept2024, Kept2020: Boolean;          // the folder was kept although setup could not check it
  SimSeen: array[0..1] of Integer;      // HasSim's answers (MSFS 2024, MSFS 2020): 0 not asked yet, 1 yes, 2 no
  OldNextClick: TNotifyEvent;           // the Next button's own handler (setup's checks, then NextButtonClick)

// Each sim's own places (as in hook\sims.mjs): its MS Store package folder and its Steam settings folder.
function StoreRoot(Is2020: Boolean): String;
begin
  if Is2020 then
    Result := ExpandConstant('{localappdata}\Packages\Microsoft.FlightSimulator_8wekyb3d8bbwe')
  else
    Result := ExpandConstant('{localappdata}\Packages\Microsoft.Limitless_8wekyb3d8bbwe');
end;

function SteamRoot(Is2020: Boolean): String;
begin
  if Is2020 then
    Result := ExpandConstant('{userappdata}\Microsoft Flight Simulator')
  else
    Result := ExpandConstant('{userappdata}\Microsoft Flight Simulator 2024');
end;

function SimName(Is2020: Boolean): String;
begin
  if Is2020 then Result := 'MSFS 2020' else Result := 'MSFS 2024';
end;

// A folder the normal user can open. Setup may run elevated ("as administrator"), and an elevated
// process can be refused a Store app's folder that the user (and Explorer) opens fine, so a folder
// setup cannot see is checked again as the original user.
function FolderOk(P: String): Boolean;
var
  Code: Integer;
begin
  P := RemoveBackslashUnlessRoot(Trim(P));
  Result := (P <> '') and DirExists(P);
  if not Result and (P <> '') then
    Result := ExecAsOriginalUser(ExpandConstant('{cmd}'), '/c if exist "' + AddBackslash(P) + '" (exit 0) else (exit 1)', '',
                                 SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

// Only the sim's MS Store version is installed: its package folder exists and the Steam version's
// UserCfg.opt does not. Steam-style folders (also a remembered one) are then leftovers (as in
// hook\install-hook.mjs).
function StoreOnly(Is2020: Boolean): Boolean;
begin
  Result := FolderOk(StoreRoot(Is2020)) and not FileExists(SteamRoot(Is2020) + '\UserCfg.opt');
end;

function IsSteamPath(const P: String; Is2020: Boolean): Boolean;
begin
  Result := Pos(Lowercase(AddBackslash(SteamRoot(Is2020))), Lowercase(P)) = 1;
end;

// %LOCALAPPDATA%\CockpitCast\hook.json (MSFS 2024) or hook-2020.json: { "community": "C:\\...\\Community" }
function SavedCommunity(Is2020: Boolean): String;
var
  S: AnsiString;
  T, F: String;
  I: Integer;
begin
  Result := '';
  if Is2020 then F := 'hook-2020.json' else F := 'hook.json';
  if not LoadStringFromFile(ExpandConstant('{localappdata}\CockpitCast\') + F, S) then
    Exit;
  T := String(S);
  I := Pos('"community"', T);
  if I = 0 then
    Exit;
  T := Copy(T, I + 11, MaxInt);
  I := Pos('"', T);
  if I = 0 then
    Exit;
  T := Copy(T, I + 1, MaxInt);
  I := Pos('"', T);
  if I = 0 then
    Exit;
  Result := Copy(T, 1, I - 1);
  StringChangeEx(Result, '\\', '\', True);
end;

// A setting in MSFS Addons Linker's .ini files (C:\ProgramData\MSFS Addons Linker*) whose value is an
// existing folder named Community or Community2024 (its key names are not documented).
function AddonsLinkerCommunity: String;
var
  DirRec, IniRec: TFindRec;
  Base, Dir, V, L: String;
  Lines: TArrayOfString;
  I, Eq: Integer;
begin
  Result := '';
  Base := ExpandConstant('{commonappdata}');
  if not FindFirst(Base + '\MSFS Addons Linker*', DirRec) then
    Exit;
  try
    repeat
      if (DirRec.Attributes and FILE_ATTRIBUTE_DIRECTORY) = 0 then
        Continue;
      Dir := Base + '\' + DirRec.Name;
      if FindFirst(Dir + '\*.ini', IniRec) then
      try
        repeat
          if LoadStringsFromFile(Dir + '\' + IniRec.Name, Lines) then
            for I := 0 to GetArrayLength(Lines) - 1 do
            begin
              Eq := Pos('=', Lines[I]);
              if Eq < 2 then
                Continue;
              V := Trim(Copy(Lines[I], Eq + 1, MaxInt));
              StringChangeEx(V, '"', '', True);
              L := Lowercase(RemoveBackslashUnlessRoot(V));
              if ((Copy(L, Length(L) - 9, 10) = '\community') or (Copy(L, Length(L) - 13, 14) = '\community2024')) and DirExists(V) then
              begin
                Result := RemoveBackslashUnlessRoot(V);
                Exit;
              end;
            end;
        until not FindNext(IniRec);
      finally
        FindClose(IniRec);
      end;
    until not FindNext(DirRec);
  finally
    FindClose(DirRec);
  end;
end;

// InstalledPackagesPath "D:\MSFS" in UserCfg.opt -> D:\MSFS\Community
function UserCfgCommunity(const F: String): String;
var
  Lines: TArrayOfString;
  I, Q: Integer;
  L: String;
begin
  Result := '';
  if not LoadStringsFromFile(F, Lines) then
    Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
  begin
    L := Trim(Lines[I]);
    if Pos('InstalledPackagesPath', L) <> 1 then
      Continue;
    Q := Pos('"', L);
    if Q = 0 then
      Exit;
    L := Copy(L, Q + 1, MaxInt);
    Q := Pos('"', L);
    if Q = 0 then
      Exit;
    Result := AddBackslash(Copy(L, 1, Q - 1)) + 'Community';
    Exit;
  end;
end;

function DetectCommunity(Is2020: Boolean): String;
var
  C: array[0..5] of String;
  I: Integer;
  Store: Boolean;
begin
  C[0] := SavedCommunity(Is2020);
  if Is2020 then C[1] := '' else C[1] := AddonsLinkerCommunity; // its settings name MSFS 2024's folder
  C[2] := UserCfgCommunity(StoreRoot(Is2020) + '\LocalCache\UserCfg.opt');
  C[3] := UserCfgCommunity(SteamRoot(Is2020) + '\UserCfg.opt');
  C[4] := StoreRoot(Is2020) + '\LocalCache\Packages\Community';
  C[5] := SteamRoot(Is2020) + '\Packages\Community';
  Store := StoreOnly(Is2020);
  // The saved folder is the user's choice: offered even when setup cannot check it (NextButtonClick asks).
  if (C[0] <> '') and not (Store and IsSteamPath(C[0], Is2020)) then
  begin
    Result := C[0];
    Exit;
  end;
  Result := '';
  for I := 0 to 5 do
    if (C[I] <> '') and not (Store and IsSteamPath(C[I], Is2020)) and FolderOk(C[I]) then
    begin
      Result := C[I];
      Exit;
    end;
end;

// Which sims are on this PC: a sim that has run once has a UserCfg.opt (as in hook\sims.mjs).
// Asked once: an elevated setup that is refused the MS Store sim's folder looks again as the original user.
function HasSim(Is2020: Boolean): Boolean;
var
  F: String;
  I, Code: Integer;
begin
  if Is2020 then I := 1 else I := 0;
  if SimSeen[I] = 0 then
  begin
    F := StoreRoot(Is2020) + '\LocalCache\UserCfg.opt';
    Result := FileExists(F) or FileExists(SteamRoot(Is2020) + '\UserCfg.opt');
    if not Result and IsAdmin then
      Result := ExecAsOriginalUser(ExpandConstant('{cmd}'), '/c if exist "' + F + '" (exit 0) else (exit 1)', '',
                                   SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
    if Result then SimSeen[I] := 1 else SimSeen[I] := 2;
  end;
  Result := SimSeen[I] = 1;
end;

// MSFS 2024 gets a field when it is installed, and also when no sim is found yet (its folder can be typed in).
function Wants2024: Boolean;
begin
  Result := HasSim(False) or not HasSim(True);
end;

// The hook goes into this sim: it has a field on the page, and its box on the tasks page is ticked.
function SimChosen(Is2020: Boolean): Boolean;
begin
  if Is2020 then
    Result := (Idx2020 >= 0) and WizardIsTaskSelected('hook\msfs2020')
  else
    Result := (Idx2024 >= 0) and WizardIsTaskSelected('hook\msfs2024');
end;

// The Repair shortcut's extra argument: the one sim chosen while the other had a box too, '' for every
// sim on this PC (also one installed later).
function RepairSim(Param: String): String;
begin
  Result := '';
  if SimChosen(False) and (Idx2020 >= 0) and not SimChosen(True) then
    Result := ' --sim 2024'
  else if SimChosen(True) and (Idx2024 >= 0) and not SimChosen(False) then
    Result := ' --sim 2020';
end;

// Cleans up field Idx (quotes from "Copy as path", spaces) and fills an emptied one with setup's own
// choice (the saved or detected folder), shown so the user sees what is used. False (stay on the page)
// when there is none. Runs before setup's own check of the fields, which refuses an empty or quoted
// path with a general message only. A sim not chosen has its field hidden and never used, but setup
// still checks it (a missing drive, say): it always gets a folder that passes, setup's temporary one.
function TidyField(Idx: Integer; Is2020: Boolean): Boolean;
var
  V: String;
begin
  Result := True;
  if Idx < 0 then
    Exit;
  if not SimChosen(Is2020) then
  begin
    CommunityPage.Values[Idx] := ExpandConstant('{tmp}');
    Exit;
  end;
  V := CommunityPage.Values[Idx];
  StringChangeEx(V, '"', '', True);
  V := RemoveBackslashUnlessRoot(Trim(V));
  if V = '' then
    V := DetectCommunity(Is2020);
  CommunityPage.Values[Idx] := V;
  if V = '' then
  begin
    MsgBox('Setup cannot find ' + SimName(Is2020) + '''s Community folder. Choose it with Browse ' +
           '(copy the path from Explorer''s address bar).', mbError, MB_OK);
    Result := False;
  end;
end;

// The Next button (a click or Enter): on the Community folder page, the fields are tidied first.
procedure CommunityNextClick(Sender: TObject);
begin
  if WizardForm.CurPageID = CommunityPage.ID then
    if not TidyField(Idx2024, False) or not TidyField(Idx2020, True) then
      Exit;
  OldNextClick(Sender);
end;

procedure InitializeWizard;
var
  Sims: String;
begin
  Idx2024 := -1;
  Idx2020 := -1;
  if Wants2024 and HasSim(True) then
    Sims := 'MSFS 2024 and MSFS 2020 each load add-ons from their own Community folder, and the hook goes into the sims you chose.'
  else if Wants2024 then
    Sims := 'MSFS 2024 loads add-ons from its Community folder, and the hook goes there.'
  else
    Sims := 'MSFS 2020 loads add-ons from its Community folder, and the hook goes there.';
  CommunityPage := CreateInputDirPage(wpSelectTasks, 'MSFS Community folder', 'Where should the CockpitCast hook go?',
    'The hook is a small add-on for the sim. ' + Sims + ' Setup filled in what it found; check it, or choose another folder.' + #13#10#13#10 +
    'Using MSFS Addons Linker, or keeping add-ons on another drive? Choose the Community folder set in its options ' +
    '(where it puts the links), not your add-ons library: MSFS does not read the library.' + #13#10#13#10 +
    'Browse does not show hidden folders such as AppData: paste the path instead (copy it from Explorer''s address bar).',
    False, '');
  if Wants2024 then
  begin
    Idx2024 := CommunityPage.Add('MSFS 2024 Community folder:');
    CommunityPage.Values[Idx2024] := DetectCommunity(False);
  end;
  if HasSim(True) then
  begin
    Idx2020 := CommunityPage.Add('MSFS 2020 Community folder:');
    CommunityPage.Values[Idx2020] := DetectCommunity(True);
  end;
  OldNextClick := WizardForm.NextButton.OnClick;
  WizardForm.NextButton.OnClick := @CommunityNextClick;
end;

// Skipped in silent updates too: setup still checks a page it does not show, and ends (with CockpitCast
// already closed) when a remembered folder is missing. CurStepChanged handles a missing folder instead.
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = CommunityPage.ID) and (WizardSilent or not (SimChosen(False) or SimChosen(True)));
end;

// Shows field Idx only when its sim is chosen; a field shown again gets back the detected folder if it
// held setup's temporary folder (TidyField).
procedure ShowField(Idx: Integer; Is2020: Boolean);
var
  Shown: Boolean;
begin
  if Idx < 0 then
    Exit;
  Shown := SimChosen(Is2020);
  CommunityPage.PromptLabels[Idx].Visible := Shown;
  CommunityPage.Edits[Idx].Visible := Shown;
  CommunityPage.Buttons[Idx].Visible := Shown;
  if Shown and (CompareText(CommunityPage.Values[Idx], ExpandConstant('{tmp}')) = 0) then
    CommunityPage.Values[Idx] := DetectCommunity(Is2020);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = CommunityPage.ID then
  begin
    ShowField(Idx2024, False);
    ShowField(Idx2020, True);
  end;
end;

// Checks field Idx (tidied by TidyField); False to stay on the page.
function CheckField(Idx: Integer; Is2020: Boolean; var Kept: Boolean): Boolean;
var
  V: String;
begin
  Result := True;
  Kept := False;
  if not SimChosen(Is2020) then
    Exit;
  V := RemoveBackslashUnlessRoot(Trim(CommunityPage.Values[Idx]));
  if FolderOk(V) then
    Exit;
  // Keep it anyway: the user may know better (setup can be refused a folder Explorer opens).
  if MsgBox('Setup cannot find or open ' + SimName(Is2020) + '''s Community folder:' + #13#10 + V + #13#10#13#10 +
            'Use it anyway? Setup remembers it, but may not be able to install the hook there; ' +
            'you can then copy the hook in yourself (CockpitCast''s Sim add-on section).' + #13#10#13#10 +
            'No: go back and choose another folder (copy the path from Explorer''s address bar).',
            mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    Kept := True
  else
    Result := False;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID <> CommunityPage.ID then
    Exit;
  // Each sim needs its own build of the hook, under the same name: in one folder, one replaces the other.
  if SimChosen(False) and SimChosen(True) and
     (CompareText(RemoveBackslashUnlessRoot(ExpandFileName(Trim(CommunityPage.Values[Idx2024]))),
                  RemoveBackslashUnlessRoot(ExpandFileName(Trim(CommunityPage.Values[Idx2020])))) = 0) then
  begin
    MsgBox('MSFS 2024 and MSFS 2020 have the same Community folder here. Each sim needs its own: ' +
           'correct one of them, or go back and untick one sim.', mbError, MB_OK);
    Result := False;
    Exit;
  end;
  Result := CheckField(Idx2024, False, Kept2024) and CheckField(Idx2020, True, Kept2020);
end;

// A page field as a command-line value, '' when there is none (or in a silent update, which uses the
// remembered folders). A trailing backslash would escape the closing quote ("E:\" as a drive root), so
// it gets a dot.
function FieldDir(Idx: Integer; Is2020: Boolean): String;
begin
  Result := '';
  if not SimChosen(Is2020) or WizardSilent then
    Exit;
  Result := RemoveBackslashUnlessRoot(Trim(CommunityPage.Values[Idx]));
  if (Result <> '') and (Result[Length(Result)] = '\') then
    Result := Result + '.';
end;

// Remember Dir as the sim's Community folder without installing (install-hook --save-only), as the
// original user.
procedure RememberCommunity(const Dir: String; Is2020: Boolean);
var
  Code: Integer;
  Sim: String;
begin
  if Is2020 then Sim := ' --sim 2020' else Sim := ' --sim 2024';
  ExecAsOriginalUser(ExpandConstant('{app}\node\node.exe'), '"' + ExpandConstant('{app}\hook\install-hook.mjs') + '"' + Sim + ' --community "' + Dir + '" --save-only',
                     ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code);
end;

// Runs hook\setup-hook.mjs with Extra arguments; its exit code (-1 if it could not start).
// As the original user: even when setup runs elevated, the hook is built and copied with the same
// rights as Explorer (an elevated process can be refused the MS Store sim's Community folder).
function SetupHook(const Extra: String): Integer;
begin
  if not ExecAsOriginalUser(ExpandConstant('{app}\node\node.exe'), '"' + ExpandConstant('{app}\hook\setup-hook.mjs') + '"' + Extra,
              ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Result) then
    Result := -1;
end;

// The hook is built from the sim's own BaseInstrument.js, so it is made here, on this PC.
procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  Dir, Dir2020, Args, Rest, FirstSim, FirstArg: String;
  First2024: Boolean;
  Log: AnsiString;
begin
  if CurStep = ssPostInstall then  // (after the [Run] entry of an update)
  begin
    Unfinished := False;
    LetStart;
  end;
  if (CurStep = ssPostInstall) and (SimChosen(False) or SimChosen(True)) then
  begin
    // setup-hook.mjs sets up the chosen sims, MSFS 2024 first, each into the folder from its own field
    // on the page (the hook remembers them for repairs after sim updates).
    First2024 := SimChosen(False);
    Dir := FieldDir(Idx2024, False);
    Dir2020 := FieldDir(Idx2020, True);
    // A folder kept although setup could not check it: remember it first (a failed install saves nothing).
    if Kept2024 and (Dir <> '') then
      RememberCommunity(Dir, False);
    if Kept2020 and (Dir2020 <> '') then
      RememberCommunity(Dir2020, True);
    // FirstArg: --sim when one sim is chosen (without it, setup-hook sets up every sim on this PC).
    // Rest: the second sim's folder.
    FirstArg := '';
    Rest := '';
    if First2024 then
    begin
      FirstSim := 'MSFS 2024';
      if not SimChosen(True) then
        FirstArg := ' --sim 2024'
      else if Dir2020 <> '' then
        Rest := ' --community-2020 "' + Dir2020 + '"';
    end
    else
    begin
      FirstSim := 'MSFS 2020';
      FirstArg := ' --sim 2020';
      Dir := Dir2020;
    end;
    Args := FirstArg;
    if Dir <> '' then
      Args := Args + ' --community "' + Dir + '"';
    Args := Args + Rest;
    WizardForm.StatusLabel.Caption := 'Installing the Community hook into MSFS...';
    Code := SetupHook(Args);
    // 3: the first sim's Community folder was not found (a silent update, and the folder is gone). Ask
    // for it; the hook remembers the answer. Also during CockpitCast's own updates: someone clicked
    // Install update.
    Dir := '';
    // Only the first sim can answer 3, so only its own kept folder (already tried) stops the question.
    while (Code = 3) and not ((First2024 and Kept2024) or (not First2024 and Kept2020)) and
          BrowseForFolder(FirstSim + '''s Community folder was not found. Choose the Community folder the sim ' +
                          'loads add-ons from (for example E:\MSFS\Community). If you use Addons Linker ' +
                          'or moved your add-ons, pick the folder the sim reads them from.', Dir, False) do
    begin
      // A trailing backslash would escape the closing quote ("E:\" as a drive root).
      if (Dir <> '') and (Dir[Length(Dir)] = '\') then
        Dir := Dir + '.';
      // Every chosen sim again, so a second sim that failed is still reported.
      Code := SetupHook(FirstArg + ' --community "' + Dir + '"' + Rest);
    end;
    if Code <> 0 then
    begin
      LoadStringFromFile(ExpandConstant('{localappdata}\CockpitCast\logs\hook-setup.log'), Log);
      MsgBox('The Community hook could not be installed:' + #13#10#13#10 + String(Log) + #13#10 +
             'CockpitCast is installed and remembers your Community folders. Fix the problem above, then run ' +
             '"Repair Community hook" from the Start menu, or copy the hook in yourself (CockpitCast''s Sim add-on section).',
             mbError, MB_OK);
    end;
  end;
end;

// Updates without setup (host/src/updateFolder.mjs) bring files that the uninstaller does not know. They leave
// updated.txt, and only in a folder that has nothing else in it. An update may also be cut short: its folders next to
// ours go in any case.
procedure RemoveUpdated(const App: String);
begin
  DelTree(App + '.update-old', True, True, True);
  DelTree(App + '.update-new', True, True, True);
  if not FileExists(App + '\updated.txt') then
    Exit;
  DelTree(App + '\bin', True, True, True);
  DelTree(App + '\config', True, True, True);
  DelTree(App + '\hook', True, True, True);
  DelTree(App + '\host', True, True, True);
  DelTree(App + '\node', True, True, True);
  DeleteFile(App + '\updated.txt');
  RemoveDir(App);
end;

// Keep or remove the user's data (learned displays, layouts, screens, logs).
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then  // not earlier: [UninstallRun] needs the files
    RemoveUpdated(ExpandConstant('{app}'));
  if (CurUninstallStep = usPostUninstall) and DirExists(ExpandConstant('{localappdata}\CockpitCast')) then
    if MsgBox('Also delete your CockpitCast data (learned displays, layouts, screens and logs)?',
              mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(ExpandConstant('{localappdata}\CockpitCast'), True, True, True);
end;
