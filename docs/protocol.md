# CockpitCast protocols

Three links, all on the sim PC except the client link:

1. **Capture link** (version 2): capture.dll (or `host/tools/fake-capture.mjs`) and the host, two-way, named pipe.
2. **Client link** (version 1): host to client apps over the LAN, WebSocket.
3. **Hook link**: the Community hook in the sim's instrument pages to the host, WebSocket on localhost.

All integers are little-endian.

## 1. Capture link: named pipe (version 2)

- Pipe: `\\.\pipe\cockpitcast-capture`. The host is the server; the capture source connects as a client.
- Stream of messages in both directions, each one:

```
u32  length   bytes that follow this field (type + payload)
u8   type
...  payload
```

Capture source to host:

| type | name      | payload |
|------|-----------|---------|
| 1    | HELLO     | UTF-8 JSON: `{"source":"capture.dll","version":"0.1.0","pid":42164,"protocol":2}`. First message after connecting. |
| 2    | FRAME     | `u8 idLen`, `id` (ASCII), `u16 width`, `u16 height`, `u32 seq`, then JPEG bytes to the end |
| 3    | LOG       | UTF-8 text, one line; the host writes it to its own log |
| 4    | STATS     | UTF-8 JSON, free-form diagnostics (tracked textures, matches, encode times...). Shown in `/api/status`. About every 2 s. |
| 5    | UNCHANGED | `u8 idLen`, `id`, `u32 seq`: the display was re-checked and the picture is identical to the last FRAME. Keeps the display live without resending it. |

Host to capture source:

| type | name      | payload |
|------|-----------|---------|
| 16   | CONFIG    | UTF-8 JSON, below. Sent as soon as the source connects, and again whenever anything in it changes. |
| 17   | HEARTBEAT | empty. Every second. |
| 18   | SHUTDOWN  | empty. Stop capturing, release GPU resources, disconnect, and do not reconnect. |

CONFIG:

```json
{
  "version": 2,
  "jpegQuality": 80,
  "heartbeatTimeoutMs": 10000,
  "displays": [
    {
      "id": "pfd",
      "marker": [[201, 13, 77], [17, 190, 233]],
      "read": { "x": 0, "y": 0 },
      "crop": { "w": 1024, "h": 768 },
      "texture": { "w": 1024, "h": 768 },
      "enabled": true,
      "maxFps": 30
    }
  ]
}
```

- `marker`: the two RGB pixels the hook paints at `read` (pixel 0 at x, pixel 1 at x+1).
- `read`, `crop`, `texture`: from the hook's layout report, in texture pixels. `crop` null means use the whole texture from `read`. `texture` null means the size is not known yet.
- `enabled`: some client is watching this display. Disabled displays are not copied or encoded (identifying textures may continue, at low cost).
- `maxFps`: capture no faster than this for this display.

Rules for a capture source (capture.dll):

- Capture nothing until the first CONFIG arrives.
- Send only new frames. Drop frames when the pipe is busy; never block the sim's render thread on the pipe.
- Paint over the two marker pixels before encoding, so clients never see them.
- Skip a frame whose picture is identical to the previous one (checksum) and send UNCHANGED instead, at least once a second, so the host keeps the display live. After connecting to a host, send a FRAME of each display first: that host has no picture yet.
- If no HEARTBEAT arrives for `heartbeatTimeoutMs`, stop capturing (hooks pass straight through) until heartbeats return.
- When the pipe breaks (host restarted), keep the hooks in pass-through and try to reconnect every 2 s. The host never injects a second copy into a process that already has the DLL loaded.
- Maximum message length: 8 MiB. Larger messages close the connection.

## 2. Client link: WebSocket (version 1)

- The host advertises itself with mDNS/DNS-SD: service type `_cockpitcast._tcp`, TXT `protocol=1`, `name=<host name>`.
  One announcement per network adapter with an IPv4 address (not VPN tunnels), sent out of that adapter
  and naming only that adapter's address, so devices are never handed an address of another network
  (WSL, Hyper-V, Docker). Adapters are checked again every 30 s (every 5 s while none has an address).
- Default port 8800.
- Endpoint: `ws://<host>:8800/ws`.
- An app asks every 10 s whether the host is still there (a WebSocket ping, answered by the WebSocket library). With
  no answer in 10 s it counts the connection as lost and connects again.
- A connection whose `Origin` header names another site is refused (browsers send it; apps send none), so a
  web page elsewhere cannot drive CockpitCast through a visitor's browser. The local HTTP API refuses such
  requests too (403).

### Text messages (JSON)

Client to host:

