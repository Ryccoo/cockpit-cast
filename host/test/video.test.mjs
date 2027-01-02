// Video encoders (video.mjs): when one keeps crashing, devices end on JPEG frames.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ClientServer } from '../src/clientServer.mjs';
import { FrameHub } from '../src/frameHub.mjs';
import { VideoEncoders } from '../src/video.mjs';

test('an encoder that starts and soon crashes, again and again, is given up after 5 crashes', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const v = new VideoEncoders({ cfg: { video: false }, captureConfig: { setVideo() {} } });
  const states = [];
  v.on('state', (id, s) => states.push(s));
  v.wanted = new Map([['pfd', 30]]);
  let starts = 0;
  // Instead of a real encoder: each start sends its info header (it runs), then crashes 5 s later.
  v.start = (id) => {
    starts++;
    const e = { proc: {}, state: 'starting', crashes: v.encoders.get(id)?.crashes ?? 0, waits: 0, logged: new Set(), fps: 30 };
    v.encoders.set(id, e);
    v.onMessage(id, e, 1, Buffer.from('{"width":1024,"height":768}'));
    setTimeout(() => v.onExit(id, e, 1), 5000);
  };
  v.start('pfd');
  for (let i = 0; i < 10; i++) mock.timers.tick(7000);
  assert.equal(starts, 5);
  assert.equal(states.at(-1), 'failed');
});

test('a page that is loaded again and again: the video starts at once each time, and is never given up', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const v = new VideoEncoders({ cfg: { video: false, maxCaptureFps: 60 }, captureConfig: { setVideo() {} } });
  v.canVideo = () => !v.failed;
  let starts = 0, encoder = null;
  // Instead of a real encoder: its input ends, and it stops 100 ms later.
  v.start = (id) => {
    starts++;
    const old = v.encoders.get(id), proc = { stdin: { end: () => setTimeout(() => v.onExit(id, e, 0), 100), write() {} }, kill() {} };
    const e = (encoder = { proc, state: 'starting', crashes: old?.crashes ?? 0, waits: 0, logged: new Set(), fps: 30 });
    v.encoders.set(id, e);
    v.onMessage(id, e, 1, Buffer.from('{"width":1024,"height":768}'));
  };
  const want = new Map([['pfd', 30]]);
  v.setWanted(want);
  for (let i = 0; i < 8; i++) {
    v.setWanted(new Map()); mock.timers.tick(50);
    v.setWanted(want); mock.timers.tick(60);
    assert.deepEqual([starts, v.state('pfd'), encoder.crashes], [i + 2, 'running', 0]);
  }
  // Not wanted any more: it ends, and no other is started.
  v.setWanted(new Map()); mock.timers.tick(5000);
  assert.deepEqual([starts, v.state('pfd')], [9, null]);
  // It crashes while nobody has let it go: counted as before.
  v.setWanted(want);
  v.onExit('pfd', encoder, 1);
  assert.equal(encoder.crashes, 1);
});

test('a display that was just asked for: its video is tried again at once, and only after a while every second', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const v = new VideoEncoders({ cfg: { video: false, maxCaptureFps: 60 }, captureConfig: { setVideo() {} } });
  v.canVideo = () => true;
  let now = 0, shared = Infinity;
  const starts = [];
  // Instead of a real encoder: it stops at once (exit code 2) until the sim shares the display.
  v.start = (id) => {
    starts.push(now);
    const e = { proc: { stdin: { end() {}, write() {} }, kill() {} }, state: 'starting', crashes: 0, logged: new Set(), fps: 30 };
    v.encoders.set(id, e);
    if (now >= shared) v.onMessage(id, e, 1, Buffer.from('{"width":650,"height":768}')); else v.onExit(id, e, 2);
  };
  const pass = (ms) => { for (const end = now + ms; now < end;) { now += 10; mock.timers.tick(10); } };
  shared = 250; // the sim shares it a quarter of a second after it was asked
  v.setWanted(new Map([['gtn', 30]])); pass(400);
  assert.equal(v.state('gtn'), 'running');
  assert.ok(starts.at(-1) <= 350, `it runs after ${starts.at(-1)} ms`);
  // The sim is closed, and a screen waits for it: no new process ten times a second for hours.
  v.setWanted(new Map()); v.onExit('gtn', v.encoders.get('gtn'), 0);
  shared = Infinity; starts.length = 0;
  v.setWanted(new Map([['gtn', 30]])); pass(5000); starts.length = 0; pass(10000);
  assert.ok(starts.length <= 11, `${starts.length} tries in 10 s`);
  // A browser gives up after some seconds and asks again: that is not a display that was just asked for.
  starts.length = 0;
  for (let i = 0; i < 5; i++) { v.setWanted(new Map()); v.setWanted(new Map([['gtn', 30]])); pass(2000); }
  assert.ok(starts.length <= 16, `${starts.length} tries in 5 times 2 s`);
});

