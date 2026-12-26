// Writes the display frames into host/defaults/components.json (replacing earlier versions of them): a glass display
// with the keys and knobs of its unit around it, each a component made of the kit (public/kit.js).
//
//   node host/tools/make-frames.mjs && (cd host && node test/component-drawn.mjs)
//
// The arrangements follow the real units; the drawing is our own, without logos. Key names are what the instruments of
// MSFS listen for (H-events), and sim key events (K:). Where they come from is said at each frame. Two settings are filled
// in by the editor when a person chooses the display (components.js, unitOf): "unit", the number in the key names, and
// "keys", how they start.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validate, problems } from '../src/components.mjs';

const FILE = fileURLToPath(new URL('../defaults/components.json', import.meta.url));
const GROUP = 'Display frames';

const r1 = (v) => Math.round(v * 10) / 10;
const kit = (kind, x, y, w, h, o = {}) => ({ type: 'kit', kit: kind, x: r1(x), y: r1(y), w: r1(w), h: r1(h), ...o });
const field = (id, name, kind, value) => ({ id, name, kind, value: String(value) });
const DISPLAY = (id) => field('display', 'Display', 'display', id);
const UNIT = field('unit', 'Unit in the cockpit', 'number', 1);
const KEYS = (start) => field('keys', 'Its keys start with', 'text', start);

/// What is drawn and touched, collected; put(): as parts and touch areas.
function board() {
  const parts = [], areas = [];
  const b = {
    parts, areas,
    part: (...p) => { parts.push(...p); return b; },
    /// A key around (cx, cy). o: text or icon, and other settings of the kit's key.
    key(cx, cy, w, h, o, event) {
      const box = { x: r1(cx - w / 2), y: r1(cy - h / 2), w, h }, { text, icon, name, ...more } = o;
      parts.push({ type: 'kit', kit: 'key', ...box, name: name ?? (text ?? icon).replaceAll('\n', ' '), ...(text !== undefined ? { text } : {}), ...(icon ? { icon } : {}), ...more });
      areas.push({ type: 'press', ...box, name: name ?? (text ?? icon).replaceAll('\n', ' '), events: [event] });
      return b;
    },
    /// A knob around (cx, cy), d wide. outer, inner: [turned right, turned left]; push: held for a moment.
    knob(cx, cy, d, name, outer, inner, push) {
      const box = { x: r1(cx - d / 2), y: r1(cy - d / 2), w: d, h: d };
      parts.push({ type: 'kit', kit: 'knob', ...box, name, look: inner ? 'dual' : 'ridged', line: false });
      areas.push({ type: 'turn', ...box, name, inc: [outer[0]], dec: [outer[1]], ...(inner ? { incInner: [inner[0]], decInner: [inner[1]] } : {}), ...(push ? { push: [push] } : {}) });
      return b;
    },
    /// Words around (cx, cy). level: title, name or small.
    print(text, cx, cy, level = 'name', w = 90) {
      const h = { title: 18, name: 16, small: 13 }[level];
      parts.push(kit('label', cx - w / 2, cy - h / 2, w, h, { text, ...(level === 'name' ? {} : { level }) }));
      return b;
    },
    /// The opening with the display in it: x, y, w, h is the display itself.
    screen(x, y, w, h) {
      const rim = globalThis.CockpitKit.RIM;
      parts.push(kit('screen', x - rim, y - rim, w + 2 * rim, h + 2 * rim, { name: 'Opening' }), { type: 'display', x: r1(x), y: r1(y), w: r1(w), h: r1(h), name: 'Display', display: '$display' });
      return b;
    },
    /// Keys that belong together, as one part that can be moved as a whole. fields: the settings its events use.
    group(name, fields, fill) {
      const g = board();
      fill(g);
      const x = Math.min(...g.parts.map((p) => p.x)), y = Math.min(...g.parts.map((p) => p.y)), w = r1(Math.max(...g.parts.map((p) => p.x + p.w)) - x), h = r1(Math.max(...g.parts.map((p) => p.y + p.h)) - y);
      const at = (o) => ({ ...o, x: r1(o.x - x), y: r1(o.y - y) });
      parts.push({ type: 'group', name, x, y, w, h, width: w, height: h, fields: fields.map((f) => ({ ...f, value: `$${f.id}` })), parts: g.parts.map(at), areas: g.areas.map(at) });
      return b;
    },
  };
  return b;
}
const all = [];
function frame(id, name, width, height, theme, fields, fill, { screws = false } = {}) {
  const b = board().part(kit('plate', 0, 0, width, height, { name: 'Plate', ...(screws ? { screws } : {}) }));
  fill(b);
  const c = validate({ id, name, group: GROUP, theme, width, height, fields, parts: b.parts, areas: b.areas });
  const wrong = problems(c);
  if (wrong.length) throw new Error(`${id}: ${wrong.join('; ')}`);
  all.push(c);
}
const turned = (start) => [`${start}_INC`, `${start}_DEC`];

