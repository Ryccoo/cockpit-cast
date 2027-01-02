// CockpitCast host: entry point.
//   capture.dll <--(named pipe, two-way)--> CaptureLink --> FrameHub --> ClientServer --(WebSocket)--> client apps
//   Community hook --(WebSocket /hook)--> HookServer --> layouts --+
//   client subscriptions ------------------------------------------+--> CaptureConfig --> CONFIG to capture.dll
//   SimConnect --> SimMonitor --> Injector (loads capture.dll once the flight is live)
//   Community hook (every instrument page) --> InstrumentLog (what else the cockpit could stream)
//   Tray icon (Windows): shows the host is running; click opens the layout editor
//   button on a CockpitCast screen --> ClientServer --> Control (on? allowed?) --> HookServer --> Community hook --> cockpit

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.mjs';
import { FrameHub } from './frameHub.mjs';
import { CaptureConfig } from './captureConfig.mjs';
import { CaptureLink } from './captureLink.mjs';
import { HookServer } from './hookServer.mjs';
import { Injector } from './injector.mjs';
import { ClientServer } from './clientServer.mjs';
import { SimMonitor } from './sim.mjs';
import { FakeData } from './fakeData.mjs';
import { LayoutStore } from './layouts.mjs';
import { ComponentStore, MAX_ASSET, problems, validate as validateComponent } from './components.mjs';
import { COMMON_VARS } from './commonVars.mjs';
import { Screens } from './screens.mjs';
import { InstrumentLog } from './instruments.mjs';
import { DisplayRegistry } from './displayRegistry.mjs';
import { DisplayCatalog } from './catalog.mjs';
import { SIMVARS } from './simvars.mjs';
import { advertise } from './discovery.mjs';
import { Tray } from './tray.mjs';
import { Updater } from './updater.mjs';
import { tellWindows } from './updateFolder.mjs';
import { HookSetup, isElevated } from './hookSetup.mjs';
import { LocalScreens } from './localScreens.mjs';
import { VideoEncoders } from './video.mjs';
import { WebRtcViewers } from './webrtc.mjs';
import { Control } from './control.mjs';
import { Efb } from './efb.mjs';
import { finishSaving } from './files.mjs';
import { logToConsole, logToFile, makeLog } from './log.mjs';