```json
{ "type": "hello", "client": "Cockpit Pi left", "protocol": 1,
  "device": "Cockpit Pi left", "window": "Window 1", "role": "display", "shows": "screen 1: Six-pack", "screen": "1",
  "version": "0.2.1", "platform": "linux",
  "deviceId": "q3J9xY0b2LmN4pQ7rS1tUw", "tab": "k3f9x0" }   // all but client and protocol: optional (the monitor's app list)
                                          // tab: random for each page of a browser: two tabs are two fingers
                                          // deviceId: random, kept by the device (8-64 of A-Z a-z 0-9 _ -); its permission to press cockpit controls
                                          // screen: the id of the screen it shows, if it shows one: page buttons turn that one
{ "type": "shows", "shows": "screen 1: PFD", "screen": "1" }   // what this window shows changed (no screen: a layout or display of its own choice)
{ "type": "subscribe", "display": "pfd", "maxFps": 30 }
{ "type": "unsubscribe", "display": "pfd" }
{ "type": "installUpdate" }   // update banner in the editor or monitor; accepted from the sim PC only
{ "type": "press", "event": "AS1000_PFD_SOFTKEYS_3" }   // a layout button: press this cockpit control.
                                          // Several events of one touch: "events": [...] instead (at most 8; one press).
                                          // At most 60 presses a second per connection; more are dropped
{ "type": "hold", "id": "a1", "down": ["K:SET_STARTER1_HELD:1"], "up": ["K:SET_STARTER1_HELD:0"] }   // a control held down: "down" is sent now, "up" when it is let go
{ "type": "release", "id": "a1" }   // let go; the host does it too when the connection is lost or loses its permission
{ "type": "pointer", "display": "wtg3000-gtc-1", "kind": "down", "x": 0.31, "y": 0.97 }   // a finger on a display with "touch": down, move, up or cancel; x and y are fractions of the picture
{ "type": "zoom", "display": "efb-tablet-ui", "steps": 1, "x": 0.5, "y": 0.4 }   // two fingers there moved apart (steps 1 to 10: zoom in) or together (-1 to -10), or a notch of the mouse wheel
{ "type": "setEfbPopOut", "on": true }   // Settings' "Pop out the EFB automatically"; accepted from the sim PC only
{ "type": "setEfbApps", "size": "medium" }   // Settings' "Size of apps on the popped-out EFB": small, medium or large; accepted from the sim PC only
{ "type": "setControl", "on": true }   // Settings' "Cockpit controls"; accepted from the sim PC only
{ "type": "setControlAllowAll", "on": true }   // Settings' "Allow all devices"; accepted from the sim PC only
```

Host to client:

```json
{ "type": "welcome", "protocol": 1, "host": "SIM-PC", "version": "0.1.0", "page": "<key>" }   // page: random, for this connection: see "Web browsers"
{ "type": "displays", "displays": [ { "id": "pfd", "name": "PFD", "width": 1024, "height": 768, "live": true, "fps": 24.8, "brightness": 0.64, "touch": false } ] }   // touch: takes a finger (see "pointer")
{ "type": "status",
  "sim": { "connected": true, "inFlight": true, "paused": false, "aircraft": "...", "liveForSec": 42 },
  "capture": { "connected": true, "source": "capture.dll", "pid": 42164, "injector": "connected" },
  "hook": { "connected": true, "pages": 2, "displays": ["mfd", "pfd"] },
  "update": { "current": "0.1.0", "latest": "0.2.0", "available": true, "url": "https://github.com/...",
              "state": "available", "error": null, "canInstall": true },
  "efb": { "popOut": false, "apps": "small" } }   // the two EFB settings (see setEfbPopOut and setEfbApps)
{ "type": "update" }   // the host is installing a new version: clients that can, update themselves too
{ "type": "error", "message": "unknown display 'xyz'" }
{ "type": "control", "enabled": true, "allowed": false, "reason": "device" }   // after hello and on change
{ "type": "pressRefused", "event": "AS1000_PFD_SOFTKEYS_3", "message": "This device may not press cockpit controls. ..." }
```

- `displays` lists every display in `config/displays.json` from the start (width 0 and not live until frames arrive), plus any other id a capture source sends. It is sent on connect and whenever the set, sizes or `live` flags change. A display is live when a frame or UNCHANGED arrived in the last 2 s.
- `brightness` (0-1): how bright the cockpit shows that display now. The sim dims a 3D screen by a light
  level (its backlight setting, e.g. the G1000's DSPL menu or its automatic mode) rather than the picture we
  capture, so screens multiply the picture by this value. 1 when the cockpit has no known brightness
  variable for it (`config/displays.json`: `brightness.var` and its value at `full`; the host converts the
  level to the cockpit's setting, `sqrt(level / full)`, and keeps screens readable: `0.4 + 0.6 * setting`).
- `status` is sent on connect and whenever it changes. `capture.injector` is the host's injection state: `waiting-sim`, `waiting-simconnect`, `waiting-flight`, `stabilizing`, `injecting`, `loaded`, `connected`, `failed`, `manual`, `no-dll`, `no-injector`, `error`.
- `status.update` (host/src/updater.mjs): `state` is `idle`, `available`, `downloading`, `unpacking`, `installing` or `error`; while it updates, `progress` is how far it is (0 to 1) and `mb` the megabytes `[loaded, all]`; `updated` is `{ from, url }` after an update without Setup (the version before, and what is new); while the sim runs an update is refused: the state stays `available`, with the reason in `error`; `tried` is the time of the last try (pages use it to tell one failure from the next); `canInstall` is false for copies not installed with the Setup program. The pages show a banner from it; client apps ignore it and act on `update` (client/lib/updater.dart).
- **Cockpit controls** (`host/src/control.mjs`): the sim only changes when a person presses a layout button or
  touches a display ("Touches" below).
  A `press` goes to the cockpit (hook link, `hEvent`) only if Settings' switch is on (`status.control.enabled`,
  off by default) and the connection is on the sim PC or its `deviceId` may press: allowed there one by one
  (`appAction` `allowControl`), or, when it was never set one by one, "Allow all devices" is on
  (`status.control.allowAll`, off by default; `stopControl` keeps a device out either way). `event` (`host/public/cockpit-events.js`) is an H-event name (`^[A-Za-z0-9_:.#-]{1,80}$`), a sim key event
  `K:<NAME>` with up to five whole numbers (`K:AP_ALT_VAR_INC:1000`), never code or a calculator
  expression, a control of the loaded aircraft (an input event: `B:<NAME>:<position>`, `:+=<n>`, `:-=<n>`, or `:!` to
  switch between 0 and 1) or a variable of the aircraft (`L:<NAME>:` with the same endings), or one of CockpitCast's own actions: `CC:NOSE_UP` / `CC:NOSE_DN` act like the G1000's NOSE
  UP / NOSE DN keys, a key event picked by the autopilot's active vertical mode (read over SimConnect): VS
  `AP_VS_VAR_INC`/`_DEC`, FLC `AP_SPD_VAR_DEC`/`_INC` (nose up = slower), else `AP_PITCH_REF_INC_UP`/`_DN`. H-events and key events with at most one number go
  through the hook; `B:`, `L:` and the other key events, and key events in a cockpit without a page of ours, go over
  SimConnect (`host/src/simValues.mjs`). At most 60 presses a second per connection; more are dropped silently.
  `CC:PAGE:<layout id>` in a `press` does not go to the cockpit: it shows that layout on the connection's `screen` (`CC:PAGE:`
  alone: what the screen shows normally) until the aircraft or the screen's own choice changes. It needs no permission. For
  0.4 s after it, other presses from devices on that screen are dropped (the second tap of a double tap).
  A connection holds at most 10 controls (`hold`). Any other refusal is
  answered with `pressRefused` (a message for people). `control` tells each connection whether its presses
  would go through (`reason`: `off`, `device` or null); apps dim their buttons when not.