// ---- G1000 (H-events of the G1000 NXi; autopilot, heading and altitude are key events of the sim) ----
const G_KEYS = [['AP', 'K:AP_MASTER'], ['FD', 'K:TOGGLE_FLIGHT_DIRECTOR'], ['HDG', 'K:AP_PANEL_HEADING_HOLD'], ['ALT', 'K:AP_PANEL_ALTITUDE_HOLD'], ['NAV', 'K:AP_NAV1_HOLD'], ['VNV', 'AS1000_VNAV_TOGGLE'],
  ['APR', 'K:AP_APR_HOLD'], ['BC', 'K:AP_BC_HOLD'], ['VS', 'K:AP_PANEL_VS_HOLD'], ['NOSE\nUP', 'CC:NOSE_UP'], ['FLC', 'K:FLIGHT_LEVEL_CHANGE'], ['NOSE\nDN', 'CC:NOSE_DN']];
for (const unit of ['pfd', 'mfd']) for (const autopilot of [false, true]) {
  const U = unit.toUpperCase(), P = `AS1000_${U}_`, W = 1030, H = 667, L = 76, R = W - L;
  frame(`frame-g1000-${unit}${autopilot ? '-ap' : ''}`, `G1000 ${U}${autopilot ? ' with autopilot keys' : ''}`, W, H, 'black', [DISPLAY(unit)], (b) => {
    // The raised middle, with a seam to the column of knobs on each side.
    b.part({ type: 'rect', x: 146, y: 0, w: W - 292, h: H, name: 'Middle', fill: '@plate', shade: 'soft', bevel: 1.2, stroke: '@seam', line: 1.4 }).screen(180, 40, 670, 502.5);
    const two = (c, x, what, push) => c.print('PUSH', x, what, 'small').print(push, x, what + 12, 'small');
    b.knob(L, 46, 44, 'NAV volume', turned(`${P}VOL_1`)).key(L + 30, 91, 46, 24, { icon: 'swap', name: 'NAV swap' }, `${P}NAV_Switch`).print('VOL', L - 26, 91)
      .print('NAV', L, 119, 'title').knob(L, 164, 64, 'NAV', turned(`${P}NAV_Large`), turned(`${P}NAV_Small`), `${P}NAV_Push`);
    two(b, L, 203, '1-2');
    b.print('HDG', L, 237, 'title').knob(L, 280, 60, 'HDG', turned('K:HEADING_BUG'));
    if (autopilot) b.group('Autopilot keys', [], (g) => G_KEYS.forEach(([text, event], i) => g.key(L + (i % 2 ? 27 : -27), 342 + Math.floor(i / 2) * 36, 48, 31, { text, size: text.includes('\n') ? 10 : 13 }, event)));
    b.print('ALT', L, 570, 'title').knob(L, 613, 60, 'ALT', ['K:AP_ALT_VAR_INC:1000', 'K:AP_ALT_VAR_DEC:1000'], ['K:AP_ALT_VAR_INC', 'K:AP_ALT_VAR_DEC']);

    b.knob(R, 46, 44, 'COM volume', turned(`${P}VOL_2`)).key(R - 30, 91, 46, 24, { icon: 'swap', name: 'COM swap' }, `${P}COM_Switch`).print('VOL', R + 26, 91)
      .print('COM', R, 119, 'title').knob(R, 164, 64, 'COM', turned(`${P}COM_Large`), turned(`${P}COM_Small`), `${P}COM_Push`);
    two(b, R, 203, '1-2');
    b.print('CRS / BARO', R, 237, 'title', 130).knob(R, 280, 60, 'CRS / BARO', turned(`${P}BARO`), turned(`${P}CRS`), `${P}CRS_PUSH`);
    two(b, R, 317, 'CRS CTR');
    b.print('RANGE', R, 350, 'title').knob(R, 387, 48, 'RANGE', turned(`${P}RANGE`), null, `${P}JOYSTICK_PUSH`).print('−', R - 38, 387, 'title', 20).print('+', R + 38, 387, 'title', 20);
    b.group('Page keys', [], (g) => [[{ icon: 'direct', name: 'Direct-to' }, 'DIRECTTO'], [{ text: 'MENU' }, 'MENU_Push'], [{ text: 'FPL' }, 'FPL_Push'], [{ text: 'PROC' }, 'PROC_Push'], [{ text: 'CLR' }, 'CLR'], [{ text: 'ENT' }, 'ENT_Push']]
      .forEach(([o, event], i) => g.key(R + (i % 2 ? 27 : -27), 442 + Math.floor(i / 2) * 36, 48, 31, { size: 13, ...o }, P + event)));
    b.print('FMS', R, 565, 'title').knob(R, 607, 60, 'FMS', turned(`${P}FMS_Lower`), turned(`${P}FMS_Upper`), `${P}FMS_Upper_PUSH`).print('PUSH CRSR', R, 647, 'small');
    b.group('Soft keys', [], (g) => { for (let i = 0; i < 12; i++) g.key(180 + ((i + 0.5) * 670) / 12, 603, 44, 31, { icon: 'up', name: `Soft key ${i + 1}` }, `${P}SOFTKEYS_${i + 1}`); });
  });
}

