// Video for devices: one cockpitcast-encoder (encoder/) per display that devices watch as video. The
// encoder reads the display from the shared GPU textures capture.dll publishes (the same ones the local
// screens use, so captureConfig is told to share these displays too) and encodes H.264 on the graphics
// card. Its output is framed like the capture pipe (protocol.mjs): 1 info (JSON), 2 video (flags, frame
// number, one access unit). Writing "key" on its stdin makes the next frame a keyframe.
//
// Per display: 'starting' -> 'running'; 'waiting' while the display is not shared (yet), tried again soon and
// then every second; 'stopped' after it stopped, until it starts again (devices get JPEG frames meanwhile); 'failed'
// when this PC has no hardware encoder that works (devices then get JPEG frames, and it is not tried
// again until the host restarts).
// Events: 'frame' (id, { key, number, width, height, data }), 'state' (id, state).

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { PipeMessageReader } from './protocol.mjs';
import { makeLog } from './log.mjs';

const log = makeLog('video');
const EXIT = { NOT_SHARED: 2, NO_ENCODER: 3, RESIZED: 4 };
const HEALTHY_MS = 30000; // running this long: earlier crashes no longer count
const SOON = 15; // tries 100 ms apart for a display that was just asked for (the sim shares it after about 250 ms), then every second

export class VideoEncoders extends EventEmitter {
  constructor({ cfg, captureConfig }) {
    super();
    this.cfg = cfg;
    this.captureConfig = captureConfig;
    // Isolated (tests): only with the generated test picture; there is no sim to share displays.
    this.available = !!cfg.video && (!cfg.isolated || !!cfg.videoTestPattern) && process.platform === 'win32' && fs.existsSync(cfg.encoderPath);
    if (cfg.video && !this.available) log.info(`video off: ${cfg.encoderPath} not found; devices get JPEG frames`);
    this.wanted = new Map(); // id -> fps
    this.encoders = new Map(); // id -> { proc, state, width, height, timer, fps, crashes }
    this.waits = new Map(); // id -> how often its encoder found it not shared since it last ran (also when a browser gave up meanwhile)
    this.encoderIndex = null; // which of Windows' hardware encoders worked (saves probing on the next start)
    this.failed = false;
  }

  /// Whether a display can be sent as video now or soon (else devices get JPEG frames).
  canVideo() {
    return this.available && !this.failed;
  }

  state(id) {
    return this.encoders.get(id)?.state ?? null;
  }

  /// Displays devices want as video, with the highest fps asked for.
  setWanted(wanted) {
    if (!this.canVideo()) wanted = new Map();
    const fps = (v) => Math.max(1, Math.min(Math.round(v), this.cfg.maxCaptureFps));
    const next = new Map([...wanted].map(([id, v]) => [id, fps(v)]));
    if (sameMap(next, this.wanted)) return;
    this.wanted = next;
    // Not with the test pattern: then nothing from the sim is needed.
    if (!this.cfg.videoTestPattern) this.captureConfig.setVideo(new Map(next));
    for (const [id, e] of this.encoders) if (!next.has(id)) this.stop(id, e);
    for (const [id, f] of next) {
      const e = this.encoders.get(id);
      if (!e) this.start(id);
      else if (e.fps !== f && e.proc) {
        // Another rate: start again at the new one.
        e.restart = true;
        this.end(e);
      }
    }
  }

  /// A device joined or lost frames: the next frame is a keyframe.
  requestKey(id) {
    const e = this.encoders.get(id);
    if (!e?.proc || e.state !== 'running') return;
    const now = Date.now();
    if (now - (e.keyAt ?? 0) < 250) return; // several at once: one keyframe serves them all
    e.keyAt = now;
    try {
      e.proc.stdin.write('key\n');
    } catch {}
  }

