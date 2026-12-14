// capture.dll works with DirectX 12 only: a source that has seen no DirectX 12 drawing a minute after it
// connected is flagged (MSFS set to DirectX 11, MSFS 2020's default), and unflagged once drawing shows up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CaptureLink } from '../src/captureLink.mjs';

function setup(t) {
  t.mock.method(console, 'log', () => {});
  const link = new CaptureLink({ hub: {}, captureConfig: Object.assign(new EventEmitter(), { current: {} }) });
  const s = { hello: { source: 'capture.dll', pid: 1 }, stats: null, connectedAt: Date.now(), noD3D12: false };
  link.sources.add(s);
  const stats = (st, ageMs) => {
    s.connectedAt = Date.now() - ageMs;
    s.stats = st;
    link.checkDirectX(s);
  };
  return { link, stats };
}

test('no DirectX 12 drawing after a minute: flagged', (t) => {
  const { link, stats } = setup(t);
  stats({ queue: false, barrierCalls: 0 }, 30_000);
  assert.equal(link.status().noDirectX12, false, 'too early to tell');
  stats({ queue: false, barrierCalls: 0 }, 61_000);
  assert.equal(link.status().noDirectX12, true);
});

test('DirectX 12 drawing: never flagged, and a flag goes away once it shows up', (t) => {
  const { link, stats } = setup(t);
  stats({ queue: true, barrierCalls: 500 }, 120_000);
  assert.equal(link.status().noDirectX12, false);
  stats({ queue: false, barrierCalls: 0 }, 120_000);
  assert.equal(link.status().noDirectX12, true);
  stats({ queue: true, barrierCalls: 10 }, 121_000);
  assert.equal(link.status().noDirectX12, false);
});
