# Development and testing

Everything here can run without the sim; driving the real sim is in
[AGENTS.md](../AGENTS.md#testing-in-the-real-sim). See `docs/protocol.md` for the three links (capture
pipe, client WebSocket, hook WebSocket).

## Automatic tests

| Part | Run | What |
|---|---|---|
| Host | `cd host && npm test` | `host/test/`: the hook's Community folder rules (`install-hook.test.mjs`, a copy of the script against scratch folders), which screen shows what (`screens.test.mjs`), the updater's versions (`updater.test.mjs`), and a real host started isolated on a free port (`smoke.test.mjs`: pages, APIs, client messages, the display apps list) |
| Display app | `cd client && flutter analyze && flutter test` | `client/test/` |

They need no sim and are safe while MSFS and CockpitCast run: the smoke test's host is isolated
(`COCKPITCAST_ISOLATED=1`) and uses a scratch data folder. GitHub runs them on every push and pull request
(`.github/workflows/tests.yml`); a release is built only when they pass. How to write tests:
[AGENTS.md](../AGENTS.md).

## Test tools

| Tool | What it does |
|---|---|
| `host/tools/fake-capture.mjs` (`npm run fake-capture`) | Behaves like capture.dll: connects to the host's pipe and sends moving PFD/MFD test cards (only while a client watches). `--static` sends a still picture |
| `host/tools/test-client.mjs` | Command-line client: `node tools/test-client.mjs --seconds 5` prints frame rates per display |
| `injector/build/Release/fake-sim.exe` | A process to inject into, plus a test DLL (`injector/build/test/Release/cockpitcast-capture.dll`) that connects to the host and logs the CONFIG it receives |
| `capture/build/Release/panel-sim.exe` | D3D12 stand-in for the sim: renders fake PFD/MFD panels with marker pixels, plus decoys. The real capture.dll can be injected into it |
| `tools/sim/` | For the real sim: starts it, flies an aircraft, touches every kind of screen, reads the sim's pages ([AGENTS.md](../AGENTS.md#testing-in-the-real-sim)) |
| `client/tool/discover.dart` | `dart run tool/discover.dart`: lists the hosts found on the network |

Host environment switches for testing:

| Variable | Effect |
|---|---|
| `COCKPITCAST_FAKE_DATA=1` | Synthetic flight data for the steam gauges (no sim needed) |
| `COCKPITCAST_SCREEN_MODE=steam` / `glass` | Force the screen mode instead of detecting it |
| `COCKPITCAST_SIM_EXE=<exe name>` | Which process the injector waits for (e.g. `panel-sim.exe`) |
| `COCKPITCAST_REQUIRE_FLIGHT=0` | Inject without waiting for a live flight |
| `COCKPITCAST_DLL=<path>` | DLL to inject |
| `COCKPITCAST_AUTO_INJECT=0` | Do not inject by itself (manual: `curl -X POST http://localhost:8800/api/inject`) |
| `COCKPITCAST_TRAY=0` | No tray icon |
| `COCKPITCAST_PORT=<port>` | Host port (default 8800; rebuild the hook if you change it) |
| `COCKPITCAST_ISOLATED=1` | For tests: no SimConnect, capture link, injector, mDNS, tray, update checks or local screens; test data for the gauges. Point `LOCALAPPDATA` at a scratch folder too |

Display app switches (environment), used on boards running flutter-pi (Raspberry Pi), where a service
starts the app and passes no command line:

| Variable | Effect |
|---|---|
| `COCKPITCAST_ARGS="--screen 3 --name Cockpit"` | The app's options when it gets no command line. Split at spaces only (no quotes), so a name cannot contain spaces |
| `COCKPITCAST_VIDEO_PIPELINE=<gst pipeline>` | Replaces the GStreamer pipeline for H.264 video under flutter-pi (`{port}` stands for the local socket's port; the sink must be `appsink name=sink`). For trying other decoders |

### Display app on flutter-pi

`installer/install-pi.sh` (attached to every release, see the README) does all of this. By hand:

1. The libraries: `sudo apt install libegl1 libgles2 libgbm1 libdrm2 libinput10 libxkbcommon0 libudev1
   gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav`
2. Unpack the download in the home folder: `tar -xzf CockpitCast-Client-flutterpi-armv7.tar.gz` (it makes
   `cockpitcast`).
3. The user needs the `video`, `render` and `input` groups (Pi OS's first user has them).
4. Try it from the console (not a desktop session):
   `COCKPITCAST_ARGS="--screen 3" ~/cockpitcast/flutter-pi --release ~/cockpitcast`

A systemd service that starts the app at power-on (`/etc/systemd/system/cockpitcast.service`; change the
user and paths to yours, then `sudo systemctl enable --now cockpitcast`, and
`sudo systemctl disable getty@tty1` so the login prompt doesn't share the screen):

```
[Unit]
Description=CockpitCast display app (flutter-pi)
After=network-online.target
Wants=network-online.target

[Service]
User=pi
SupplementaryGroups=video render input
WorkingDirectory=/home/pi/cockpitcast
Environment="COCKPITCAST_ARGS=--screen 3"
ExecStart=/home/pi/cockpitcast/flutter-pi --release /home/pi/cockpitcast
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

The flutter-pi version is built with `client/tool/build-flutterpi.sh armv7|arm64` (Linux or WSL, with
flutter-pi's Flutter version, see the script); `client/tool/build-flutterpi-runner.sh` builds the flutter-pi
program with the video change it needs (see the comments in both scripts).

## Recipes

Installers (needs Inno Setup 6 as well as the build tools; output in `installer\output\`):

```
powershell -ExecutionPolicy Bypass -File installer\build.ps1            # everything
powershell -ExecutionPolicy Bypass -File installer\build.ps1 -SkipBuild # reuse the existing builds
```

The tray program as launcher, like an installed copy (starts the host with no console window; quit
from its menu): run `tray\build\Release\cockpitcast-tray.exe` directly instead of `npm start`.

Pipeline without the sim (fake frames):

```
cd host
npm start
npm run fake-capture          # second terminal
```

Injection without the sim:

```
injector\build\Release\fake-sim.exe
set COCKPITCAST_SIM_EXE=fake-sim.exe
set COCKPITCAST_REQUIRE_FLIGHT=0
set COCKPITCAST_DLL=..\injector\build\test\Release\cockpitcast-capture.dll
cd host && npm start
```

Real capture.dll without the sim:

```
capture\build\Release\panel-sim.exe
set COCKPITCAST_SIM_EXE=panel-sim.exe
set COCKPITCAST_REQUIRE_FLIGHT=0
cd host && npm start          # injects capture.dll into panel-sim; watch pfd/mfd in a client
```

Steam gauges without the sim:

```
set COCKPITCAST_FAKE_DATA=1
set COCKPITCAST_SCREEN_MODE=steam
cd host && npm start
```

Updates without a real release (a stand-in for GitHub's API that serves the newer installers):

```
set COCKPITCAST_UPDATE_URL=http://127.0.0.1:8899/latest
"%LOCALAPPDATA%\Programs\CockpitCast\cockpitcast.exe"          # host: checks a minute after start
"%LOCALAPPDATA%\Programs\CockpitCast Client\cockpitcast.exe"   # client: checks 10 s after start
```

The URL must answer like `GET /repos/<owner>/<repo>/releases/latest` (`tag_name`, `html_url`,
`assets[].name` and `browser_download_url`), with `SHA256SUMS.txt` among the assets, and with
`CockpitCast-Host-windows.zip` (and its checksum) to test an update without Setup. The installers and the zip must
be built with a higher version (host/package.json, client/pubspec.yaml and client/lib/about.dart).

An update uses `CockpitCast-Host-windows.zip` when it can (`host/src/updateFolder.mjs`): the new version is unpacked into
`CockpitCast.update-new` next to the installed folder, and its `cockpitcast.exe --swap` renames the two folders. After the
start, the host gives the sims the new hook and removes `CockpitCast.update-old`. Else it uses Setup: when the release has no
zip, when there are other things in the folder, or when the last swap did not work (until CockpitCast is started again).
To test a change of this, try also: a program that has the installed folder as its working folder (the first rename
fails), an open file in the new folder (the second one fails), and `cockpitcast.exe` started again and again meanwhile.
The old version or the new one must be complete and run each time. Then uninstall: nothing may be left. A host that is
not isolated updates only while no sim runs.

While setup (or `--swap`) replaces the files it holds the mutex `Local\CockpitCastSetup`, and `cockpitcast.exe` ends at once
when that exists; setup starts it when the files are in place. To test a change of setup: install an older build, start the update as
the tray program does (`RunInstaller` in `tray/src/tray.cpp`), and meanwhile start `cockpitcast.exe`, or block `node\node.exe`
with a program of its own. Afterwards every file must be there, in the folder of the first install (also when that is not
the default one). Use a copy of `host.iss` and `tray.cpp`: setup closes the real CockpitCast and writes its shortcuts. Give
the copy another AppId, another default folder in `InstallDir`, another group, another name for the sign-in shortcut, and
other mutex and window names, another data folder in `CurUninstallStepChanged`, which can delete the real one, and take out
`[UninstallRun]`, which removes the real hook. Let its host listen on 127.0.0.1 only (`clientServer.mjs`): else Windows asks
about the firewall for every new folder.

## Keeping things in sync

- `host/public/gauges.js` (editor) is a port of `client/lib/gauges/instruments.dart` (client). Change both.
- `host/public/components.js` (browser, editor) and `client/lib/components.dart` (display app) draw the same simple parts;
  the tests of both run `host/test/component-cases.json`. Fingers on them and on knobs: `host/public/touch.js` (screens in the
  browser, and *Try it* in the editor) and `client/lib/bezel.dart` with `components.dart`. After a change of `host/public/kit.js` or
  `host/defaults/components.json`: `cd host && node test/component-drawn.mjs`.
- `config/displays.json` (built-in displays) feeds both the hook build and the host. Learned displays
  need no rebuild: the host sends the hook its table at runtime.
- The hook is the stock `BaseInstrument.js` with our code appended: rebuild it after every sim update.
- The version is in six files, see [Making a release](#making-a-release). The release workflow refuses a tag that
  differs from `host/package.json`, `client/pubspec.yaml` or `client/lib/about.dart` (`appVersion`, which the client's
  updater compares).

## Making a release

Only when the maintainer asks for it. The same steps for a beta (`0.6.0-beta.4`) and a release (`0.6.0`); the
commands are for Git Bash, with `gh` logged in.

1. **Before.** Everything that belongs in it is merged. The README, `docs/protocol.md` and `site/guides.html` describe
   it; in the guide, what only a beta has is marked `<span class="badge">Beta</span>`. For a release, take those marks away, also in `site/index.html` and the
   README (`grep -rn '>Beta<\|(beta)\|is released, it is' README.md site`).
   **For 0.6.0:** betas do not build the display app for PCs, so try that build before the tag. On the branch of step 2, run
   `gh workflow run release.yml --ref <branch>`: it builds everything and publishes nothing. If the Windows app does not
   build, the release stops.
2. **The version**, on a branch of its own. It is in six files; the number after the `+` in `client/pubspec.yaml`
   goes up by one each time.

   ```
   git checkout main && git pull && git checkout -b release-0.6.0-beta.4
   sed -i 's/0\.6\.0-beta\.3+24/0.6.0-beta.4+25/; s/0\.6\.0-beta\.3/0.6.0-beta.4/' client/lib/about.dart \
     client/pubspec.yaml host/package.json host/package-lock.json installer/client.iss installer/host.iss
   git diff --stat        # 6 files, 7 lines
   ```

   Commit it as "Version 0.6.0-beta.4", push, open a pull request with that title, wait for its checks
   (`gh pr checks <number> --watch`), and merge it (`gh pr merge <number> --merge`).
3. **The tag**, on the merged `main`. It starts the release workflow, which runs all tests again, builds, and publishes
   (about 10 minutes). A tag with a suffix becomes a pre-release.

   ```
   git checkout main && git pull
   git tag v0.6.0-beta.4 && git push origin v0.6.0-beta.4
   sleep 10               # until the run is in the list
   gh run watch $(gh run list --workflow release.yml --limit 1 --json databaseId -q '.[0].databaseId') --exit-status
   ```

4. **The notes.** GitHub lists the pull requests. Put above that, for users: what is new, what is fixed, whether saved
   layouts stay as they are, and whether the display app must be updated too.

   ```
   gh release view v0.6.0-beta.4 --json body -q .body > list.md
   cat new.md list.md > notes.md && gh release edit v0.6.0-beta.4 --notes-file notes.md
   ```

5. **Check it.** Six files are attached to a beta, ten to 0.6.0 (with the display app for PCs). A beta is marked as a
   pre-release, and the latest release is still the last one that is not a beta; the website shows the new text (`pages.yml` publishes it after a merge that changes `site/` or
   `docs/images/`).

   ```
   gh release view v0.6.0-beta.4 --json isPrerelease,assets -q '.isPrerelease, (.assets | length)'
   gh release view --json tagName -q .tagName        # without a tag: the latest
   ```

6. **Afterwards.** Answers on issues or in the forum only when the maintainer asks. When a step here was wrong or
   missing, correct this list.

If the workflow fails before it publishes: correct the cause with a pull request, then move the tag
(`git tag -f`, `git push -f origin <tag>`). Never move the tag of a release that is published: make the next version.

## The end of the display app for PCs

The web browser replaces the Windows and Linux builds of `client/`. The app for boards under flutter-pi stays, from the same
code: `client/` and its tests go on.

- Betas after 0.6.0-beta.11 come without these builds. The next **stable** release has them one last time, so that
  installed copies get the message to change to the browser. `release.yml` does both by itself ("apps").
- After that release, in `release.yml`: keep `./installer/build.ps1 -SkipClient` (without the condition), and take out the
  `linux` job, its name in the `needs` of the `release` job, its download, and the rest that depends on "apps".
- After that release, in the texts: let the download links in `site/index.html` and the Linux file in `README.md` point to
  that release instead of the latest one, and correct the number of files and the note for 0.6.0 in
  [Making a release](#making-a-release). `README.md` and `site/guides.html` name 0.6.0 as the last version.
- Copies from 0.6.0-beta.11 know that a release can come without them (`releaseHasApp` in `client/lib/updater.dart`).
  Older ones with *Get beta versions* on take such a beta for a failed update and show that in their Settings; their
  displays go on. They can install 0.6.0-beta.11 by hand.
- Not tried yet: the web browser on a Raspberry Pi 4 or 5 with a desktop.

## Beta releases

A beta is a test version for your own machines (and testers) before everyone gets it. How to make one:
[Making a release](#making-a-release).

- GitHub's "latest release" never returns a pre-release, so the website's download buttons and normal copies'
  update checks keep offering the last release.
- Copies with beta versions switched on see it and update to it:
  - host: the *beta versions* switch on the monitor page (sim PC only); saved in
    `%LOCALAPPDATA%\CockpitCast\update-settings.json`, or `COCKPITCAST_UPDATE_CHANNEL=beta`;
  - display app: *Settings > Updates > Get beta versions*.
  They read the release list (`/releases`) instead of `/releases/latest` and take the newest version.
- A beta counts as older than its release (`0.2.5-beta.1 < 0.2.5`, as in semver; `beta.2 < beta.10`), so beta
  copies update to the release too.

The order is in `newer()` (`host/src/updater.mjs`) and `newerVersion()` (`client/lib/updater.dart`),
tested in `client/test/version_test.dart`.

## Android test builds

**Switched off at the moment:** Android devices use the web browser (`/view`). To build the app again,
delete the line `if: false` of the `android` job in `.github/workflows/release.yml`.

The Android app is not published with the releases; it is planned for the Play Store. When the job is on,
the release workflow builds it on every run, signed with the upload key:
- **APK:** for testing on your own devices.
- **App bundle (`.aab`):** for the Play Store.

Both go into an encrypted `CockpitCast-Client-android.7z` on the run's page (Artifacts, kept 30 days).
Its password is the keystore password. Workflow artifacts of a public repo can be downloaded by any
signed-in GitHub user, which is why they're encrypted.

**Run workflow** on the Actions tab builds everything that is switched on as a test and publishes nothing. Only a
version tag publishes a release.

Signing:
- **CI:** repository secrets `ANDROID_KEYSTORE_BASE64` (the `.jks` file, base64) and
  `ANDROID_KEYSTORE_PASSWORD`; the key alias is `upload`. Without them the app is built but not uploaded.
- **Local:** `client/android/key.properties` (git-ignored) with `storeFile=`, `storePassword=` and
  `keyAlias=upload`. Without it, release builds use the debug key.
- **The key:** this is the Play Store *upload* key. With Play App Signing, Google signs the published
  app, and a lost upload key can be reset through Play Console support. Keep a backup of the `.jks`
  and its password anyway.

## Logs and state

| What | Where |
|---|---|
| Host log | `%LOCALAPPDATA%\CockpitCast\logs\host.log` (previous run: `host.1.log`) |
| capture.dll log | `%LOCALAPPDATA%\CockpitCast\logs\capture.log` |
| Update installs | `%LOCALAPPDATA%\CockpitCast\logs\update-install.log` (host; `update-again-<time>.log` after "Install it again now?"), `%LOCALAPPDATA%\CockpitCast\client-update.log` (client) |
| Full host state | `http://localhost:8800/api/status` |
| Learned displays | `http://localhost:8800/api/displays`, `%LOCALAPPDATA%\CockpitCast\displays.json` |
| Saved display pictures (editor Insert window) | `%LOCALAPPDATA%\CockpitCast\thumbs\<id>.jpg`, `http://localhost:8800/thumb/<id>.jpg` |
| Instruments seen per aircraft | `http://localhost:8800/api/instruments`, `%LOCALAPPDATA%\CockpitCast\instruments.json` |
| Saved layouts and screens | `%LOCALAPPDATA%\CockpitCast\layouts.json`, `screens.json` |