const cfg = loadConfig();
if (Tray.parented) logToConsole(false); // stdout is the tray launcher's channel
logToFile(cfg.logFile);
const log = makeLog('host');
const { version, funding } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// Glass displays: built in (config/displays.json) plus those learned on this computer as cockpits are flown.
const registry = new DisplayRegistry({ builtIn: cfg.displays, dataDir: cfg.dataDir });
const hub = new FrameHub(registry.all());
const hook = new HookServer({ registry });
// Buttons on CockpitCast screens press cockpit controls: off until switched on in Settings.
const sim = new SimMonitor();
const dataSource = cfg.fakeData ? new FakeData() : sim;
const control = new Control({ dataDir: cfg.dataDir, hook, apMode: () => sim.apMode(), cockpit: dataSource.values });
const captureConfig = new CaptureConfig(cfg, { registry, present: () => hook.present() });
// Video for devices that can play it: H.264 from the graphics card (encoder/), fed from shared textures.
const video = new VideoEncoders({ cfg, captureConfig });
// The same video for web browsers (tablets, phones): WebRTC.
const webrtc = new WebRtcViewers({ video, hasDisplay: (id) => !!hub.get(id) });
const capture = new CaptureLink({ hub, captureConfig, heartbeatMs: cfg.heartbeatMs });
const injector = new Injector({ cfg, sim, capture });
// The sim's own tablet on a screen: popped out and minimized when that is on (a setting, off by default).
let deviceDisplays = new Set();
const efb = new Efb({ dataDir: cfg.dataDir, hook, sim, captureConfig, devices: () => deviceDisplays, windowTool: (args) => injector.window(args) });
const layouts = new LayoutStore(cfg.dataDir);
const components = new ComponentStore(cfg.dataDir); // built by people, from parts
const instruments = new InstrumentLog({ dataDir: cfg.dataDir, sim, hook, registry });
// (expand: the displays in the components of a layout count too.)
const layoutDisplays = (id) => { const l = layouts.list().find((x) => x.id === id); return l ? components.expand([l])[0].gauges.filter((g) => g.type === 'glass').map((g) => g.options?.display).filter(Boolean) : null; };
const screens = new Screens({ cfg, sim, hook, registry, instruments, layoutDisplays });
// Screens set to "On this PC": borderless windows of the local screen viewer, fed straight from the GPU.
const localScreens = new LocalScreens({ cfg, screens, captureConfig, brightness: (id) => hub.list().find((d) => d.id === id)?.brightness ?? 1, touch: (id) => control.enabled && hook.touchable(id) });
// A finger or the mouse on a glass display there: like any page on this PC.
const localTouch = { local: true };
let localRefused = null;
function localAnswer(why) {
  if (why === localRefused) return;
  localRefused = why;
  if (why) log.info(`a touch on a local screen was not passed on: ${why}`);
}
localScreens.on('pointer', (m) => {
  const why = control.pointer(localTouch, m);
  if (m.kind === 'down') localAnswer(why);
});
localScreens.on('zoom', (m) => localAnswer(control.zoom(localTouch, m)));
localScreens.on('stopped', () => control.left(localTouch));
hub.on('displays', () => localScreens.update());
screens.localMonitors = () => localScreens.monitors;
screens.localState = () => localScreens.state();
screens.localOnTop = () => localScreens.onTop;
screens.localKnobs = () => localScreens.knobs;
localScreens.layoutName = (id) => layouts.list().find((l) => l.id === id)?.name ?? null;
// For the editor's Insert window: displays by aircraft, with a saved picture of each.
const catalog = new DisplayCatalog({ registry, instruments, hook, sim, hub, dataDir: cfg.dataDir });
registry.on('change', () => {
  hub.sync(registry.all());
  captureConfig.update();
});
hook.on('status', () => {
  captureConfig.update();
  hub.setTouch(hook.touchIds());
});
for (const event of ['frame', 'same']) hub.on(event, (d) => captureConfig.frameSeen(d.id)); // previews taking turns move on
// Cockpit brightness: the sim dims a 3D screen by a light level (0 to "full"), not the picture we capture.
// The level goes with the square of the G1000's own setting (30% in its setup menu: about 0.16 of 2), so
// the setting is sqrt(level / full). Screens multiply the picture by it, but never below MIN_BRIGHTNESS:
// the sim brightens its picture at night (the camera adapts), a monitor in the room does not, so the
// cockpit's night setting would be hard to read on it.
const MIN_BRIGHTNESS = 0.4;
hook.on('brightness', (raw) => {
  const levels = {};
  for (const [id, v] of Object.entries(raw)) {
    const full = registry.get(id)?.brightness?.full;
    if (full > 0) levels[id] = MIN_BRIGHTNESS + (1 - MIN_BRIGHTNESS) * Math.sqrt(Math.min(1, Math.max(0, v / full)));
  }
  hub.setBrightness(levels);
});
// What capture.dll captures: what clients watch, plus for a moment what the catalog takes a picture of.
let clientWanted = new Map();
function pushWanted() {
  const w = new Map(clientWanted);
  for (const [id, fps] of catalog.wanted()) if (!w.has(id)) w.set(id, fps);
  captureConfig.setWanted(w);
}
catalog.on('wanted', pushWanted);

// Sent to client apps (keep small: it is broadcast on every change).
const updater = new Updater({ cfg, version });
// Running as administrator: some folders (a Store app's Community folder) can then be refused. Warned
// about in the log, the monitor and the editor's Sim add-on tab.
let elevated = false;
isElevated().then((e) => {
  elevated = e;
  if (e) log.warn('running as administrator: start CockpitCast normally (not "Run as administrator"); an elevated copy can be refused the sim\'s Community folder');
});
const getStatus = () => ({ sim: sim.status(), capture: { ...capture.status(), injector: injector.status().state }, hook: hook.status(), control: control.status(), efb: efb.status(), update: updater.info(), elevated });
// Extra detail for /api/status only.
const getDetail = () => ({
  injector: injector.status(),
  sources: capture.detail(),
  hookLayouts: hook.detail(),
  captureConfig: captureConfig.current,
  screens: screens.list(),
  localScreens: localScreens.status(),
  video: video.status(),
  gaugeData: {
    source: cfg.fakeData ? 'fake' : 'simconnect',
    frames: sim.dataCount,
    // Latest values by key (only while some client shows gauges), for checking against the cockpit.
    latest: latestGauge ? Object.fromEntries(SIMVARS.map((v, i) => [v.key, Math.round(latestGauge[i] * 1000) / 1000])) : null,
  },
});

