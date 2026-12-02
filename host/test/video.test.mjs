// Video encoders (video.mjs): when one keeps crashing, devices end on JPEG frames.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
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