// ---- GNS 530 and 430 (H-events of the sim's GNS; the volumes are key events of the sim) ----
{
  const E = '${keys}_', left = (b, x, big) => {
    const gap = big ? 74 : 62, top = big ? 48 : 38;
    b.knob(x - 26, top, 42, 'COM volume', turned('K:COM${unit}_VOLUME')).key(x + 30, top, 48, 26, { icon: 'swap', name: 'COM swap' }, `${E}COMSWAP_Push`).print('C', x - 26, top + 28, 'small', 40).print('COM', x + 30, top + 22, 'small', 48)
      .knob(x - 26, top + gap, 42, 'VLOC volume', turned('K:NAV${unit}_VOLUME')).key(x + 30, top + gap, 48, 26, { icon: 'swap', name: 'VLOC swap' }, `${E}NAVSWAP_Push`).print('V', x - 26, top + gap + 28, 'small', 40).print('VLOC', x + 30, top + gap + 22, 'small', 48);
  };
  const knobs = (b, L, R, y, d) => b.knob(L, y, d, 'COM / VLOC', [`${E}LeftLargeKnob_Right`, `${E}LeftLargeKnob_Left`], [`${E}LeftSmallKnob_Right`, `${E}LeftSmallKnob_Left`], `${E}LeftSmallKnob_Push`).print('PUSH C/V', L, y + d / 2 + 13, 'small')
    .knob(R, y, d, 'GPS', [`${E}RightLargeKnob_Right`, `${E}RightLargeKnob_Left`], [`${E}RightSmallKnob_Right`, `${E}RightSmallKnob_Left`], `${E}RightSmallKnob_Push`).print('PUSH CRSR', R, y + d / 2 + 13, 'small');
  const row = (b, names, x, w, y) => b.group('Bottom keys', [KEYS('')], (g) => names.forEach((n, i) => g.key(x + ((i + 0.5) * w) / names.length, y, 56, 30, { text: n, size: 13 }, `${E}${n}_Push`)));
  frame('frame-gns530', 'GNS 530', 800, 548, 'black', [DISPLAY('wt-gns530-1'), KEYS('AS530'), UNIT], (b) => {
    left(b, 86, true);
    b.screen(172, 34, 456, 456 * 0.73);
    b.group('Right keys', [KEYS('')], (g) => {
      const x = 714;
      g.print('RNG', x, 24, 'small', 60).key(x, 48, 64, 28, { icon: 'up', name: 'Range out' }, `${E}RNG_Dezoom`).key(x, 78, 64, 28, { icon: 'down', name: 'Range in' }, `${E}RNG_Zoom`)
        .key(x, 128, 64, 34, { icon: 'direct', name: 'Direct-to' }, `${E}DirectTo_Push`);
      ['MENU', 'CLR', 'ENT'].forEach((n, i) => g.key(x, 176 + i * 48, 64, 34, { text: n, size: 14 }, `${E}${n}_Push`));
    });
    knobs(b, 86, 714, 432, 116);
    row(b, ['CDI', 'OBS', 'MSG', 'FPL', 'VNAV', 'PROC'], 172, 456, 432);
  });
  frame('frame-gns430', 'GNS 430', 800, 340, 'black', [DISPLAY('wt-gns430-1'), KEYS('AS430'), UNIT], (b) => {
    left(b, 86, false);
    b.screen(182, 28, 436, 436 / 1.84);
    b.group('Right keys', [KEYS('')], (g) => {
      const x = 714, two = [[{ icon: 'direct', name: 'Direct-to' }, 'DirectTo_Push'], [{ text: 'MENU' }, 'MENU_Push'], [{ text: 'CLR' }, 'CLR_Push'], [{ text: 'ENT' }, 'ENT_Push']];
      g.print('RNG', x, 20, 'small', 60).key(x - 33, 44, 58, 28, { icon: 'down', name: 'Range in' }, `${E}RNG_Zoom`).key(x + 33, 44, 58, 28, { icon: 'up', name: 'Range out' }, `${E}RNG_Dezoom`);
      two.forEach(([o, event], i) => g.key(x + (i % 2 ? 33 : -33), 84 + Math.floor(i / 2) * 38, 58, 30, { size: 13, ...o }, E + event));
    });
    knobs(b, 86, 714, 236, 104);
    row(b, ['CDI', 'OBS', 'MSG', 'FPL', 'PROC'], 182, 436, 306);
  });
}