- `maxFps` is 0.2-60 (0.2: one picture every 5 s); the host never sends a display faster than that to that client. Default 30. Subscriptions also drive capture: a display nobody subscribes to is not captured.

### Gauge data, layouts and screens (steam gauges; same connection)

Client to host:

```json
{ "type": "subscribeData", "maxHz": 60, "vars": ["[GEAR HANDLE POSITION, bool]"] }   // vars: optional, what components show ("Components")
{ "type": "unsubscribeData" }
{ "type": "saveLayout", "layout": { "id": "six-pack", "name": "Six-pack", "width": 1200, "height": 800, "gauges": [ { "id": "asi", "type": "asi", "x": 0, "y": 0, "w": 400, "h": 400, "options": {} } ] } }
{ "type": "deleteLayout", "id": "my-layout" }   // refused while a screen uses it, also in one aircraft only (a page button to it does not count)
{ "type": "orderLayouts", "ids": ["my-layout", "six-pack"] }   // the order of the list; those not named come after them
// The items ("gauges") are drawn in this order, the last one on top. "group": "Engine 1" on an item, optional: the editor
// moves items with the same name as one. Screens do not use it.
// A layout item of type "glass" shows a captured display (or part of it) among the gauges:
// { "id": "glass1", "type": "glass", "x": 0, "y": 0, "w": 400, "h": 120,
//   "options": { "display": "pfd", "crop": { "x": 0.05, "y": 0, "w": 0.5, "h": 0.2 }, "fit": "contain" } }
// A layout item of type "button" presses a cockpit control (see Cockpit controls above):
// { "id": "b1", "type": "button", "x": 0, "y": 0, "w": 120, "h": 60,
//   "options": { "label": "SOFT 1", "event": "AS1000_PFD_SOFTKEYS_1", "round": false, "icon": "swap" } }   // icon: swap | direct | up (softkey triangle), optional; a line break ("\n") in the label: small line over big (NOSE / UP)
// "knob": a single or dual concentric knob; screens: a tap selects it (then a drag anywhere but on a key or another knob turns it;
//   a tap on the selected knob switches a dual knob's ring), drag up/right turns right, down/left left, long press pushes
// { "type": "knob", "options": { "label": "FMS", "outer": { "inc": "...", "dec": "..." }, "inner": { "inc": "...", "dec": "..." }, "push": "..." } }
// Bezel looks: "panel" { "style": "bezel" | "frame" | "recess" } (plate, raised frame section, screen opening; drawn in list order, so put it first) and
// "label" { "text": "NAV", "size": 22 (layout units), "align": "left" | "center" | "right" }; a line break ("\n") in the text starts a new
// line. Both take "color": "#5d7382", optional (a plate or frame is drawn a little lighter at the top and darker below)
// crop is a fraction of the picture (omitted = all of it); fit is contain | cover | fill. Clients subscribe
// to frames of the displays their layout uses. "subscribe" accepts maxFps down to 0.2 (one picture every 5 s).
// "component": something people built themselves (see "Components"); values: its fields on this layout.
// { "type": "component", "options": { "component": "toggle-switch", "values": { "label": "PITOT" } } }
// A glass display in a component comes as a glass item after it, with "of": the id of the component's item. The host makes
// these when it sends layouts; "saveLayout" leaves them out.
// A steam gauge can have other settings in other aircraft (at most 16), each with all its options:
// { "type": "dial", "options": { "var": "rpm", "max": 3500, "also": [ { "options": { "var": "torque", "max": 120 }, "for": ["asobo_tbm930"] } ] } }
{ "type": "restoreLayouts" }     // the ready-made ones as they came; a changed one stays as a copy. Answer: "layoutsRestored" with "ids", and "copies": [{ "of": id, "name" }]
{ "type": "subscribeCatalog" }   // the editor: every display seen, by aircraft (sent now and on change)
{ "type": "unsubscribeCatalog" } // the editor tab is hidden: no catalog, no pictures taken
{ "type": "refreshPictures" }    // take a new picture of each display in the loaded cockpit (while subscribed to the catalog)
{ "type": "subscribeApps" }      // the monitor: connected apps, now and every 2 s ("apps" below)
{ "type": "unsubscribeApps" }
{ "type": "appAction", "id": 3, "action": "pause" }   // or "resume", "identify", and from the sim PC only
                                                       // "allowControl", "stopControl" (id from "apps")
{ "type": "setScreens", "screens": [ { "id": "1", "name": "Screen 1", "glass": "pfd", "steam": "six-pack" } ],
  "aircraft": { "asobo_tbm930": { "2": { "kind": "layout", "id": "tbm-panel" } } } }   // aircraft: optional, left out = keep
  // a screen can have "glassLayout": "my-g1000", a layout for glass cockpits, instead of "glass"
  // "held": true: this list was made from screens that came with "held": true; it is refused, people's own count
{ "type": "setLocalScreens", "on": true, "onTop": true,
  "knobs": { "holdSeconds": 5, "dragAnywhere": true, "tapDeselects": true } }   // screens on the sim PC; every field
  // optional. knobs: how knobs behave on them (holdSeconds 3, 5, 10, 30, or 0: until a tap elsewhere). Sim PC only
```

