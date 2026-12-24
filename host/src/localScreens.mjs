// Local screens on the sim PC: screens set to "On this PC" are shown by cockpitcast-screens.exe (screens/),
// one borderless window per screen on any part of any monitor (full, a half), so no display app is needed
// on the sim PC. Glass displays reach it as shared GPU textures straight from capture.dll (zero copy; see
// capture/src/localshare.h); this module tells capture.dll which displays are wanted locally.
// Steam-gauge layouts are shown as the host's /screen page in a browser view (WebView2).
//
// The viewer is started with the host (Windows, when built or installed) and reports the monitors; the
// editor's Screens tab offers them. It is restarted if it exits, and ends when the host ends.
//
// On/off for all local screens at once (tray menu "Show local screens", the editor's Screens tab), so the
// screens' monitors and areas stay set: off closes the windows and stops the local copies in capture.dll.
// Remembered in <dataDir>/local-screens.json, with the mode: always on top (default; covers the taskbar,
// not in Alt+Tab) or normal windows (in Alt+Tab and on the taskbar), and how knobs behave on them
// (KNOB_DEFAULTS; Settings › Knobs; the app has the same settings per device).

import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { makeLog } from './log.mjs';

const log = makeLog('local');

// Knobs on local screens (screen.html): how long a tapped knob stays selected (0: until a tap elsewhere),
// whether a drag anywhere turns it, whether tapping a selected single knob deselects it.
export const KNOB_DEFAULTS = Object.freeze({ holdSeconds: 5, dragAnywhere: true, tapDeselects: true });
const HOLD_CHOICES = [3, 5, 10, 30, 0];
/// Valid values from k; the rest from base.
export function knobOptions(k, base = KNOB_DEFAULTS) {
  return {
    holdSeconds: HOLD_CHOICES.includes(k?.holdSeconds) ? k.holdSeconds : base.holdSeconds,
    dragAnywhere: typeof k?.dragAnywhere === 'boolean' ? k.dragAnywhere : base.dragAnywhere,
    tapDeselects: typeof k?.tapDeselects === 'boolean' ? k.tapDeselects : base.tapDeselects,
  };
}

