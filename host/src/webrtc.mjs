// Video for web browsers (a tablet, phone or PC opening a page on the host): WebRTC, the way video calls
// play in a browser. Every browser plays it, on a plain http page (only cameras and microphones need
// https), shows each frame as soon as it arrives (no buffering like streamed video), and decodes it on
// the device's hardware. The video is the same H.264 the graphics card already encodes for the display
// apps (video.mjs): nothing is encoded twice.
//
// Setting up a viewer, two requests from the page (same origin only, like the WebSocket):
//   POST /webrtc/offer  {display, maxFps, page} -> {id, sdp}   the host's offer: one H.264 video track
//   POST /webrtc/answer {id, sdp}          -> {ok}        the browser's answer
// Then the browser and the host connect directly (local network: no outside servers). A browser that
// loses frames asks for a keyframe (RTCP PLI), which goes to the encoder.
// A browser that leaves does not say so here, and the connection needs half a minute to fail. So a viewer
// belongs to its page's WebSocket ("page" is that connection's key): it ends with it, or when the page says so.

import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { H264Packetizer, MediaStreamTrack, RTCPeerConnection, RTCRtpCodecParameters } from 'werift';
import { dropFiller } from './h264.mjs';
import { makeLog } from './log.mjs';

const log = makeLog('webrtc');
const CONNECT_MS = 20000; // a viewer that has not connected by then is dropped
const MAX_VIEWERS = 32;
const MAX_PER_ADDRESS = 16; // one device: all displays of an airliner, or a few tabs, but not every slot
const STATS_MS = 2000; // the test page's reports: at most one this often into the log

// The encoder makes H.264 Main without B-frames (encoder/). Offered as Main, Constrained High and
// Constrained Baseline, so each browser can pick one it takes: their decoders read the stream's own
// profile, and Main without B-frames plays as any of them. level-asymmetry-allowed: the host may send a
// higher level (a large display) than the one named.
const H264 = ['4d001f', '640c1f', '42e01f'].map(
  (profile) =>
    new RTCRtpCodecParameters({
      mimeType: 'video/H264',
      clockRate: 90000,
      rtcpFeedback: [{ type: 'nack' }, { type: 'nack', parameter: 'pli' }],
      parameters: `level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${profile}`,
    }),
);

export class WebRtcViewers extends EventEmitter {
  /// video: VideoEncoders (video.mjs); hasDisplay(id): a display the host knows (else no encoder is
  /// started for it). Emits 'change' when the displays viewers want change.
  constructor({ video, hasDisplay = () => true }) {
    super();
    this.video = video;
    this.hasDisplay = hasDisplay;
    this.viewers = new Map(); // id -> { display, addr, owner, maxFps, pc, track, packetizer, started, connected, timer }
    this.statsAt = 0;
    this.onFrame = (display, f) => this.sendFrame(display, f);
    // A display whose encoder gave up: its viewers are dropped, and asking again gets 503, so the
    // page shows JPEG frames instead.
    this.onState = (display, state) => {
      // It starts again (the display changed size): a new stream, which begins at its keyframe.
      if (state === 'starting') for (const v of this.viewers.values()) if (v.display === display) v.started = false;
      if (state !== 'failed') return;
      for (const [id, v] of [...this.viewers]) if (v.display === display) this.drop(id, 'its encoder stopped');
    };
    video?.on('frame', this.onFrame);
    video?.on('state', this.onState);
  }

  /// Displays browsers watch, with the highest fps asked for (merged into the encoders' wanted list).
  wanted() {
    const m = new Map();
    for (const v of this.viewers.values()) m.set(v.display, Math.max(m.get(v.display) ?? 0, v.maxFps));
    return m;
  }

  status() {
    return [...this.viewers.entries()].map(([id, v]) => ({ id, display: v.display, connected: v.connected, started: v.started }));
  }

