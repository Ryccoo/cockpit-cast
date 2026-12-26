// The sim's own tablet (EFB) on a CockpitCast screen. Its texture in the cockpit is small (468x696); screens
// show that picture scaled up. With "Pop out the EFB automatically" on (off by default), while a screen or
// device shows it, the page's own pop-out command opens it in a window, which is made large (POP_OUT) and
// minimized: sharp, and the sim keeps drawing it at full rate. The window is closed again when nobody shows
// the EFB. A pop-out the person made is captured as it is and never resized or closed. Either way the picture
// comes from the sim's texture, never from the window.
//
// The settings are kept in %LOCALAPPDATA%\CockpitCast\efb.json: { popOut, apps }

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { makeLog } from './log.mjs';

const log = makeLog('efb');
// How large apps on the EFB look. The sim's own pages grow with the window, but apps of others often have letters
// of a fixed size: the smaller the window, the larger they are on a tablet, and the less sharp is everything.
// 3:4 like most tablets; turned when the EFB is horizontal.
const POP_OUT = { small: { w: 1536, h: 2048 }, medium: { w: 1104, h: 1472 }, large: { w: 768, h: 1024 } };
const known = (size) => typeof size === 'string' && Object.hasOwn(POP_OUT, size);
const OPENING_MS = 2000; // how long quitting waits for a pop-out that was just asked for
const STOP_MS = 5000; // a device that reconnects or a page that reloads does not close the window

export class Efb extends EventEmitter {
  /// windowTool: (args) => Promise<{ ok, error }>, cockpitcast-injector's "window" command for the sim.
  /// devices: () => ids of the displays that devices (not the editor's pages) show as pictures.
  constructor({ dataDir, hook, sim, captureConfig, windowTool, devices = () => [] }) {
    super();
    Object.assign(this, { hook, sim, captureConfig, windowTool, devices });
    this.file = dataDir ? path.join(dataDir, 'efb.json') : null;
    this.popOut = false;
    this.apps = 'small';
    try {
      if (this.file && fs.existsSync(this.file)) {
        const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.popOut = saved.popOut === true;
        if (known(saved.apps)) this.apps = saved.apps;
      }
    } catch (e) {
      log.warn(`cannot read ${this.file} (${e.message}); the EFB is not popped out`);
    }
    this.shown = false;
    this.ids = []; // the EFB displays shown (kept while shown is)
    this.state = { external: false, popped: false, w: 0, h: 0 }; // from the hook
    this.handle = null; // our pop-out's window, once known
    this.popOuts = 0; // counts our pop-outs that went away: a call for one says nothing about the next
    this.askedAt = 0; // when a pop-out that is not open yet was asked for
    this.closing = false; // CockpitCast quits
    this.sized = null; // the size (of POP_OUT) our pop-out was given; it is minimized since
    this.busy = false;
    this.running = null; // resolves when the running call ends
    this.failures = 0; // in a row
    this.timer = null;
    this.retry = null;
    captureConfig.on('change', () => this.update());
    sim.on('status', () => this.update());
    hook.on('efb', (s) => this.onState(s));
  }

  setPopOut(on) {
    if (this.popOut === !!on) return;
    this.popOut = !!on;
    log.info(`pop out the EFB automatically: ${this.popOut ? 'on' : 'off'}`);
    this.changed();
  }

  /// How large apps look: small, medium or large. A pop-out of ours that is open changes at once.
  setApps(size) {
    if (this.apps === size || !known(size)) return;
    this.apps = size;
    log.info(`apps on the EFB: ${size}`);
    this.changed();
  }