const clients = new ClientServer({
  port: cfg.port,
  hub,
  getStatus,
  getDetail,
  version,
  layouts,
  components,
  simValues: dataSource.values,
  screens,
  catalog,
  control,
  efb,
  video,
  webrtc,
  maxDataHz: cfg.maxDataHz,
  dataDir: cfg.dataDir,
  onWanted: (w, devices) => {
    clientWanted = w;
    deviceDisplays = devices;
    pushWanted();
    efb.update();
  },
  onDataWanted: (w) => dataSource.setDataWanted(w),
  onInstallUpdate: () => installUpdate(),
  onSetUpdateBeta: (on) => updater.setBeta(on),
  onCheckUpdate: () => updater.check(),
  onSetLocalScreens: (msg) => {
    if (typeof msg.on === 'boolean') localScreens.setEnabled(msg.on);
    if (typeof msg.onTop === 'boolean') localScreens.setOnTop(msg.onTop);
    if (msg.knobs && typeof msg.knobs === 'object') localScreens.setKnobs(msg.knobs);
  },
});
let latestGauge = null;
dataSource.on('data', (values) => {
  latestGauge = values;
  clients.pushData(values);
});
layouts.on('change', () => clients.broadcastLayouts());
screens.on('change', (s) => clients.broadcastScreens(s));
localScreens.on('monitors', () => clients.broadcastScreens(screens.list()));
localScreens.on('state', () => clients.broadcastScreens(screens.list()));
clients.addUpgrade('/hook', hook.wss);
clients.addApi('GET', '/api/instruments', () => instruments.report());
clients.addApi('GET', '/api/displays', () => ({ displays: registry.all(), present: [...hook.present()] }));
// Body: { key } adds an instrument by hand; { id, name?, primary? } changes a learned display; { id, forget: true }.
clients.addApi('POST', '/api/displays', async (req) => {
  const body = await readJson(req);
  if (body.key) {
    const i = instruments.report().current.find((x) => x.key === body.key) ?? { key: body.key };
    return registry.add(i, instruments.aircraft, 'added by hand');
  }
  if (body.forget) return registry.forget(body.id) ?? { ok: true };
  return registry.update(body.id, { name: body.name, primary: body.primary });
});
clients.addApi('POST', '/api/inject', () => injector.injectNow());
// The editor's Sim add-on tab: where the Community hook is, and reinstalling it (see hookSetup.mjs).
const hookSetup = new HookSetup({ cfg, hook, version });
// ?sim= or { sim }: '2024' (default) or '2020'.
const simParam = (req) => new URL(req.url, 'http://localhost').searchParams.get('sim');
clients.addApi('GET', '/api/hook-setup', (req) => hookSetup.status(simParam(req)));
clients.addApi('POST', '/api/hook-setup/reinstall', async (req) => {
  const b = await readJson(req);
  return hookSetup.reinstall(b.community, b.sim);
});
clients.addApi('POST', '/api/hook-setup/save', async (req) => {
  const b = await readJson(req);
  return hookSetup.save(b.community, b.sim);
});
clients.addApi('POST', '/api/hook-setup/build', async (req) => hookSetup.build((await readJson(req)).sim));
clients.addApi('POST', '/api/hook-setup/open-built', async (req) => hookSetup.openBuilt((await readJson(req)).sim));
// The monitor's Troubleshooting section: open the logs folder in Explorer (on this PC; Windows).
clients.addApi('POST', '/api/open-logs', () => {
  const dir = path.dirname(cfg.logFile);
  fs.mkdirSync(dir, { recursive: true });
  if (process.platform === 'win32') spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
  return { ok: process.platform === 'win32', dir };
});
// The monitor's Troubleshooting section: this PC's paths, for commands people can paste into PowerShell.
clients.addApi('GET', '/api/troubleshoot', async () => {
  const h = await hookSetup.status();
  return {
    node: process.execPath,
    setupHook: path.join(cfg.root, 'hook', 'setup-hook.mjs'),
    logs: path.dirname(cfg.logFile),
    community: h.community,
    from: h.from,
    elevated: h.elevated,
  };
});
// Settings' "Start CockpitCast when I sign in to Windows": the sign-in shortcut setup makes too (its
// "startup" task), started with --background (tray icon only). Installed copies only (cockpitcast.exe).
const startupLink = path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'CockpitCast.lnk');
clients.addApi('GET', '/api/startup', () => ({ on: process.platform === 'win32' ? fs.existsSync(startupLink) : null }));
clients.addApi('POST', '/api/startup', async (req) => {
  const on = !!(await readJson(req)).on;
  if (!on) {
    fs.rmSync(startupLink, { force: true });
    log.info('start with Windows: off');
    return { on: fs.existsSync(startupLink) };
  }
  const exe = path.join(cfg.root, 'cockpitcast.exe');
  if (process.platform !== 'win32' || !fs.existsSync(exe)) throw new Error('Only an installed CockpitCast can start with Windows.');
  await new Promise((resolve, reject) => {
    const ps = "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:CC_LNK); $s.TargetPath = $env:CC_EXE; $s.Arguments = '--background'; $s.WorkingDirectory = $env:CC_DIR; $s.Save()";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20_000, env: { ...process.env, CC_LNK: startupLink, CC_EXE: exe, CC_DIR: cfg.root } },
      (err, _out, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve()));
  });
  log.info('start with Windows: on');
  return { on: fs.existsSync(startupLink) };
});
clients.addApi('POST', '/api/capture/shutdown', () => {
  capture.shutdownSources();
  return { ok: true };
});
// The component editor: what can be shown and moved in the cockpit loaded now, what is wrong in a component,
// pictures, and files to give to other people.
clients.addApi('GET', '/api/cockpit-values', () => ({ aircraft: sim.status().title ?? sim.status().aircraft, controls: dataSource.values.controls(), common: COMMON_VARS }));
clients.addApi('POST', '/api/check-component', async (req) => {
  const { component, values } = await readJson(req, 1024 * 1024);
  return { problems: problems(validateComponent(component), values) };
});
clients.addApi('POST', '/api/asset', async (req) => ({ asset: components.addAsset(await readBytes(req, MAX_ASSET)) }));
clients.addApi('POST', '/api/export', async (req) => {
  const b = await readJson(req);
  const all = layouts.list();
  // With the pages its buttons go to: elsewhere they work too.
  return components.exportFile({ components: b.components, layouts: components.withTheirPages(all.filter((l) => b.layouts?.includes(l.id)), all) });
});
clients.addApi('POST', '/api/import', async (req) => components.importFile(await readJson(req, 64 * 1024 * 1024), layouts));
hook.on('layouts', (l) => captureConfig.setLayouts(l));

