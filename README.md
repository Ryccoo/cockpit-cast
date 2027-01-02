<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/cockpitcast-wordmark-dark.png">
    <img src="branding/cockpitcast-wordmark-light.png" alt="CockpitCast" width="380">
  </picture>
</h1>

**Put your sim's cockpit displays on real screens.** CockpitCast streams the glass displays of
Microsoft Flight Simulator 2024 and 2020 (for example the G1000 PFD and MFD) to small monitors: monitors on the
sim PC itself, or another device on your network (a mini PC, a tablet or a phone in its web browser, or a Raspberry Pi). For
aircraft with classic round dials it draws the steam gauges itself, from live sim data.

**Guides** (setting up screens, local screens, layouts, per-aircraft screens):
[cockpitcast.ludvigh.dev/guides](https://cockpitcast.ludvigh.dev/guides.html).

- **No pop-out windows.** The displays come straight out of the sim's own rendering, so you do not
  have to pop panels out, move windows around or give up a monitor on the sim PC.
- **Glass or steam, picked by itself.** In a glass cockpit the screens show the displays. In a
  steam-gauge aircraft they show gauge layouts you design in a web editor.
- **One PC is enough.** Monitors on the sim PC show screens with just the host installed: no display
  app, no network, straight from the graphics card.
- **Or just a web browser.** A phone, tablet or any computer on your network can show a screen in its
  browser, with nothing to install: glass displays play as live video (WebRTC).
- **No keyboard on the display box.** A Windows PC can open its screens by itself when it is switched on, in full screen
  on each of its monitors (beta). So can a small Raspberry Pi, with its own app.
- **Build your own controls.** Switches, selectors, levers, lights and gauges for any aircraft, from a kit of
  matching parts, in the browser: a fuel selector for the Cessna, an anti-ice panel for an airliner.
- **Read-only unless you press a control.** Layout buttons (for example the ready-made G1000 PFD and MFD
  bezels) and your own switches move cockpit controls, once you switch that on in Settings. Nothing else is sent
  to the sim.

> **Status: early.** Tested with MSFS 2024 (Steam edition, DirectX 12) in the default
> Cessna 172 G1000 (glass) and Cessna 152 (steam), and with MSFS 2020 (MS Store edition, DirectX 12) in
> the Cessna 172 G1000. Other aircraft's displays are learned when you fly them
> ([Other aircraft](#other-aircraft-and-displays)). Glass displays need **DirectX 12**: DirectX 11 (MSFS
> 2020's default) is not supported, and CockpitCast says so when the sim runs on it. Steam gauges work
> with either.

## Support CockpitCast

CockpitCast is free and open source, made in spare time. If it makes your cockpit better, you can buy
me a coffee on Ko-fi. It helps keep it working after every sim update.

[![Support CockpitCast on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/richardludvigh)

## Screenshots

| Glass: G1000 PFD and MFD from the sim | Steam: gauges drawn from live sim data |
|---|---|
| ![G1000 PFD and MFD in the client app](docs/images/glass-pfd-mfd.jpg) | ![Six-pack layout](docs/images/steam-six-pack.png) |
| **Both in one layout:** the G1000 engine strip next to steam gauges | **Learned by itself:** every A310 display, on first load |
| ![G1000 engine strip next to steam gauges](docs/images/mixed-g1000-engine-strip.png) | ![A310 displays captured](docs/images/a310-displays.jpg) |
| **The CockpitCast window:** what every screen shows, at a glance | **Screens:** per screen and per aircraft, on this PC or a device |
| ![Status](docs/images/window-status.png) | ![Screens](docs/images/window-screens.png) |

**[More screenshots](docs/screenshots.md):** the TBM 930 and 737 MAX, the layout editor and its Insert window, the
former monitor page (now the window's Status and Help).

## How it works

```
 Sim PC (Windows)                                                      Display devices (LAN)
 ┌─────────────────────────────────────────────────────────┐
 │ MSFS 2024                                               │
 │  ├ Community hook ── marks each display, reports layout ─┼─┐
 │  └ capture.dll (injected) ── copies display textures ────┼─┤ named pipe / local WebSocket
 │ SimConnect ── flight state, gauge data ──────────────────┼─┤
 │                                                         │ ▼
 │ Host (Node.js) ── JPEG frames + gauge data + layouts ────┼───────► Client app (Flutter)
 │   web: the CockpitCast window (status, screens, layouts) │ WebSocket  Raspberry Pi; the older
 │                                                         │ + mDNS     app for PCs
 │        ── /view page + WebRTC video ─────────────────────┼───────► Web browser (any device)
 └─────────────────────────────────────────────────────────┘
```

1. **Community hook** (`hook/`). A small Community package that adds a few lines to the sim's
   instrument base script. It tells the host which instruments each cockpit has, and the host learns
   the glass displays among them. On each display it paints two marker pixels in a colour unique to
   that display, and reports to the host where the display sits on the page.
2. **capture.dll** (`capture/`, C++). The host injects it into the sim once a flight is live. It hooks
   DirectX 12, finds the textures that carry the marker pixels, copies them without stalling the GPU,
   encodes them as JPEG on its own threads and sends them to the host over a named pipe. It only copies
   displays that someone is watching. Measured cost on the sim's render thread: about 0.02 ms per frame.
3. **Host** (`host/`, Node.js). Runs on the sim PC and does the following:
   - starts the injection;
   - reads flight data over SimConnect;
   - decides per screen whether to show glass or steam;
   - serves frames, gauge data and layouts to the clients over WebSocket. Devices that can play video
     (Raspberry Pis under flutter-pi, the Android app) get H.264 instead of JPEG frames: `cockpitcast-encoder.exe` (`encoder/`, C++)
     encodes the display on the graphics card's own video encoder, from the same GPU textures the local
     screens use. Without a working hardware encoder they get JPEG frames;
   - serves the same screens to web browsers (`/view`): gauges drawn in the browser, glass displays as
     WebRTC video from the same encoder;
   - advertises itself on the network with mDNS.

   Its window (a web page, shown by the tray in a window of its own) has the status, screens, layouts,
   the sim add-on, help and settings.
4. **Client app** (`client/`, Flutter). It shows glass displays and draws the steam gauges at up to
   60 fps, with interpolation between data samples. It can run several windows, one per monitor.

## Requirements

**Sim PC**
- Windows 10/11 x64, MSFS 2024 or MSFS 2020 running on DirectX 12 (in MSFS 2020: Options > General
  Options > Graphics > DirectX version > DirectX 12, then restart the sim). Tested with MSFS 2024's
  Steam edition and MSFS 2020's MS Store edition.
- [Node.js](https://nodejs.org) 20 or newer.
- To build the C++ parts: Visual Studio 2022 (or its Build Tools) with *Desktop development with C++*,
  which includes CMake.

**Display device**, any of:
- **Any device with a modern web browser**, with nothing to install: a phone, a tablet, or a PC. See
  [Screens in a web browser](#screens-in-a-web-browser). Works on Android, iPhone, iPad, Windows, Mac and Linux. For
  two or more cockpit monitors, an old office mini PC with enough video outputs works well: it can
  [open its screens by itself](#a-pc-that-opens-its-screens-by-itself).
- **Raspberry Pi without a desktop** (Raspberry Pi OS Lite, runs under flutter-pi, with hardware H.264
  video): `CockpitCast-Client-flutterpi-armv7.tar.gz` (32-bit OS) or `-arm64` (64-bit OS). So far tested
  on a Raspberry Pi 2 only; the Pi 5 has no H.264 decoder (issue #27). One pasted command sets it up:
  see [Raspberry Pi without a desktop](#raspberry-pi-without-a-desktop-flutter-pi). On a Pi 4/5 with a desktop, try its web
  browser (not tested), or use the older app (`CockpitCast-Client-linux-arm64.tar.gz`).

## Install (Windows)

Download from [cockpitcast.ludvigh.dev](https://cockpitcast.ludvigh.dev) or the [Releases page](https://github.com/Ryccoo/cockpit-cast/releases/latest).

**Which parts do you need?**

| Your screens are on... | Install |
|---|---|
| **Monitors connected to the sim PC** | Only the **host** on the sim PC. Set each screen's *On this PC* in the CockpitCast window's **Screens** section ([Local screens](#local-screens-displays-on-the-sim-pc-itself)). |
| **Another PC, a tablet or a phone** | Only the **host** on the sim PC. Open the screen's address in the device's web browser ([Screens in a web browser](#screens-in-a-web-browser)). A Windows PC can [open its screens by itself](#a-pc-that-opens-its-screens-by-itself) (beta). |
| **A Raspberry Pi without a desktop** | The **host** on the sim PC, and the **app for the Raspberry Pi** ([one command](#raspberry-pi-without-a-desktop-flutter-pi)). |


- **Sim PC:** `CockpitCast-Host-Setup.exe`. It installs the host for your Windows user (no admin
  rights needed), with its own copy of Node.js, so there is nothing else to install. Close MSFS first:
  setup also builds and installs the Community hook from your sim's own files. Then start
  **CockpitCast** from the Start menu. It runs as a tray icon, with no console window. Ticking
  "Start when I sign in" during setup starts it with Windows.
- **Display PCs:** nothing. The web browser replaces the older display app for Windows and Linux PCs: it shows the same
  screens, with real video instead of single pictures. That app still works, but it gets no new functions, and it ends with
  version 0.6.0 (`CockpitCast-Client-Setup.exe`, `CockpitCast-Client-windows.zip`, `CockpitCast-Client-linux-*.tar.gz`;
  betas after 0.6.0-beta.11 come without it). Until 0.6.0 is released, it is the way for a Windows PC to open
  its screens by itself without a beta version. Your screens and layouts are on the sim PC, so they stay as they are.

After every MSFS update, run **Repair Community hook** from the Start menu (sim closed): the hook
contains a copy of a sim file that updates change. Uninstalling removes the program and the hook, and
asks whether to keep your learned displays and layouts.

Setup puts the hook into the sims you tick on its tasks page (with both installed, a box for MSFS 2024 and
one for MSFS 2020): each gets its own build, made from its own sim files. **Repair Community hook** then
repairs the sims you ticked. Unticking a sim later does not remove a hook that is already there: delete
`zzz-cockpitcast-hook` from that sim's Community folder. Setup shows the **Community
folder** the hook goes into for each sim you ticked, already filled in, so you can check or
change them; later, the **Sim add-on** section (with a sim picker at the top) can change them too. For each
sim it looks for the folder you chose last time, then the one set in **MSFS Addons Linker** (MSFS 2024),
then the sim's own settings and default locations. If you use Addons Linker (add-ons kept in a library
on another drive, linked into the sim's Community folder), choose the Community folder from its
options, not the library: MSFS does not read the library. CockpitCast remembers the folder, so repairs
after sim updates use it too.

The CockpitCast window's **Sim add-on** section shows where the hook is installed, its version, and whether the sim is
running it. Its **Reinstall hook** button rebuilds the hook from your sim's files, the same as **Repair
Community hook** in the Start menu. Use it after every MSFS update. It works only on the sim PC, with
MSFS closed.

### Updates

Installed copies update themselves; there is no need to download a new installer or pull the code.

- **Sim PC.** The host checks GitHub for a new release a minute after it starts and twice a day. When
  there is one, the tray icon shows a notification and its menu has **Install update**. The editor and
  monitor also show a banner. One click downloads the new version, checks it against the release's
  checksums, puts it in the place of the old one and starts CockpitCast again. Your layouts, screens and learned
  displays are kept. The new version is unpacked next to the old one first, and then the two folders change places: if
  that does not work, the old version runs on, and the next try uses the installer. Close MSFS first: CockpitCast does
  not update while it runs.
- **Screens in a web browser** load the new version by themselves (beta). One that you put in full screen with its menu does not,
  because loading would end the full screen: load that page again.
- **The older display app for PCs**, installed with the Setup program on Windows, updates with the sim PC until 0.6.0, its
  last version. The last beta that has it is [0.6.0-beta.11](https://github.com/Ryccoo/cockpit-cast/releases/tag/v0.6.0-beta.11).
  The Linux app and the portable zip only show that a new version exists.
- **A Raspberry Pi** set up with the [one-command setup](#raspberry-pi-without-a-desktop-flutter-pi) updates when you paste
  the command again.
- The only thing sent is a request for the latest release from GitHub's API. To turn the host's check
  off, set `"updates": false` in `host/config.json` (or `COCKPITCAST_UPDATES=0`). Copies built from
  source show that a new release exists but do not install it.
- **Beta versions** (for testers): test versions published before a release. Nobody gets them unless
  they switch them on: *Beta versions* in the CockpitCast window's Settings (on the sim PC). When the
  final release is out, a beta offers it like any other update.

To build from source instead, follow the quick start below.

## Quick start (from source)

### 1. Build the sim-PC parts

From a *Developer Command Prompt for VS 2022* (or any prompt where `cmake` is on the PATH):

```
cmake -S capture -B capture/build -G "Visual Studio 17 2022" -A x64
cmake --build capture/build --config Release

cmake -S injector -B injector/build -G "Visual Studio 17 2022" -A x64
cmake --build injector/build --config Release

cmake -S tray -B tray/build -G "Visual Studio 17 2022" -A x64
cmake --build tray/build --config Release

cmake -S screens -B screens/build -G "Visual Studio 17 2022" -A x64
cmake --build screens/build --config Release

cmake -S encoder -B encoder/build -G "Visual Studio 17 2022" -A x64
cmake --build encoder/build --config Release

cd host
npm install
```

### 2. Install the Community hook (sim closed)

```
node hook/build-hook.mjs      # stock BaseInstrument.js + our hook -> hook/dist/
node hook/install-hook.mjs    # copies it into the Community folder
```

For MSFS 2020, add `--sim 2020` to both: it builds from MSFS 2020's own BaseInstrument.js (found through
its `UserCfg.opt`) into `hook/dist/2020/`, and remembers its Community folder separately
(`hook-2020.json`). `node hook/setup-hook.mjs` does both steps for every sim on the PC.

`build-hook.mjs` looks for the stock file in the default Steam install. For other locations, such as
the MS Store version or a custom drive, pass it:
`--stock "<sim folder>\Packages\asobo-vcockpits-instruments\html_ui\Pages\VCockpit\Instruments\Shared\BaseInstrument.js"`.
`install-hook.mjs` looks for the Community folder in this order:
1. `--community <folder>`, which it remembers in `%LOCALAPPDATA%\CockpitCast\hook.json`;
2. the `MSFS_COMMUNITY` environment variable;
3. the folder remembered from an earlier run;
4. the sim's packages folder from `UserCfg.opt`;
5. the default location.

If none exists, it lists where it looked and exits with code 3.

**Rebuild and reinstall the hook after every sim update**, because it contains a copy of a sim file.
Only one Community package can replace that file, so the installer refuses if another package already
does (`--force` installs anyway). To uninstall: `node hook/install-hook.mjs --remove`.

### 3. Run the host

```
cd host
npm start
```

On first start, allow Node.js through the Windows firewall on **private** networks, or other devices will
not reach it. Open `http://localhost:8800/` for the CockpitCast window.

While the host runs, its icon (the CockpitCast logo with a status dot) sits in the system tray:

- **Click** it to open the CockpitCast window; **right-click** for the current state, *Show local screens*
  and *Quit*, and to show another layout on a screen: point at the screen, then click a layout. Layouts with displays that this
  cockpit does not have are under *More layouts*. (While the sim is closed, the screens in the menu are grey.) It lasts until you choose *Normal*, load another aircraft or close the sim; what you
  chose in the Screens tab stays as it is. Starting CockpitCast from the Start menu opens the window too (at sign-in: tray icon only).
- **Status dot:** grey = host running, blue = sim running, green = glass displays being captured.
  Hover for details.
- Windows 11 puts new tray icons under the **^** arrow at first. To keep it visible, drag it onto the
  taskbar, or turn it on in *Settings > Personalization > Taskbar > Other system tray icons*.
- The menu says what is captured: only what screens show, plus previews while the CockpitCast window
  is open and visible. A hidden or minimised window costs the sim nothing.
- The icon closes when the host stops. It needs `tray/build` (step 1); without it the host runs as
  before, with no icon.

Start the sim and load a flight. About 10 seconds after the flight is live, the host loads capture.dll
into the sim, once per sim session. The window's Status then shows the displays.

### 4. Open a screen

Open the address from the window's **Devices** section in a web browser on the display device, and choose a screen
([Screens in a web browser](#screens-in-a-web-browser)).

Or build the client (see [Client app](#client-app)) and start it on the display device. On the **Settings** page:

1. **Host.** Leave it on *Find automatically*, or type the sim PC's address.
2. **Windows on this device.** Add one window per monitor. For each, pick the monitor, what it shows
   and whether it is full screen. *Screen 1* and *Screen 2* follow the host: the PFD and MFD in a glass
   cockpit, the steam layouts otherwise.
3. **Startup.** Turn on *Start when I sign in* and *Open the windows straight away* for a box without a
   keyboard.
4. Press **Save and start**. Tap the screen with two fingers, or right-click it, to get back to
   Settings.

## Client app

The app for the Raspberry Pi without a desktop, and the older display app for PCs, which the
[web browser](#screens-in-a-web-browser) replaces.

Install the [Flutter SDK](https://docs.flutter.dev/get-started/install) (stable channel; this project uses
3.50) and run `flutter doctor` to see what else your platform needs. Then:

```
cd client
flutter pub get
```

### Windows

- Visual Studio 2022 with *Desktop development with C++*.
- Turn on **Developer Mode** (Settings > System > For developers), which Flutter needs for plugins.

```
flutter build windows
```

Output: `build\windows\x64\runner\Release\` (about 28 MB). Copy the **whole folder** to the display PC and
run `cockpitcast.exe`: the .exe needs the DLLs and the `data` folder next to it. Nothing is installed.

The display PC needs the Microsoft Visual C++ runtime, which most Windows PCs already have. If the app
complains about a missing `MSVCP140.dll` or `VCRUNTIME140.dll`, install the *Microsoft Visual C++
Redistributable (x64)* from Microsoft.

### Raspberry Pi without a desktop (flutter-pi)

The `CockpitCast-Client-flutterpi-*.tar.gz` downloads run on Raspberry Pi OS Lite (no desktop) and play
the displays as H.264 video on the Pi's hardware decoder (Pi 2, 3 and 4; the Pi 5 has none, so it gets
pictures, issue #27). Tested on a Pi 2 with Raspberry Pi OS Lite 32-bit (trixie).

1. Put Raspberry Pi OS Lite on the card with Raspberry Pi Imager (set a user and turn on SSH there).
2. On the Pi (over SSH or with a keyboard), as that user, paste:
   ```
   curl -fsSL https://github.com/Ryccoo/cockpit-cast/releases/latest/download/install-pi.sh | bash -s -- --screen 3
   ```
   `3` is the screen's number in the host's Screens tab. `wget -qO- <same address> | bash -s -- --screen 3`
   works too.

It installs the libraries, downloads the build for the Pi's OS (32 or 64-bit) and checks its checksum,
unpacks it to `~/cockpitcast`, and sets up a service that starts it at power-on (turning off the text
login on the screen, so it doesn't draw over the display). More options:

| Option | |
|---|---|
| `--host <address>` | the sim PC's address, if the Pi doesn't find it by itself |
| `--name <name>` | the name the host lists this Pi under (no spaces) |
| `--version <x.y.z>` | that release instead of the latest |
| `--from <file>` | install a downloaded `.tar.gz` instead (no internet needed for the app itself) |
| `--keep-console` | leave the text login on the screen on (`--hide-console` turns it off again) |
| `--uninstall` | remove the app, its service and `~/cockpitcast` |

Run it again to update; it keeps the options of the last run, so give only the ones to change
(`--host ""` drops one). Typed on the Pi's own keyboard, it sets everything up and asks you to restart
the Pi, since turning off the text login would end that session. It stops with a message if a desktop is
running, a download doesn't match its checksum or the app doesn't keep running. The log: `journalctl -u cockpitcast -f` and
`~/.local/share/cockpitcast/logs`. To read the script first: download it from the same address
([installer/install-pi.sh](installer/install-pi.sh) in the source). Setting it up by hand instead:
[docs/development.md](docs/development.md#display-app-on-flutter-pi).

### Linux (PC or Raspberry Pi)

Build on the device itself. Flutter does not cross-compile Linux desktop apps, so for a Pi, build on the
Pi with a 64-bit OS.

```
sudo apt install clang cmake ninja-build pkg-config libgtk-3-dev liblzma-dev libstdc++-12-dev
flutter build linux
```

Output: `build/linux/x64/release/bundle/` (`arm64` on a Pi). Run `cockpitcast` from that folder.

- Host discovery uses mDNS and shares port 5353 with `avahi-daemon` if it is running.
- For a kiosk box: set the desktop to log in automatically and turn off screen blanking. Then turn on
  *Start when I sign in* in the app, which writes `~/.config/autostart/cockpitcast.desktop`.

### macOS

- Install Xcode and CocoaPods.

```
flutter build macos
```

Output: `build/macos/Build/Products/Release/cockpitcast.app`. The app is not sandboxed, because it
starts extra copies of itself for extra windows and writes a LaunchAgent for start at sign-in. It is not
signed: on first start, right-click it and choose Open.

### Command line (optional)

Everything can be set on the Settings page. Flags override the saved settings for one run (one window),
which is useful for scripts and kiosks:

```
cockpitcast --screen 1                      follow the host's screen 1 (finds the host by itself)
cockpitcast --displays pfd,mfd              show these glass displays side by side
cockpitcast --layout six-pack               show this gauge layout
  --host 192.168.1.50  --port 8800           host address (default: find it on the network)
  --monitor 2  --fullscreen | --windowed     which monitor (number as listed in Settings)
  --split auto|row|column  --fps 30          layout of several displays, glass frame rate limit
  --gauge-fps 60                             steam gauge redraws a second while moving: 60, 30 or 15
  --name "Cockpit left"                      name shown to the host
  --profile left                             keep separate saved settings for this copy
```

## Layouts: steam gauges and glass displays together

Open the CockpitCast window (the tray icon, or `http://<sim PC>:8800/` in a browser on another computer).

![The Layouts section: the six-pack layout](docs/images/window-layouts.png)


- **Layouts.** Place, resize and configure items. **Insert gauge, display or component…** opens a window listing
  everything you can add, with a picture of each:
  - **Steam gauges:** airspeed, attitude, altimeter, turn coordinator, heading, vertical speed, CDI/VOR, HSI,
    ADF, clock, and dials for engine and fuel values (for engine 1 to 4): also torque, propeller RPM in %, Ng and
    ITT for turboprops, and N1 and N2 for jets. They are drawn the same way the client draws them.
    The altimeter has two looks: three needles, or the drum and one needle of jets, with the pressure in MB and IN HG.
    A CDI and an HSI show NAV 1, NAV 2, the GPS (flight plan or Direct-To), or what the CDI in the cockpit shows.
    A dial, the airspeed, the altimeter and the vertical speed can have **other settings in each aircraft**: click the gauge
    and press **+ Add settings for the …**. The range, the colour arcs and even the value then follow the aircraft: one dial can
    show RPM in a Cessna and torque in a turboprop.
    **Demo** animates them with a built-in flight; **Live** uses sim data.
  - **Glass displays:** every display seen on this computer, grouped by aircraft (a display used by
    several aircraft shows under each). While the sim runs, the loaded aircraft's displays come first. Each
    display shows a picture that the host saved, so you can build layouts for other aircraft, or with
    the sim closed. **Refresh pictures** takes new ones in the loaded aircraft. A search field finds
    aircraft, displays and gauges.

  - **Buttons and knobs:** a button or knob presses a cockpit control, like a click on it in the
    cockpit: pick its events from the list (G1000 NXi keys and knobs, autopilot) or type one, and
    **Test** presses it in the sim. On a screen, tap a knob to select it (its ring turns green); then
    drag up or down (or left and right) anywhere but on a key or another knob to turn it (on a touchscreen
    display too: until the knob is deselected only taps go to the cockpit), so a knob at the screen's edge
    has room. Tap it again to switch a dual knob's rings, and hold it to push. Settings › Knobs (in the
    display app, and in CockpitCast for screens on the sim PC) sets how long a knob stays selected and
    whether dragging anywhere turns it. Two layouts are ready-made: **G1000 PFD bezel (autopilot)**, as in
    the Cessna 172, and the basic **G1000 MFD bezel**. Their NOSE UP / NOSE DN keys work like the real
    ones: they change the vertical speed in VS mode, the speed in FLC mode and the pitch otherwise.

  - **Text and plates:** your own words in any size and colour, and plates, frames and screen recesses that give a
    layout the look of a real unit.

  - **Display frames:** a glass display with the keys and knobs of its unit around it, in one piece: G1000, GNS, GTN,
    G3X, G3000, the radios of older panels, Airbus MCDU, Boeing and CJ4 CDU ([list](docs/components.md#display-frames)).

  - **Components:** switches, selectors, levers, lights, numbers and gauges that you can change, or build
    yourself in the **Components** section ([below](#components-your-own-switches-levers-and-gauges)).

  A glass item can show a whole display or just part of it: drag on the picture in its properties to
  pick the part, for example the ADF frequency from a radio display next to your steam gauges.

  **Arranging them** works as in a drawing program:
  - Draw a box around several items to move, resize or line them up together. **Group** keeps them together; a
    double-click reaches one item of a group. In the Insert window, tick several to insert them in one go, as a block.
  - **Columns**, **Rows** and **Grid** divide the layout between the selected items: two displays side by side, or three
    thirds, without any sums. While you drag, items snap to the middle of the layout (or to thirds or quarters:
    **Guides**), to the middle of each part, and to the edges of other items.
  - **Copy and paste** also works from one layout to another: the items keep their place. **Undo** (Ctrl+Z) takes back
    any change. A star marks a layout that is not saved yet: its changes stay with it while you work on another one, until
    you save them or close the window.
  - The list at the left shows what is in front of what. Drag layouts in their list to put them in your own order.

  **Pressing cockpit controls is off until you switch it on:** Settings › Cockpit controls. Screens on
  the sim PC can then press at once; a display app or web browser on another device also needs **Allow
  control** in **Devices**, once per device, or **Allow all devices** in Settings (off by default: every
  device may press, also new ones, except those stopped one by one in Devices; a browser whose data is
  cleared comes back as a new device, so use it only on a home network you trust). Devices lists the connected display apps and web browsers, with Identify and Pause. Until then its
  buttons are greyed out and say why when pressed.
- **Screens tab.** A table with one row per physical screen (1 to 16): add, remove and name them.
  Each row also says what the screen shows right now and which display app shows it. A client window
  set to *Screen N* follows these choices.
  - **All aircraft:** the normal rules. Under *Glass cockpits*, choose a glass display, a layout, or *Automatic* (the
    cockpit's own displays, PFD first). A layout shows there in every cockpit that has one of its displays; the others
    show their own displays. Under *Other aircraft*, choose the layout for aircraft with round gauges.
  - **One column per aircraft** with its own choices: give any screen a layout or glass display for
    that aircraft, for example a layout made just for the TBM 930 on screen 2. Whenever that aircraft
    is loaded, those screens show it straight away; cells left on *Same as all aircraft* keep the
    normal rules. The loaded aircraft always has a column; *Set up another aircraft* adds any aircraft
    you have flown. Aircraft show their names from the sim (once they have been loaded).
- **Status** shows what every screen shows right now (live glass displays, layouts), from the saved
  settings for the loaded aircraft; *Preview* in Screens goes there. Without a flight, *Demo* shows the layouts
  for other aircraft as an example.

Airspeed arcs come from the sim (stall speeds, Vne). The sim has no values for Vfe and Vno: these come from
aircraft profiles in `host/defaults/aircraft.json` and are estimated when an aircraft is not listed. The arcs of other dials
are those you give them, for all aircraft or for one.

## Components: your own switches, levers and gauges

![Components from the kit: switches, selectors, levers, lights and gauges](docs/images/components.png)

The **Components** section of the CockpitCast window has switches, selectors with as many positions as you need, an
ignition key, a gear lever with lights, flaps, a parking brake, levers, lights, numbers and gauges to begin with, and a
builder to put them on panels of your own, for any aircraft:

- **Click them together:** make a new panel, click the switches, levers and gauges you need, and drag them into place.
- **Find a switch by moving it:** CockpitCast asks which control each one works. Move it in the cockpit and click it in
  the list; a selector learns all its positions this way.
- **Try it** with the mouse in the builder, then **put it on a layout** with one click.
- **One look:** everything is from one kit, so what you build looks like it belongs together. For a special case, take a
  control apart, draw shapes, or use your own pictures.
- **Any value of the sim:** sim variables, the aircraft's own controls and variables, and small formulas of them.
- **Lights:** an indicator light tells the state of anything, and does nothing when you touch it.
- **Pages:** a button shows another layout on the same screen, so one small screen has room for many panels.
- **One layout for all your aircraft:** a switch can have another control in each aircraft.
- **Export and import** components and layouts as a file.

They work in the browser, in the display app and on local screens. Touching them needs *Cockpit controls*, as above
(not for lights and page buttons).
How to build one, step by step with pictures: [cockpitcast.ludvigh.dev/components.html](https://cockpitcast.ludvigh.dev/components.html).
Everything in detail: [docs/components.md](docs/components.md).

## Local screens (displays on the sim PC itself)

Monitors connected to the sim PC can show screens **with only the host installed**, no display app: in
the CockpitCast window's **Screens** section, set a screen's **On this PC** to a monitor and its **Area**
to the whole monitor or a half (left, right, top, bottom).

![The Screens section: screen 1 on monitor 2, screen 2 for a tablet, each with its address for a web browser](docs/images/window-screens.png)
 Each screen is a borderless window, so for example the PFD on the left half and
the MFD on the right half of one small monitor. The host's viewer (`cockpitcast-screens.exe`) draws
glass displays straight from the sim's graphics memory: capture.dll copies each display into shared GPU
textures, with no JPEG, no network and no second app on the graphics card's busy path.

- **Show local screens** in the tray menu, or **Local screens: on/off** in the Screens tab, turns them
  all on or off at once, keeping their monitors and areas.
- An empty screen shows its name and why (waiting for MSFS, waiting for the display).
- Screens showing a **steam-gauge layout** show it too, with live sim data: the viewer shows the host's
  `/screen` page in a built-in browser view (Microsoft Edge WebView2, part of Windows 11). Glass parts of
  a layout come as pictures, as in the editor; whole glass screens keep the direct GPU path. A screen
  switches between the two by itself (glass aircraft, steam aircraft).
- **Right-click** a local screen, or tap it with **two fingers**: *Turn local screens off* or
  *Open CockpitCast*. In the Screens tab,
  *Local screens: always on top* (covers the taskbar, not in Alt+Tab) or *normal windows*.
- The monitors must be on the same graphics card as the sim. Tip: turn off "Show my taskbar on all
  displays" (Windows Settings > Personalization > Taskbar) so the taskbar does not cover a cockpit
  monitor.

## Screens in a web browser

Any device with a modern web browser on the same network (a phone, a tablet, a laptop) can show a screen,
with nothing to install. In the CockpitCast window, **Screens** shows each screen's address under it,
with a **Copy** button, for example `http://192.168.1.54:8800/view?screen=1`. Open it on the device.
Works on Android, iPhone, iPad, Windows, Mac and Linux.

- `/view` without a screen (the address in **Devices**) asks which screen the device shows, and remembers it. Tap the screen
  with **two fingers** (or right-click it) for *Full screen* and *Choose another screen*. On an iPhone or iPad, *Add to
  Home Screen* opens it full screen.
- Steam gauges, buttons and knobs are drawn by the browser from the sim data, like in the display app.
  Glass displays (and glass parts of layouts) play as **WebRTC video** (H.264) from the sim PC's hardware
  encoder, at up to 30 fps; without one, as JPEG pictures.
- The browser is listed in **Devices** like a display app (Identify, Pause, Allow control).
- A browser tab in the background, or a paused device, gets no video, so nothing is encoded for it.
- Keep the screen on in the device's own settings. Chrome on Android does not need that: there it stays on by
  itself while the sim runs (beta). (On a Windows PC the start file below does it.)
- The sim PC's firewall must let Node.js in on private networks, the same as for the display app (the
  video uses UDP, which that permission covers). Nothing is sent outside your network: the host offers
  only its local addresses and asks no outside server.

### A PC that opens its screens by itself

A mini PC next to your cockpit monitors can open a screen in full screen **on each of its monitors**, also when it is
switched on. Nothing is installed: a small start file uses the browser that is there, Google Chrome or else Microsoft Edge.

**Windows:**

1. On that PC, open the address from **Devices** in the browser, for example `http://192.168.1.54:8800/view`. If a screen shows already, right-click it and choose
   *Choose another screen*.
2. Choose **Start with this PC…** and **Download the file**. Chrome blocks files from a plain `http` address at first:
   choose **Keep**.
3. Open the file `CockpitCast screens.cmd`. Windows asks because the file has no signature: choose **Run**. If it says
   *Windows protected your PC*, **Run anyway** is under **More info**. A PC where *Smart App Control* is on does not run
   such a file; there, open the screen's address in the browser by hand.
4. Tick the monitors, leave **Start when I sign in to Windows** ticked, and press **Show the screens**.
5. Each monitor asks once which screen it shows. CockpitCast remembers it for each monitor.

- The sim PC may be off or start later: the screens open when CockpitCast runs there, and come back after a restart of it.
- The PC and its monitors stay on as long as this runs, also while it waits for the sim PC. A monitor that is switched off or unplugged gets its screen back when it returns.
- To close one screen, press **Alt+F4**, or right-click it (two fingers on a touchscreen) and choose *Close this screen*.
  Open the file again to change something; close its window to close all screens.
- To remove it: untick **Start when I sign in to Windows**, close the window and delete the folder
  `%LOCALAPPDATA%\CockpitCast screens`.
- Let Windows sign in by itself if the PC has no keyboard. Buttons and knobs need **Allow control** in **Devices**, once for
  each monitor.
- Give the sim PC a fixed address in your router. If its address changes, close the screens and show them again: each monitor
  then asks once more for its screen, and needs **Allow control** again. For another sim PC, download the file again.

**Linux:** there is no start file, but the browser can do most of it. Add this command to the programs that start with your
desktop, once for each monitor, with another folder and another screen each time. `--window-position` is the monitor's top
left corner (`xrandr` lists them); with Wayland a program cannot choose its monitor. Turn off screen blanking in the
desktop's settings. If the sim PC starts later, Chrome tries again by itself, but that can take some minutes. The program
can also be called `chromium`.

```sh
google-chrome --user-data-dir="$HOME/.cockpitcast/monitor1" --no-first-run --hide-crash-restore-bubble \
  --force-device-scale-factor=1 --window-position=0,0 --kiosk "http://192.168.1.54:8800/view?screen=1"
```

### Touchscreens

Displays that take the mouse in the cockpit take a finger on your screens too: the touch controllers of the
G3000 and G5000, an aircraft's own tablet, displays with a cursor and menus. It works in a web browser, in
the display app and, with the mouse or a touch monitor, on local screens. The sim says which displays these
are, so there is nothing to set up for an aircraft. A display you cannot click in the cockpit does not react
here either: use its knobs and keys.

It needs the same permission as cockpit controls (Settings › Cockpit controls, and *Allow control* for the
device). One finger taps, holds and drags in the cockpit, and scrolls the lists of the sim's tablet. Two
fingers that move zoom, where the sim zooms with the mouse wheel. A short tap with two fingers opens the
CockpitCast menu, as on every screen. Some aircraft let every display take the mouse, also those that do
nothing with it.

### The sim's tablet (EFB)

The sim's own tablet (map, flight plan, checklists, weight and balance) is a display too: choose *EFB
Tablet UI* for a screen, and open that screen on a real tablet.

- **Touch:** a finger on the picture works like the mouse on the tablet in the sim (see Touchscreens above).
  Move two fingers apart or together to zoom the map or a chart. With a mouse, the wheel zooms them and scrolls lists. Typing text does not work yet.
- **Without a window (the default):** you see the picture of the tablet in the cockpit, scaled up. The sim draws
  it small (468x696 in the Cessna 172), so small text is not sharp. It moves at up to 30 pictures a second.
- **Settings › Pop out the EFB automatically** (off by default) is much sharper: 1536x2048, up
  to about 25 pictures a second. While a screen or device shows the EFB in a flight, the sim opens it in its own
  window, which CockpitCast minimizes, and closes when no screen shows it any more.
- **An app on the popped-out EFB is too small to read?** Some apps from other makers keep their letters at one
  size, however large the window is. Choose **Settings › Size of apps on the popped-out EFB**: *Medium* (1104x1472)
  or *Large* (768x1024). The sim's own pages keep their size, but the whole picture is less sharp.
- Pop it out by hand and CockpitCast uses that picture, at the size you give the window.

## Other aircraft and displays

CockpitCast learns glass displays by itself. Whenever you load an aircraft, the hook tells the host which
instruments the sim draws, and every instrument becomes a display (PFDs and MFDs, but also radios, hour meters and the like). The host
remembers them on your computer (`%LOCALAPPDATA%\CockpitCast\displays.json`), so the list grows as you
fly more aircraft. Nothing needs rebuilding, and nobody has to collect aircraft data in advance.

- **Primary displays.** PFDs, MFDs, EICAS and the like are guessed from their names. They make a cockpit
  count as a glass cockpit, and they fill the screens in order (PFD first, then MFD) when a screen's own
  choice is not in the cockpit. So a G3X or G3000 aircraft works on screens set up for the G1000.
- **Other displays**, such as GPS units and radios, appear only on a screen they are assigned to. For
  example, put a GPS on screen 3, and it shows in every aircraft that has it, glass or steam.
- **Screens, under "Glass displays in this cockpit".** Lists everything the loaded aircraft draws.
  Here you can add a smaller instrument by hand, mark a display as primary or not, or forget one.
- **The editor and the client Settings page** list all known displays, so you can pick any of them for a
  screen or window.
- **Two of the same instrument.** Some cockpits draw the same instrument twice, on two cockpit panels: the
  A330 has two MCDUs, PFDs, NDs, EWDs and ATC panels. A few seconds after the cockpit loads, these become
  one display each, numbered from the captain's side ("Fmgs 1" is the captain's MCDU, "Fmgs 2" the first
  officer's). A screen already set to the instrument keeps copy 1. Which panel holds which copy is kept
  per aircraft.

`config/displays.json` holds the built-in displays (the default G1000 PFD and MFD). Each display gets its
own pair of marker colours, which is how capture.dll tells their textures apart. capture.dll handles up to
16 displays at a time; the host sends it only those in the loaded cockpit or being watched. When the host
takes pictures of more than that for the editor's Insert window (the A330 has 20), the displays take turns;
screens and devices always keep theirs.

Only instruments the sim draws as their own HTML/JS gauge texture can be captured. Steam gauges are 3D
model parts; CockpitCast draws those itself.

## Host settings

The host runs with defaults. To change them, create `host/config.json`; `host/src/config.mjs` lists all
keys. For example:

```json
{ "port": 8800, "jpegQuality": 85, "maxCaptureFps": 30, "injectDelaySec": 10, "autoInject": true }
```

| Page or API | What |
|---|---|
| `http://localhost:8800/` | The CockpitCast window (also from the tray icon): **Status** (sim, hook, capture, connected devices, what each screen shows), **Screens**, **Devices** (the connected display apps and web browsers with Identify, Pause and Allow control; the cockpit controls switches), **Layouts**, **Sim add-on** (the hook: folder, Save, Reinstall, installing it by hand), **Help** (fixes for common problems, logs) and **Settings** (version and updates, beta versions, cockpit controls and allow all devices, knobs on screens on this PC, start with Windows). A status bar at the bottom shows the version, CockpitCast, the sim, the hook, capture and the connected devices in every section. Sections: `/#status`, `/#screens`, `/#devices`, `/#layouts`, `/#addon`, `/#help`, `/#settings` |
| `http://localhost:8800/api/status` | Full state as JSON (sim PC only) |
| `POST /api/inject` | Inject capture.dll now (when `autoInject` is off) |

- **Logs:** `%LOCALAPPDATA%\CockpitCast\logs\`: `host.log`, `capture.log`, `hook-setup.log`,
  `update-install.log` (and `update-again-….log`), and the display app's `client.log` (extra windows: `client-window2.log` ...,
  and what Flutter itself says in them is in `client.log`) when it runs on this PC. The previous run's
  are kept as `*.1.log`. To open the folder: **Help > Logs**
  or **Settings** in the CockpitCast window, or the display app's **Settings > Logs** (on Linux the app
  logs to `~/.local/share/cockpitcast/logs/`). For a bug report, **Help > Logs** and the app's
  **Save logs to desktop** zip them with Windows' recent crash records.
- **Saved layouts, components and screens:** `%LOCALAPPDATA%\CockpitCast\`.

## Troubleshooting

| Problem | Try |
|---|---|
| Client does not find the host | Firewall: allow Node.js on private networks. Both devices on the same subnet? The host announces itself on each network adapter separately, so virtual adapters on the PC (WSL, Hyper-V, Docker, VPN) don't hide it. Still not found: type the address in Settings |
| Displays stay "waiting" in a glass cockpit | Is the hook installed (`/api/status`: `hook.connected`)? Rebuilt after the last sim update? **Help > Diagnostics**: is the display listed, and marked primary? |
| **Status** says "file missing" under Glass capture | An update stopped halfway, or an antivirus program took the file away. Close MSFS and run `CockpitCast-Host-Setup.exe` again; layouts and settings stay. If the file goes away again, allow CockpitCast's folder in the antivirus program |
| No frames after the flight loads | `capture.log` and `/api/status` (`injector`, `sources[].stats`). The injector tries once per sim session; restart the sim to retry |
| The hook isn't installed or detected (moved add-ons, Addons Linker, MS Store version) | **Sim add-on** (`/#addon`): choose the Community folder and press Save, then Reinstall. At its bottom: a ready-made command, or copying the built hook in yourself |
| The display app crashes (Windows: "cockpitcast has stopped working") | Its log (Settings > Logs) and Windows' crash records: **Save logs to desktop** in the app, or **Help > Logs** in the CockpitCast window |
| Another mod stopped working after installing the hook | Another Community package replaces the same file; only one can win |
| Steam gauges show NO DATA | The host reads SimConnect only while a client shows gauges; check the sim state on the monitor page |
| Windows: "Bad Image ... not designed to run on Windows", error status `0xc0e90002` | Smart App Control (Windows 11) blocked an unsigned file. Signed releases fix this; until then use a PC with Smart App Control off. Turning it off cannot be undone without resetting Windows, so think twice |

## Project layout

| Folder | What |
|---|---|
| `capture/` | capture.dll (C++), plus `panel-sim.exe`, a D3D12 stand-in for the sim, for testing |
| `injector/` | `cockpitcast-injector.exe` (C++), plus a fake sim and a test DLL |
| `screens/` | `cockpitcast-screens.exe` (C++): the local screens on the sim PC, fed straight from the GPU |
| `encoder/` | `cockpitcast-encoder.exe` (C++): H.264 video of a display on the graphics card, for devices that play video |
| `tray/` | `cockpitcast-tray.exe` (C++): the tray icon. `npm start` starts it; installed copies start the host from it (launcher, no console window) |
| `site/` | The landing page (cockpitcast.ludvigh.dev), published by `.github/workflows/pages.yml` |
| `.github/workflows/` | `tests.yml` (tests on every push and pull request), `release.yml` (runs the tests, then builds installers and clients on a version tag), `pages.yml` (website), `cla.yml` with `cla.mjs` (CLA check) |
| `installer/` | Inno Setup scripts and `build.ps1`: builds the host and client installers, the host zip (for updates) and the portable client zip |
| `hook/` | Community hook source; build and install scripts |
| `host/` | Host (Node.js): `src/` modules, `public/` the CockpitCast window, `test/` automatic tests, `tools/` test tools, `defaults/` layouts and aircraft profiles |
| `client/` | Client app (Flutter) |
| `config/displays.json` | Built-in displays (ids, element tags, marker colours); more are learned at runtime |
| `docs/` | `components.md` (building your own controls), `protocol.md` (all links), `markers.md`, `development.md` (testing without the sim), `screenshots.md` (images in `docs/images/`) |

## Safety and fair use

- capture.dll runs inside the sim process. It only reads display textures: it does not change rendering
  or game state. When the host stops or asks it to, it stops capturing; it stays loaded until the sim
  exits.
- Injecting code into a program is your own choice and at your own risk. Use it in single-player MSFS
  only.
- If the sim updates its rendering, capture may stop working until CockpitCast is updated. The sim itself
  keeps running.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). [AGENTS.md](AGENTS.md) holds
the project's rules, code style and tests, for people and coding agents alike; `docs/development.md`
explains how to test every part without the sim (`cd host && npm test`). Ideas that need help: better primary-display guesses for more aircraft, more gauge types, and client setup
notes for specific devices.

Before your first pull request is merged, the CLA check asks you to sign the [Contributor License Agreement](CLA.md)
(one comment on the pull request). You keep the copyright in your work. The CLA lets the project also offer
CockpitCast under a commercial licence (see below), and it promises that your contribution stays
available under the GPL.

## License

CockpitCast is free software under the **GNU General Public License v3.0** (GPL-3.0): you may use,
study, share and change it, and anything you distribute that is based on it must be released under the
same licence, with its source code. See [LICENSE](LICENSE).

**Commercial licence.** Want to build CockpitCast into a product that cannot be released under the GPL
(for example a commercial cockpit or simulator)? It is also available under a commercial licence. Open
an issue titled "Commercial licence" to get in touch.

**Name.** "CockpitCast" identifies this project. Forks are welcome under the GPL, but please give them a
different name so users can tell them apart from the official releases.

Third-party packages keep their own licences:
- `ws`, `bonjour-service`, `werift` (WebRTC): MIT.
- `mediabunny` (used by `werift`): MPL-2.0.
- `node-simconnect`: LGPL-3.0.
- Flutter and its packages: BSD/MIT.

Microsoft Flight Simulator is a trademark of Microsoft Corporation. This project is not affiliated with or
endorsed by Microsoft or Asobo Studio.