export class LocalScreens extends EventEmitter {
  constructor({ cfg, screens, captureConfig, brightness = () => 1, touch = () => false }) {
    super();
    this.touch = touch; // display id -> does it take a finger (then the viewer sends touches)
    this.brightness = brightness; // display id -> 0-1, how bright the cockpit shows it
    this.cfg = cfg;
    this.screens = screens;
    this.captureConfig = captureConfig;
    this.monitors = [];
    this.stats = null;
    this.proc = null;
    this.last = '';
    this.closing = false;
    this.file = path.join(cfg.dataDir, 'local-screens.json');
    this.enabled = true;
    this.onTop = true;
    this.knobs = { ...KNOB_DEFAULTS };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.enabled = saved.enabled !== false;
      this.onTop = saved.onTop !== false;
      this.knobs = knobOptions(saved.knobs);
    } catch {}
    this.lastState = '';
    screens.on('change', () => this.update());
  }

  /// 'none' (no screen set to "On this PC"), 'on' or 'off'.
  state() {
    const configured = this.screens.list().some((s) => s.local && Number.isInteger(s.local.monitor));
    return !configured ? 'none' : this.enabled ? 'on' : 'off';
  }

  setEnabled(on) {
    this.enabled = !!on;
    this.save();
    log.info(`local screens ${this.enabled ? 'on' : 'off'}`);
    this.update();
  }

  setOnTop(on) {
    this.onTop = !!on;
    this.save();
    log.info(`local screens: ${this.onTop ? 'always on top' : 'normal windows'}`);
    this.lastState = ''; // tell the editor
    this.update();
  }

  setKnobs(k) {
    const before = JSON.stringify(this.knobs);
    this.knobs = knobOptions(k, this.knobs);
    if (JSON.stringify(this.knobs) === before) return;
    log.info(`local screens: knobs stay selected ${this.knobs.holdSeconds ? `${this.knobs.holdSeconds} s` : 'until a tap elsewhere'}, drag anywhere ${this.knobs.dragAnywhere ? 'on' : 'off'}, tap to deselect ${this.knobs.tapDeselects ? 'on' : 'off'}`);
    this.save();
    this.lastState = ''; // tell the pages (the screens list carries it)
    this.update();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ enabled: this.enabled, onTop: this.onTop, knobs: this.knobs }, null, 2) + '\n');
    } catch (e) {
      log.warn(`cannot save ${this.file}: ${e.message}`);
    }
  }

  start() {
    if (process.platform !== 'win32') return;
    if (!fs.existsSync(this.cfg.screensPath)) return void log.info(`local screens off: ${this.cfg.screensPath} not found`);
    this.spawn();
  }

  spawn() {
    const p = spawn(this.cfg.screensPath, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc = p;
    this.last = '';
    p.on('error', (e) => log.warn(`local screens: ${e.message}`));
    p.stdin.on('error', () => {});
    readline.createInterface({ input: p.stdout }).on('line', (line) => this.onLine(line));
    p.on('exit', (code) => {
      if (this.proc === p) this.proc = null;
      this.emit('stopped');
      if (this.closing) return;
      log.warn(`local screen viewer exited (${code}); starting it again in 5 s`);
      setTimeout(() => !this.closing && !this.proc && this.spawn(), 5000);
    });
    this.update();
  }

  onLine(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.type === 'monitors') {
      this.monitors = Array.isArray(m.monitors) ? m.monitors : [];
      log.info(`monitors: ${this.monitors.map((x) => `${x.index + 1}=${x.w}x${x.h}${x.primary ? ' (main)' : ''}`).join(', ')}`);
      this.emit('monitors', this.monitors);
      this.update();
    } else if (m.type === 'stats') this.stats = m;
    else if (m.type === 'log') log.info(`viewer: ${m.message}`);
    else if (m.type === 'pointer' || m.type === 'zoom') this.emit(m.type, m);
    else if (m.type === 'action' && m.action === 'off') this.setEnabled(false);
    else if (m.type === 'action' && m.action === 'open') this.emit('open');
  }

  /// The viewer's windows: screens set to show on this PC, with what each one shows now.
  windows() {
    const out = [];
    for (const s of this.screens.list()) {
      const l = s.local;
      if (!l || !Number.isInteger(l.monitor)) continue;
      out.push({
        id: s.id,
        monitor: l.monitor,
        area: l.area ?? 'full',
        fit: l.fit ?? 'contain',
        // A glass display: drawn by the viewer straight from the GPU. A layout: the viewer shows the host's
        // /screen page for this screen (steam gauges with live data; public/screen.html) in a browser view.
        display: s.show?.kind === 'display' ? s.show.id : null,
        brightness: s.show?.kind === 'display' ? this.brightness(s.show.id) : 1,
        touch: s.show?.kind === 'display' && this.touch(s.show.id),
        page: s.show?.kind === 'layout' ? `http://127.0.0.1:${this.cfg.port}/screen?screen=${encodeURIComponent(s.id)}` : null,
        label: s.name,
        onTop: this.onTop,
        note: null,
      });
    }
    return out;
  }

  update() {
    const windows = this.enabled ? this.windows() : [];
    const state = this.state();
    if (state !== this.lastState) {
      this.lastState = state;
      this.emit('state', state);
    }
    const local = new Map();
    for (const w of windows) if (w.display) local.set(w.display, this.cfg.localFps);
    this.captureConfig.setLocal(local);
    if (!this.proc) return;
    const json = JSON.stringify({ type: 'windows', windows });
    if (json === this.last) return;
    this.last = json;
    log.info(windows.length ? `showing ${windows.map((w) => `screen ${w.id} on monitor ${w.monitor + 1} (${w.area}): ${w.display ?? (w.page ? 'layout' : '-')}`).join('; ')}` : 'no local screens');
    this.proc.stdin.write(json + '\n');
  }

  status() {
    return { running: !!this.proc, enabled: this.enabled, state: this.state(), monitors: this.monitors, stats: this.stats };
  }

  close() {
    this.closing = true;
    try {
      this.proc?.stdin.end();
    } catch {}
  }
}