Host to client:

```json
{ "type": "dataVars", "vars": ["ias", "pitch", "bank", "alt", "..."] }
{ "type": "data", "t": 1764000000000, "v": [105.2, -2.5, 0.0, 4512.0] }
{ "type": "layouts", "layouts": [ { "id": "six-pack", "name": "Six-pack", "width": 1200, "height": 800, "gauges": [] } ] }
{ "type": "screens", "screens": [ { "id": "1", "name": "Screen 1", "mode": "glass", "show": { "kind": "display", "id": "pfd" } },
                                  { "id": "2", "name": "Screen 2", "mode": "steam", "show": { "kind": "layout", "id": "engine-radios" }, "custom": false, "page": true } ],   // page: a page button or the tray menu turned the screen to this layout
  "aircraft": "asobo_c152", "perAircraft": { "asobo_tbm930": { "2": { "kind": "layout", "id": "tbm-panel" } } },
  "knownAircraft": ["asobo_c152", "asobo_tbm930"],
  "aircraftNames": { "asobo_c152": "Cessna 152 Asobo" },
  "held": false,                                  // true: screens.json cannot be read now, so these are the default screens, and nothing is saved
  "localMonitors": [], "localState": "on", "localOnTop": true,
  "localKnobs": { "holdSeconds": 5, "dragAnywhere": true, "tapDeselects": true } }   // local screens (screen.html)
{ "type": "screensSaved" }                      // the answer to setScreens (or "error": nothing was saved)
{ "type": "layoutSaved", "id": "six-pack" }
{ "type": "catalog", "simRunning": true, "aircraft": "asobo_sr22_g3x", "present": ["g3x-pfd-1", "gtn750"], "taking": 0, "missed": [],
  "aircraftList": [ { "name": "asobo_sr22_g3x", "lastSeen": "2026-11-25T13:20:30Z", "displays": ["g3x-pfd-1", "gtn750"] },
                    { "name": "carenado_pa34", "lastSeen": "2026-11-10T11:00:00Z", "displays": ["gtn750"] } ],
  "displays": { "gtn750": { "name": "GTN750", "primary": false, "size": "800x600", "builtIn": false,
                            "thumbAt": 1764076830175, "aircraft": ["asobo_sr22_g3x", "carenado_pa34"] } } }
```

- `apps` (only after `subscribeApps`): `{ "type": "apps", "list": [ { "id", "name", "window", "kind" ("app" or "settings"), "shows", "screen" (the id of the screen it shows, or null), "address", "version", "platform", "paused", "displays", "gauges", "fps", "connectedSec", "canPause", "control" } ], "apps": 2, "paused": 1, "pages": 1 }`. A paused app gets no frames and no gauge data, and counts for nothing in what is captured or read from the sim; the host tells it `{ "type": "paused", "paused": true }` (and `false` on resume) and remembers the pause by device and window in `paused-apps.json`. `identify` sends the app `{ "type": "identify", "seconds": 8 }`: it shows its name on screen. `control`: whether that device may press cockpit controls (null: not an app, or one too old to send a `deviceId`); kept in `control.json` with Settings' switch.
- `catalog` (only after `subscribeCatalog`): `aircraft` is the loaded aircraft while the sim runs, else null; `present` the displays in its cockpit; `taking` how many of them still wait for a new picture after `refreshPictures`, and `missed` those that gave none (dark, or nothing came); `aircraftList` every aircraft seen with its displays, most recently flown first (from the instrument log and the learned displays). `thumbAt` is when the saved picture was taken (null: none yet); fetch it from `/thumb/<id>.jpg`.