// ---- GTN 750 and 650 (H-events as the add-on instruments for MSFS name them: GTN750_HomePush, for a second one GTN750_2_HomePush) ----
{
  const E = '${keys}_', knob = (b, x, y, d) => b.knob(x, y, d, 'Knob', [`${E}KnobLargeInc`, `${E}KnobLargeDec`], [`${E}KnobSmallInc`, `${E}KnobSmallDec`], `${E}KnobPush`);
  frame('frame-gtn750', 'GTN 750', 700, 640, 'black', [DISPLAY('gtn750-int-element'), KEYS('GTN750')], (b) => {
    b.knob(48, 70, 46, 'Volume', [`${E}VolInc`, `${E}VolDec`], null, `${E}VolPush`).print('VOL', 48, 104, 'small', 60).screen(96, 32, 488, 576.6)
      .key(646, 74, 72, 40, { text: 'HOME', size: 14 }, `${E}HomePush`).key(646, 134, 72, 40, { icon: 'direct', name: 'Direct-to' }, `${E}DirectToPush`);
    knob(b, 646, 548, 84);
  });
  frame('frame-gtn650', 'GTN 650', 800, 340, 'black', [DISPLAY(''), KEYS('GTN650')], (b) => {
    b.screen(40, 34, 612, 272).key(730, 62, 84, 40, { text: 'HOME', size: 15 }, `${E}HomePush`).key(730, 116, 84, 40, { icon: 'direct', name: 'Direct-to' }, `${E}DirectToPush`);
    knob(b, 730, 248, 104);
  });
}

// ---- G3X Touch (H-events of the sim's G3X Touch) ----
{
  const E = 'AS3X_Touch_${unit}_', knob = (b, x, side, name) => b.knob(x, 590, 84, name, turned(`${E}Knob_Outer_${side}`), turned(`${E}Knob_Inner_${side}`), `${E}Knob_Inner_${side}_PUSH`);
  frame('frame-g3x', 'G3X Touch', 900, 650, 'black', [DISPLAY('wt-g3xtouch-1'), UNIT], (b) => {
    b.screen(40, 34, 820, 492);
    knob(b, 90, 'L', 'Left knob');
    knob(b, 810, 'R', 'Right knob');
    [[{ text: 'NRST' }, 'NRST_Push'], [{ icon: 'direct', name: 'Direct-to' }, 'DirectTo_Push'], [{ text: 'MENU' }, 'Menu_Push'], [{ text: 'BACK' }, 'Back_Push']].forEach(([o, event], i) => b.key([240, 350, 550, 660][i], 590, 84, 42, { size: 16, ...o }, E + event));
  });
}

