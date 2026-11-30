// Writes the G1000 bezel layouts into host/defaults/layouts.json (replacing earlier versions of them).
//
//   node host/tools/make-bezels.mjs
//
// The arrangement follows the real G1000 display units: the NAV knobs, HDG and ALT on the left, COM,
// CRS/BARO, RANGE, the FMS keys and the FMS knob on the right, 12 softkeys under the screen. The PFD bezel
// is the autopilot version (GFC 700 keys between HDG and ALT); the MFD bezel is the basic one. Events:
// H-events the G1000 NXi listens for, and sim key events (K:) for the autopilot, heading bug and altitude
// select, which the NXi's autopilot takes from the sim.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(new URL('../defaults/layouts.json', import.meta.url));
// Proportions of the real unit: a 1.55:1 bezel, narrow control columns on each side (about 13% of the
// width each) with a seam to the raised frame around the screen, the softkeys in a row under the screen.
const W = 1545, H = 1000;
const COL = 208;                                   // width of each control column
const SCREEN = { x: 270, y: 66, w: 1005, h: 754 }; // 4:3, like the 1024x768 display

function bezel(unit, withAutopilot) {
  const U = unit.toUpperCase(), P = `AS1000_${U}_`;
  const items = [];
  let n = 0;
  const add = (type, x, y, w, h, options) => items.push({ id: `${type}${++n}`, type, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), options });
  // Printed text, centred on (cx, cy).
  const label = (text, cx, cy, size = 24, w = 170) => add('label', cx - w / 2, cy - size * 0.7, w, size * 1.4, { text, size, align: 'center' });
  const push = (lines, cx, cy) => lines.forEach((t, i) => label(t, cx, cy + i * 14, i ? 13 : 11, 150)); // "PUSH" over what it does
  const key = (cx, cy, w, h, opt) => add('button', cx - w / 2, cy - h / 2, w, h, opt);
  // A knob of diameter d, in an item a little bigger (the drawing is 86% of the item: an easier target).
  const knob = (cx, cy, d, opt) => { const s = d / 0.86; add('knob', cx - s / 2, cy - s / 2, s, s, opt); };
  const dual = (o, i, p) => ({ outer: { inc: o + '_INC', dec: o + '_DEC' }, inner: { inc: i + '_INC', dec: i + '_DEC' }, ...(p ? { push: p } : {}) });
  const KW = 60, KH = 40; // a bezel key

  add('panel', 0, 0, W, H, { style: 'bezel' });
  add('panel', COL, 0, W - 2 * COL, H, { style: 'frame' });
  add('panel', SCREEN.x - 12, SCREEN.y - 12, SCREEN.w + 24, SCREEN.h + 24, { style: 'recess' });
  add('glass', SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h, { display: unit, fit: 'contain' });

  // Left column: NAV volume and swap, NAV frequency knob, HDG, (autopilot keys), ALT.
  const L = 120;
  knob(L, 70, 60, { label: 'NAV VOL', outer: { inc: P + 'VOL_1_INC', dec: P + 'VOL_1_DEC' } });
  label('VOL', 34, 134, 20, 60);
  push(['PUSH', 'ID'], 74, 126);
  key(156, 134, 64, 32, { label: 'NAV swap', icon: 'swap', event: P + 'NAV_Switch' });
  label('NAV', L, 176, 26);
  knob(L, 236, 88, { label: 'NAV', ...dual(P + 'NAV_Large', P + 'NAV_Small', P + 'NAV_Push') });
  push(['PUSH', '1-2'], L, 294);
  label('HDG', L, 340, 26);
  knob(L, 400, 88, { label: 'HDG', outer: { inc: 'K:HEADING_BUG_INC', dec: 'K:HEADING_BUG_DEC' } });
  push(['PUSH', 'HDG SYNC'], L, 458);
  if (withAutopilot) {
    const keys = [['AP', 'K:AP_MASTER'], ['FD', 'K:TOGGLE_FLIGHT_DIRECTOR'], ['HDG', 'K:AP_PANEL_HEADING_HOLD'], ['ALT', 'K:AP_PANEL_ALTITUDE_HOLD'],
      ['NAV', 'K:AP_NAV1_HOLD'], ['VNV', 'AS1000_VNAV_TOGGLE'], ['APR', 'K:AP_APR_HOLD'], ['BC', 'K:AP_BC_HOLD'],
      ['VS', 'K:AP_PANEL_VS_HOLD'], ['NOSE\nUP', 'K:AP_PITCH_REF_INC_UP'], ['FLC', 'K:FLIGHT_LEVEL_CHANGE'], ['NOSE\nDN', 'K:AP_PITCH_REF_INC_DN']];
    keys.forEach(([text, event], i) => key(i % 2 ? L + 36 : L - 36, 520 + Math.floor(i / 2) * 52, KW, KH, { label: text, event }));
  }
  label('ALT', L, 850, 26);
  knob(L, 914, 88, { label: 'ALT', outer: { inc: 'K:AP_ALT_VAR_INC:1000', dec: 'K:AP_ALT_VAR_DEC:1000' }, inner: { inc: 'K:AP_ALT_VAR_INC', dec: 'K:AP_ALT_VAR_DEC' } });

  // Right column: COM swap and volume, COM frequency knob, CRS/BARO, RANGE, the FMS keys, the FMS knob.
  const R = W - 120;
  knob(R, 70, 60, { label: 'COM VOL', outer: { inc: P + 'VOL_2_INC', dec: P + 'VOL_2_DEC' } });
  key(W - 156, 134, 64, 32, { label: 'COM swap', icon: 'swap', event: P + 'COM_Switch' });
  push(['PUSH', 'SQ'], W - 74, 126);
  label('VOL', W - 34, 134, 20, 60);
  label('COM', R, 176, 26);
  knob(R, 236, 88, { label: 'COM', ...dual(P + 'COM_Large', P + 'COM_Small', P + 'COM_Push') });
  push(['PUSH', '1-2'], R, 294);
  label('CRS - BARO', R, 340, 24, 190);
  knob(R, 400, 88, { label: 'CRS/BARO', ...dual(P + 'BARO', P + 'CRS', P + 'CRS_PUSH') });
  push(['PUSH', 'CRS CTR'], R, 458);
  label('RANGE', R, 508, 24);
  knob(R, 566, 66, { label: 'RANGE', outer: { inc: P + 'RANGE_INC', dec: P + 'RANGE_DEC' }, push: P + 'JOYSTICK_PUSH' });
  label('-', R - 62, 566, 30, 30);
  label('+', R + 62, 566, 26, 30);
  push(['PUSH', 'PAN'], R, 618);
  const fms = [[{ icon: 'direct', label: 'Direct-to' }, 'DIRECTTO'], [{ label: 'MENU' }, 'MENU_Push'], [{ label: 'FPL' }, 'FPL_Push'], [{ label: 'PROC' }, 'PROC_Push'], [{ label: 'CLR' }, 'CLR'], [{ label: 'ENT' }, 'ENT_Push']];
  fms.forEach(([o, ev], i) => key(i % 2 ? R + 36 : R - 36, 680 + Math.floor(i / 2) * 52, KW, KH, { ...o, event: P + ev }));
  label('FMS', R, 850, 26);
  knob(R, 914, 88, { label: 'FMS', ...dual(P + 'FMS_Lower', P + 'FMS_Upper', P + 'FMS_Upper_PUSH') });
  label('PUSH CRSR', R, 980, 12, 150);

  // Softkeys in a row under the screen, each with a white triangle; their labels are on the display above.
  const pitch = SCREEN.w / 12;
  for (let i = 0; i < 12; i++) key(SCREEN.x + (i + 0.5) * pitch, 905, 58, 40, { label: '', icon: 'up', event: `${P}SOFTKEYS_${i + 1}` });

  return { id: `g1000-${unit}-bezel`, name: `G1000 ${U} bezel${withAutopilot ? ' (autopilot)' : ''}`, width: W, height: H, gauges: items };
}

// One item per line, like the rest of the file.
const fmtItem = (g) => '        ' + JSON.stringify(g).replace(/":/g, '": ').replace(/,"/g, ', "').replace(/\{"/g, '{ "').replace(/\}/g, ' }');
const fmt = (l) => `    {\n      "id": ${JSON.stringify(l.id)}, "name": ${JSON.stringify(l.name)}, "width": ${l.width}, "height": ${l.height},\n      "gauges": [\n${l.gauges.map(fmtItem).join(',\n')}\n      ]\n    }`;

const text = fs.readFileSync(FILE, 'utf8');
const keep = JSON.parse(text).layouts.filter((l) => !/^g1000-(pfd|mfd)-bezel$/.test(l.id));
// Keep the other layouts exactly as written: cut the file after the last kept layout.
const end = text.indexOf('\n    }', text.indexOf(`"id": ${JSON.stringify(keep.at(-1).id)}`)) + '\n    }'.length;
const out = `${text.slice(0, end)},\n${[bezel('pfd', true), bezel('mfd', false)].map(fmt).join(',\n')}\n  ]\n}\n`;
JSON.parse(out);
fs.writeFileSync(FILE, out);
console.log('wrote', FILE);