- `dataVars` comes once after `subscribeData`; every `data` message has the values in that order (keys and
  SimConnect names: `host/src/simvars.mjs`; `rpm2` to `rpm4` and the like are engines 2 to 4). Read-only. The host reads SimConnect every visual frame only
  while some client wants more than 2 a second, and sends each client at most `maxHz` (default 30, up to 60). So a screen
  that shows no value (a display in its bezel) asks for 2 a second, which is enough to draw the gauges of its next page
  at once, and one that is hidden unsubscribes.
- `layouts` is sent on connect and after any change (stored in `%LOCALAPPDATA%\CockpitCast\layouts.json`;
  defaults in `host/defaults/layouts.json`). Gauge types: `asi`, `attitude`, `altimeter` (`style`: `drum` for a
  counter and one needle; without it, or with one that is not known: three needles), `turn`,
  `heading`, `vsi`, `dial` (generic: `var`, `min`, `max`, `arcs`...), `cdi` and `hsi` (`nav` 1/2, or `source`: `gps`, or `auto` for what the CDI in the
  cockpit shows; if both are there, `source` counts; one that is not known is ignored and `nav` counts), `adf`, `clock`.
  A gauge with other settings in other aircraft comes with `options` for the loaded aircraft (without `also`), and `own`: all its
  settings, for the editor. The host sends `layouts` again when another aircraft changes one. Screens need not know.
- `screens` is sent on connect and whenever it changes. The host decides per screen (`host/src/screens.mjs`):
  `glass` as soon as the hook reports a primary display (PFD, MFD, EICAS...; even before it is laid out), `steam`
  once the hook has reported the cockpit's instruments, none of them glass, and the list has been stable for
  10 s (or, if the hook reports nothing, after `steamAfterSec`, 30 s). After an aircraft change, and before
  the first decision, the mode is `waiting`. `show.kind` is
  `display` (subscribe to that display), `layout` (subscribe to data, draw that layout) or `waiting`.
  In a glass cockpit a screen with a `glassLayout` shows that layout if the cockpit has one of its displays (or
  the layout has none); otherwise it gets a display of the cockpit like a screen without one.
  Per-aircraft choices (`perAircraft`, by aircraft folder name): while that aircraft is loaded, a screen
  with a choice shows it (`custom: true`) whatever the mode, and its glass display is not given to another
  screen. Clients read only `screens`; `aircraft`, `perAircraft`, `knownAircraft` and `aircraftNames` (the
  sim's title for aircraft seen loaded, kept in `aircraft-titles.json`) are for the editor.

### Binary messages (frames)

```
4 bytes  magic "CLF1"
u32      seq          frame counter from the capture source
f64      hostTimeMs   host clock (ms since Unix epoch) when the frame arrived
u16      width
u16      height
u8       idLen
...      id (ASCII)
...      JPEG bytes to the end
```

- Flow control: the host keeps only the latest frame per display. If a client's socket is backed up, older frames are skipped, never queued, so a slow client gets fewer frames rather than growing lag.

### Video (H.264)

A client that can play H.264 adds `"video": "h264"` to `subscribe`. The host then sends that display as
video, encoded on the sim PC's graphics card by `cockpitcast-encoder.exe` (encoder/, run by
host/src/video.mjs), instead of JPEG frames: much less data, so less delay on Wi-Fi. Until the video starts,
and whenever it stops (no hardware encoder on the sim PC, the encoder stopped), the client gets JPEG frames as
usual; it must handle both.

```
4 bytes  magic "CLV1"
u32      number       frame counter of this video stream
f64      hostTimeMs   host clock (ms since Unix epoch) when the frame was sent
u16      width
u16      height
u8       flags        1 = keyframe (a decoder can start here)
u8       idLen
...      id (ASCII)
...      one H.264 access unit (Annex B; keyframes carry SPS and PPS) to the end
```

- Each client's video starts at a keyframe; the host asks the encoder for one when a client joins.
- Every video frame builds on the one before, so none can be skipped alone. When a client's socket is
  backed up, the host stops sending it frames until the next keyframe (asked for at once).
- A client whose decoder lost frames sends `{ "type": "keyframe", "display": "pfd" }`: the host sends it
  nothing until the next keyframe, and asks for one.
- A client that cannot play the video subscribes again without `video` and gets JPEG frames.
- Low latency: constant bitrate (4 Mbit/s by default, `videoKbps`), no B-frames, a keyframe every 2 s.

## 3. Hook link: WebSocket on localhost

- Endpoint: `ws://127.0.0.1:8800/hook`. Connections from other machines are refused.
- Every instrument page connects (pages with no instruments do nothing), retrying every 5-60 s if the host is not running. Without the host the hook paints markers from its built-in table only.
- **Instrument key:** the element tag, plus `#<n>` when the instrument's `url` has `Index=<n>` (e.g. `wt21-pfd#2`). Table entries may use either form; the exact key wins.

Host to hook (on connect, and whenever the display registry changes):

```json
{ "type": "displays", "table": { "wtg1000-pfd": { "id": "pfd", "px": [[201,13,77],[17,190,233]], "b": "L:AS1000_PFD_Brightness" },
                                 "wt21-pfd#2": { "id": "wt21-pfd-2", "px": [[53,86,201],[37,201,118]] } } }
```