// ---- G3000 and G5000 (H-events of the sim's G3000: displays with soft keys, and the touch controllers) ----
for (const [id, name, display, start, fields] of [['frame-g3000-pfd', 'G3000 PFD', 'wtg3000-pfd-1', 'AS3000_PFD_${unit}_', [UNIT]], ['frame-g3000-mfd', 'G3000 MFD', 'wtg3000-mfd', 'AS3000_MFD_', []]]) {
  frame(id, name, 1000, 680, 'black', [DISPLAY(display), ...fields], (b) => b.screen(36, 30, 928, 580)
    .group('Soft keys', fields, (g) => { for (let i = 0; i < 12; i++) g.key(36 + ((i + 0.5) * 928) / 12, 648, 56, 32, { icon: 'up', name: `Soft key ${i + 1}` }, `${start}SOFTKEYS_${i + 1}`); }));
}
{
  // On the wide one the words for its keys and knobs stand at the right edge of the screen, each beside its own.
  const W = 'AS3000_TSC_Horizontal_${unit}_', T = 'AS3000_TSC_Vertical_${unit}_', S = 750 / 1280, at = (y) => 30 + y * S;
  frame('frame-gtc-wide', 'G3000 touch controller, wide', 900, 510, 'black', [DISPLAY('wtg3000-gtc-1'), UNIT], (b) => {
    b.screen(30, 30, 750, 450).knob(844, at(84), 84, 'Upper knob', turned(`${W}TopKnob_Large`), turned(`${W}TopKnob_Small`), `${W}TopKnob_Push`);
    [312, 438, 566].forEach((y, i) => b.key(844, at(y), 64, 34, { icon: 'left', name: `Key ${i + 1}` }, `${W}SoftKey_${i + 1}`));
    b.knob(844, at(690), 64, 'Map knob', turned(`${W}BottomKnob_Small`), null, `${W}BottomKnob_Push`);
  });
  frame('frame-gtc-tall', 'G3000 / G5000 touch controller, tall', 500, 880, 'black', [DISPLAY('wtg3000-gtc-1'), UNIT], (b) => b.screen(34, 32, 432, 720)
    .knob(92, 818, 72, 'Map knob', turned(`${T}Joystick`), null, `${T}Joystick_Push`).knob(250, 818, 60, 'Middle knob', turned(`${T}MiddleKnob`), null, `${T}MiddleKnob_Push`)
    .knob(404, 818, 88, 'Right knob', turned(`${T}RightKnob_Large`), turned(`${T}RightKnob_Small`), `${T}RightKnob_Push`));
}

// ---- small units of older panels (H-events of the sim's KX 155A, KR 87, KT 76C and KAP 140; the ADF is tuned with the
// key events the sim's own knob sends) ----
frame('frame-kx155a', 'KX 155A radio', 640, 200, 'black', [DISPLAY('kx155a-element-1'), UNIT], (b) => {
  const E = 'RADIO${unit}_';
  b.screen(40, 24, 560, 80);
  for (const [x, n] of [[0, 'COM'], [310, 'NAV']]) {
    b.knob(50 + x, 152, 38, `${n} volume`, turned(`K:${n}\${unit}_VOLUME`)).key(126 + x, 146, 64, 32, { icon: 'swap', name: `${n} swap` }, `${E}${n}_Swap_Fast`).print(n, 126 + x, 176, 'small', 64).print('VOL', 50 + x, 182, 'small', 50)
      .knob(236 + x, 152, 72, n, turned(`${E}${n}_Knob_Large`), turned(`${E}${n}_Knob_Small`), `${E}${n}_Knob_Small_PUSH`);
  }
});
frame('frame-kr87', 'KR 87 ADF', 640, 160, 'black', [DISPLAY('kr87-element')], (b) => {
  b.screen(40, 24, 410, 66).knob(570, 80, 100, 'Frequency', turned('K:ADF_100'), turned('K:ADF_1')).knob(485, 118, 40, 'ADF volume', turned('K:ADF_VOLUME'));
  [['ADF', 'adf_AntAdf'], ['BFO', 'adf_bfo'], ['FRQ', 'adf_frqTransfert'], ['FLT\nET', 'adf_FltEt'], ['SET\nRST', 'adf_SetRst']].forEach(([text, event], i) => b.key(74 + i * 85, 126, 64, 34, { text, size: text.includes('\n') ? 10.5 : 13, ...(text === 'FRQ' ? { icon: 'swap', name: 'Swap' } : {}) }, event));
});
frame('frame-kt76c', 'KT 76C transponder', 640, 170, 'black', [DISPLAY('kt76c-element')], (b) => {
  b.screen(40, 24, 370, 72);
  ['IDT', 'VFR', 'CLR'].forEach((n, i) => b.key(458 + i * 66, 46, 56, 32, { text: n, size: 13 }, n === 'IDT' ? 'K:XPNDR_IDENT_ON' : `Transponder${n}`));
  ['OFF', 'STBY', 'TST', 'ON', 'ALT'].forEach((n, i) => b.key(442 + i * 40.5, 88, 38, 30, { text: n, size: 9.5, value: `[TRANSPONDER STATE:1, number] == ${i}`, color: '@green' }, `Transponder${n}`));
  for (let i = 0; i < 8; i++) b.key(72 + i * 71, 136, 60, 36, { text: String(i), size: 17 }, `Transponder${i}`);
});
frame('frame-kap140', 'KAP 140 autopilot', 640, 200, 'black', [DISPLAY('kap140-element')], (b) => {
  b.screen(40, 24, 470, 92).knob(576, 72, 84, 'Altitude', turned('KAP140_Knob_Outer'), turned('KAP140_Knob_Inner'));
  ['AP', 'HDG', 'NAV', 'APR', 'REV', 'ALT', 'UP', 'DN', 'ARM', 'BARO'].forEach((n, i) => b.key(48 + i * 60.4, 158, 52, 34, { text: n, size: 13 }, `KAP140_Push_${n}`));
});