test('the first frame of an encoder, the keyframe, comes before its info and still reaches the viewers', () => {
  const v = new VideoEncoders({ cfg: { video: false }, captureConfig: { setVideo() {} } });
  const frames = [];
  v.on('frame', (id, f) => frames.push([id, f.key, f.number, f.width, [...f.data]]));
  const e = { proc: {}, state: 'starting', crashes: 0, waits: 0, logged: new Set(), fps: 30 };
  v.encoders.set('pfd', e);
  const frame = (key, number, data) => { const b = Buffer.alloc(6, data); b[0] = key; b.writeUInt32LE(number, 1); return b; };
  const first = frame(1, 0, 7);
  v.onMessage('pfd', e, 2, first);
  first.fill(0); // the pipe reader's memory is used again
  assert.deepEqual(frames, []);
  v.onMessage('pfd', e, 1, Buffer.from('{"width":468,"height":696}'));
  v.onMessage('pfd', e, 2, frame(0, 1, 8));
  clearTimeout(e.healthy);
  assert.deepEqual(frames, [['pfd', true, 0, 468, [7]], ['pfd', false, 1, 468, [8]]]);
});

test('an encoder that ran a while before crashing starts counting again', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const v = new VideoEncoders({ cfg: { video: false }, captureConfig: { setVideo() {} } });
  v.wanted = new Map([['pfd', 30]]);
  let starts = 0;
  v.start = (id) => {
    starts++;
    const e = { proc: {}, state: 'starting', crashes: v.encoders.get(id)?.crashes ?? 0, waits: 0, logged: new Set(), fps: 30 };
    v.encoders.set(id, e);
    v.onMessage(id, e, 1, Buffer.from('{}'));
    setTimeout(() => v.onExit(id, e, 1), 60000); // a minute of video each time
  };
  v.start('pfd');
  for (let i = 0; i < 40; i++) mock.timers.tick(31000);
  assert.ok(starts > 6, `started ${starts} times`);
  assert.notEqual(v.state('pfd'), 'failed');
});

test('video stops while the display stands still: the device gets the JPEG picture again, once it is known to be still right', async (t) => {
  const hub = new FrameHub(), video = Object.assign(new EventEmitter(), { canVideo: () => true, requestKey() {}, setWanted() {} });
  const s = new ClientServer({ port: 0, hub, getStatus: () => ({}), video, version: 'test' });
  await s.start();
  t.after(() => { s.close(); hub.close(); });
  const got = [], c = { id: 1, kind: 'app', subs: new Map(), ws: { readyState: 1, bufferedAmount: 0, terminate() {}, send: (x) => Buffer.isBuffer(x) && got.push(x.toString('latin1', 0, 4)) } };
  s.clients.add(c);
  const shows = (pictures, why) => { c.subs.get('pfd').lastSentAt = 0; assert.deepEqual(got.splice(0), pictures, why); }; // (a while later)
  hub.put({ id: 'pfd', width: 8, height: 6, seq: 1, jpeg: Buffer.from('jpeg') });
  s.onMessage(c, { type: 'subscribe', display: 'pfd', video: 'h264' });
  shows(['CLF1']);
  for (const ways of [['stopped'], ['failed'], ['stopped', 'starting', 'failed']]) {
    c.subs.get('pfd').video = true;
    video.emit('frame', 'pfd', { key: true, number: 1, width: 8, height: 6, data: Buffer.from('h264') });
    shows(['CLV1']);
    for (const state of ways) video.emit('state', 'pfd', state);
    shows([], 'the picture kept here is from before the video: it can be an old one');
    hub.touch('pfd'); // looked at again: the same picture
    shows(['CLF1']);
    hub.touch('pfd');
    shows([], 'it has it now');
  }
  // Paused by hand: nobody watches the display, so its encoder ends.
  Object.assign(c.subs.get('pfd'), { video: true });
  video.emit('frame', 'pfd', { key: true, number: 1, width: 8, height: 6, data: Buffer.from('h264') });
  shows(['CLV1']);
  s.setPaused(c, true, false);
  video.emit('state', 'pfd', null);
  s.setPaused(c, false, false);
  shows([], 'resumed: not the picture from before the video');
  hub.touch('pfd');
  shows(['CLF1']);
});
