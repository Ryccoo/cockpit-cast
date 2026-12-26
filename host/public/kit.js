// The design system of components: one set of colours, one light (from above) and ready-made parts drawn with them,
// so that what people build looks like it belongs together (docs/components.md, "The look").
//
// A ready-made part is { type: 'kit', kit: 'knob', x, y, w, h, ...its own few settings }. components.js turns it into
// simple parts (rect, ellipse, path, ...) before anything is drawn, and '@green' into a colour: the display app
// never sees either. So a better look here reaches every component at once, also the ones people made.
'use strict';
{
  // ---- colours ----
  // plate: what everything sits on; ink, dim: print on it. The rest is the same on every plate.
  const COLORS = {
    plate: '#303237', ink: '#efede6', dim: '#cdd0d5', key: '#3d4147', knob: '#26282c',
    well: '#0a0b0d', seam: '#08090a', iron: '#5a5e65', steel: '#b9bdc4', ivory: '#e8e4d8', off: '#43474e',
    white: '#f4f3ee', green: '#2bd468', amber: '#ffb01f', red: '#ff453a', blue: '#4da6ff', cyan: '#38d3ea', magenta: '#ea64e2',
  };
  const NAMES = { plate: 'Plate', ink: 'Label', dim: 'Quiet label', key: 'Keys', knob: 'Knobs', well: 'Dark window', seam: 'Seam', iron: 'Dark metal', steel: 'Light metal', ivory: 'Ivory', off: 'Unlit', white: 'White', green: 'Green', amber: 'Amber', red: 'Red', blue: 'Blue', cyan: 'Cyan', magenta: 'Magenta' };
  // A layout can put all its components on another plate.
  const THEMES = {
    graphite: { name: 'Graphite', colors: {} },
    black: { name: 'Black', colors: { plate: '#17181a', key: '#2c2f34', knob: '#1f2124' } },
    grey: { name: 'Light grey', colors: { plate: '#9b9d9c', ink: '#16181b', dim: '#2b2f35', key: '#4a4e54' } },
    blue: { name: 'Blue grey', colors: { plate: '#5d7382', dim: '#d0d8dd', key: '#39444c' } },
    brown: { name: 'Brown grey', colors: { plate: '#756a5d', dim: '#d9d2c6', key: '#3b3732' } },
  };
  /// '@green' as #2bd468; any other colour as it is.
  const color = (c, theme) => (typeof c === 'string' && c[0] === '@' ? THEMES[theme]?.colors[c.slice(1)] ?? COLORS[c.slice(1)] ?? '#ff00ff' : c);
  /// A colour with its light out: the lens of a lamp that is off.
  const unlit = (c) => {
    const v = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(c)?.[1] ?? '888888', h = v.length === 3 ? [...v].map((x) => x + x).join('') : v;
    return `#${[0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * 0.17 + 14).toString(16).padStart(2, '0')).join('')}`;
  };

  // ---- shapes ----
  const rect = (x, y, w, h, o) => ({ type: 'rect', x, y, w, h, ...o });
  const oval = (x, y, w, h, o) => ({ type: 'ellipse', x, y, w, h, ...o });
  const disc = (cx, cy, r, o) => oval(cx - r, cy - r, 2 * r, 2 * r, o);
  const path = (x, y, w, h, points, o) => ({ type: 'path', x, y, w, h, points, ...o });
  const text = (x, y, w, h, s, size, o) => ({ type: 'text', x, y, w, h, text: s, size, ...o });
  const inset = (p, d) => [p.x + d, p.y + d, Math.max(1, p.w - 2 * d), Math.max(1, p.h - 2 * d)];
  /// A lever seen from the front: a round end, narrower towards the foot. up: the round end is above.
  const bat = (w, h, up, foot = 0.5) => {
    const ry = Math.min(0.5, w / 2 / h), out = [];
    for (let i = 0; i <= 16; i++) { const a = Math.PI - (i / 16) * Math.PI; out.push([0.5 + Math.cos(a) / 2, ry - Math.sin(a) * ry]); }
    out.push([0.5 + foot / 2, 1], [0.5 - foot / 2, 1]);
    return out.map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round((up ? y : 1 - y) * 1e4) / 1e4]);
  };
  const nut = [[0.25, 0.067], [0.75, 0.067], [1, 0.5], [0.75, 0.933], [0.25, 0.933], [0, 0.5]];
  const on = (v, off, lit) => ({ v, map: [[0, off], [1, lit]] });
  const LIT = ['color', 'Colour when lit', 'color', '@green'], LIT_WHEN = ['value', 'Lit when', 'value'];

  const RIM = 7; // of a screen opening

  // ---- the ready-made parts ----
  // group, name, w and h: as it is added; note: what it is for; set: what it is added with; fields: its settings
  // [key, label, kind, ...], as the editor asks for them and the host checks them; make: the simple parts. Of those,
  // main is the one that takes a colour or a fill from outside, and still ones do not turn or move with the part.
  const PARTS = {
    plate: {
      group: 'Panel', name: 'Plate', w: 100, h: 100, note: 'What everything sits on. Put it at the back.', set: { screws: true },
      fields: [['title', 'Title', 'text'], ['screws', 'Screws', 'check', false]],
      make: (p) => {
        const s = 7, d = 4, out = [rect(p.x, p.y, p.w, p.h, { main: true, radius: 7, fill: '@plate', shade: 'soft', bevel: 1.4, stroke: '@seam', line: 1.2 })];
        if (p.screws) for (const [x, y, a] of [[p.x + d, p.y + d, 0.3], [p.x + p.w - d - s, p.y + d, 1.9], [p.x + d, p.y + p.h - d - s, 1.2], [p.x + p.w - d - s, p.y + p.h - d - s, 0.8]]) out.push(...screw(x, y, s, a));
        if (p.title) out.push(text(p.x + 13, p.y + 5, p.w - 26, 18, p.title, 12.5, { color: '@ink' }));
        return out;
      },
    },
    label: {
      group: 'Panel', name: 'Label', w: 80, h: 16, note: 'Words printed on the plate.', set: { text: 'NAME' },
      fields: [['text', 'Words', 'text'], ['level', 'Size', 'pick', [['name', 'Normal'], ['title', 'Large'], ['small', 'Small, quiet']]], ['align', 'Side', 'pick', [['center', 'Middle'], ['left', 'Left'], ['right', 'Right']]], ['color', 'Colour', 'color']],
      make: (p) => [text(p.x, p.y, p.w, p.h, p.text ?? '', { title: 15, small: 11 }[p.level] ?? 12.5, { main: true, align: p.align, color: p.color ?? (p.level === 'small' ? '@dim' : '@ink') })],
    },
    well: {
      group: 'Panel', name: 'Dark window', w: 80, h: 40, note: 'A sunken dark field, for numbers and lights.',
      fields: [],
      make: (p) => [well(p.x, p.y, p.w, p.h, 4, { main: true })],
    },
    screen: {
      group: 'Panel', name: 'Screen opening', w: 160, h: 120, note: 'The rim around a display. Put a Display in it.',
      fields: [],
      make: (p) => [rect(p.x, p.y, p.w, p.h, { main: true, radius: 9, fill: '@plate', shade: 'raised', bevel: 1.4, shadow: 3, stroke: '@seam', line: 1 }), well(...inset(p, RIM), 4)],
    },
    slot: {
      group: 'Panel', name: 'Slot', w: 14, h: 120, note: 'The groove a lever slides in.',
      fields: [],
      make: (p) => [well(p.x, p.y, p.w, p.h, Math.min(p.w, p.h) / 2, { main: true })],
    },
    screw: { group: 'Panel', name: 'Screw', w: 9, h: 9, note: '', fields: [], make: (p) => screw(p.x, p.y, Math.min(p.w, p.h), 0.7) },

    toggle: {
      group: 'Controls', name: 'Switch', w: 60, h: 90, note: 'Up is 1, down is 0; 0.5 is the middle.', set: { value: '1' },
      fields: [['look', 'Kind', 'pick', [['bat', 'Lever'], ['rocker', 'Rocker']]], ['value', 'Is up when', 'value'], ['color', 'Colour', 'color']],
      make: (p) => (p.look === 'rocker' ? rocker(p) : lever(p)),
    },
    key: {
      group: 'Controls', name: 'Button', w: 70, h: 50, note: 'A push button, with a light if it has one.', set: { text: 'AP', value: '1' },
      fields: [['look', 'Kind', 'pick', [['square', 'Square'], ['round', 'Round']]], ['text', 'Words on it', 'text'], ['size', 'Text size', 'num', 'fits'], ['icon', 'Sign on it', 'pick', [['none', 'None'], ['swap', 'Swap'], ['direct', 'Direct-to'], ['up', 'Up'], ['down', 'Down'], ['left', 'Left'], ['right', 'Right'], ['dash', 'Line']]], LIT_WHEN, LIT],
      make: (p) => {
        const sign = p.icon && p.icon !== 'none', lit = p.color ?? '@green', u = Math.min(p.w, p.h);
        if (p.look === 'round') {
          const cx = p.x + p.w / 2, cy = p.y + p.h / 2, r = u / 2;
          return [disc(cx, cy, r, { fill: '@iron', shade: 'metal', bevel: 1.2, shadow: 5 }), disc(cx, cy, r * 0.84, { fill: '@seam' }),
            ...(p.value ? [disc(cx, cy, r * 0.81, { fill: 'none', stroke: 'none', line: r * 0.07, bind: { stroke: on(p.value, '#22252a', lit) } })] : []),
            disc(cx, cy, r * 0.74, { main: true, fill: '@key', shade: 'round', bevel: 1.2, shadow: 2 }),
            ...(sign ? icon(p.icon, cx, cy, r * 0.8) : p.text ? [text(cx - r * 0.62, cy - r * 0.4, r * 1.24, r * 0.8, p.text, p.size || Math.min(18, r * 0.5), { color: '@white' })] : [])];
        }
        const [x, y, w, h] = inset(p, 3), bar = Math.min(5, h * 0.12);
        return [rect(p.x, p.y, p.w, p.h, { radius: 6, fill: '@seam', shade: 'sunken', bevel: 1 }), rect(x, y, w, h, { main: true, radius: 4, fill: '@key', shade: 'raised', bevel: 1.3, shadow: 2 }),
          ...(sign ? icon(p.icon, x + w / 2, y + h / 2 - (p.value ? bar : 0), Math.min(h * 0.62, w * 0.6)) : p.text ? [text(x + 3, y, w - 6, h - (p.value ? bar * 2 : 0), p.text, p.size || Math.min(22, h * 0.42), { color: '@white' })] : []),
          ...(p.value ? [rect(x + w * 0.22, y + h - bar * 2, w * 0.56, bar, { radius: bar / 2, fill: '@off', bevel: 0.6, glow: 5, bind: { fill: on(p.value, '#1b1d20', lit) } })] : [])];
      },
    },
    knob: {
      group: 'Controls', name: 'Knob', w: 70, h: 70, note: 'Let it follow a value with "Turns".',
      fields: [['look', 'Kind', 'pick', [['ridged', 'Ridged'], ['smooth', 'Smooth'], ['pointer', 'Pointer'], ['dual', 'Two rings']]], ['line', 'White line', 'check', true], ['color', 'Colour', 'color']],
      make: (p) => {
        const cx = p.x + p.w / 2, cy = p.y + p.h / 2, r = Math.min(p.w, p.h) / 2, fill = p.color ?? '@knob', line = p.line !== false;
        if (p.look === 'pointer') {
          const w = r * 0.5;
          return [disc(cx, cy, r * 0.9, { still: true, fill, shade: 'round', bevel: 1.4, shadow: 7, stroke: '@seam', line: 1 }),
            path(cx - w / 2, cy - r, w, r * 1.86, pointerHandle, { main: true, fill: p.color ?? '@key', shade: 'ridge', bevel: 1.1, shadow: 5 }),
            ...(line ? [rect(cx - r * 0.045, cy - r * 0.93, r * 0.09, r * 0.62, { radius: r * 0.045, fill: '@white' })] : [])];
        }
        const ridges = (q) => ({ type: 'scale', x: cx - q * 0.985, y: cy - q * 0.985, w: q * 1.97, h: q * 1.97, from: 0, to: 360, min: 0, max: 44, major: 1, minor: 0, labels: 'none', color: '#00000090', line: q * 0.055, mark: q * 0.17 });
        if (p.look === 'dual') {
          const s = r * 0.58; // (components.js: INNER_RING)
          return [disc(cx, cy, r, { still: true, fill, shade: 'round', shadow: 8, stroke: '@seam', line: 1 }), ridges(r), disc(cx, cy, r * 0.8, { still: true, fill, shade: 'sunken', bevel: 1, stroke: '#00000080', line: 1 }),
            disc(cx, cy, s, { main: true, still: true, fill, shade: 'round', shadow: 6, stroke: '@seam', line: 1 }), ridges(s), disc(cx, cy, s * 0.78, { still: true, fill, shade: 'metal', bevel: 1.1, stroke: '#00000080', line: 1 })];
        }
        return [disc(cx, cy, r, { still: true, fill, shade: 'round', shadow: 8, stroke: '@seam', line: 1 }),
          ...(p.look === 'smooth' ? [] : [ridges(r)]),
          disc(cx, cy, r * 0.8, { main: true, still: true, fill, shade: 'metal', bevel: 1.3, stroke: '#00000080', line: 1 }), disc(cx, cy, r * 0.62, { still: true, fill, shade: 'sunken', opacity: 0.55 }),
          ...(line ? [rect(cx - r * 0.045, cy - r * 0.95, r * 0.09, r * 0.42, { radius: r * 0.045, fill: '@white' })] : [])];
      },
    },
    handle: {
      group: 'Controls', name: 'Lever handle', w: 60, h: 28, note: 'Let it follow a value with "Moves up and down".',
      fields: [['look', 'Kind', 'pick', [['bar', 'Bar'], ['wheel', 'Wheel (gear)'], ['ball', 'Round (push and pull)'], ['tee', 'T-handle']]], ['color', 'Colour', 'color']],
      make: (p) => {
        const cx = p.x + p.w / 2, cy = p.y + p.h / 2, r = Math.min(p.w, p.h) / 2;
        if (p.look === 'wheel') return [disc(cx, cy, r, { main: true, fill: p.color ?? '@ivory', shade: 'round', bevel: 1.6, shadow: 8 }), disc(cx, cy, r * 0.62, { fill: '#00000000', stroke: '#00000040', line: 1.4 }), disc(cx, cy, r * 0.4, { fill: '@steel', shade: 'metal', bevel: 1 }), disc(cx, cy, r * 0.13, { fill: '@seam' })];
        if (p.look === 'ball') return [disc(cx, cy, r, { main: true, fill: p.color ?? '@knob', shade: 'round', bevel: 1.6, shadow: 9 }), disc(cx, cy, r * 0.7, { fill: '#00000000', stroke: '#00000050', line: 1.2 })];
        if (p.look === 'tee') return [rect(p.x, p.y, p.w, p.h, { main: true, radius: p.h / 2, fill: p.color ?? '@knob', shade: 'tube', bevel: 1.2, shadow: 8 }), disc(cx, cy, p.h * 0.3, { fill: '@steel', shade: 'metal', bevel: 0.8 })];
        const dark = '#00000059', lines = [-1, 0, 1].map((i) => rect(p.x + p.w * 0.16, cy + i * p.h * 0.17 - 0.7, p.w * 0.68, 1.4, { radius: 0.7, fill: dark }));
        return [rect(p.x, p.y, p.w, p.h, { main: true, radius: Math.min(7, p.h / 2), fill: p.color ?? '@key', shade: 'raised', bevel: 1.4, shadow: 7 }), ...lines];
      },
    },
    guard: {
      group: 'Controls', name: 'Cover', w: 60, h: 90, note: 'A cover over a switch. It is up while its value is 1.', set: { value: '0' },
      fields: [['value', 'Is open when', 'value'], ['color', 'Colour', 'color']],
      make: (p) => {
        const shut = { bind: { show: { v: `!(${p.value || '0'})` } } }, open = { bind: { show: { v: `!!(${p.value || '0'})` } } }, fill = p.color ?? '#c8281e';
        return [rect(p.x, p.y, p.w, p.h, { main: true, radius: 6, fill, opacity: 0.93, shade: 'raised', bevel: 1.6, shadow: 6, ...shut }), rect(...inset(p, 7), { radius: 4, fill: '#00000022', shade: 'sunken', opacity: 0.6, ...shut }),
          rect(p.x, p.y, p.w, Math.max(6, p.h * 0.12), { radius: 3, fill, shade: 'raised', bevel: 1.2, shadow: 4, ...open })];
      },
    },

    lamp: {
      group: 'Lights and numbers', name: 'Light', w: 34, h: 34, note: '', set: { value: '1' },
      fields: [LIT_WHEN, LIT],
      make: (p) => {
        const lit = p.color ?? '@green', r = Math.min(p.w, p.h) / 2, cx = p.x + p.w / 2, cy = p.y + p.h / 2;
        return [disc(cx, cy, r, { fill: '@iron', shade: 'metal', bevel: 1, shadow: 3 }), disc(cx, cy, r * 0.8, { fill: '@seam' }),
          disc(cx, cy, r * 0.74, { main: true, fill: unlitOf(lit), shade: 'dome', glow: r * 0.55, bind: { fill: on(p.value ?? '0', unlitOf(lit), lit) } })];
      },
    },
    legend: {
      group: 'Lights and numbers', name: 'Lit words', w: 80, h: 30, note: 'Words that light up.', set: { text: 'FAULT', value: '1', color: '@amber' },
      fields: [['text', 'Words', 'text'], ['size', 'Text size', 'num', 'fits'], LIT_WHEN, LIT, ['bare', 'Without the dark window', 'check', false]],
      make: (p) => [...(p.bare ? [] : [well(p.x, p.y, p.w, p.h, 4)]), text(p.x + 5, p.y, p.w - 10, p.h, p.text ?? '', p.size || Math.min(20, p.h * 0.52), { main: true, color: '@off', glow: 6, bind: { color: on(p.value ?? '0', '@off', p.color ?? '@green') } })],
    },
    number: {
      group: 'Lights and numbers', name: 'Number', w: 100, h: 34, note: 'A value in a dark window.', set: { value: '{ias}' },
      fields: [['value', 'Value', 'value'], ['unit', 'Unit', 'text'], ['color', 'Colour', 'color', '@green'], ['decimals', 'Digits after the point', 'num', '0'], ['pad', 'Digits before it, at least', 'num', '0'], ['factor', 'Multiplied by', 'num', '1'], ['names', 'Words for values', 'names'], ['size', 'Text size', 'num', 'fits']],
      make: (p) => {
        const unit = p.unit ? Math.min(p.w * 0.35, 12 + p.unit.length * 7) : 0, size = p.size || Math.min(34, p.h * 0.66), { value = '0', decimals, pad, factor, names } = p;
        return [well(p.x, p.y, p.w, p.h, 4), text(p.x + 7, p.y, p.w - 14 - unit, p.h, '', size, { main: true, value, decimals, pad, factor, names, font: 'mono', align: unit ? 'right' : 'center', color: p.color ?? '@green', glow: 3 }),
          ...(unit ? [text(p.x + p.w - unit - 2, p.y + p.h * 0.1, unit - 3, p.h, p.unit, Math.min(13, p.h * 0.34), { color: '#a9adb3', align: 'left' })] : [])];
      },
    },
    bar: {
      group: 'Lights and numbers', name: 'Bar', w: 24, h: 110, note: 'Fills up with a value.', set: { value: '50' },
      fields: [['value', 'Value', 'value'], ['min', 'Empty at', 'num', '0'], ['max', 'Full at', 'num', '100'], ['color', 'Colour', 'color', '@green'], ['low', 'Red below', 'num', 'never']],
      make: (p) => {
        const v = p.value ?? '0', lit = p.color ?? '@green', across = p.w > p.h, [x, y, w, h] = inset(p, 3);
        return [well(p.x, p.y, p.w, p.h, 4), rect(x, y, w, h, { main: true, radius: 2, fill: lit, shade: across ? 'raised' : 'tube', revealFrom: across ? 'left' : 'bottom',
          bind: { reveal: { v, map: [[p.min ?? 0, 0], [p.max ?? 100, 1]] }, ...(p.low !== undefined ? { fill: on(`(${v}) < ${p.low}`, lit, '@red') } : {}) } }),
          ...[0.25, 0.5, 0.75].map((s) => (across ? rect(p.x + p.w * s - 0.5, p.y + p.h - 6, 1, 5, { fill: '#ffffff66' }) : rect(p.x + p.w - 6, p.y + p.h * s - 0.5, 5, 1, { fill: '#ffffff66' })))];
      },
    },

    face: {
      group: 'Round gauge', name: 'Gauge body', w: 160, h: 160, note: 'Put the marks and the needle on it, in the same place and size.',
      fields: [],
      make: (p) => {
        const r = Math.min(p.w, p.h) / 2, cx = p.x + p.w / 2, cy = p.y + p.h / 2;
        return [disc(cx, cy, r, { fill: '@knob', shade: 'raised', bevel: 1.8, shadow: 6, stroke: '@seam', line: 1 }), disc(cx, cy, r * 0.93, { fill: '@seam', shade: 'sunken', bevel: 1.2 }), disc(cx, cy, r * 0.915, { main: true, fill: '#15171a', shade: 'soft' })];
      },
    },
    dial: {
      group: 'Round gauge', name: 'Marks and numbers', w: 160, h: 160, note: 'With green, amber and red bands.', set: { min: 0, max: 100, major: 20, minor: 5 },
      fields: [['min', 'Lowest number', 'num', '0'], ['max', 'Highest number', 'num', '100'], ['major', 'A number each', 'num'], ['minor', 'A mark each', 'num'], ['factor', 'Numbers multiplied by', 'num', '1'], ['decimals', 'Digits after the point', 'num', '0'], ['from', 'From angle (0 is up)', 'num', '-130'], ['to', 'To angle', 'num', '130'], ['size', 'Text size', 'num', 'fits'],
        ...['green', 'amber', 'red'].flatMap((c) => [[`${c}_from`, `${NAMES[c]} from`, 'num', 'none'], [`${c}_to`, `${NAMES[c]} to`, 'num', 'none']])],
      make: (p) => {
        const r = (Math.min(p.w, p.h) / 2) * 0.87, box = { x: p.x + p.w / 2 - r, y: p.y + p.h / 2 - r, w: 2 * r, h: 2 * r, from: p.from ?? -130, to: p.to ?? 130, min: p.min ?? 0, max: p.max ?? 100 };
        const band = (c) => (p[`${c}_from`] === undefined && p[`${c}_to`] === undefined ? [] : [{ type: 'arc', ...box, start: p[`${c}_from`], end: p[`${c}_to`], line: r * 0.075, color: `@${c}` }]);
        return [...band('green'), ...band('amber'), ...band('red'), { type: 'scale', ...box, main: true, major: p.major, minor: p.minor, factor: p.factor, decimals: p.decimals, size: p.size || r * 0.2, color: '@white', line: Math.max(1.2, r * 0.03), mark: r * 0.15 }];
      },
    },
    needle: {
      group: 'Round gauge', name: 'Needle', w: 160, h: 160, note: 'Turns around its middle by itself. Give it the numbers of the marks.', set: { value: '{ias}', min: 0, max: 100 },
      fields: [['value', 'Value', 'value'], ['min', 'Lowest number', 'num', '0'], ['max', 'Highest number', 'num', '100'], ['from', 'From angle (0 is up)', 'num', '-130'], ['to', 'To angle', 'num', '130'], ['color', 'Colour', 'color', '@white']],
      make: (p) => {
        const r = Math.min(p.w, p.h) / 2, cx = p.x + p.w / 2, cy = p.y + p.h / 2, w = r * 0.085;
        return [path(cx - w / 2, cy - r * 0.76, w, r * 0.98, [[0.5, 0], [0.85, 0.09], [1, 0.8], [1, 1], [0, 1], [0, 0.8], [0.15, 0.09]], { main: true, fill: p.color ?? '@white', shade: 'ridge', shadow: 5, pivot: [cx, cy], bind: { rotate: { v: p.value ?? '0', map: [[p.min ?? 0, p.from ?? -130], [p.max ?? 100, p.to ?? 130]] } } }),
          disc(cx, cy, r * 0.13, { still: true, fill: '@knob', shade: 'round', bevel: 1, shadow: 4 })];
      },
    },
    strip: {
      group: 'Lights and numbers', name: 'Strip of numbers', w: 60, h: 130, note: 'Moves behind a window. Wide or tall.', set: { value: '{ias}', span: 100, major: 20, minor: 10 },
      fields: [['value', 'Value', 'value'], ['span', 'Shows at a time', 'num', '100'], ['major', 'A number each', 'num', '20'], ['minor', 'A mark each', 'num'], ['wrap', 'Starts again after', 'num', 'never'], ['pad', 'Digits, at least', 'num', '0'], ['factor', 'Numbers multiplied by', 'num', '1'], ['size', 'Text size', 'num', 'fits'], ['color', 'Colour', 'color', '@white']],
      make: (p) => {
        const [x, y, w, h] = inset(p, 2), up = p.h >= p.w, a = Math.min(8, Math.min(w, h) * 0.2), { value = '0', span, major, minor, wrap, pad, factor } = p;
        return [well(p.x, p.y, p.w, p.h, 4), { type: 'tape', x, y, w, h, main: true, value, span, major, minor, wrap, pad, factor, size: p.size || Math.min(18, (up ? w : h) * 0.36), color: p.color ?? '@white', line: 1.6 }, rect(x, y, w, h, { fill: '#00000000', shade: 'drum' }),
          up ? path(x, y + h / 2 - a, a * 1.3, 2 * a, [[0, 0], [1, 0.5], [0, 1]], { still: true, fill: '@amber', shadow: 2 }) : path(x + w / 2 - a, y, 2 * a, a * 1.3, [[0, 0], [1, 0], [0.5, 1]], { still: true, fill: '@amber', shadow: 2 })];
      },
    },
    pointer: {
      group: 'Lights and numbers', name: 'Pointer', w: 14, h: 12, note: '',
      fields: [['side', 'Points', 'pick', [['down', 'Down'], ['up', 'Up'], ['left', 'Left'], ['right', 'Right']]], ['color', 'Colour', 'color', '@amber']],
      make: (p) => [path(p.x, p.y, p.w, p.h, ARROW[p.side] ?? ARROW.down, { main: true, fill: p.color ?? '@amber', shade: 'soft', shadow: 2 })],
    },
  };

  // What stands on a key in place of words, about size wide.
  const ARROW = { up: [[0.5, 0], [1, 1], [0, 1]], down: [[0, 0], [1, 0], [0.5, 1]], left: [[1, 0], [1, 1], [0, 0.5]], right: [[0, 0], [1, 0.5], [0, 1]] };
  const SWAP = [[0, 0.5], [0.24, 0.1], [0.24, 0.4], [0.76, 0.4], [0.76, 0.1], [1, 0.5], [0.76, 0.9], [0.76, 0.6], [0.24, 0.6], [0.24, 0.9]];
  function icon(kind, cx, cy, size) {
    const s = size, o = { fill: '@white' }, a = s * 0.7;
    if (kind === 'swap') return [path(cx - s * 0.65, cy - s * 0.3, s * 1.3, s * 0.6, SWAP, o)];
    if (kind === 'direct') return [text(cx - s * 0.72, cy - s * 0.5, s * 0.8, s, 'D', s * 0.95, { color: '@white' }), path(cx - s * 0.3, cy - s * 0.24, s * 0.95, s * 0.48, [[0, 0.38], [0.58, 0.38], [0.58, 0], [1, 0.5], [0.58, 1], [0.58, 0.62], [0, 0.62]], { ...o, stroke: '@key', line: 0.8 })];
    if (kind === 'dash') return [rect(cx - s * 0.4, cy - s * 0.07, s * 0.8, s * 0.14, o)];
    return [path(cx - a / 2, cy - a * 0.43, a, a * 0.86, ARROW[kind], o)];
  }
  const unlitOf = (c) => unlit(color(c));
  // The grip of a selector: a rounded point above, round corners below.
  const pointerHandle = (() => {
    const out = [], steps = [...Array(9).keys()].map((i) => (i / 8) * (Math.PI / 2)), put = (x, y) => out.push([Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
    for (const t of steps) put(0.5 + 0.5 * Math.sin(t) ** 1.3, 0.24 * (1 - Math.cos(t)));
    for (const t of steps) put(0.68 + 0.32 * Math.cos(t), 0.92 + 0.08 * Math.sin(t));
    for (const t of [...steps].reverse()) put(0.32 - 0.32 * Math.cos(t), 0.92 + 0.08 * Math.sin(t));
    for (const t of [...steps].reverse()) put(0.5 - 0.5 * Math.sin(t) ** 1.3, 0.24 * (1 - Math.cos(t)));
    return out;
  })();
  function well(x, y, w, h, radius, o) { return rect(x, y, w, h, { radius, fill: '@well', shade: 'sunken', bevel: 1.2, ...o }); }
  function screw(x, y, s, a) {
    const r = s * 0.36, dx = Math.cos(a) * r, dy = Math.sin(a) * r, c = s / 2;
    return [oval(x, y, s, s, { fill: '@iron', shade: 'metal', bevel: 0.7, stroke: '@seam', line: 0.7 }), path(x, y, s, s, [[(c - dx) / s, (c - dy) / s], [(c + dx) / s, (c + dy) / s]], { fill: 'none', closed: false, stroke: '#101113', line: s * 0.15 })];
  }
  function lever(p) {
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2, r = Math.min(p.w * 0.36, p.h * 0.24), w = r * 0.92, l = p.h / 2, v = `(${p.value ?? '0'})`, fill = p.color ?? '@steel';
    const stick = (up, show) => [path(cx - w / 2, up ? cy - l : cy, w, l, bat(w, l, up), { main: true, fill, shade: 'tube', bevel: 0.9, shadow: 7, bind: { show: { v: show } } })];
    return [path(cx - r * 1.12, cy - r * 1.12, r * 2.24, r * 2.24, nut, { still: true, fill: '@iron', shade: 'metal', bevel: 1.1, shadow: 4 }), disc(cx, cy, r * 0.8, { still: true, fill: '@steel', shade: 'metal', bevel: 1 }), disc(cx, cy, r * 0.56, { still: true, fill: '@seam', shade: 'sunken' }),
      ...stick(true, `${v} > 0.75`), ...stick(false, `${v} < 0.25`), disc(cx, cy, w * 0.56, { fill, shade: 'round', bevel: 1, shadow: 6, bind: { show: { v: `abs(${v} - 0.5) <= 0.25` } } })];
  }
  // One half is pressed in, the other stands out. In the middle both are level.
  function rocker(p) {
    const [x, y, w, h] = inset(p, 3), v = `(${p.value ?? '0'})`, fill = p.color ?? '@key', half = h / 2;
    const part = (top, pressed, show) => rect(x, top ? y : y + half, w, half, { radius: 3, fill, shade: pressed ? 'sunken' : 'raised', bevel: pressed ? 0.6 : 1.8, bind: { show: { v: show } } });
    const mark = (top, c, o) => rect(x + w * 0.3, top ? y + half * 0.42 : y + half * 1.5, w * 0.4, 3, { radius: 1.5, fill: c, ...o });
    return [well(p.x, p.y, p.w, p.h, 5), rect(x, y, w, h, { main: true, radius: 3, fill, shade: 'soft' }),
      part(true, true, `${v} > 0.75`), part(false, false, `${v} > 0.75`), part(true, false, `${v} < 0.25`), part(false, true, `${v} < 0.25`),
      rect(x, y + half - 0.6, w, 1.2, { fill: '#00000080' }), mark(true, '@white', { opacity: 0.9 })];
  }

  // ---- a whole control ----
  /// A selector with these positions ([{ name, value, n }], 2 to MOST): a knob that points at the names around it. n: the
  /// number in the short names of its fields, else counted from 1 (a position keeps its number when another goes). The names
  /// and values are its fields (n1, v1, ...). The editor's list of positions makes it again with more or fewer.
  const MOST = 10;
  function selector({ label = 'SELECTOR', control = '', positions }) {
    const n = positions.length, step = n === 2 ? 90 : Math.min(60, 300 / (n - 1)), turn = positions.map((_p, i) => Math.round((i - (n - 1) / 2) * step * 10) / 10), last = turn[n - 1];
    const width = last > 60 ? 220 : 200, cx = width / 2, cy = 118, far = 78, wide = n > 6 ? 38 : 48, r1 = (v) => Math.round(v * 10) / 10;
    const height = Math.max(200, Math.ceil(cy - far * Math.cos((last * Math.PI) / 180) + 20)), id = (k, i) => `${k}${positions[i].n ?? i + 1}`, field = (f, name, kind, value) => ({ id: f, name, kind, value: String(value) });
    const at = turn.map((a) => [r1(cx + far * Math.sin((a * Math.PI) / 180)), r1(cy - far * Math.cos((a * Math.PI) / 180))]);
    return {
      width, height,
      fields: [field('label', 'Name', 'text', label), field('control', 'Control in the cockpit', 'control', control), ...positions.flatMap((p, i) => [field(id('n', i), `Position ${i + 1}: name`, 'text', p.name), field(id('v', i), `Position ${i + 1}: value`, 'number', p.value)])],
      parts: [{ type: 'kit', kit: 'plate', x: 0, y: 0, w: width, h: height, name: 'Plate', title: '$label', screws: true },
        ...at.map(([x, y], i) => ({ type: 'kit', kit: 'label', x: r1(x - wide / 2), y: r1(y - 9), w: wide, h: 18, text: `$${id('n', i)}` })),
        { type: 'kit', kit: 'knob', x: cx - 50, y: cy - 50, w: 100, h: 100, name: 'Selector', bind: { rotate: { v: '[$control]', map: turn.map((a, i) => [`$${id('v', i)}`, a]) } }, look: 'pointer' }],
      areas: [{ type: 'choose', x: 0, y: 24, w: width, h: height - 24, value: '[$control]', positions: at.map(([x, y], i) => ({ value: `$${id('v', i)}`, x, y, events: [`$control:$${id('v', i)}`], name: `$${id('n', i)}` })) }],
    };
  }

  globalThis.CockpitKit = { COLORS, NAMES, THEMES, PARTS, color, selector, MOST, RIM };
}
