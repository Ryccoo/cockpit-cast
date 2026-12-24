// The sim's own tablet (EFB) on a CockpitCast screen. Its texture in the cockpit is small (468x696); screens
// show that picture scaled up. With "Pop out the EFB automatically" on (off by default), while a screen or
// device shows it, the page's own pop-out command opens it in a window, which is made POP_OUT large and
// minimized: sharp, and the sim keeps drawing it at full rate. The window is closed again when nobody shows
// the EFB. A pop-out the person made is captured as it is and never resized or closed. Either way the picture
// comes from the sim's texture, never from the window.
//
// The setting is kept in %LOCALAPPDATA%\CockpitCast\efb.json: { popOut }

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { makeLog } from './log.mjs';

const log = makeLog('efb');
const POP_OUT = { w: 1536, h: 2048 }; // 3:4 like most tablets; turned when the EFB is horizontal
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
    try {
      if (this.file && fs.existsSync(this.file)) this.popOut = JSON.parse(fs.readFileSync(this.file, 'utf8')).popOut === true;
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
    this.sized = false; // our pop-out has been made large and minimized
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
    if (this.file) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(this.file, JSON.stringify({ popOut: this.popOut }));
      } catch (e) {
        log.warn(`cannot save ${this.file}: ${e.message}`);
      }
    }
    log.info(`pop out the EFB automatically: ${this.popOut ? 'on' : 'off'}`);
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
      this.sized = false;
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
    if (!close && this.sized) return;
    this.busy = true;
    let done;
    this.running = new Promise((r) => (done = r));
    clearTimeout(this.retry);
    this.retry = null;
    const popOut = this.popOuts;
    const to = w > h ? { w: POP_OUT.h, h: POP_OUT.w } : POP_OUT;
    try {
      const r = await this.windowTool(['--size', `${w}x${h}`, ...(this.handle ? ['--window', String(this.handle)] : []), ...(close ? ['--close'] : ['--to', `${to.w}x${to.h}`])]);
      if (popOut !== this.popOuts) {
        // It went away meanwhile: this answer is not about the one open now.
      } else if (r.ok) {
        this.sized = true;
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
    if (this.failures || (this.state.popped && !this.sized) || (this.sized && !close && !this.wantsPopOut())) {
      // Not found yet (its size just changed), or not wanted any more meanwhile.
      this.retry = setTimeout(() => {
        this.retry = null;
        this.window();
      }, this.failures < 3 ? 1000 : 10_000);
      this.retry.unref?.();
    }
  }

  status() {
    return { popOut: this.popOut };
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
