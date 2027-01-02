// Gauge drawing for the layout editor (browser canvas).
// KEEP IN SYNC with the client's gauges: client/lib/gauges/gauge_base.dart and instruments.dart.
// Same design: each gauge is drawn in a 400 x 400 space centred on (0,0), face radius 186.
//
//   drawGauge(ctx, widthPx, heightPx, type, options, V)
//   V: { get(key, fallback), knows(key), live }
//   drawButton(ctx, w, h, options, { pressed, dim }), drawKnob(ctx, w, h, options, state),
//   drawPanel(ctx, w, h, options), drawLabel(ctx, w, h, options, unit): bezel items
//   redraw(ctx, w, h, item, state, seen): one of all these, only when it changed (the way to draw them)

(function () {
  'use strict';
  const R = 200, FACE = 186, DEG = Math.PI / 180;
  const C = {
    white: '#f0eee8', grey: '#a8a8a8', green: '#1fae4b', yellow: '#f2c21b', red: '#e0322b',
    needle: '#f4f2ec', orange: '#f08a1c', blue: '#3b82f6', magenta: '#e868e0',
  };
  const named = (n) => C[n] || C.white;
  const polar = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  const dialAngle = (v, min, max, start, sweep) => (start + sweep * Math.max(-0.02, Math.min(1.02, (v - min) / (max - min)))) * DEG;
  const compass = (d) => ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d] ?? String(d / 10));
  const fmt = (v, d) => (d > 0 ? v.toFixed(d) : String(Math.round(v)));
  const round5 = (v) => Math.round(v / 5) * 5;

  function tick(c, a, r1, r2, w, color = C.white) {
    const [x1, y1] = polar(r1, a), [x2, y2] = polar(r2, a);
    c.strokeStyle = color; c.lineWidth = w; c.lineCap = 'butt';
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
  }
  function arc(c, r, a1, a2, w, color) {
    c.strokeStyle = color; c.lineWidth = w;
    c.beginPath(); c.arc(0, 0, r, a1, a2); c.stroke();
  }
  function text(c, s, x, y, size, color = C.white, weight = 700) {
    c.fillStyle = color; c.font = `${weight} ${size}px system-ui, Segoe UI, Roboto, sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(s, x, y);
  }
  function tri(c, pts, color) {
    c.fillStyle = color; c.beginPath(); c.moveTo(...pts[0]);
    for (const p of pts.slice(1)) c.lineTo(...p);
    c.closePath(); c.fill();
  }
  function hub(c, w) {
    const g = c.createRadialGradient(-3, -3, 0, -3, -3, w * 1.2);
    g.addColorStop(0, '#4a4b4f'); g.addColorStop(1, '#141416');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, w * 1.15, 0, Math.PI * 2); c.fill();
  }
  /// thin: up to this radius the needle is only a line, so that what lies under it can be read.
  function needle(c, a, len, { width = 12, tail = 30, color = C.needle, withHub = true, thin = 0 } = {}) {
    const path = () => {
      c.beginPath();
      if (thin) { c.moveTo(-tail, -1.5); c.lineTo(thin, -1.5); c.lineTo(thin, -width / 2); } else c.moveTo(-tail, -width / 2);
      c.lineTo(len - 22, -width / 2.4); c.lineTo(len, 0); c.lineTo(len - 22, width / 2.4);
      if (thin) { c.lineTo(thin, width / 2); c.lineTo(thin, 1.5); c.lineTo(-tail, 1.5); } else c.lineTo(-tail, width / 2);
      c.closePath();
    };
    c.save(); c.translate(5, 7); c.rotate(a); c.filter = 'blur(3px)'; c.fillStyle = 'rgba(0,0,0,0.4)'; path(); c.fill(); c.restore();
    c.save(); c.rotate(a); c.fillStyle = color; path(); c.fill(); c.restore();
    if (withHub) hub(c, width);
  }

  function caseAndFace(c) {
    c.fillStyle = '#1a1b1d'; roundRect(c, -R, -R, 2 * R, 2 * R, 26); c.fill();
    for (const [x, y] of [[-176, -176], [176, -176], [-176, 176], [176, 176]]) {
      const g = c.createRadialGradient(x - 3, y - 3, 0, x - 3, y - 3, 12);
      g.addColorStop(0, '#6a6c70'); g.addColorStop(1, '#2a2b2e');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, 11, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#151517'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(x - 7, y + 4); c.lineTo(x + 7, y - 4); c.stroke();
    }
    const ring = c.createLinearGradient(-150, -150, 150, 150);
    ring.addColorStop(0, '#5a5c60'); ring.addColorStop(0.55, '#202124'); ring.addColorStop(1, '#3c3e42');
    c.fillStyle = ring; c.beginPath(); c.arc(0, 0, R - 2, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#060607'; c.beginPath(); c.arc(0, 0, FACE + 3, 0, Math.PI * 2); c.fill();
    const face = c.createRadialGradient(0, 0, 0, 0, 0, FACE);
    face.addColorStop(0, '#1c1d20'); face.addColorStop(1, '#0d0d0f');
    c.fillStyle = face; c.beginPath(); c.arc(0, 0, FACE, 0, Math.PI * 2); c.fill();
  }
  function glass(c) {
    const g = c.createLinearGradient(-120, -170, 60, 40);
    g.addColorStop(0, 'rgba(255,255,255,0.086)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, FACE, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 12; c.beginPath(); c.arc(0, 0, FACE - 6, 0, Math.PI * 2); c.stroke();
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  const opt = (o, k, d) => (typeof o[k] === 'number' ? o[k] : d);

  // ---------------- gauges ----------------
  // Each: face(c, o, v), what stays the same, and moving(c, o, V, v), drawn over it. values(o, V): the names of the values
  // the face shows (v); it gets no others, and is drawn anew when one of them changes.
  const G = {};

  const ASI_VALUES = ['vs0', 'vs1', 'vne', 'vfe', 'vno'];
  /// The speeds of an airspeed indicator, and where each is on the dial: a(speed).
  function asiScale(o, { vs0, vs1, vne: vneSim, vfe, vno }) {
    let est = false;
    if (vfe <= 0 && vs0 > 0) { vfe = round5(vs0 * 2.1); est = true; }
    if (vno <= 0 && vneSim > 0) { vno = round5(vneSim / 1.25); est = true; }
    const vne = typeof o.vne === 'number' ? o.vne : vneSim;
    const max = opt(o, 'max', vne > 0 ? Math.max(160, Math.ceil((vne * 1.18) / 20) * 20) : 200);
    const low = opt(o, 'low', max > 260 ? 60 : 40);
    const a = (v) => (v <= low ? (-90 + Math.max(0, Math.min(1, v / low)) * 28) * DEG : (-62 + Math.max(0, Math.min(1.02, (v - low) / (max - low))) * 300) * DEG);
    return { vs0, vs1, vfe, vno, vne, est, max, low, a };
  }
  const asiFace = (c, o, v) => {
    const { vs0, vs1, vfe, vno, vne, est, max, low, a } = asiScale(o, v);
    const rng = (k, def) => (Array.isArray(o[k]) && o[k].length === 2 ? o[k] : def);
    const white = rng('white', vs0 > 0 && vfe > 0 ? [vs0, vfe] : null);
    const green = rng('green', vs1 > 0 && vno > 0 ? [vs1, vno] : null);
    const yellow = rng('yellow', vno > 0 && vne > 0 ? [vno, vne] : null);
    if (white) arc(c, 150, a(white[0]), a(white[1]), 10, C.white);
    if (green) arc(c, 164, a(green[0]), a(green[1]), 15, C.green);
    if (yellow) arc(c, 164, a(yellow[0]), a(yellow[1]), 15, C.yellow);
    if (vne > 0) tick(c, a(vne), 146, 184, 6, C.red);
    const major = max > 260 ? 20 : 10;
    for (let v = low; v <= max + 0.1; v += major / 2) { const m = (v - low) % major === 0; tick(c, a(v), m ? 158 : 170, 184, m ? 4.5 : 2.5); }
    for (let v = low; v <= max + 0.1; v += major * 2) text(c, String(Math.round(v)), ...polar(124, a(v)), 30);
    text(c, 'AIRSPEED', 0, -62, 19); text(c, 'KNOTS', 0, 60, 19);
    if (est && !Array.isArray(o.white)) text(c, 'EST', 0, 92, 13, C.grey);
  };
  G.asi = {
    values: () => ASI_VALUES,
    face: asiFace,
    moving: (c, o, V, v) => needle(c, asiScale(o, v).a(Math.max(0, V.get('ias'))), 168),
  };

  // (The horizon turns and moves as a whole: no face.)
  G.attitude = { moving: (c, o, V) => {
    const pitchUp = -V.get('pitch'), rollRight = -V.get('bank'), ringR = 150, ppd = 5.2;
    c.save(); c.rotate(-rollRight * DEG);
    c.fillStyle = '#1f5a9c'; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, FACE, Math.PI, 2 * Math.PI); c.fill();
    c.fillStyle = '#4e2f16'; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, FACE, 0, Math.PI); c.fill();
    for (const b of [-60, -30, -20, -10, 10, 20, 30, 60]) { const big = Math.abs(b) === 30 || Math.abs(b) === 60; tick(c, (-90 + b) * DEG, ringR + 4, big ? 184 : 172, big ? 5 : 3); }
    for (const b of [-45, 45]) { c.save(); const [x, y] = polar(176, (-90 + b) * DEG); c.translate(x, y); c.rotate(b * DEG); tri(c, [[0, 8], [-7, -6], [7, -6]], C.white); c.restore(); }
    tri(c, [[0, -ringR - 4], [-12, -180], [12, -180]], C.white);
    c.save(); c.beginPath(); c.arc(0, 0, ringR, 0, Math.PI * 2); c.clip();
    c.translate(0, Math.max(-30, Math.min(30, pitchUp)) * ppd);
    let g = c.createLinearGradient(0, -160, 0, 0); g.addColorStop(0, '#1f5a9c'); g.addColorStop(1, '#2f78c8');
    c.fillStyle = g; c.fillRect(-400, -600, 800, 600);
    g = c.createLinearGradient(0, 0, 0, 160); g.addColorStop(0, '#6e4320'); g.addColorStop(1, '#4e2f16');
    c.fillStyle = g; c.fillRect(-400, 0, 800, 600);
    c.strokeStyle = C.white; c.lineWidth = 3; c.beginPath(); c.moveTo(-400, 0); c.lineTo(400, 0); c.stroke();
    for (let p = -20; p <= 20; p += 5) {
      if (!p) continue;
      const y = -p * ppd, half = p % 10 === 0 ? 46 : 20;
      c.lineWidth = 2.5; c.beginPath(); c.moveTo(-half, y); c.lineTo(half, y); c.stroke();
      if (p % 10 === 0) { text(c, String(Math.abs(p)), -half - 18, y, 15); text(c, String(Math.abs(p)), half + 18, y, 15); }
    }
    c.restore(); c.restore();
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 3; c.beginPath(); c.arc(0, 0, ringR, 0, Math.PI * 2); c.stroke();
    tri(c, [[0, -ringR - 6], [-13, -FACE + 2], [13, -FACE + 2]], C.orange);
    c.strokeStyle = C.orange; c.lineWidth = 8; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-112, 0); c.lineTo(-44, 0); c.lineTo(-18, 18); c.lineTo(18, 18); c.lineTo(44, 0); c.lineTo(112, 0); c.stroke();
    c.fillStyle = C.orange; c.beginPath(); c.arc(0, 0, 6, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#151517'; c.beginPath(); c.arc(0, 0, FACE, 35 * DEG, 145 * DEG); c.closePath(); c.fill();
    text(c, 'ATTITUDE', 0, 150, 13, C.grey);
  } };

  const altAngle = (d) => (-90 + d * 36) * DEG;
  const altimeterFace = (c) => {
    const a = altAngle;
    for (let i = 0; i < 50; i++) { const m = i % 5 === 0; tick(c, (-90 + i * 7.2) * DEG, m ? 158 : 171, 184, m ? 4.5 : 2.5); }
    for (let d = 0; d < 10; d++) text(c, String(d), ...polar(132, a(d)), 38);
    text(c, 'ALT', 0, -64, 19); text(c, '100 FEET', 0, -40, 13, C.grey); text(c, 'IN HG', 100, -32, 11, C.grey);
    c.fillStyle = '#000'; roundRect(c, 62, -18, 80, 36, 4); c.fill();
    c.fillStyle = '#e9e6dc'; roundRect(c, 64, -16, 76, 32, 3); c.fill();
  };
  const altimeterMoving = (c, V) => {
    const a = altAngle, alt = V.get('alt');
    text(c, V.get('baro', 29.92).toFixed(2), 102, 0, 21, '#111');
    c.save(); c.rotate(a(alt / 10000));
    c.strokeStyle = C.needle; c.lineWidth = 3; c.beginPath(); c.moveTo(0, 0); c.lineTo(170, 0); c.stroke();
    tri(c, [[184, 0], [162, -11], [162, 11]], C.needle); c.restore();
    needle(c, a((alt % 10000) / 1000), 100, { width: 20, tail: 16, withHub: false });
    needle(c, a((alt % 1000) / 100), 166, { width: 11, tail: 30 });
  };
  G.altimeter = {
    face: (c, o) => (o.style === 'drum' ? drumFace : altimeterFace)(c),
    moving: (c, o, V) => (o.style === 'drum' ? drumMoving : altimeterMoving)(c, V),
  };

  /// Where the reels of a counter stand for this height: ten thousands, thousands and hundreds of feet (which digit), and
  /// the last reel (which of 00 20 40 60 80), which turns all the time. The others turn with its last 20 feet.
  function reels(alt) {
    const v = Math.abs(alt), last = (v % 100) / 20, hundreds = Math.floor(v / 100);
    const digit = (n) => Math.floor(hundreds / n) % 10 + (hundreds % n === n - 1 ? Math.max(0, last - 4) : 0);
    return [digit(100), digit(10), digit(1), last];
  }
  // The altimeter of jets: a counter, and one needle for the hundreds of feet.
  const REEL_Y = -54, REEL_H = 80; // the counter's window
  const PRESSURE_X = [-73, 73]; // its two windows: millibars and inches
  function drumFace(c) {
    for (let i = 0; i < 50; i++) { const m = i % 5 === 0; tick(c, (-90 + i * 7.2) * DEG, m ? 162 : 171, 184, m ? 4.5 : 2.5); }
    for (let d = 0; d < 10; d++) text(c, String(d), ...polar(141, (-90 + d * 36) * DEG), 30);
    text(c, 'ALT', 0, 24, 22); text(c, 'MB', -73, 48, 12, C.grey); text(c, 'IN HG', 73, 48, 12, C.grey);
    for (const x of PRESSURE_X) { c.fillStyle = '#000'; roundRect(c, x - 38, 58, 76, 30, 3); c.fill(); }
  }
  function drumMoving(c, V) {
    const alt = V.get('alt'), baro = V.get('baro', 29.92), [tenThousands, thousands, hundreds, last] = reels(alt);
    [String(Math.round(baro * 33.8639)), baro.toFixed(2)].forEach((s, i) => text(c, s, PRESSURE_X[i], 74, 23));
    c.save(); c.beginPath(); c.rect(-108, REEL_Y - REEL_H / 2, 216, REEL_H); c.clip();
    c.fillStyle = '#050506'; c.fillRect(-108, REEL_Y - REEL_H / 2, 216, REEL_H);
    // The next number comes from above.
    const reel = (at, pitch, draw) => { for (let i = Math.floor(at) - 1; i <= Math.floor(at) + 2; i++) draw(i, REEL_Y + (at - i) * pitch); };
    const digits = (x) => (i, y) => text(c, String((i + 10) % 10), x, y, 60);
    if (alt < -0.5) text(c, 'NEG', -84, REEL_Y, 20);
    else reel(tenThousands, 52, (i, y) => ((i + 10) % 10 ? digits(-84)(i, y) : stripes(c, -84, y))); // (below 10,000 feet: no digit)
    reel(thousands, 52, digits(-37)); reel(hundreds, 52, digits(10));
    reel(last, 40, (i, y) => text(c, `${(i + 5) % 5 * 2}0`.slice(-2), 71, y, 46));
    const round = c.createLinearGradient(0, REEL_Y - REEL_H / 2, 0, REEL_Y + REEL_H / 2);
    for (const [at, dark] of [[0, 0.75], [0.3, 0], [0.7, 0], [1, 0.75]]) round.addColorStop(at, `rgba(0,0,0,${dark})`);
    c.fillStyle = round; c.fillRect(-108, REEL_Y - REEL_H / 2, 216, REEL_H);
    c.fillStyle = '#2a2b2e'; for (const x of [-61, -14, 33]) c.fillRect(x - 1, REEL_Y - REEL_H / 2, 2, REEL_H);
    c.restore();
    c.strokeStyle = C.white; c.lineWidth = 3; c.strokeRect(-108, REEL_Y - REEL_H / 2, 216, REEL_H);
    needle(c, (-90 + (alt % 1000) * 0.36) * DEG, 170, { width: 13, tail: 0, thin: 104, withHub: false });
    hub(c, 7);
  }
  function stripes(c, x, y) {
    c.save(); c.beginPath(); c.rect(x - 19, y - 23, 38, 46); c.clip();
    c.strokeStyle = C.grey; c.lineWidth = 6;
    for (let i = -46; i <= 46; i += 15) { c.beginPath(); c.moveTo(x + i - 30, y + 30); c.lineTo(x + i + 30, y - 30); c.stroke(); }
    c.restore();
  }

  const TUBE = [[0, -330], 430]; // the ball's tube is part of this circle: its middle and radius
  const turnFace = (c) => {
    for (const m of [-20, 0, 20]) { tick(c, (180 + m) * DEG, 148, 180, 7); tick(c, -m * DEG, 148, 180, 7); }
    const [lx, ly] = polar(128, 160 * DEG), [rx, ry] = polar(128, 20 * DEG);
    text(c, 'L', lx, ly + 14, 26); text(c, 'R', rx, ry + 14, 26);
    text(c, 'TURN COORDINATOR', 0, -118, 16); text(c, 'D.C. ELEC.', 0, -92, 11, C.grey);
    text(c, 'NO PITCH INFORMATION', 0, 62, 11, C.grey); text(c, '2 MIN', 0, 158, 15, C.grey);
    const [tc, tr] = TUBE;
    c.lineCap = 'round';
    c.strokeStyle = '#050505'; c.lineWidth = 40; c.beginPath(); c.arc(tc[0], tc[1], tr, 76 * DEG, 104 * DEG); c.stroke();
    const tg = c.createLinearGradient(0, 80, 0, 122); tg.addColorStop(0, '#dce3d2'); tg.addColorStop(1, '#9ea693');
    c.strokeStyle = tg; c.lineWidth = 32; c.beginPath(); c.arc(tc[0], tc[1], tr, 76 * DEG, 104 * DEG); c.stroke();
  };
  G.turn = { face: turnFace, moving: (c, o, V) => {
    const [tc, tr] = TUBE;
    let ball = V.get('ball'); if (Math.abs(ball) > 1.5) ball /= 127;
    const [bx, by] = polar(tr, (90 - Math.max(-1, Math.min(1, ball)) * 12) * DEG);
    c.fillStyle = '#080808'; c.beginPath(); c.arc(tc[0] + bx, tc[1] + by, 15, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#111'; c.lineWidth = 3; c.lineCap = 'butt';
    for (const x of [-19, 19]) { c.beginPath(); c.moveTo(x, 84); c.lineTo(x, 120); c.stroke(); }
    const tilt = Math.max(-35, Math.min(35, (V.get('turnRate') / 3) * 20));
    c.save(); c.rotate(tilt * DEG); c.fillStyle = C.white;
    roundRect(c, -134, -6, 268, 12, 6); c.fill(); roundRect(c, -4.5, -36, 9, 36, 4); c.fill(); roundRect(c, -35, -10, 70, 8, 4); c.fill();
    c.beginPath(); c.arc(0, 0, 20, 0, Math.PI * 2); c.fill(); c.restore();
    if (V.live && V.knows('battMaster') && V.get('battMaster') < 0.5) { c.fillStyle = C.red; c.fillRect(60, 30, 56, 26); text(c, 'OFF', 88, 43, 16); }
  } };

  // (The card turns: no face.)
  G.heading = { moving: (c, o, V) => {
    c.save(); c.rotate(-V.get('hdg') * DEG);
    for (let d = 0; d < 360; d += 5) { const m = d % 10 === 0; tick(c, (d - 90) * DEG, m ? 152 : 166, 180, m ? 4.5 : 2.5); }
    for (let d = 0; d < 360; d += 30) { c.save(); c.rotate(d * DEG); text(c, compass(d), 0, -124, d % 90 === 0 ? 38 : 30); c.restore(); }
    c.save(); c.rotate(V.get('hdgBug') * DEG);
    tri(c, [[-18, -184], [18, -184], [18, -166], [8, -166], [0, -174], [-8, -166], [-18, -166]], C.orange); c.restore();
    c.restore();
    for (let m = 45; m < 360; m += 45) { if (m === 180) continue; c.save(); c.rotate(m * DEG); tri(c, [[0, -170], [-7, -184], [7, -184]], C.white); c.restore(); }
    tri(c, [[0, -150], [-12, -184], [12, -184]], C.orange);
    c.strokeStyle = C.orange; c.lineCap = 'round'; c.lineWidth = 9;
    c.beginPath(); c.moveTo(0, -64); c.lineTo(0, 62); c.moveTo(-62, -6); c.lineTo(62, -6); c.stroke();
    c.lineWidth = 7; c.beginPath(); c.moveTo(-24, 50); c.lineTo(24, 50); c.stroke();
  } };

  const vsiAngle = (o, v) => (180 + Math.max(-1.02, Math.min(1.02, v / opt(o, 'max', 2000))) * 170) * DEG;
  const vsiFace = (c, o) => {
    const max = opt(o, 'max', 2000), a = (v) => vsiAngle(o, v);
    for (let i = -20; i <= 20; i++) { const m = i % 5 === 0; tick(c, a((i * max) / 20), m ? 156 : 170, 184, m ? 4.5 : 2.5); }
    for (let i = -4; i <= 4; i++) { const v = (i * max) / 4; text(c, String(Math.round(Math.abs(v) / 100)), ...polar(128, a(v)), 32); }
    text(c, 'UP', -58, -56, 18); text(c, 'DOWN', -58, 56, 18);
    text(c, 'VERTICAL SPEED', 28, -20, 13, C.grey); text(c, '100 FEET PER MINUTE', 28, 20, 11, C.grey);
  };
  G.vsi = { face: vsiFace, moving: (c, o, V) => needle(c, vsiAngle(o, V.get('vs')), 170) };

  const dialScale = (o) => { const min = opt(o, 'min', 0), max = opt(o, 'max', 100); return { min, max, a: (v) => dialAngle(v, min, max, 150, 240) }; };
  const redlineOf = (o) => (typeof o.redlineVar === 'string' && o.redlineVar ? [o.redlineVar] : []);
  const dialFace = (c, o, v) => {
    const { min, max, a } = dialScale(o);
    for (const arcDef of Array.isArray(o.arcs) ? o.arcs : []) arc(c, 164, a(arcDef.from ?? min), a(arcDef.to ?? max), 17, named(arcDef.color));
    const red = v[o.redlineVar];
    if (red > 0) tick(c, a(red), 146, 184, 7, C.red);
    const major = opt(o, 'majorStep', (max - min) / 5), minor = opt(o, 'minorStep', 0), scale = opt(o, 'labelScale', 1);
    const marks = (max - min) / minor <= 400, numbers = (max - min) / major <= 100; // more are only a black ring, and take for ever
    if (minor > 0 && marks) for (let v = min; v <= max + 1e-6; v += minor) tick(c, a(v), 170, 184, 2.5);
    const ld = (major * scale) % 1 === 0 ? 0 : 1;
    if (major > 0 && numbers) for (let v = min; v <= max + 1e-6; v += major) { tick(c, a(v), 152, 184, 5); text(c, fmt(v * scale, ld), ...polar(120, a(v)), 30); }
    text(c, o.label || '', 0, -66, 26); text(c, o.sublabel || '', 0, -38, 20, C.grey);
    if (o.showValue !== false) { c.fillStyle = '#050506'; roundRect(c, -60, 80, 120, 44, 5); c.fill(); }
  };
  G.dial = { values: redlineOf, face: dialFace, moving: (c, o, V) => {
    const v = V.get(o.var || '');
    if (o.showValue !== false) text(c, fmt(v, typeof o.decimals === 'number' ? o.decimals : 0), 0, 102, 32, '#e8e2d0');
    needle(c, dialScale(o).a(v), 170);
  } };

  /// Whose course and needle a VOR indicator or an HSI shows: 'nav1', 'nav2' or 'gps', the first part of the names of its
  /// values. Option source: 'gps', or 'auto': what the cockpit's CDI shows; without it the radio of option nav.
  function navSource(o, V) {
    if (o.source === 'gps' || (o.source === 'auto' && V.get('gpsDrives') > 0.5)) return 'gps';
    return `nav${o.source === 'auto' ? (Math.round(V.get('navSelected')) === 2 ? 2 : 1) : Math.round(opt(o, 'nav', 1))}`;
  }
  /// 1: to, 2: from, 0: no signal or no route (the red flag).
  const toFrom = (V, src) => (V.get(`${src}HasNav`) < 0.5 ? 0 : Math.round(V.get(`${src}ToFrom`)));
  /// A needle's place, from -1 to 1 (the sim says -127 to 127). Above 0: the course is to the right, the glide path is below.
  const deviation = (V, key) => Math.max(-1, Math.min(1, V.get(key) / 127));

  // (The card stands still while the course does. The source is not a value, but it says which course and what word.)
  const cdiFace = (c, o, v) => {
    const src = Object.keys(v)[0].slice(0, -3);
    c.strokeStyle = C.white; c.lineWidth = 2.5;
    for (let i = -5; i <= 5; i++) {
      if (!i) continue;
      c.beginPath(); c.arc(i * 22, 0, 5, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.arc(0, i * 22, 5, 0, Math.PI * 2); c.stroke();
    }
    c.lineWidth = 3; c.beginPath(); c.arc(0, 0, 24, 0, Math.PI * 2); c.stroke();
    c.save(); c.rotate(-v[`${src}Obs`] * DEG);
    for (let d = 0; d < 360; d += 5) { const m = d % 10 === 0; tick(c, (d - 90) * DEG, m ? 158 : 168, 182, m ? 4 : 2.5); }
    for (let d = 0; d < 360; d += 30) { c.save(); c.rotate(d * DEG); text(c, compass(d), 0, -136, 26); c.restore(); }
    c.restore();
    tri(c, [[0, -156], [-12, -182], [12, -182]], C.white); tri(c, [[0, 158], [-9, 180], [9, 180]], C.white);
    text(c, src === 'gps' ? 'GPS' : `VOR ${src.slice(3)}`, -84, -84, 17, C.grey);
  };
  G.cdi = { values: (o, V) => [`${navSource(o, V)}Obs`], face: cdiFace, moving: (c, o, V) => {
    const src = navSource(o, V);
    const dev = deviation(V, `${src}Cdi`) * 110;
    c.strokeStyle = C.white; c.lineWidth = 7; c.lineCap = 'round';
    c.beginPath(); c.moveTo(dev, -120); c.lineTo(dev, 120); c.stroke();
    if (V.get(`${src}HasGs`) > 0.5) {
      const gs = deviation(V, `${src}Gsi`) * 110;
      c.beginPath(); c.moveTo(-120, gs); c.lineTo(120, gs); c.stroke();
    }
    const tf = toFrom(V, src);
    if (tf === 0) { c.fillStyle = C.red; c.fillRect(44, 40, 66, 32); text(c, 'NAV', 77, 88, 16, C.red); }
    else { const up = tf === 1; tri(c, [[77, up ? 40 : 72], [56, up ? 70 : 42], [98, up ? 70 : 42]], C.white); text(c, up ? 'TO' : 'FR', 77, 88, 16); }
  } };

  // The compass card turns with the heading, and on it the course pointer: its middle part is the deviation bar. In the
  // colour of the source, as on a glass display: magenta for the GPS, green for a radio. (No face: all of it turns.)
  G.hsi = { moving: (c, o, V) => {
    const src = navSource(o, V), tf = toFrom(V, src), color = src === 'gps' ? C.magenta : C.green;
    c.save(); c.rotate(-V.get('hdg') * DEG);
    for (let d = 0; d < 360; d += 5) { const m = d % 10 === 0; tick(c, (d - 90) * DEG, m ? 158 : 168, 182, m ? 4 : 2.5); }
    for (let d = 0; d < 360; d += 30) { c.save(); c.rotate(d * DEG); text(c, compass(d), 0, -138, d % 90 === 0 ? 30 : 24); c.restore(); }
    c.save(); c.rotate(V.get('hdgBug') * DEG);
    tri(c, [[-18, -184], [18, -184], [18, -166], [8, -166], [0, -174], [-8, -166], [-18, -166]], C.orange); c.restore();
    c.rotate(V.get(`${src}Obs`) * DEG);
    c.strokeStyle = C.white; c.lineWidth = 2.5;
    for (const x of [-72, -36, 36, 72]) { c.beginPath(); c.arc(x, 0, 5, 0, Math.PI * 2); c.stroke(); }
    tri(c, [[0, -122], [-14, -94], [-4, -94], [-4, -64], [4, -64], [4, -94], [14, -94]], color);
    c.fillStyle = color; c.fillRect(-4, 64, 8, 56);
    if (tf) {
      const dev = deviation(V, `${src}Cdi`) * 72;
      c.fillRect(dev - 4, -58, 8, 116);
      const s = tf === 1 ? -1 : 1; // towards the pointer's head, or its tail
      tri(c, [[0, 54 * s], [-13, 32 * s], [13, 32 * s]], C.white);
    }
    c.restore();
    if (tf && V.get(`${src}HasGs`) > 0.5) {
      const gs = deviation(V, `${src}Gsi`) * 50;
      c.fillStyle = '#0d0d0f'; roundRect(c, -106, -60, 24, 120, 5); c.fill();
      c.strokeStyle = C.white; c.lineWidth = 2;
      for (const y of [-50, -25, 25, 50]) { c.beginPath(); c.arc(-94, y, 3.5, 0, Math.PI * 2); c.stroke(); }
      tick(c, 0, -103, -85, 2.5);
      tri(c, [[-85, gs], [-94, gs - 9], [-103, gs], [-94, gs + 9]], color);
    }
    const name = src === 'gps' ? 'GPS' : `NAV ${src.slice(3)}`;
    c.fillStyle = tf ? '#0d0d0f' : C.red; roundRect(c, 26, 52, 60, 26, 5); c.fill();
    text(c, name, 56, 65, 17, tf ? color : C.white);
    tri(c, [[0, -154], [-11, -184], [11, -184]], C.orange);
    c.strokeStyle = C.orange; c.lineCap = 'round'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(0, -26); c.lineTo(0, 26); c.moveTo(-26, -4); c.lineTo(26, -4); c.moveTo(-11, 21); c.lineTo(11, 21); c.stroke();
  } };

  const adfFace = (c, o, v) => {
    c.save(); c.rotate(-v.adfCard * DEG);
    for (let d = 0; d < 360; d += 5) { const m = d % 10 === 0; tick(c, (d - 90) * DEG, m ? 158 : 168, 182, m ? 4 : 2.5); }
    for (let d = 0; d < 360; d += 30) { c.save(); c.rotate(d * DEG); text(c, compass(d), 0, -134, 28); c.restore(); }
    c.restore();
    text(c, 'ADF', 0, -72, 17, C.grey);
  };
  G.adf = { values: () => ['adfCard'], face: adfFace, moving: (c, o, V) => {
    const rel = V.get('adfSignal') > 0 ? V.get('adfRadial') : 90;
    needle(c, (rel - 90) * DEG, 166, { width: 14, tail: 150, color: C.yellow });
    for (let m = 45; m < 360; m += 45) { c.save(); c.rotate(m * DEG); tri(c, [[0, -172], [-6, -184], [6, -184]], C.white); c.restore(); }
    tri(c, [[0, -152], [-11, -184], [11, -184]], C.orange);
    c.strokeStyle = C.orange; c.lineCap = 'round'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(0, -44); c.lineTo(0, 44); c.moveTo(-44, -4); c.lineTo(44, -4); c.stroke();
    c.lineWidth = 5; c.beginPath(); c.moveTo(-16, 36); c.lineTo(16, 36); c.stroke();
  } };

  const clockFace = (c, o) => {
    for (let i = 0; i < 60; i++) { const m = i % 5 === 0; tick(c, (-90 + i * 6) * DEG, m ? 158 : 172, 184, m ? 5 : 2.5); }
    for (let h = 1; h <= 12; h++) text(c, String(h), ...polar(130, (-90 + h * 30) * DEG), 34);
    text(c, o.zone === 'zulu' ? 'UTC' : 'LOCAL', 0, 62, 17, C.grey);
  };
  G.clock = { face: clockFace, moving: (c, o, V) => {
    const s = V.get(o.zone === 'zulu' ? 'zuluTime' : 'localTime');
    needle(c, (-90 + ((s / 3600) % 12) * 30) * DEG, 96, { width: 16, tail: 18, withHub: false });
    needle(c, (-90 + ((s / 60) % 60) * 6) * DEG, 152, { width: 11, tail: 22, withHub: false });
    c.save(); c.rotate((-90 + Math.floor(s % 60) * 6) * DEG);
    c.strokeStyle = C.red; c.lineWidth = 3; c.beginPath(); c.moveTo(-32, 0); c.lineTo(172, 0); c.stroke(); c.restore();
    hub(c, 10);
  } };

  /// Draws what stays the same under something that moves. From the second time on with the same key (a list) it is kept as a
  /// picture and only put down: a dial's face is most of its drawing. seen.under remembers it. (Not at the first time: most
  /// things on a screen are drawn once, and a picture needs as much memory as the canvas.)
  function under(ctx, dpr, seen, key, paint) {
    const was = seen.under;
    if (was?.dpr !== dpr || was.key.length !== key.length || !key.every((x, i) => Object.is(x, was.key[i]))) { seen.under = { dpr, key, cv: was?.cv }; return paint(ctx); }
    if (!was.kept) {
      const cv = (was.cv ??= globalThis.document?.createElement('canvas'));
      if (!cv) return paint(ctx); // (a test without a page)
      cv.width = ctx.canvas.width; cv.height = ctx.canvas.height; // (also empties it)
      const c = cv.getContext('2d', { willReadFrequently: !!ctx.getContextAttributes?.()?.willReadFrequently }); // (drawn by the same one, graphics chip or processor)
      if (!c) return paint(ctx); // (no memory left for one more: iPads have a limit)
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(c);
      was.kept = true;
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(was.cv, 0, 0); ctx.restore();
  }

  function drawGauge(ctx, w, h, type, options, V, dpr, key, seen) {
    const s = Math.min(w, h) / (2 * R), g = G[type] ?? { moving: (c) => text(c, `unknown: ${type}`, 0, 0, 22, C.red) }, o = options || {};
    const centred = (c) => { c.save(); c.translate(w / 2, h / 2); c.scale(s, s); };
    const inside = (c, draw) => { c.save(); c.beginPath(); c.arc(0, 0, FACE, 0, Math.PI * 2); c.clip(); draw(); c.restore(); };
    const values = Object.fromEntries((g.values?.(o, V) ?? []).map((k) => [k, V.get(k)]));
    ctx.clearRect(0, 0, w, h);
    under(ctx, dpr, seen, [type, key, w, h, ...Object.entries(values).flat()], (c) => { centred(c); caseAndFace(c); if (g.face) inside(c, () => g.face(c, o, values)); c.restore(); });
    centred(ctx);
    inside(ctx, () => g.moving(ctx, o, V, values));
    glass(ctx);
    if (!V.live) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.arc(0, 0, FACE, 0, Math.PI * 2); ctx.fill();
      text(ctx, 'NO DATA', 0, 40, 22, '#ff8a80');
    }
    ctx.restore();
  }

  // ---- bezel parts: the look of a real avionics bezel: matte near-black plastic, black rubber keys with
  // white print, small black knurled knobs (our own drawing, no logos). KEEP IN SYNC with the client's
  // bezel painters (client/lib/bezel.dart): same colours, proportions and shapes. ----
  const B = {
    plateTop: '#3a3c40', plateBottom: '#2a2c2f', plateEdge: '#0a0a0b', plateLight: 'rgba(255,255,255,0.13)',
    frameTop: '#323438', frameBottom: '#26282b',
    keyTop: '#5a5d63', keyBottom: '#36383c', keyDownTop: '#26282b', keyDownBottom: '#323438', keyEdge: '#0b0b0c',
    text: '#ffffff', textDim: '#8a8d92', print: '#f4f4f2',
    knobLight: '#6a6d73', knobDark: '#151618', knobPushed: '#3a3c40', knobRim: '#45484d',
  };
  const LINE = 1.2; // from one line of text to the next
  const FONT = '"Arial Narrow", "Roboto Condensed", Arial, sans-serif';
  function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); }
  function fitFont(c, text, size, maxW, weight = 700) {
    let px = size;
    c.font = `${weight} ${px}px ${FONT}`;
    const tw = c.measureText(text).width;
    if (tw > maxW && tw > 0) { px = Math.max(5, (px * maxW) / tw); c.font = `${weight} ${px}px ${FONT}`; }
    return px;
  }

  /// A colour ('#rrggbb') made lighter or darker.
  const shade = (c, k) => `#${[1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(c.slice(i, i + 2), 16) * k)).toString(16).padStart(2, '0')).join('')}`;
  const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

  // The bezel plate (style 'bezel'), a raised frame section of it (style 'frame', e.g. around the screen,
  // with a seam on each side) or the dark opening a screen sits in (style 'recess'). color: of the plate or frame.
  function drawPanel(ctx, w, h, options) {
    ctx.clearRect(0, 0, w, h);
    const o = options || {};
    if (o.style === 'recess') {
      rr(ctx, 0, 0, w, h, Math.min(w, h) * 0.01 + 1);
      ctx.fillStyle = '#020202';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(2, h - 0.5); ctx.lineTo(w - 2, h - 0.5); ctx.stroke();
      return;
    }
    const frame = o.style === 'frame', own = isColor(o.color) ? o.color : null;
    const r = frame ? Math.min(6, Math.min(w, h) * 0.01) : Math.min(18, Math.min(w, h) * 0.025);
    rr(ctx, 1, 1, w - 2, h - 2, r);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, own ? shade(own, frame ? 1.04 : 1.2) : frame ? B.frameTop : B.plateTop);
    g.addColorStop(1, own ? shade(own, frame ? 0.79 : 0.875) : frame ? B.frameBottom : B.plateBottom);
    ctx.fillStyle = g;
    ctx.fill();
    // A fine grain so it reads as matte moulded plastic (a fixed pattern: same on every redraw).
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.018)';
    for (let k = 0; k < (w * h) / 700; k++) ctx.fillRect((k * 7919) % w, ((k * 104729) / w) % h, 1, 1);
    ctx.restore();
    // Edges: a dark outline (the seam) and a faint light line inside it (the moulded edge catching light).
    ctx.lineWidth = 2; ctx.strokeStyle = B.plateEdge; rr(ctx, 1, 1, w - 2, h - 2, r); ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = B.plateLight; rr(ctx, 2.5, 2.5, w - 5, h - 5, Math.max(0, r - 1.5)); ctx.stroke();
  }

  // Text printed on the bezel: bold, condensed, white or in a colour of its own. A line that is too wide makes all of it
  // smaller. unit: canvas pixels per layout unit.
  function drawLabel(ctx, w, h, options, unit = 1) {
    ctx.clearRect(0, 0, w, h);
    const o = options || {};
    const text = String(o.text || '');
    if (!text) return;
    const size = (o.size || 22) * unit, weight = size < 14 * unit ? 600 : 700, lines = text.split('\n');
    ctx.fillStyle = isColor(o.color) ? o.color : B.print;
    const px = Math.min(...lines.map((line) => fitFont(ctx, line, size, w, weight)));
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = o.align === 'left' ? 'left' : o.align === 'right' ? 'right' : 'center';
    lines.forEach((line, i) => ctx.fillText(line, o.align === 'left' ? 0 : o.align === 'right' ? w : w / 2, h / 2 + (i - (lines.length - 1) / 2) * LINE * px));
  }
  /// How large the box of this text must be to show it in its size, in layout units.
  function labelSize(ctx, options) {
    const size = options.size || 22, lines = String(options.text || '').split('\n');
    ctx.font = `${size < 14 ? 600 : 700} ${size}px ${FONT}`;
    return { w: Math.ceil(Math.max(...lines.map((line) => ctx.measureText(line).width)) + 2), h: Math.ceil(lines.length * LINE * size) };
  }

  // Key icons: 'swap' (frequency transfer: a double-headed arrow), 'direct' (D and an arrow), 'up' (the
  // triangle on a softkey).
  function drawIcon(c, icon, cx, cy, size, color) {
    c.strokeStyle = color;
    c.fillStyle = color;
    c.lineWidth = Math.max(1.5, size * 0.09);
    c.lineCap = 'round';
    const head = size * 0.2;
    const arrowHead = (tx, y, dir) => { c.beginPath(); c.moveTo(tx, y); c.lineTo(tx - dir * head, y - head * 0.75); c.lineTo(tx - dir * head, y + head * 0.75); c.closePath(); c.fill(); };
    if (icon === 'swap') {
      const a = size * 0.55;
      c.beginPath(); c.moveTo(cx - a + head, cy); c.lineTo(cx + a - head, cy); c.stroke();
      arrowHead(cx + a, cy, 1);
      arrowHead(cx - a, cy, -1);
    } else if (icon === 'direct') {
      c.font = `700 ${size * 0.66}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('D', cx - size * 0.24, cy);
      c.beginPath(); c.moveTo(cx - size * 0.08, cy); c.lineTo(cx + size * 0.34, cy); c.stroke();
      arrowHead(cx + size * 0.5, cy, 1);
    } else if (icon === 'up') {
      const s = size * 0.32;
      c.beginPath(); c.moveTo(cx, cy - s * 0.75); c.lineTo(cx + s, cy + s * 0.6); c.lineTo(cx - s, cy + s * 0.6); c.closePath(); c.fill();
    }
  }

  // A button item: a black rubber key with white print (or an icon), pushed in while pressed, print dimmed
  // when pressing is not possible (control off, or this device not allowed). A line break in the label puts
  // a small first line over a big second one (NOSE / UP).
  function drawButton(ctx, w, h, options, { pressed = false, dim = false } = {}) {
    ctx.clearRect(0, 0, w, h);
    const o = options || {};
    const r = o.round ? Math.min(w, h) / 2 - 1 : Math.min(6, Math.min(w, h) / 5);
    const shape = () => {
      if (o.round) { ctx.beginPath(); ctx.arc(w / 2, h / 2, Math.min(w, h) / 2 - 1.5, 0, Math.PI * 2); }
      else rr(ctx, 1.5, 1.5, w - 3, h - 4, r);
    };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = pressed ? 1 : 3;
    ctx.shadowOffsetY = pressed ? 0 : 1.5;
    shape();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, pressed ? B.keyDownTop : B.keyTop);
    g.addColorStop(1, pressed ? B.keyDownBottom : B.keyBottom);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
    shape();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = B.keyEdge;
    ctx.stroke();
    if (!pressed && !o.round) {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(r + 2, 3); ctx.lineTo(w - r - 2, 3); ctx.stroke();
    }
    const color = dim ? B.textDim : B.text, dy = pressed ? 1 : 0;
    if (o.icon) return drawIcon(ctx, o.icon, w / 2, h / 2 + dy, Math.min(h * 0.62, w * 0.5), color);
    const label = String(o.label ?? '');
    if (!label) return;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const [first, second] = label.split('\n');
    if (second === undefined) {
      fitFont(ctx, label, h * 0.4, w * 0.84);
      ctx.fillText(label, w / 2, h / 2 + dy);
    } else {
      fitFont(ctx, first, h * 0.24, w * 0.84, 600);
      ctx.fillText(first, w / 2, h * 0.3 + dy);
      fitFont(ctx, second, h * 0.36, w * 0.84);
      ctx.fillText(second, w / 2, h * 0.64 + dy);
    }
  }

  // A knob item: a small black knob seen from the front (a knurled rim and a smooth top), or a dual one (a
  // smaller knob on a bigger ring), drawn turned by their angles (radians): the knurling moves as it turns.
  // The knob is drawn a little smaller than its item, so the item is an easier target for a finger.
  // state: { ring: 'outer' | 'inner' (the one a drag turns; a faint ring marks it on dual knobs), outer,
  // inner, pushed }.
  const KNOB_SELECTED = 'rgba(41,204,92,0.4)';
  function drawKnob(ctx, w, h, options, state = {}) {
    ctx.clearRect(0, 0, w, h);
    const o = options || {}, dual = !!o.inner;
    const R = (Math.min(w, h) / 2) * 0.86, cx = w / 2, cy = h / 2;
    const disc = (rad, light, dark) => {
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      const g = ctx.createRadialGradient(cx - rad * 0.35, cy - rad * 0.45, rad * 0.05, cx, cy, rad);
      g.addColorStop(0, light);
      g.addColorStop(1, dark);
      ctx.fillStyle = g;
      ctx.fill();
    };
    // A knurled rim between radius rIn and rad, with a top face inside it.
    const knob = (rad, rIn, angle, teeth, pushed) => {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = rad * 0.18;
      ctx.shadowOffsetY = rad * 0.08;
      disc(rad, B.knobRim, B.knobDark);
      ctx.restore();
      // A dark outline: the knob stands off the plate.
      ctx.lineWidth = Math.max(1, rad * 0.04);
      ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = Math.max(1, (rad * Math.PI * 2) / teeth / 2.2);
      for (let k = 0; k < teeth; k++) {
        const a = angle + (k / teeth) * Math.PI * 2;
        // Ridges facing the light (top left) are lighter.
        const lit = 0.1 + 0.2 * Math.max(0, Math.cos(a + Math.PI * 0.75));
        ctx.strokeStyle = k % 2 ? 'rgba(0,0,0,0.6)' : `rgba(255,255,255,${lit.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
        ctx.lineTo(cx + Math.cos(a) * rad * 0.98, cy + Math.sin(a) * rad * 0.98);
        ctx.stroke();
      }
      disc(rIn, pushed ? B.knobPushed : B.knobLight, B.knobDark);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.beginPath(); ctx.arc(cx, cy, rIn, 0, Math.PI * 2); ctx.stroke();
      // The rim's edge catching the light, top left (from 1.05 to 1.6 pi). A whole circle that shows only there: the
      // graphics chip of an old tablet (Adreno 330) draws small open arcs with blocks of rubbish around them.
      const edge = rad - 0.5, mid = Math.PI * 1.325, end = Math.cos(Math.PI * 0.275), x = Math.cos(mid) * edge, y = Math.sin(mid) * edge;
      const light = ctx.createLinearGradient(cx, cy, cx + x, cy + y);
      light.addColorStop(end, 'rgba(255,255,255,0)');
      light.addColorStop(end, 'rgba(255,255,255,0.35)');
      ctx.strokeStyle = light;
      ctx.beginPath(); ctx.arc(cx, cy, edge, 0, Math.PI * 2); ctx.stroke();
    };
    if (dual) {
      knob(R, R * 0.72, state.outer || 0, 44, false);
      knob(R * 0.6, R * 0.42, state.inner || 0, 30, state.pushed);
      if (state.selected) {
        // Selected (local screens, the app): the ring a drag turns is see-through green.
        ctx.fillStyle = KNOB_SELECTED;
        ctx.beginPath();
        if (state.ring === 'inner') ctx.arc(cx, cy, R * 0.6, 0, Math.PI * 2);
        else { ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.arc(cx, cy, R * 0.6, 0, Math.PI * 2, true); }
        ctx.fill('evenodd');
      } else {
        // Which ring a drag turns: a faint light ring around it.
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = Math.max(1, R * 0.025);
        ctx.beginPath(); ctx.arc(cx, cy, state.ring === 'inner' ? R * 0.6 + 1.5 : R + 1.5, 0, Math.PI * 2); ctx.stroke();
      }
    } else {
      knob(R, R * 0.74, state.outer || 0, 40, state.pushed);
      if (state.selected) { ctx.fillStyle = KNOB_SELECTED; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill(); }
    }
  }

  /// Did something in this list change since the last time? seen remembers it.
  function changed(seen, how) {
    if (seen.how?.length === how.length && how.every((x, i) => Object.is(x, seen.how[i]))) return false;
    seen.how = how;
    return true;
  }
  const KNOB_STATE = ['ring', 'outer', 'inner', 'pushed', 'selected']; // all that drawKnob looks at
  // Changes far below what a needle or a digit shows do not count: values of the sim are never quite still (as
  // client/lib/gauges/gauge_base.dart does).
  const same = (a, b) => Object.is(a, b) || Math.abs(a - b) <= 1e-4 * Math.max(1, Math.min(1000, Math.abs(b))); // (at most 0.1, high up too)
  const shown = (k, v) => (k === 'localTime' || k === 'zuluTime' ? Math.floor(v) : v); // a clock moves once a second

  /// A piece of a layout (button, knob, panel, label or gauge), drawn only when it would look different from the last
  /// time; seen remembers that (another canvas is empty, so it is drawn there). True when it was drawn. key: what stands for its options, where they are edited in
  /// place. Nothing is drawn again without a change: a bezel of 60 pieces, drawn 60 times a second, left an old tablet
  /// no time for the video in it. dpr: how many of the canvas's pixels are one of w and h. The canvas is scaled to it here,
  /// just before the drawing, and never without one: Chrome keeps all commands for a canvas until it is drawn, and a page
  /// that only scaled its canvases, 60 times a second, took all memory of a tablet.
  function redraw(ctx, w, h, g, { pressed = false, dim = false, knob = {}, unit = 1, dpr = 1, V = null, key = g.options }, seen) {
    const { type, options } = g, bezel = { button: [pressed, dim], knob: KNOB_STATE.map((k) => knob[k]), panel: [], label: [unit] }[type];
    const news = changed(seen, [ctx, type, key, w, h, dpr, ...(bezel ?? [V.live])]);
    if (!news && (bezel || seen.values.every(([read, k, fb, v]) => same(shown(k, V[read](k, fb)), shown(k, v))))) return false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (type === 'button') drawButton(ctx, w, h, options, { pressed, dim });
    else if (type === 'knob') drawKnob(ctx, w, h, options, knob);
    else if (type === 'panel') drawPanel(ctx, w, h, options);
    else if (type === 'label') drawLabel(ctx, w, h, options, unit);
    else {
      seen.values = [];
      const note = (read) => (k, fb) => { const v = V[read](k, fb); seen.values.push([read, k, fb, v]); return v; };
      drawGauge(ctx, w, h, type, options, { live: V.live, get: note('get'), knows: note('knows') }, dpr, key, seen);
    }
    return true;
  }

  window.CockpitGauges = { drawButton, drawKnob, drawPanel, drawLabel, labelSize, redraw, changed, under };
})();