  /// addr: the requesting device's address (a limit per device). owner: the page's connection, if it named one.
  async offer({ display, maxFps = 30 }, addr = '', owner = null) {
    if (!this.video?.canVideo()) throw httpError(503, 'video is not available on this PC (no hardware encoder)');
    if (this.video.state?.(String(display)) === 'failed') throw httpError(503, 'video stopped for this display');
    display = String(display ?? '');
    if (!/^[a-z0-9_-]{1,64}$/i.test(display) || !this.hasDisplay(display)) throw httpError(400, 'no such display');
    if (this.viewers.size >= MAX_VIEWERS) throw httpError(503, 'too many viewers');
    if ([...this.viewers.values()].filter((v) => v.addr === addr).length >= MAX_PER_ADDRESS) throw httpError(503, 'too many viewers on this device');
    // No STUN or TURN servers: viewers are on the local network, and nothing goes to outside servers.
    const pc = new RTCPeerConnection({ codecs: { video: H264, audio: [] }, iceServers: [], iceUseDefaultStunServer: false, iceUseIpv6: false });
    const track = new MediaStreamTrack({ kind: 'video' });
    const transceiver = pc.addTransceiver(track, { direction: 'sendonly' });
    // Random: the id is all an answer needs, so another device must not be able to guess it.
    const id = randomUUID();
    const v = {
      display,
      addr,
      owner,
      maxFps: Math.max(1, Math.min(60, Math.round(Number(maxFps) || 30))),
      pc,
      track,
      packetizer: new H264Packetizer({ inputFormat: 'annexb' }),
      started: false, // the first frame sent of this stream was a keyframe (a decoder can only start at one)
      connected: false,
      timer: setTimeout(() => this.drop(id, 'did not connect'), CONNECT_MS),
    };
    this.viewers.set(id, v);
    transceiver.sender.onPictureLossIndication.subscribe(() => this.video.requestKey(display));
    pc.connectionStateChange.subscribe((state) => {
      if (state === 'connected' && !v.connected) {
        v.connected = true;
        clearTimeout(v.timer);
        log.info(`viewer ${id} connected: ${display}`);
        this.video.requestKey(display);
      } else if (state === 'failed' || state === 'closed') {
        this.drop(id, state);
      }
    });
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
    } catch (e) {
      this.drop(id, `offer failed: ${e.message}`);
      throw e;
    }
    if (!this.viewers.has(id)) throw httpError(410, 'the page left');
    log.info(`viewer ${id} wants ${display} @ ${v.maxFps} fps`);
    this.emit('change');
    return { id, sdp: pc.localDescription.sdp };
  }

  async answer({ id, sdp }) {
    const v = this.viewers.get(String(id));
    if (!v) throw httpError(404, 'no such viewer');
    try {
      // werift takes text that is no SDP without an error: check the basics first.
      if (!/^v=0\r?\n/.test(String(sdp)) || !/^m=video /m.test(String(sdp))) throw new Error('not an SDP answer with video');
      await v.pc.setRemoteDescription({ type: 'answer', sdp: String(sdp) });
    } catch (e) {
      this.drop(id, `bad answer: ${e.message}`);
      throw httpError(400, `bad answer: ${e.message}`);
    }
    return { ok: true };
  }

  /// What a viewer's browser measured (the test page sends it): into the log.
  /// Any device can send it, so it is limited, and control characters cannot start fake log lines.
  stats({ ua, lines }) {
    const now = Date.now();
    if (!Array.isArray(lines) || now - this.statsAt < STATS_MS) return { ok: false };
    this.statsAt = now;
    const clean = (s, n) => String(s ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, n);
    log.info(`stats from ${clean(ua || '?', 120)}:\n  ${lines.slice(0, 12).map((l) => clean(l, 160)).join('\n  ')}`);
    return { ok: true };
  }

  sendFrame(display, f) {
    let ts = null, data = null;
    for (const v of this.viewers.values()) {
      if (v.display !== display || !v.connected) continue;
      if (!v.started) {
        if (!f.key) {
          this.video.requestKey(display);
          continue;
        }
        v.started = true;
      }
      // 90 kHz from the host's clock: the browser times playback by it.
      ts ??= Math.round(performance.now() * 90) >>> 0;
      data ??= dropFiller(f.data); // padding for the encoder's constant bitrate: only costs bandwidth
      try {
        for (const p of v.packetizer.packetize(data, ts, { isKeyframe: f.key })) v.track.writeRtp(p);
      } catch (e) {
        log.warn(`viewer of ${display}: ${e.message}`);
      }
    }
  }

  /// The page shows this one no longer. Only its own: ids of others change nothing.
  stop(owner, id) {
    if (owner && this.viewers.get(String(id))?.owner === owner) this.drop(String(id), 'not shown any more');
  }

  /// The page's connection closed.
  left(owner) {
    for (const [id, v] of [...this.viewers]) if (owner && v.owner === owner) this.drop(id, 'its page left');
  }

  drop(id, why) {
    const v = this.viewers.get(id);
    if (!v) return;
    this.viewers.delete(id);
    clearTimeout(v.timer);
    log.info(`viewer ${id} (${v.display}) gone: ${why}`);
    v.pc.close().catch(() => {});
    this.emit('change');
  }

  close() {
    this.video?.off('frame', this.onFrame);
    this.video?.off('state', this.onState);
    for (const id of [...this.viewers.keys()]) this.drop(id, 'host stopping');
  }
}

// The offer carries the host's addresses (no trickle): wait until they are all known, at most 3 s.
function gathered(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(done, 3000);
    const sub = pc.iceGatheringStateChange.subscribe((s) => s === 'complete' && done());
    function done() {
      clearTimeout(t);
      sub.unSubscribe?.();
      resolve();
    }
  });
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
