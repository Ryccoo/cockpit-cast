// H.264 access units for WebRTC viewers (webrtc.mjs): filler data out.
//
// The encoder pads its constant bitrate with filler data (NAL type 12): about 11 KB on a keyframe of a
// 1024x768 display. Players skip it, so it only costs bandwidth (and on Wi-Fi, time): it is dropped.
// Everything else in the access unit is kept byte for byte. (The encoder's SPS already says frames are
// never reordered: max_num_reorder_frames 0, max_dec_frame_buffering 1.)

const NAL_FILLER = 12;

/// Annex B access unit -> NAL units (without start codes).
export function splitAnnexB(data) {
  const starts = [];
  for (let i = 0; i + 2 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
      starts.push(i + 3);
      i += 2;
    }
  }
  const out = [];
  for (let n = 0; n < starts.length; n++) {
    let end = n + 1 < starts.length ? starts[n + 1] - 3 : data.length;
    while (n + 1 < starts.length && end > starts[n] && data[end - 1] === 0) end--; // the next 4-byte start code's leading zero
    if (end > starts[n]) out.push(data.subarray(starts[n], end));
  }
  return out;
}

const START = Buffer.from([0, 0, 0, 1]);

export function joinAnnexB(nals) {
  const parts = [];
  for (const nal of nals) parts.push(START, nal);
  return Buffer.concat(parts);
}

/// The access unit without filler data (the same buffer when it has none).
export function dropFiller(data) {
  const nals = splitAnnexB(data);
  const kept = nals.filter((n) => (n[0] & 31) !== NAL_FILLER);
  return kept.length === nals.length ? data : joinAnnexB(kept);
}