// ---- airliners: a display computer with its keypad ----
const letters = (from, to) => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_v, i) => String.fromCharCode(from.charCodeAt(0) + i));
/// The line keys beside the screen. at: [first, last] in shares of its height.
const lineKeys = (b, x, y, w, h, event, at = [0.18, 0.89]) => b.group('Line keys', [UNIT], (g) => {
  for (let i = 0; i < 6; i++) for (const side of ['L', 'R']) g.key(side === 'L' ? x - 36 : x + w + 36, y + h * (at[0] + ((at[1] - at[0]) * i) / 5), 44, 24, { icon: 'dash', name: `Line ${i + 1} ${side === 'L' ? 'left' : 'right'}` }, event(side, i + 1));
});
/// Keys in rows: rows of [words, event] or null for a free place, dx and dy from one to the next.
const pad = (b, name, x, y, dx, dy, w, h, rows, event, { fields = [UNIT], ...o } = {}) => b.group(name, fields, (g) => rows.forEach((r, j) => r.forEach((k, i) => {
  if (!k) return;
  const [text, id] = Array.isArray(k) ? k : [k, k], lines = text.split('\n').length, longest = Math.max(...text.split('\n').map((l) => l.length));
  g.key(x + i * dx, y + j * dy, w, h, { ...(text[0] === '^' ? { icon: text.slice(1), name: text.slice(1) } : { text, size: lines > 1 ? 10.5 : longest > 2 ? 11.5 : 17 }), ...o }, event(id));
})));
const DIGITS = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], [['.', 'DOT'], '0', ['+/−', 'PLUSMINUS']]];

// The Airbus MCDU. lines: how it names a line key; own: names that differ.
const mcdu = (id, name, display, event, line, own) => frame(id, name, 500, 772, 'blue', [DISPLAY(display), UNIT], (b) => {
  const X = 74, Y = 32, W = 352, H = 313, e = (k) => event(own[k] ?? k);
  b.screen(X, Y, W, H);
  lineKeys(b, X, Y, W, H, (side, n) => event(line(side, n)));
  pad(b, 'Page keys', 42, 384, 59.5, 39, 54, 34, [['DIR', 'PROG', 'PERF', 'INIT', 'DATA'], [['F-PLN', 'FPLN'], ['RAD\nNAV', 'NAVRAD'], ['FUEL\nPRED', 'FUEL'], ['SEC\nF-PLN', 'SEC'], ['ATC\nCOMM', 'ATC'], ['MCDU\nMENU', 'MENU']]], e);
  pad(b, 'Arrows', 42, 466, 59.5, 39, 54, 34, [[['AIR\nPORT', 'AIRPORT']], [['^left', 'PREVPAGE'], ['^up', 'UP']], [['^right', 'NEXTPAGE'], ['^down', 'DOWN']]], e);
  pad(b, 'Numbers', 42, 594, 52, 46, 40, 40, DIGITS, e, { look: 'round' });
  pad(b, 'Letters', 236, 474, 55, 50, 46, 42, [letters('A', 'E'), letters('F', 'J'), letters('K', 'O'), letters('P', 'T'), letters('U', 'Y'), ['Z', ['/', 'DIV'], 'SP', ['OVFY', 'OVFY'], 'CLR']], e);
});
// The A320neo that comes with MSFS 2024 and its sisters: variables of the aircraft. That of MSFS 2020: H-events.
mcdu('frame-mcdu', 'Airbus MCDU', 'wasm-instrument-fmgs', (k) => `L:INI_MCDU\${unit}_${k}:1`, (side, n) => `LSK${n}${side}`,
  { FPLN: 'FPLAN', NAVRAD: 'RADNAV', PREVPAGE: 'PREV', NEXTPAGE: 'NEXT', UP: 'UARROW', DIV: 'SLASH', SP: 'SPACE', OVFY: 'OVERFLY', DOT: 'DECIMAL', PLUSMINUS: 'PLUS' });
