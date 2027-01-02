# Instructions for coding agents

Read this before changing anything in CockpitCast. It applies to every coding agent (and to people:
[CONTRIBUTING.md](CONTRIBUTING.md) points here). Start with the [README](README.md) for what the parts are,
[docs/protocol.md](docs/protocol.md) for the links between them, and
[docs/development.md](docs/development.md) for testing without the sim. How a change goes from request to
done is under [How we work](#how-we-work); how to drive the real sim yourself is under
[Testing in the real sim](#testing-in-the-real-sim).

## Rules that are never broken

- **Glass displays come from the sim's DirectX 12 textures** (capture.dll). No pop-out windows and no
  window or screen capture, not even as a fallback. One exception: the sim's tablet (EFB), whose texture
  in the cockpit is too small, may be popped out when the user switches that on (`host/src/efb.mjs`, off by
  default). Its picture still comes from the sim's texture, never from the window.
- **The sim only changes when a person presses a control on a CockpitCast screen.** Layout buttons and components
  send cockpit events (`host/public/cockpit-events.js`: H-events, key events, a control of the aircraft or one of its
  variables set to a number; never code or calculator expressions), and a finger on a display that takes
  the mouse in the cockpit (touch controllers, the EFB) is passed to its page as the mouse (two fingers that
  zoom, or a mouse wheel: as its wheel; one that moves along a list: scrolls it). Events go through the Community hook or SimConnect,
  fingers through the hook, only while Settings › Cockpit controls is on (off by default) and, for a device other than the sim PC, once that device is allowed there
  (`host/src/control.mjs`). Nothing else is sent to MSFS: no other SimConnect
  writes, no changed rendering. What is held down is let go when the screen is gone. capture.dll only copies textures. (The EFB page alone is popped
  out while a screen shows it, when that setting is on.)
- **VERY IMPORTANT: draw an element again only when it changes.** This goes for everything we draw, in every
  program (display app, browser page, editor): bezels, labels, buttons, switches, knobs, radios, gauges, components.
  A bezel or a label is drawn once. A button is drawn when it is pressed and when it is let go, a switch when it
  moves, a knob when it turns, a gauge when its value changes. While nothing changes, nothing is drawn. The one
  exception is the video of a display, which is a picture that always changes. A loop may look 60 times a second
  whether something changed; it may not draw 60 times a second. Slow tablets are normal clients: a bezel of 60 parts
  that was drawn again for every frame left one no time for the video in it. In the browser and the editor draw with
  `CockpitGauges.redraw` and `CockpitComponents.redraw`, never with the `draw…` functions in a loop; in the app
  a `LivePainter` says when it is `stale`. A test for something new that is drawn counts its drawings while nothing
  changes: zero. On a canvas in the browser it counts every command, also one that draws nothing (`setTransform`,
  `save`, a colour): Chrome keeps them all until the canvas is drawn, which once took all memory of a tablet in 18
  minutes. What stays the same under something that moves is kept as a picture (`CockpitGauges.under`).
- **VERY IMPORTANT: speed and little delay come before everything else.** No change may make the way from the sim's
  drawing to the screen longer, or cost the sim, the host or a device more work. No timer or poll of ours decides when
  a picture goes on: the thing that made it does (the sim drew it, the graphics card finished the copy, the frame came
  in). A change on that way is measured before and after, in the real sim: from the drawing to the finished copy
  (about 8 ms in the C172 and the A330), pictures per second, and the time in the sim's own thread (`runFrameMsAvg` in
  `/api/status`, under 0.1 ms).
- **All code is our own; dependencies have open licences** compatible with GPL-3.0 (list new ones in
  `installer/THIRD-PARTY-NOTICES.txt`). Do not copy code, files, names or references from other
  products, add-ons or projects into the repository.
- **Never change security settings on a user's PC** (antivirus, Smart App Control, firewall rules,
  permissions) from code or installers. Explain what the user can do instead.