  start(id) {
    const fps = this.wanted.get(id);
    if (fps === undefined || this.failed) return;
    const old = this.encoders.get(id);
    // logged: what the encoder said since it last ran, so a retry does not repeat it.
    const e = { proc: null, state: 'starting', width: 0, height: 0, timer: null, fps, crashes: old?.crashes ?? 0, logged: old?.logged ?? new Set() };
    this.encoders.set(id, e);
    const args = ['--display', this.cfg.videoTestPattern ? 'test' : id, '--fps', String(fps), '--kbps', String(this.cfg.videoKbps)];
    if (this.encoderIndex !== null) args.push('--encoder', String(this.encoderIndex));
    const p = spawn(this.cfg.encoderPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    e.proc = p;
    const reader = new PipeMessageReader(
      (type, payload) => this.onMessage(id, e, type, payload),
      (err) => {
        log.warn(`${id}: bad output from the encoder (${err.message}); starting it again`);
        this.end(e);
      },
    );
    p.stdout.on('data', (d) => reader.push(d));
    let errText = '';
    p.stderr.on('data', (d) => {
      errText += d;
      let i;
      while ((i = errText.indexOf('\n')) >= 0) {
        const line = errText.slice(0, i).trim();
        errText = errText.slice(i + 1);
        // Until it runs, it is started again and again (the sim starting or closed): each line once.
        if (!line || (e.state !== 'running' && (e.logged.has(line) || e.logged.size >= 50))) continue; // at most 50 different lines
        if (e.state !== 'running') e.logged.add(line);
        log.info(`${id}: ${line}`);
      }
    });
    p.stdin.on('error', () => {});
    p.on('error', (err) => log.warn(`${id}: cannot start the encoder: ${err.message}`));
    p.on('close', (code) => this.onExit(id, e, code));
    this.setState(id, e, 'starting');
  }

  onMessage(id, e, type, payload) {
    if (type === 1) {
      let info = {};
      try {
        info = JSON.parse(payload.toString('utf8'));
      } catch {}
      e.width = info.width ?? 0;
      e.height = info.height ?? 0;
      this.waits.delete(id);
      e.logged.clear();
      // Crashes are forgiven only after it has run a while: one that starts and soon crashes, again and
      // again, still ends on JPEG frames after 5 tries.
      clearTimeout(e.healthy);
      e.healthy = setTimeout(() => { e.crashes = 0; }, HEALTHY_MS);
      if (Number.isInteger(info.index)) this.encoderIndex = info.index;
      this.setState(id, e, 'running');
      const early = e.early ?? [];
      e.early = null;
      for (const p of early) this.onMessage(id, e, 2, p);
    } else if (type === 2 && payload.length > 5) {
      if (e.state !== 'running') {
        // The first frame comes just before the info, and it is the keyframe: without it the next ones are
        // drawn over the old picture.
        if ((e.early ??= []).length < 8) e.early.push(Buffer.from(payload));
        return;
      }
      const key = (payload[0] & 1) === 1;
      const number = payload.readUInt32LE(1);
      this.emit('frame', id, { key, number, width: e.width, height: e.height, data: payload.subarray(5) });
    }
  }

  onExit(id, e, code) {
    e.proc = null;
    clearTimeout(e.healthy);
    if (this.encoders.get(id) !== e) return; // replaced already
    if (!this.wanted.has(id)) {
      this.encoders.delete(id);
      this.setState(id, e, null);
      return;
    }
    let delay = 0;
    if (e.restart) delay = 0;
    else if (code === EXIT.NOT_SHARED) {
      // The sim has not shared it yet (just asked), or the sim is not running.
      const n = (this.waits.get(id) ?? 0) + 1;
      this.waits.set(id, n);
      delay = n <= SOON ? 100 : 1000;
      this.setState(id, e, 'waiting');
    } else if (code === EXIT.NO_ENCODER) {
      if (this.encoderIndex !== null) {
        log.info('the hardware encoder that worked before does not now; looking again');
        this.encoderIndex = null;
      } else {
        log.warn('no hardware video encoder works on this PC: devices get JPEG frames');
        this.failed = true;
        for (const [i, x] of this.encoders) this.setState(i, x, 'failed');
        this.captureConfig.setVideo(new Map());
        return;
      }
    } else if (code !== EXIT.RESIZED) {
      e.crashes++;
      log.warn(`${id}: the encoder stopped (exit code ${code})`);
      if (e.crashes >= 5) {
        log.warn(`${id}: the encoder keeps stopping: video off for it; devices get JPEG frames`);
        this.setState(id, e, 'failed');
        return;
      }
      delay = 2000;
      this.setState(id, e, 'stopped'); // JPEG frames until it runs again
    }
    e.timer = setTimeout(() => this.start(id), delay);
  }

  setState(id, e, state) {
    if (e.state === state && state !== 'starting') return;
    e.state = state;
    this.emit('state', id, state);
  }

  /// Asks the encoder to stop (end of its input), and stops it if it does not.
  end(e) {
    const p = e.proc;
    if (!p) return;
    try {
      p.stdin.end();
    } catch {}
    setTimeout(() => {
      if (e.proc === p) p.kill();
    }, 2000);
  }

  stop(id, e) {
    clearTimeout(e.timer);
    // (Wanted again before it has ended, as when a page is loaded again: it starts anew, and has not crashed.)
    e.restart = true;
    if (e.proc) this.end(e);
    else {
      this.encoders.delete(id);
      this.setState(id, e, null);
    }
  }

  status() {
    return {
      available: this.available,
      failed: this.failed,
      encoder: this.encoderIndex,
      displays: Object.fromEntries([...this.encoders].map(([id, e]) => [id, { state: e.state, fps: e.fps, width: e.width, height: e.height }])),
    };
  }

  close() {
    for (const e of this.encoders.values()) {
      clearTimeout(e.timer);
      clearTimeout(e.healthy);
      e.proc?.kill();
    }
    this.encoders.clear();
  }
}

function sameMap(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