function readBytes(req, max) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (c) => {
      if ((size += c.length) <= max) parts.push(c); // the rest is read and dropped: the answer can say why
    });
    req.on('end', () => (size > max ? reject(new Error(`too large: at most ${Math.round(max / 1024)} KB`)) : resolve(Buffer.concat(parts))));
    req.on('error', reject);
  });
}

async function readJson(req, max = 65536) {
  const text = (await readBytes(req, max)).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error('body must be JSON');
  }
}

let lastStatus = '';
function statusChanged() {
  const s = getStatus();
  delete s.sim.liveForSec; // changes every second; not worth a broadcast
  const json = JSON.stringify(s);
  if (json === lastStatus) return;
  lastStatus = json;
  clients.broadcastStatus();
}
for (const src of [sim, capture, hook, injector]) src.on('status', statusChanged);
control.on('change', () => {
  statusChanged();
  localScreens.update(); // which of them take touches
});
efb.on('change', statusChanged);
updater.on('change', (u) => {
  statusChanged();
  tray.setUpdate(u.available && u.canInstall ? u.latest : null);
});
// The injector waits on liveForSec, which changes without an event.
sim.on('status', () => injector.tick());

log.info(`CockpitCast host ${version} starting (log: ${cfg.logFile})`);
try {
  await clients.start();
} catch (err) {
  log.error(`cannot listen on port ${cfg.port}: ${err.message}`);
  process.exit(1);
}
if (cfg.isolated) log.info('isolated (tests): no sim, capture, injector, mDNS, tray, updates or local screens');
else {
  capture.start();
  sim.start();
  injector.start();
}
const mdns = cfg.isolated ? null : advertise(cfg.port);
const tray = new Tray({
  exe: cfg.trayPath,
  port: cfg.port,
  supportUrl: funding?.url ?? null,
  getState: () => {
    const s = sim.status();
    const live = hub.list().filter((d) => d.live);
    const { editors, monitors } = clients.setupInfo();
    const pages = [editors && 'editor', monitors && 'monitor'].filter(Boolean).join(' and ');
    return {
      level: live.length ? 'live' : s.connected ? 'sim' : 'idle',
      lines: [
        s.connected ? `Sim: ${s.inFlight ? s.aircraft ?? 'in flight' : 'in the menu'}` : 'Sim: not running',
        // Streaming: only what client screens show is captured. Setup: an editor or monitor page is
        // open and visible, and previews are captured too.
        `Capturing: ${live.length ? live.map((d) => d.name).join(', ') : 'nothing'}${pages ? ' (window open: previews too)' : ''}`,
        appsLine(clients.appsInfo()),
      ],
    };
  },
});
tray.on('quit', shutdown);
tray.on('local-toggle', () => localScreens.setEnabled(!localScreens.enabled));
localScreens.on('open', () => tray.showApp());
localScreens.on('state', (s) => tray.setLocal(s));
tray.setLocal(localScreens.state());
// The layouts of each screen in its menu. Many of these events come together while a cockpit loads: once for all of them.
let trayAsked = false;
function trayScreens() {
  if (trayAsked || !(cfg.tray || Tray.parented)) return;
  trayAsked = true;
  setImmediate(() => {
    trayAsked = false;
    tray.setScreens(screens.choices(layouts.list(), (id) => registry.get(id)?.name ?? id));
  });
}
for (const src of [screens, layouts, components, registry]) src.on('change', trayScreens);
for (const src of [sim, hook]) src.on('status', trayScreens); // the sim opens or closes, other displays in the cockpit
dataSource.values.on('fitted', trayScreens); // other controls, so components can show other displays
trayScreens();
tray.on('turn', (screen, layout) => {
  const why = clients.showLayout(screen, layout);
  if (why) log.info(`screen ${screen} does not show layout ${layout || '(normal)'}: ${why}`);
});
tray.on('update', () => installUpdate().catch((e) => log.warn(`update failed: ${e.message}`)));
if (cfg.tray || Tray.parented) tray.start();
updater.start();
updater.afterStart(async () => {
  await tellWindows(cfg.root, version).catch((e) => log.warn(`version in the list of apps: ${e.message}`));
  await hookSetup.afterUpdate();
}).catch((e) => log.warn(`after the update: ${e.message}`));
if (!cfg.isolated) localScreens.start();