- **Automatic tests never touch a real sim or a real setup.** A test host runs isolated (`COCKPITCAST_ISOLATED=1`,
  a free port, `LOCALAPPDATA`/`APPDATA`/`ProgramData` pointed at a scratch folder). Never connect a test
  to a running MSFS or to the user's CockpitCast, and never write to the real
  `%LOCALAPPDATA%\CockpitCast`. Checks by hand in the real sim are something else: only on the PC of the
  person who asked for them, and everything is put back afterwards
  ([Testing in the real sim](#testing-in-the-real-sim)).
- **No secrets or personal data** in code, logs, tests, commits or issues (keys, passwords, e-mail
  addresses, user names in paths).

## How we work

1. **Understand.** A question or a bug report gets an explanation of the cause and a proposal, no code yet.
   Change code when the maintainer asks for it.
2. **Change** it on a branch, never on `main`, with tests ([Tests](#tests)) and the documents that belong
   to it ([Keep in sync](#keep-in-sync)).
3. **Test it yourself**, also in the real sim when the change can be seen there. Do not ask the maintainer
   to try something you can try. Test every kind of screen the change reaches: browser, display app and
   local screens behave differently (three separate programs).
4. **Review** larger changes with a fresh reviewer (a separate agent that gets the code and the goal, not
   your conclusions). Check each finding, fix the real ones, run all tests, and test in the sim again:
   fixes bring bugs too (the crash in the local screens' two-finger menu came with a fix, and only the test
   in the sim showed it). Then review once more with another fresh reviewer.
5. **Report** what was tested and how, and say plainly what was not (a real tablet, an aircraft nobody here
   owns).
6. **Commit, push, pull request, merge, release, answers on issues:** each only when the maintainer asks.

## Before you change code

1. Understand the request. If it is a question or a bug report, explain the cause and propose a fix
   first; change code when asked to.
2. Read the module you touch and its neighbours. Follow the existing structure and naming instead of
   adding a parallel way of doing the same thing.
3. Look for existing tests of that behaviour (`host/test/`, `client/test/`).

## Clean code

- **Small and direct.** Solve the problem asked, in the place it belongs. No speculative options,
  layers or abstractions "for later". Delete code that the change makes unused (dead functions, unused
  files, old flags).
- **Names say what things are** in the domain: screen, display, layout, hook, Community folder,
  capture. Use the same word for the same thing everywhere (code, UI, docs, logs).
- **Comments explain why**, not what the next line does: the constraint, the Windows or sim quirk, the
  bug a line prevents. Each file starts with a short comment on what it is for. Keep comments true when
  you change code.
- **Errors are real messages.** Say what failed and what the user can do ("The Community folder
  CockpitCast remembers cannot be found right now: … Is its drive connected?"), never just a code.
  Do not swallow errors silently except where failing is harmless, and then say so in a comment.
- **Log what helps a bug report**: one line per state change (connected, chose folder X, mode glass),
  not per frame. No personal data beyond what the logs already hold (paths, aircraft names).
- **User-facing text is plain English**, short, and the same in the window, tray, installer and README.
- **No unrelated changes** in a change: no reformatting, renames or "while I was here" edits. Keep
  diffs reviewable.

Per language:

| Part | Style |
|---|---|
| Host (`host/`, Node.js, ES modules) | No build step, no TypeScript. Node's standard library first; a new npm dependency needs a good reason. `async`/`await`; never block the event loop with long sync work while streaming. Files with what people saved are read and written with `files.mjs`: another program can have them open, and nothing may be lost then. |
| Window (`host/public/`) | Plain HTML, CSS and JavaScript, no framework or bundler. Escape everything inserted as HTML (`esc`). Pages from other computers are read-only: local-only APIs answer 403 to them. |
| Hook (`hook/`) | Runs inside the sim's instrument pages: small, no dependencies, must never break an instrument. |
| C++ (`capture/`, `injector/`, `tray/`, `screens/`) | C++20, Win32 and D3D directly, RAII for handles. capture.dll runs inside the sim: never block the render thread, never crash on unexpected input, fail closed (stop capturing). |
| Display app (`client/`, Flutter) | `flutter analyze` must be clean. Device-agnostic: no keyboard required, works on Windows, Linux, Android. |

## Tests

Every change that alters behaviour comes with a test, unless it can only be tested in the sim (then
say how you tested it by hand). A bug fix starts with a test that fails without the fix.

| Part | Run | Where |
|---|---|---|
| Host | `cd host && npm test` | `host/test/*.test.mjs` (Node's built-in runner; one test draws with the dev package `@napi-rs/canvas`, so install with plain `npm ci`) |
| Display app | `cd client && flutter analyze && flutter test` | `client/test/` |

- Unit tests use small fakes (see `host/test/screens.test.mjs`) rather than mocking libraries.
- Scripts that touch folders (like `hook/install-hook.mjs`) are tested by running a copy against a
  scratch folder (see `host/test/install-hook.test.mjs`).
- End-to-end host behaviour goes in `host/test/smoke.test.mjs`: a real host, started isolated.
- Tests are fast and independent: scratch folders from `os.tmpdir()`, cleaned up in `t.after`; free
  ports, never 8800; no network access beyond localhost.
- GitHub runs all of them on every push and pull request (`.github/workflows/tests.yml`), and a
  release is only built when they pass.

### Edge cases to test

A test of the normal case alone is not enough. Most bugs that reviews found here were in something that
starts and ends (a press, a drag, a connection, a pop-out, a menu) and was interrupted in between. Before you
write the code, go through this list. Write a test for each line that can happen to your change:

- **Lost:** the connection drops, or the device goes silent, between the start and the end. Nothing may stay
  pressed or open.
- **Replaced:** the same device connects again before its old connection is gone.
- **Withdrawn:** the permission or the setting is switched off in between.
- **Changed:** the display, layout, aircraft or picture size changes in between. Look at the change itself, not
  only at the picture before and after it: record it (the EFB with Tab, popped out and back).
- **Closed:** the page, window or program ends in between, and starts again. Does the other side still have the
  old state?
- **More than one:** a second and a third finger, two devices on one display, one display twice in a layout, two
  sim pages with the same display. Also the first finger that lifts before the second.
- **Late, twice or out of order:** an answer that arrives after the next question, an end without a start, a
  start without an end.
- **Beside it:** the black bars, the edge of the picture, no picture yet.
- **Refused or failed:** the other side says no, or does not answer. Is there a retry, a limit and a message?
- **Threads and messages (C++):** a message number that is already used, data that is freed while a message about
  it still waits.

A test must check what the rules above and `docs/protocol.md` say, not what the code does now. For example, "up"
is also passed on after cockpit controls were switched off, or a button stays pressed.

Code for fingers and the mouse exists three times (`host/public/screen.html`, `client/lib/touch_area.dart`,
`screens/src/screens.cpp`), and so do the rules for two fingers (`host/public/two-fingers.js`,
`client/lib/two_fingers.dart`, `screens/src/two_fingers.h`). They must feel the same
everywhere. Knobs and components are drawn and touched twice (`host/public/touch.js` and `components.js`,
`client/lib/bezel.dart` and `components.dart`; local screens show the web page). A bug in one is probably in the others too: check all three, and test each one that can be tested
automatically.

C++ and anything inside the sim (capture, injection, the hook in a real cockpit) are tested by hand
with the tools in `docs/development.md` (`panel-sim.exe`, `fake-sim.exe`, `fake-capture.mjs`), then in the
real sim.

## Testing in the real sim

An agent on a PC with MSFS 2024 can do all of this alone: start the sim, choose an aircraft, fly, touch the
screens and read in the sim's own pages what happened. The tools are in `tools/sim/`; they are for
development only and are not in the installer.

Only when the person at that PC asked for a test. The tools move the mouse, type and take pictures of the
screen, so nobody can use the PC meanwhile.

### Get ready

1. Quit the installed CockpitCast (tray icon). Its host and yours cannot run together: capture.dll has one
   pipe to the host.
2. Close the sim (`Stop-Sim`) when the hook or capture.dll changed: it loads both only at its start.
3. Build what changed, with the host stopped (it keeps `cockpitcast-screens.exe` open, and the link step
   then fails while the old program stays; check the build's output for errors):

   | Part | Build |
   |---|---|
   | Hook | `node hook/build-hook.mjs`, then `node hook/install-hook.mjs` |
   | capture, screens, injector | `cmake --build <part>/build --config Release` (cmake is in the Visual Studio Build Tools) |
   | Display app | `cd client && flutter build windows --release` |

4. Start the host from the source: `cd host && node src/index.mjs`. It uses the user's real settings and
   port 8800. The log is `%LOCALAPPDATA%\CockpitCast\logs\host.log`.

### Drive the sim (PowerShell)

```powershell
. .\tools\sim\sim.ps1            # in every new shell
Start-Sim                         # to the main menu, about 3 minutes
Start-Flight -Aircraft 'TBM' -Airport 'KSEA'   # into the cockpit, about 2 minutes
Stop-Flight                       # back to the main menu, for another aircraft
Stop-Sim
Save-Screen now                   # a picture of the main monitor
Send-SimClick 800 450             # for anything else; places are in that picture
```

The menus have no API. These functions click at fixed places (English menus, 16:9 monitor) and save a
picture at each step in `%TEMP%\cockpitcast-sim-test`. **Look at the pictures**: a sim update or a message
box moves things, and an aircraft that is not owned leaves the old one selected. If a place is wrong, fix it
in `sim.ps1`.

Once the sim runs, `flight.mjs` needs no mouse (it works while the PC is locked too) and is ready in seconds:

```
node tools/sim/flight.mjs titles tbm                                      # the aircraft of this sim, by name
node tools/sim/flight.mjs fly "Cessna C152" --at 47.45,-122.31 --feet 7500 --knots 90
node tools/sim/flight.mjs event AP_MASTER                                 # the autopilot holds it while you look
node tools/sim/flight.mjs read "NAV CDI:1|number;TURB ENG ITT:1|celsius"  # what the sim says, to compare with ours
```

It starts the flight in the air from a file of its own, made from the last free flight (which it only reads). Not everything
comes on in every aircraft that way: the TBM's avionics and the Vision Jet's engine stay off. `fly` takes the place of the
flight that runs, and `event` changes it: only for a test that was asked for.

### See what the sim did

The sim's displays are HTML pages with an open debugger. `page.mjs` takes the first page whose name contains your
text, and that can be the second unit: write the whole name (`WTB38M_CDU_1`, not `CDU`). Compare the page before and after a press: that
proves the press arrived, a picture on our side does not.

```
node tools/sim/page.mjs list                                  # VCockpit pages are the cockpit's displays
node tools/sim/page.mjs buttons WTG3000_GTC_1                 # what a touch controller shows now
node tools/sim/page.mjs eval WTG3000_GTC_1 "document.title"   # any JavaScript: read only
```

### Test each kind of screen

| Screen | How |
|---|---|
| Browser | `node tools/sim/tablet.mjs wtg3000-gtc-1 WTG3000_GTC_1 tap:Timers tap:Back two close drag:0.5,0.7,0.5,0.3`; `pinch:0.5,0.5,2` and `wheel:0.5,0.5,-3` on the EFB's map. With `--base http://<this PC's LAN address>:8800` it is a device without permission: nothing may change in the sim, and the refusal shows |
| Local screen | `node tools/sim/local-screen.mjs on wtg3000-gtc-1 1` (monitor 1), then in PowerShell `$w = Get-Viewer`, `Test-Tap $w WTG3000_GTC_1 Timers` (mouse), `… -Finger` (touch monitor), `… -Finger -Hold 1500`, `Test-TwoFingers $w WTG3000_GTC_1`, `Send-Pinch $w 0.5 0.5 2`, `Send-Wheel $w 0.5 0.5 -3`. Then **always** `node tools/sim/local-screen.mjs off`: it puts the user's screens back |
| Display app | `$a = Start-App wtg3000-gtc-1; $w = [SimWin]::Find($a.Id)`, the same tests, then `Stop-Process -Id $a.Id` |
| Any, picture only | `node tools/sim/picture.mjs efb-tablet-ui --seconds 8`: sizes and frame rates that arrive; `--as editor` as the layout editor; `--pop-out on`/`off` for the EFB's pop-out (put it back) |

Aircraft that show the different cases:

| Aircraft | Tests |
|---|---|
| Cessna 172 (G1000) | Keys and knobs on layouts; PFD and MFD take no touches; the EFB |
| TBM 930, Vision Jet (G3000) | Touch controllers `wtg3000-gtc-1`, `-2` (`-3`); PFD and MFD take no touches |
| iniBuilds A330 | Displays drawn by WASM code (`WasmInstrument`): the page only holds a canvas, so check the picture, not the buttons |

### Know these before you search for a bug

- The sim takes clicks and keys only while it is in front.
- **What a variable means is measured, not guessed**: which way is above 0, where it stops, and what it says in an aircraft
  without that instrument. Our glideslope needle was upside down up to 0.6.0-beta.3 because nobody looked at it beside
  the cockpit's. A variable the sim does not know is left out of its data, without a gap.
- **`page.mjs` takes the first page that matches.** Use the full name: `WTG3000_GTC_1`, not `GTC`.
- **Tab** (the EFB on the main screen) does not reach the sim from `Send-SimKeys`: it needs a key press with a
  scan code (`keybd_event`).
- **Escape pauses the sim**, also when it was meant for one of our menus. In the pause view the cockpit is not
  drawn, so our screens say "Waiting for …". Press Escape again.
- After a restart of the host in a flight, the sim's pages take up to a minute to connect again. Until the log
  says "page holds …", displays take no touches and buttons do nothing.
- A still display sends one picture and then nothing until it changes. That is right.
- **A control that goes back at once is held by hardware**: a lever or knob on the desk that sends its position all the
  time (flaps, for example). Look at what the sim gets before you search in CockpitCast.
- **The Cessna's ignition key goes to R by itself** the first time it is put to OFF after START. The sim's own key
  event (`MAGNETO1_OFF`) does the same; the second time it stays at OFF.
- A window of ours that was started from a script may be behind the sim: `Save-Window` then takes a picture of the sim.
- Presses from the sim PC itself are always allowed (while cockpit controls are on); test other devices over
  the LAN address.
- A program of ours that ends with 3221225477 (0xC0000005) crashed:
  `python tools/sim/crash-stack.py <process id> screens/build/Release`, then repeat the steps; it prints the
  function and the line.
- `node --test` alone also runs the tools and reaches the live host. Use `npm test`.

### Put everything back

End the flight and close the sim, or leave them as you found them. Run `local-screen.mjs off`. Stop your host.
Put changed settings back (pop-out, permissions). The test hook stays installed until the next install:
say so, and start the installed CockpitCast again when the user wants to fly.

## Keep in sync

- A message between parts changed: update `docs/protocol.md`, both ends, and the smoke test.
- Something users see or set changed: update the README (and the window's Help text if it is a fix).
- A new setting or environment switch: document it in `docs/development.md` or the README.
- The version is in six files that must match: they are named in `docs/development.md`, "Making a release".

## Commits and pull requests

- One topic per commit. The message says what changed and why, in plain sentences.
- Run the tests before committing. Do not commit build output, logs, `node_modules` or local settings.
- `main` is protected: every change goes through a branch and a pull request.
- Do not push, tag or publish a release unless the maintainer asked for it. How a beta or a release is made, step by
  step with the commands: `docs/development.md`, "Making a release". Follow that list; do not work it out again.
- No links to private sessions or chats, and no advertising lines of a coding tool, in commits, pull
  requests, issues or files.
- First-time contributors sign the [CLA](CLA.md) (the CLA check on the pull request says how; `.github/cla.mjs`).