  changed() {
    if (this.file) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(this.file, JSON.stringify({ popOut: this.popOut, apps: this.apps }));
      } catch (e) {
        log.warn(`cannot save ${this.file}: ${e.message}`);
      }
    }
    this.emit('change');
    this.send();
    this.window();
  }

  /// Does a screen or a device show the EFB? The editor's previews and the catalog's short grabs do not
  /// count: they must not change anything in the sim.
  showing() {
    const { local, video } = this.captureConfig;
    const ids = [...new Set([...local.keys(), ...video.keys(), ...this.devices()])].filter((id) => this.hook.isEfb(id));
    if (ids.length) this.ids = ids;
    return ids.length > 0;
  }

  update() {
    if (this.closing) return;
    const now = this.showing();
    if (now) {
      clearTimeout(this.timer);
      this.timer = null;
      this.shown = true;
    } else if (this.shown && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.shown = this.showing();
        this.send();
        this.window();
      }, STOP_MS);
      this.timer.unref?.();
    }
    this.send();
    if (!this.retry) this.window(); // else soon: this runs on every change of anything
  }

  /// Pop out only in a flight: in the menus the sim closes its windows by itself.
  wantsPopOut() {
    return !this.closing && this.shown && this.popOut && this.sim.status().inFlight === true;
  }

  send() {
    const popOut = this.wantsPopOut();
    if (popOut && !this.asking && !this.state.external) this.askedAt = Date.now();
    this.asking = popOut;
    this.hook.setEfb({ popOut }, this.ids);
  }

  onState(state) {
    if (state.external !== this.state.external) log.info(state.external ? `popped out${state.popped ? '' : ' by the user'}, ${state.w}x${state.h}` : 'back in the cockpit');
    this.state = state;
    if (state.external) this.askedAt = 0;
    if (!state.popped) {
      this.popOuts++;
      this.sized = null;
      this.handle = null;
      this.failures = 0;
    }
    this.window();
  }

  /// Our own pop-out: large and minimized once it is open, closed when it is not wanted any more.
  async window() {
    const { popped, w, h } = this.state;
    if (!popped || this.busy) return;
    const close = !this.wantsPopOut();
    const { apps } = this;
    if (!close && this.sized === apps) return;
    this.busy = true;
    let done;
    this.running = new Promise((r) => (done = r));
    clearTimeout(this.retry);
    this.retry = null;
    const popOut = this.popOuts;
    const size = POP_OUT[apps], to = w > h ? { w: size.h, h: size.w } : size;
    try {
      const r = await this.windowTool(['--size', `${w}x${h}`, ...(this.handle ? ['--window', String(this.handle)] : []), ...(close ? ['--close'] : ['--to', `${to.w}x${to.h}`])]);
      if (popOut !== this.popOuts) {
        // It went away meanwhile: this answer is not about the one open now.
      } else if (r.ok) {
        this.sized = apps;
        this.handle = r.window ?? null;
        this.failures = 0;
        if (close) this.state = { ...this.state, popped: false };
      } else if (++this.failures === 3) {
        // Not a warning at once: the page reports its new size a moment after the window opened.
        log.warn(`cannot ${close ? 'close' : 'minimize'} the EFB's window: ${r.error}`);
      }
    } finally {
      this.busy = false;
      done();
    }
    if (this.failures || (this.state.popped && this.sized !== this.apps) || (this.sized && !close && !this.wantsPopOut())) {
      // Not found yet (its size just changed), or not wanted any more, or in another size, meanwhile.
      this.retry = setTimeout(() => {
        this.retry = null;
        this.window();
      }, this.failures < 3 ? 1000 : 10_000);
      this.retry.unref?.();
    }
  }

  status() {
    return { popOut: this.popOut, apps: this.apps };
  }

  /// CockpitCast quits: do not leave a hidden window behind.
  async close() {
    this.closing = true;
    this.send(); // else the page takes our closing for the person's, and does not pop out for the next host
    clearTimeout(this.timer);
    const left = this.askedAt + OPENING_MS - Date.now();
    if (left > 0) {
      await new Promise((r) => {
        const t = setTimeout(r, left);
        this.hook.on('efb', () => this.askedAt || (clearTimeout(t), r()));
      });
    }
    if (this.busy) await this.running;
    await this.window();
    if (this.state.popped) { // not found at first: the page reports its size a moment after it opened
      await new Promise((r) => setTimeout(r, 400));
      await this.window();
    }
    clearTimeout(this.retry);
  }
}
