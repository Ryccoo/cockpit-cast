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
const W = 1500, H = 960;
const SCREEN = { x: 250, y: 40, w: 1000, h: 750 }; // 4:3, like the 1024x768 display

function bezel(unit, withAutopilot) {
  const U = unit.toUpperCase(), P = `AS1000_${U}_`;
  const items = [];
  let n = 0;
  const add = (type, x, y, w, h, options) => items.push({ id: `${type}${++n}`, type, x, y, w, h, options });
  const label = (text, cx, y, size = 20, w = 180) => add('label', cx - w / 2, y, w, size * 1.4, { text, size, align: 'center' });
  const key = (x, y, w, h, opt) => add('button', x, y, w, h, opt);
  const knob = (cx, cy, d, opt) => add('knob', cx - d / 2, cy - d / 2, d, d, opt);
  const dual = (o, i, push) => ({ outer: { inc: o + '_INC', dec: o + '_DEC' }, inner: { inc: i + '_INC', dec: i + '_DEC' }, ...(push ? { push } : {}) });

  add('panel', 0, 0, W, H, { style: 'bezel' });
  add('panel', SCREEN.x - 12, SCREEN.y - 12, SCREEN.w + 24, SCREEN.h + 24, { style: 'recess' });
  add('glass', SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h, { display: unit, fit: 'contain' });

  // Left: NAV volume, NAV swap, NAV frequency knob, heading, (autopilot keys), altitude select.
  const L = 125;
  knob(62, 92, 74, { label: 'NAV VOL', outer: { inc: P + 'VOL_1_INC', dec: P + 'VOL_1_DEC' } });
  label('VOL', 62, 132, 15, 80);
  key(132, 72, 86, 42, { label: 'NAV swap', icon: 'swap', event: P + 'NAV_Switch' });
  label('NAV', L, 150, 22);
  knob(L, 262, 140, { label: 'NAV', ...dual(P + 'NAV_Large', P + 'NAV_Small', P + 'NAV_Push') });
  label('HDG', L, 318, 22);
  knob(L, 408, 104, { label: 'HDG', outer: { inc: 'K:HEADING_BUG_INC', dec: 'K:HEADING_BUG_DEC' } });
  if (withAutopilot) {
    const keys = [['AP', 'K:AP_MASTER'], ['FD', 'K:TOGGLE_FLIGHT_DIRECTOR'], ['HDG', 'K:AP_PANEL_HEADING_HOLD'], ['ALT', 'K:AP_PANEL_ALTITUDE_HOLD'],
      ['NAV', 'K:AP_NAV1_HOLD'], ['VNV', 'AS1000_VNAV_TOGGLE'], ['APR', 'K:AP_APR_HOLD'], ['BC', 'K:AP_BC_HOLD'],
      ['VS', 'K:AP_PANEL_VS_HOLD'], ['FLC', 'K:FLIGHT_LEVEL_CHANGE'], ['NOSE UP', 'K:AP_PITCH_REF_INC_UP'], ['NOSE DN', 'K:AP_PITCH_REF_INC_DN']];
    keys.forEach(([text, event], i) => key(i % 2 ? 128 : 26, 476 + Math.floor(i / 2) * 50, 96, 42, { label: text, event }));
  }
  label('ALT', L, 786, 22);
  knob(L, 884, 120, { label: 'ALT', outer: { inc: 'K:AP_ALT_VAR_INC:1000', dec: 'K:AP_ALT_VAR_DEC:1000' }, inner: { inc: 'K:AP_ALT_VAR_INC', dec: 'K:AP_ALT_VAR_DEC' } });

  // Right: COM swap, COM volume, COM frequency knob, CRS/BARO, RANGE, the FMS keys, the FMS knob.
  const R = 1375;
  key(1282, 72, 86, 42, { label: 'COM swap', icon: 'swap', event: P + 'COM_Switch' });
  knob(1438, 92, 74, { label: 'COM VOL', outer: { inc: P + 'VOL_2_INC', dec: P + 'VOL_2_DEC' } });
  label('VOL', 1438, 132, 15, 80);
  label('COM', R, 150, 22);
  knob(R, 262, 140, { label: 'COM', ...dual(P + 'COM_Large', P + 'COM_Small', P + 'COM_Push') });
  label('CRS / BARO', R, 326, 20);
  knob(R, 424, 124, { label: 'CRS/BARO', ...dual(P + 'BARO', P + 'CRS', P + 'CRS_PUSH') });
  label('RANGE', R, 494, 18);
  knob(R, 570, 96, { label: 'RANGE', outer: { inc: P + 'RANGE_INC', dec: P + 'RANGE_DEC' }, push: P + 'JOYSTICK_PUSH' });
  const fms = [[{ icon: 'direct', label: 'Direct-to' }, 'DIRECTTO'], [{ label: 'MENU' }, 'MENU_Push'], [{ label: 'FPL' }, 'FPL_Push'], [{ label: 'PROC' }, 'PROC_Push'], [{ label: 'CLR' }, 'CLR'], [{ label: 'ENT' }, 'ENT_Push']];
  fms.forEach(([o, ev], i) => key(i % 2 ? 1380 : 1278, 634 + Math.floor(i / 2) * 50, 96, 42, { ...o, event: P + ev }));
  label('FMS', R, 786, 22);
  knob(R, 880, 122, { label: 'FMS', ...dual(P + 'FMS_Lower', P + 'FMS_Upper', P + 'FMS_Upper_PUSH') });
  label('PUSH CRSR', R, 939, 13, 140);

  // Softkeys under the screen; their labels are on the display above them, as on the real unit.
  const kw = 66, pitch = SCREEN.w / 12;
  for (let i = 0; i < 12; i++) key(Math.round(SCREEN.x + i * pitch + (pitch - kw) / 2), 822, kw, 38, { label: '', event: `${P}SOFTKEYS_${i + 1}` });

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