Host to hook (a layout button was pressed and allowed; see Cockpit controls):

```json
{ "type": "hEvent", "name": "AS1000_PFD_SOFTKEYS_3" }
{ "type": "kEvent", "name": "AP_ALT_VAR_INC", "value": 1000 }   // to one page only: fired once
```

The hook hands it to every instrument under `#panel` as `onInteractionEvent([name])`, skipping instruments
whose `url` says `noEvent`: the same call the sim makes for a click on that control in the cockpit. A
`kEvent` is fired with `SimVar.SetSimVarValue('K:<name>', 'number', value)`, as instrument code does.

**Touches** go to displays whose instrument takes the mouse in the cockpit (its `isInteractive`: the G3000's
touch controllers, for example) and to the EFB. The hook reports `"touch": true` for them in `layout`, the
host passes it on in `displays`, and apps and pages send a `pointer` only for those. It needs the same
permission as a cockpit control. One finger at a time per display: others are ignored until it is up.
The host sends `cancel` (the press ends without a click) when the connection closes or is silent for about
5 s, and when the permission is withdrawn. When two pages hold a display, one of them gets the touches. The
hook gives it to the element at that point as mouse events:

```json
{ "type": "pointer", "display": "wtg3000-gtc-1", "kind": "down", "x": 0.31, "y": 0.97 }
{ "type": "zoom", "display": "efb-tablet-ui", "steps": 1, "x": 0.5, "y": 0.4 }
```

A finger that moves along a list that scrolls (`overflow: auto`, more content than fits) scrolls it instead, and a
scroll ends without a click. For that, a press on a list or on an EFB page waits until the finger lifts, stays 150 ms
or moves another way: some EFB buttons act on `mousedown`. Maps, sliders and charts (`onmousemove`, `onwheel`,
`canvas`, class `slider`, a large `img`) are no list: there the press waits until the finger moves or lifts.

`zoom` becomes one `wheel` event a step (up: zoom in), which the EFB's maps and charts zoom with and lists scroll with. Screens
send it for two fingers and for the mouse wheel, a step for each notch. It needs the
same permission, and is dropped while another connection has a finger on the display.

Two fingers mean the same on every kind of screen (`host/public/two-fingers.js`, `client/lib/two_fingers.dart`,
`screens/src/two_fingers.h`): both down within 350 ms and up again within a second without moving is a tap, which
opens the menu; moved, they are a pinch, a step for each 1.4 times the distance. The first finger's press is
cancelled when the second comes down. On a key or knob each finger counts for itself.