mcdu('frame-mcdu-2020', 'Airbus MCDU (A320neo of MSFS 2020)', 'a320-neo-cdu-main-display-1', (k) => `A320_Neo_CDU_\${unit}_BTN_${k}`, (side, n) => `${side}${n}`, {});

// The Boeing CDU (H-events of the sim's 737 MAX 8 and 747-8). EXEC has a light.
const EXEC = { text: 'EXEC', size: 12, value: '[L:FMC_EXEC_ACTIVE]', color: '@white' };
const LETTERS_BOEING = [letters('A', 'E'), letters('F', 'J'), letters('K', 'O'), letters('P', 'T'), letters('U', 'Y'), ['Z', 'SP', 'DEL', ['/', 'DIV'], 'CLR']];
for (const [id, name, display, start, other, comm] of [['frame-cdu-737', 'Boeing CDU (737)', 'wtb38m-cdu-1', 'AS05B_FMC_${unit}_BTN_', ['N1\nLIMIT', 'N1LIMIT'], 'FMCCOM'], ['frame-cdu-747', 'Boeing CDU (747)', 'wtb748-cdu-1', 'B747_8_FMC_${unit}_BTN_', ['NAV\nRAD', 'NAVRAD'], 'FMCCOMM']]) {
  frame(id, name, 500, 748, 'brown', [DISPLAY(display), UNIT], (b) => {
    const X = 74, Y = 32, W = 352, H = 300, e = (k) => start + k;
    b.screen(X, Y, W, H);
    lineKeys(b, X, Y, W, H, (side, n) => `${start}${side}${n}`, [0.19, 0.84]);
    pad(b, 'Page keys', 44, 372, 68, 42, 60, 36, [[['INIT\nREF', 'INIT'], 'RTE', ['DEP\nARR', 'DEPARR'], 'ATC', 'VNAV'], ['FIX', 'LEGS', 'HOLD', ['FMC\nCOMM', comm], 'PROG']], e);
    b.group('EXEC', [UNIT], (g) => g.key(448, 414, 64, 36, EXEC, e('EXEC')));
    pad(b, 'More pages', 44, 456, 68, 42, 60, 36, [['MENU', other], [['PREV\nPAGE', 'PREVPAGE'], ['NEXT\nPAGE', 'NEXTPAGE']]], e);
    pad(b, 'Numbers', 40, 546, 52, 48, 42, 42, DIGITS, e, { look: 'round' });
    pad(b, 'Letters', 236, 464, 55, 49, 46, 41, LETTERS_BOEING, e);
  });
}
// The 787: the CDU is a page of the lower display, and the keypad stands under it (H-events of the sim's 787-10).
// The number of the display (3) says nothing about the keypad here: a setting that does not go with it.
const KEYPAD = field('keypad', 'Keypad (1 left, 2 right)', 'number', 1);
frame('frame-787-lower', 'Boeing 787 lower display and keypad', 640, 800, 'brown', [DISPLAY('wtb78x-mfd-3'), KEYPAD], (b) => {
  const e = (k) => `AS01B_FMC_\${keypad}_BTN_${k}`;
  b.screen(32, 30, 576, 384);
  pad(b, 'Page keys', 62, 454, 74, 42, 66, 36, [['SYS', 'CDU', 'INFO', 'CHKL', 'COMM', ['PREV\nPAGE', 'PREVPAGE'], ['NEXT\nPAGE', 'NEXTPAGE']]], e, { fields: [KEYPAD] });
  b.group('EXEC', [KEYPAD], (g) => g.key(577, 454, 66, 36, EXEC, e('EXEC')));
  pad(b, 'Numbers', 62, 524, 62, 58, 48, 48, DIGITS, e, { fields: [KEYPAD], look: 'round' });
  pad(b, 'Letters', 284, 514, 72, 49, 62, 41, LETTERS_BOEING, e, { fields: [KEYPAD] });
  pad(b, 'ENTER', 124, 760, 74, 42, 172, 34, [['ENTER']], e, { fields: [KEYPAD] });
});