// Install the newer version: download and check it, tell the client apps to update themselves too,
// then hand over to the new version or the installer, which starts CockpitCast when done (see updater.mjs).
let installing = false;
async function installUpdate() {
  if (installing) return;
  installing = true;
  try {
    // The displays would stop in the middle of a flight, and the sim loads a new hook only when it starts.
    const whyNot = async () => {
      const sim = cfg.isolated ? null : await hookSetup.runningSim();
      return sim && `${sim} is running. Close it, then try again.`;
    };
    const next = await updater.download({ swap: !!tray.parent, whyNot });
    clients.broadcast({ type: 'update' });
    updater.installing();
    setTimeout(() => {
      // The tray launcher stops the host, starts what comes next and exits; otherwise the host does it.
      if (next.swap) tray.swap(next.swap);
      else if (tray.parent) tray.install(next.setup);
      else {
        updater.runInstaller(next.setup);
        shutdown();
      }
    }, 1500); // let the pages and clients get the news
  } catch (e) {
    installing = false;
    throw e;
  }
}
log.info(`ready. CockpitCast window: http://localhost:${cfg.port}/`);

// "Devices: 2 (1 paused)": display apps and web browsers, not the editor or monitor pages.
function appsLine({ apps, paused }) {
  return `Devices: ${apps}${paused ? ` (${paused} paused)` : ''}`;
}

async function shutdown() {
  log.info('shutting down');
  control.close(); // while the sim can still be told
  instruments.close();
  finishSaving(); // before all that can take long: the tray ends this program after 5 s
  updater.close();
  localScreens.close();
  webrtc.close();
  video.close();
  tray.close();
  await Promise.race([efb.close(), new Promise((r) => setTimeout(r, 3000))]);
  injector.close();
  screens.close();
  catalog.close();
  if (dataSource !== sim) dataSource.close();
  sim.close();
  capture.close();
  captureConfig.close();
  hook.close();
  clients.close();
  hub.close();
  if (mdns) await Promise.race([mdns.close(), new Promise((r) => setTimeout(r, 1000))]);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