**The EFB** (the sim's tablet; display keys starting with `efb-tablet:`). Its page alone acts on these:

```json
{ "type": "efb", "popOut": true }   // after the page's first layout, and on change (host/src/efb.mjs)
```

- `popOut`: a screen or device shows the EFB (the editor's previews do not count) and the setting is on. True only for a page that holds the EFB display shown (one page, when several hold it): open the page's pop-out window, once each time this becomes true.
- The page reports `{ "type": "efb", "external": true, "popped": true, "w": 1104, "h": 1470 }`: popped out or not, whether by CockpitCast (`popped`), and the size of its view.

Hook to host:

```json
{ "type": "hello", "page": "wtg1000-pfd#1 /Pages/VCockpit/...", "version": "0.1.0" }
{ "type": "instruments", "page": "/Pages/VCockpit/Core/VCockpit.html", "texture": { "w": 1024, "h": 768 },
  "instruments": [ { "key": "wtg1000-pfd#1", "tag": "wtg1000-pfd",
                     "url": "/Pages/VCockpit/Instruments/NavSystems/WTG1000/PFD/WTG1000_PFD.html?Index=1",
                     "templateID": null, "identifier": null, "panel": "vcockpit01",
                     "detail": "{\"href\":\"...\",\"panel\":\"VCockpit01\"}", "w": 1024, "h": 768 } ] }
{ "type": "layout", "displays": [
  { "id": "pfd", "tag": "wtg1000-pfd#1",
    "read": { "x": 0, "y": 0 }, "crop": { "w": 1024, "h": 768 }, "texture": { "w": 1024, "h": 768 }, "touch": true } ] }   // touch: left out when it takes none
```

- `brightness`: `{ "type": "brightness", "displays": { "pfd": 0.758 } }`, the raw value of each table display's
  brightness variable (`b` in the table), sent when it changes (checked every second). Read-only.
- `instruments` is sent after connecting and when the list changes (rescanned every 10 s). Instruments are elements with a `url` under `/pages/vcockpit/instruments/`, or `BaseInstrument` objects in the first two levels under `<vcockpit-panel>`. `w`/`h` are texture pixels. The host learns all of them (at least 32x16) as displays (`host/src/displayRegistry.mjs`) and logs all of them per aircraft (`host/src/instruments.mjs`).
- `panel` is the cockpit panel the page draws (its name in the aircraft's panel.cfg, lower case), `detail` a short JSON text for the host's log. When two pages report the same `key` (the A330's two PFDs, NDs and MCDUs have no index in their url), the host logs both with their `detail` and, when they are on different panels, makes one display per panel, numbered in panel order (`splitCopies()` in `host/src/displayRegistry.mjs`). Which panel holds which copy is kept per aircraft (panel names are only numbers in one aircraft's panel.cfg), and copy 1 keeps the plain `<key>`. The table then holds `<key>@<panel>` entries for the loaded aircraft's copies (it is sent again when the aircraft changes), and `<key>` for copy 1; the hook tries `<key>@<panel>` first, then `<key>`, then the bare tag, and reports the one it used as `tag` in `layout`.
- `layout` lists every display on the page that is in the table. It is sent after connecting and whenever it changes; a display missing from it is gone from that page. All values are texture pixels: page CSS pixels times `devicePixelRatio`. `read` is the display's visible top-left corner, where the hook paints the marker; `crop` is the visible size; `texture` is the page size.
- A page gets the whole table when it connects, so that it can paint at once. After it has sent `instruments` it gets a table with only the entries for its own instruments, and again only when those change.
- The host merges the latest layout per display into CONFIG. CONFIG holds only displays in the loaded cockpit or watched by a client, at most 16. When all 16 entries in capture.dll are taken, it reuses an idle entry that is no longer in CONFIG.

## Tray icon: host and cockpitcast-tray.exe (Windows)

The host starts `tray/build/Release/cockpitcast-tray.exe` and talks to it over the program's stdin and
stdout, one UTF-8 line per message. When the host exits, stdin closes and the tray program exits too.

- Host to tray: `editor <url>`, `monitor <url>` (what the click and the menu open), `support <url>`,
  `status <idle|sim|live> <tooltip>` (lines separated by a literal `\n`; at most 127 characters; sent when
  it changes, checked every 2 s), `update <version>` (a newer version can be installed: menu item and a
  notification), `swap <new cockpitcast.exe>` (launcher mode: stop the host, start that program with
  `--swap` (and `--window` when the CockpitCast window is open), exit; it swaps the two folders and starts CockpitCast again, see
  `host/src/updateFolder.mjs`) and `install <installer path>` (the same with the installer and
  `/SILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /UPDATE=1 /LOG=...`).
- `screens <fields between tabs>`, also host to tray: the menus of the screens, sent when they change. A field is
  `<kind><mark>|<turn>|<text>`. Kind `s` is a screen (mark `-`: grey, no layouts to choose, as while the sim is closed); after it come *Normal* (only the screen id as `<turn>`) and its layouts, `i` in its
  menu and `m` under *More layouts* (displays this cockpit does not have); mark `*`: shown now.
- Tray to host: `quit` (menu *Quit CockpitCast host*; the host shuts down), `update` (menu
  *Install update*) and `turn <screen id> <layout id>`: show that layout on that screen, as a page button does
  (not saved); without a layout id, what it shows normally.

### Web browsers (`/view`) and WebRTC video

`GET /view?screen=<id>` serves the screen page (`public/screen.html`) for a web browser. It connects like a
display app (`hello` with `"window": "browser"`, `"platform": "web"` and a `deviceId` kept in the browser's
storage), so it is listed in Devices and can be paused, identified and allowed to press controls. It loads itself again
when the `version` in `welcome` is another one than at first (the host was updated). Gauges are
drawn in the browser; glass displays come as WebRTC video (`host/src/webrtc.mjs`, with werift):

- `POST /webrtc/offer` `{ "display": "pfd", "maxFps": 30, "page": "<key>" }` → `{ "id": "<viewer id>", "sdp": "<offer>" }`.
  The host makes the offer with all its ICE candidates in it (no trickle), H.264 only (Main `4d001f`,
  then High and Constrained Baseline as fall-backs, `packetization-mode=1`; NACK and PLI).
- `page` is the key from this connection's `welcome`. The host ends the video when that connection closes, or
  when the page sends `{ "type": "stopVideo", "id": "<viewer id>" }`; without `page` it lasts until the video
  connection itself fails, about half a minute after the browser left. A key that is not connected gets 410.
- `POST /webrtc/answer` `{ "id", "sdp" }` → `{ "ok": true }`. The browser's answer, with its candidates.
- `POST /webrtc/stats` (test page only): a short report written to the host log.
- Same-origin requests only, bodies up to 64 KB, at most 16 viewers; a viewer not connected within 20 s is
  dropped. No STUN or TURN server: the host offers its LAN addresses only and contacts nothing outside.
- The video is the same H.264 stream the display apps get (filler data removed); a PLI from the browser asks
  the encoder for a keyframe. A display watched only by browsers is captured and encoded like any other.
- Without a hardware encoder `/webrtc/offer` answers 503, and the page subscribes for JPEG frames instead.

### Components

Instruments and controls people build themselves ([components.md](components.md)).

Client to host:

```json
{ "type": "subscribeComponents" }   // the editor: the components themselves, now and on change
// The next three: accepted from the sim PC only (a component says what a touch does in the cockpit).
{ "type": "saveComponent", "component": { "id": "my-switch", "name": "My switch", "width": 100, "height": 150, "fields": [], "parts": [], "areas": [] }, "renamed": { "old_name": "new_name" } }   // renamed: optional; fields with a new short name, so that layouts keep what they say for them (also one that is saved later with the old names)
{ "type": "deleteComponent", "id": "my-switch" }   // refused while a layout uses it
{ "type": "restoreComponents", "ids": ["knob"] }   // put these back as they came with CockpitCast
{ "type": "recordControls", "on": true }   // the editor's "Find": tell which switches move in the cockpit; sim PC only
```

Host to client:

```json
{ "type": "components", "components": [], "readyMade": { "knob": "same" } }   // readyMade: those that came with CockpitCast: same, changed or deleted here
{ "type": "componentSaved", "id": "my-switch" }
{ "type": "cockpit", "aircraft": "asobo_c172sp_g1000", "controls": ["LIGHTING_BEACON_1"], "all": true }   // after subscribeComponents and on change: the loaded aircraft and its controls (B:); all: no more of them will come
{ "type": "dataErrors", "errors": { "[NO SUCH NAME, bool]": "the sim does not know this value (check the name and the unit)" } }   // after the first dataVars, and on change (also when there are none any more). Where a control stands is not known then: a slider does not move, and a tap to the next position does nothing
{ "type": "recorded", "kind": "control", "name": "FUEL_SELECTOR_1", "key": "[B:FUEL_SELECTOR_1]", "value": 2, "was": 1 }   // kind "value": one of the common sim variables
```

- **In a layout.** Connections get each component item with `options.def`: the component with its fields filled in, and only
  simple parts (`rect`, `ellipse`, `path`, `text`, `image`, `arc`, `scale`, `tape`) and plain colours. Screens draw that and
  need to know nothing else. `def` is missing when the component is deleted: the screen says so. A layout's optional
  `theme` (`black`, `grey`, `blue`, `brown`), or the component's own, is already in those colours.
- **Other aircraft.** Beside `values`, a component item's options (and a group in a component) can have `also`: up to 16
  `{ "values": { "control": "L:BEACON_SW" }, "for": ["aircraft"] }`, and `for` for its own values. The host puts the values for the
  loaded aircraft in `def` (`chosen()` in `host/public/components.js`), and sends `layouts` again when that changes one. Screens
  need not know.
- **Values.** Where a part has a value it is a formula of sim values (`host/public/values.js`), for example
  `[GEAR HANDLE POSITION, bool]`. The screen puts the formulas of its layout in `subscribeData`'s `vars` (at most 1024),
  and sends the message again when they change. `dataVars` then lists the gauges' values followed by those formulas; `data`
  has their results in the same order. A formula that cannot be used is left out and is in `dataErrors`. For
  all screens together the host reads at most 800 different sim values; formulas that need more are in `dataErrors` too.
  No result is larger than 10¹⁵.
- **Touch areas** (`def.areas`): `press` (`events`; with `release` it is a `hold`; `repeat` in ms), `choose` (`value`,
  `positions` with a `value`, a place and `events`; `tap`: `nearest`, `next` or `updown`; `cover`: in the first position
  one tap opens the cover, the next one within 5 s counts), `turn` (`inc`, `dec`, `incInner`,
  `decInner`, `push`: like a layout's knob) and `slide` (`value`, `min`, `max`, `step`, `events` with `{}` for the
  position). The events of one touch go out as one `press` (`events`), which counts as one.
- When `data` stops for 2 s, a component that shows any value is dark and says NO DATA.

## HTTP


- `GET /api/instruments`: instruments in the loaded cockpit (largest first, with `capturedAs`) and everything seen per aircraft.
- `GET /api/displays`: all displays (built-in and learned) and those present in the loaded cockpit.
- `POST /api/displays` (sim PC only): `{ "key": "<instrument key>" }` adds an instrument as a display; `{ "id", "name"?, "primary"? }` changes a learned one; `{ "id", "forget": true }` removes it.
- `GET /thumb/<id>.jpg`: the last picture saved of a display (any client; 404 if none). The host saves one at most once a minute while a display is captured. It takes one of each display in the loaded cockpit after `refreshPictures`, and, only while an editor is open, by itself of a display that has none yet. Otherwise nothing is captured beyond what clients watch. With `?t=<thumbAt>` the browser may keep the picture.
- `GET /api/status`: JSON with host info, sim, capture, hook and injector state, capture sources with their STATS, layouts, the current CONFIG, displays and connected clients.
- `GET /screen?screen=<id>`: one screen's layout, full window (steam gauges with live data; glass parts as
  pictures). The local screen viewer shows it for screens set to "On this PC" while they show a layout. It
  connects like a client with `hello` `role: "local"`: such connections are not listed as display apps.
- `GET /asset/<sha1>.(png|jpg|webp)`: a picture of a component (any client). The name is the hash of its content.
- For the component editor (sim PC only): `GET /api/cockpit-values` (common sim variables, and the controls of the loaded
  aircraft with their positions), `POST /api/check-component` (what in it cannot work), `POST /api/asset` (a picture; answers
  its name), `POST /api/export` and `POST /api/import` (components and layouts as one file).
- `POST /api/inject` (localhost only): inject capture.dll now, skipping the wait for a live flight.
- `POST /api/capture/shutdown` (localhost only): send SHUTDOWN to every capture source.
- `GET /start-screens.cmd`: the start file for a Windows PC that opens its screens by itself (`host/public/start-screens.cmd`, with
  this host's addresses put in by `host/src/startFile.mjs`). It opens `/view?pc` in full screen on each monitor: `pc` tells the
  page that one page pixel is one pixel of the monitor.
- `GET /view?screen=<id>`: a screen in a web browser (above). `GET /webrtc-test`: a test page that plays one
  display as WebRTC video with statistics.
- `GET /`: debug monitor page (for testing only; real clients are apps).