// Pro Line 21 of the CJ4 (H-events of the sim's own).
frame('frame-cdu-proline', 'Pro Line 21 CDU (CJ4)', 500, 760, 'grey', [DISPLAY('wt21-fmc-1'), UNIT], (b) => {
  const X = 84, Y = 32, W = 332, H = 332 * 1.0449 * 0.92, e = (k) => `CJ4_FMC_\${unit}_BTN_${k}`;
  b.screen(X, Y, W, H);
  lineKeys(b, X, Y, W, H, (side, n) => e(`${side}${n}`), [0.2, 0.83]);
  pad(b, 'Page keys', 42, 394, 59.5, 38, 54, 33, [['MSG', 'DIR', 'FPLN', 'LEGS', ['DEP\nARR', 'DEPARR'], 'PERF', ['DSPL\nMENU', 'DSPL_MENU'], ['MFD\nADV', 'MFD_ADV']], ['IDX', 'TUN', ['PREV\nPAGE', 'PREVPAGE'], ['NEXT\nPAGE', 'NEXTPAGE'], ['MFD\nDATA', 'MFD_DATA'], null, ['CLR\nDEL', 'CLR']]].map((r) => r), e);
  b.group('EXEC', [UNIT], (g) => g.key(458.5, 432, 54, 33, EXEC, e('EXEC')));
  pad(b, 'Numbers', 42, 492, 54, 52, 44, 44, DIGITS, e, { look: 'round' });
  pad(b, 'Letters', 236, 488, 55, 46, 47, 39, [letters('A', 'E'), letters('F', 'J'), letters('K', 'O'), letters('P', 'T'), letters('U', 'Y'), ['Z', 'SP', ['/', 'DIV']]], e);
});

// ---- displays without keys ----
const plain = (id, name, width, height, theme, display, edge = 26) => frame(id, name, width, height, theme, [DISPLAY(display)], (b) => b.screen(edge, edge, width - 2 * edge, height - 2 * edge));
plain('frame-airbus', 'Airbus display (PFD, ND, ECAM)', 460, 460, 'blue', 'wasm-instrument-pfd', 30);
plain('frame-boeing', 'Boeing display', 760, 520, 'brown', 'wt-737-max-pfd-1', 28);
plain('frame-wide', 'Plain frame, wide', 852, 552, 'black', '');
plain('frame-4-3', 'Plain frame, 4:3', 692, 532, 'black', '');
plain('frame-tall', 'Plain frame, tall', 532, 692, 'black', '');

const file = JSON.parse(fs.readFileSync(FILE, 'utf8'));
file.components = [...file.components.filter((c) => c.group !== GROUP), ...all];
// Frames have many keys: a part or touch area a line, as the G1000 layouts have it. The rest stays as it is written.
const text = fs.readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n'), mark = `\n  {\n   "id": ${JSON.stringify(all[0].id)}`;
const kept = (text.includes(mark) ? text.slice(0, text.indexOf(mark)) : text.slice(0, text.lastIndexOf('\n ]'))).replace(/,?\s*$/, '');
const item = (o, pad) => (o.type === 'group' ? `${pad}${JSON.stringify({ ...o, parts: undefined, areas: undefined }).slice(0, -1)}, "parts": [\n${o.parts.map((p) => item(p, `${pad} `)).join(',\n')}\n${pad}], "areas": [\n${o.areas.map((p) => item(p, `${pad} `)).join(',\n')}\n${pad}]}` : pad + JSON.stringify(o));
const list = (l) => (l.length ? `[\n${l.map((o) => item(o, '    ')).join(',\n')}\n   ]` : '[]');
const one = ({ id, name, group, theme, width, height, fields, parts, areas }) => `  {\n   "id": ${JSON.stringify(id)}, "name": ${JSON.stringify(name)}, "group": ${JSON.stringify(group)}, "theme": ${JSON.stringify(theme)}, "width": ${width}, "height": ${height},\n   "fields": ${list(fields)},\n   "parts": ${list(parts)},\n   "areas": ${list(areas)}\n  }`;
const out = `${kept},\n${all.map(one).join(',\n')}\n ]\n}\n`;
if (JSON.stringify(JSON.parse(out)) !== JSON.stringify(file)) throw new Error('not written: the file would say something else');
fs.writeFileSync(FILE, out);
console.log(`${all.length} frames in ${FILE} (${Math.round(out.length / 1024)} KB)`);
