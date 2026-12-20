// WebRTC viewers (src/webrtc.mjs) with a fake encoder: offers, limits, drop, and nothing outside the LAN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WebRtcViewers } from '../src/webrtc.mjs';

function setup(t, { can = true, displays = ['pfd', 'mfd'] } = {}) {
  const video = Object.assign(new EventEmitter(), { keys: [], canVideo: () => can, requestKey(id) { this.keys.push(id); } });
  const rtc = new WebRtcViewers({ video, hasDisplay: (id) => displays.includes(id) });
  t.after(() => rtc.close());
  return { rtc, video };
}

test('an offer: H.264 only, a random id, no outside (STUN) servers; the display is wanted', async (t) => {
  const { rtc } = setup(t);
  let changes = 0;
  rtc.on('change', () => changes++);
  const { id, sdp } = await rtc.offer({ display: 'pfd', maxFps: 24 }, '192.168.1.20');
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.match(sdp, /H264\/90000/);
  assert.doesNotMatch(sdp, /VP8|VP9|AV1|opus/i);
  assert.doesNotMatch(sdp, /typ srflx|typ relay/); // only this PC's own addresses
  assert.deepEqual([...rtc.wanted()], [['pfd', 24]]);
  assert.equal(changes, 1);
  rtc.drop(id, 'test');
  rtc.drop(id, 'again'); // twice: nothing more
  assert.equal(rtc.wanted().size, 0);
  assert.equal(changes, 2);
});

test('refused: no encoder (503), unknown display (400), too many from one device (503)', async (t) => {
  const none = setup(t, { can: false });
  await assert.rejects(none.rtc.offer({ display: 'pfd' }), (e) => e.status === 503);
  const { rtc } = setup(t);
  await assert.rejects(rtc.offer({ display: 'nope' }), (e) => e.status === 400);
  await assert.rejects(rtc.offer({ display: '../x' }), (e) => e.status === 400);
  for (let i = 0; i < 4; i++) await rtc.offer({ display: 'pfd' }, '192.168.1.30');
  await assert.rejects(rtc.offer({ display: 'pfd' }, '192.168.1.30'), (e) => e.status === 503);
  await rtc.offer({ display: 'mfd' }, '192.168.1.31'); // another device still may
});

test('answers: unknown viewer 404; a bad answer 400 and the viewer is dropped', async (t) => {
  const { rtc } = setup(t);
  await assert.rejects(rtc.answer({ id: 'x', sdp: '' }), (e) => e.status === 404);
  const { id } = await rtc.offer({ display: 'pfd' });
  await assert.rejects(rtc.answer({ id, sdp: 'not sdp' }), (e) => e.status === 400);
  assert.equal(rtc.viewers.size, 0);
});

test('stats: limited in rate; control characters cannot start lines of their own', (t) => {
  const { rtc } = setup(t);
  assert.deepEqual(rtc.stats({ ua: 'x\nINFO [control] fake', lines: ['a\r\nb'] }), { ok: true });
  assert.deepEqual(rtc.stats({ ua: 'x', lines: ['again'] }), { ok: false });
  assert.deepEqual(rtc.stats({ ua: 'x' }), { ok: false });
});

test('a display whose encoder failed: its viewers are dropped, and asking again gets 503 (JPEG instead)', async (t) => {
  const { rtc, video } = setup(t);
  const states = new Map();
  video.state = (id) => states.get(id) ?? null;
  await rtc.offer({ display: 'pfd' });
  await rtc.offer({ display: 'mfd' });
  states.set('pfd', 'failed');
  video.emit('state', 'pfd', 'failed');
  assert.deepEqual([...rtc.wanted().keys()], ['mfd']);
  await assert.rejects(rtc.offer({ display: 'pfd' }), (e) => e.status === 503 && /video/.test(e.message));
});
