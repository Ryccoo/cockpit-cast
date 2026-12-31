// Builds the CONFIG message for capture.dll from three inputs:
//   - the display registry (built-in and learned displays): ids and marker colours. Only displays in the
//     loaded cockpit or watched by a client are sent, at most MAX (capture.dll's limit).
//   - layouts reported by the Community hook: where each display sits in its texture (read point, crop)
//   - client subscriptions: which displays anyone is watching, and the fps they want
//   - local screens (localScreens.mjs): displays shown on this PC, from shared GPU textures instead of JPEGs
//   - video (video.mjs): displays devices watch as video; the encoder reads the same shared GPU textures
// Emits 'change' with the new config whenever the result changes.
//
// Previews (asked for below 1 fps: the catalog's saved pictures of the displays, catalog.mjs) that do not
// all fit next to the displays screens and devices show take turns: a batch of them, as many as there are
// free slots, until each has sent a picture (frameSeen) or BATCH_MS passed; then the next batch; after the
// last one a pause of REST_MS, then from the start. The A330 alone has 20 displays.

import { EventEmitter } from 'node:events';
import { CAPTURE_PROTOCOL_VERSION } from './protocol.mjs';

const MAX = 16;
const BATCH_MS = 8000; // a batch's longest turn (capture.dll finds a new display's texture in about a second)
const REST_MS = 10_000; // after every preview had its turn
const BATCH_FPS = 1; // previews in their turn: a first picture soon after capture finds the texture

export class CaptureConfig extends EventEmitter {
  constructor(cfg, { registry, present }) {
    super();
    this.cfg = cfg;
    this.registry = registry;
    this.present = present; // () => Set of display ids held by the loaded cockpit
    this.layouts = new Map(); // id -> { read:{x,y}, crop:{w,h}, texture:{w,h} }
    this.wanted = new Map(); // id -> maxFps
    this.local = new Map(); // id -> fps, shown by the local screen viewer
    this.video = new Map(); // id -> fps, encoded as video (shared like local screens)
    // Previews taking turns: the batch in capture now, when it started, which of it sent a picture, and
    // when the next round may start (after a full round's pause).
    this.turn = { ids: [], had: new Set(), at: 0, seen: new Set(), restUntil: 0 };
    this.timer = null;
    this.last = '';
    this.current = this.build();
    this.last = JSON.stringify(this.current);
  }

  setLayouts(layouts) {
    this.layouts = layouts;
    this.update();
  }

  setWanted(wanted) {
    this.wanted = wanted;
    this.update();
  }

  setLocal(local) {
    this.local = local;
    this.update();
  }

  setVideo(video) {
    this.video = video;
    this.update();
  }

  build() {
    const { cfg } = this;
    return {
      version: CAPTURE_PROTOCOL_VERSION,
      jpegQuality: cfg.jpegQuality,
      heartbeatTimeoutMs: cfg.heartbeatTimeoutMs,
      displays: this.pick().map((d) => {
        const l = this.layouts.get(d.id);
        const fps = this.wanted.get(d.id);
        return {
          id: d.id,
          marker: d.marker,
          // Where the marker pixels are, in texture pixels. (0,0) unless the instrument overflows its view.
          read: l?.read ?? { x: 0, y: 0 },
          // Size of the display inside the texture, from the read point. null = use the whole texture.
          crop: l?.crop ?? null,
          // Expected texture size, if the hook reported it: lets the DLL prefer the right candidate.
          texture: l?.texture ?? null,
          enabled: fps !== undefined,
          // May be below 1 (previews).
          maxFps: fps === undefined ? 0 : Math.max(0.1, Math.round(Math.min(this.turn.ids.includes(d.id) ? Math.max(fps, BATCH_FPS) : fps, cfg.maxCaptureFps) * 10) / 10),
          local: this.local.has(d.id) || this.video.has(d.id),
          localFps: Math.max(this.local.get(d.id) ?? 0, this.video.get(d.id) ?? 0),
        };
      }),
    };
  }

  /// Watched displays first (previews taking turns when they do not all fit), then the rest of the loaded
  /// cockpit.
  pick() {
    const present = this.present();
    const all = this.registry.all();
    const shown = (d) => this.local.has(d.id) || this.video.has(d.id) || (this.wanted.get(d.id) ?? 0) >= 1;
    const preview = (d) => !shown(d) && this.wanted.has(d.id);
    const full = all.filter(shown);
    const previews = all.filter(preview);
    const free = Math.max(0, MAX - full.length);
    if (previews.length <= free) {
      Object.assign(this.turn, { ids: [], had: new Set(), restUntil: 0 }); // the next round starts at once
      this.schedule(0);
      const others = all.filter((d) => !shown(d) && !preview(d) && present.has(d.id));
      return [...full, ...previews, ...others].slice(0, MAX);
    }
    return [...full, ...this.batch(previews, free, Date.now())].slice(0, MAX);
  }

  /// The previews in capture now, moving on to the next batch when this one is done.
  batch(previews, size, now) {
    const t = this.turn;
    const ids = previews.map((d) => d.id);
    const current = t.ids.filter((id) => ids.includes(id));
    t.ids = current; // a preview that went away holds up nobody (frameSeen waits for all of t.ids)
    // Fewer free slots than when the batch started (a screen opened): the ones cut wait for the next batch.
    for (const id of t.ids.slice(Math.max(0, size))) t.had.delete(id);
    t.ids = t.ids.slice(0, Math.max(0, size));
    const done = current.length === 0 || current.every((id) => t.seen.has(id)) || now - t.at >= BATCH_MS;
    if (done && size > 0) {
      // Who had a turn this round is kept by id, so previews added or removed meanwhile skip nobody.
      let waiting = ids.filter((id) => !t.had.has(id));
      if (!waiting.length) {
        // A full round: rest, keeping the last batch, then start again.
        if (!t.restUntil) t.restUntil = now + REST_MS;
        if (now < t.restUntil) {
          this.schedule(t.restUntil - now);
          return previews.filter((d) => current.includes(d.id));
        }
        t.had = new Set();
        t.restUntil = 0;
        waiting = ids;
      }
      t.restUntil = 0; // a preview that came during the rest starts a batch: the next round rests again
      t.ids = waiting.slice(0, size);
      for (const id of t.ids) t.had.add(id);
      t.at = now;
      t.seen = new Set();
    }
    this.schedule(Math.max(0, t.at + BATCH_MS - now));
    return previews.filter((d) => t.ids.includes(d.id));
  }

  /// A picture of a display arrived from capture.dll, or its word that the last one is still right.
  frameSeen(id) {
    if (!this.turn.ids.includes(id) || this.turn.seen.has(id)) return;
    this.turn.seen.add(id);
    if (this.turn.ids.every((x) => this.turn.seen.has(x))) this.update();
  }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = ms > 0 ? setTimeout(() => this.update(), ms + 10) : null;
    this.timer?.unref?.();
  }

  close() {
    clearTimeout(this.timer);
  }

  update() {
    const next = this.build();
    const json = JSON.stringify(next);
    if (json === this.last) return;
    this.last = json;
    this.current = next;
    this.emit('change', next);
  }
}
