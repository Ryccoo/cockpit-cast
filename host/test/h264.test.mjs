// h264.mjs: filler data goes, everything else stays byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropFiller, joinAnnexB, splitAnnexB } from '../src/h264.mjs';

// The SPS and PPS of cockpitcast-encoder on an AMD RX 9070 XT (1024x768).
const SPS = Buffer.from('674d041fe900800c37fe00020002840404050000030001000003003c8f08846a', 'hex');
const PPS = Buffer.from('68ee3c80', 'hex');

test('a keyframe: filler dropped, the rest byte for byte', () => {
  const aud = Buffer.from([0x09, 0xf0]);
  const idr = Buffer.concat([Buffer.from([0x65, 0x88, 0x84]), Buffer.alloc(40, 7)]);
  const filler = Buffer.concat([Buffer.from([0x0c]), Buffer.alloc(100, 0xff), Buffer.from([0x80])]);
  const nals = splitAnnexB(dropFiller(joinAnnexB([aud, SPS, PPS, idr, filler])));
  assert.deepEqual(nals, [aud, SPS, PPS, idr]);
});

test('a frame without filler is passed on untouched (same buffer)', () => {
  const p = joinAnnexB([Buffer.from([0x09, 0xf0]), Buffer.concat([Buffer.from([0x41, 0x9a]), Buffer.alloc(30, 5)])]);
  assert.equal(dropFiller(p), p);
});

test('3-byte start codes, and NAL units ending in zero bytes before a 4-byte start code', () => {
  const au = Buffer.concat([Buffer.from([0, 0, 1]), SPS, Buffer.from([0, 0, 0, 1]), PPS]);
  assert.deepEqual(splitAnnexB(au), [SPS, PPS]);
});
