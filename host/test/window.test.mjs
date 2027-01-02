// Parts of the CockpitCast window (public/editor.html, designer.js) that decide what people see, taken out of the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
/// A function of the page by its name; then called with what it uses there, by name.
const taken = (file, name) => {
  const code = new RegExp(`^( *)function ${name}\\([^]*?\\n\\1\\}$`, 'm').exec(page(file))[0];
  return (uses) => new Function(...Object.keys(uses), `${code}\nreturn ${name};`)(...Object.values(uses));
};

/// Functions of the page that change what it remembers: they come with those variables (let …, as the page has them).
const living = (file, names, lets, uses) => {
  const text = page(file), code = names.map((n) => new RegExp(`^function ${n}\\([^]*?\\n\\}$`, 'm').exec(text)[0]), vars = text.split('\n').filter((l) => lets.some((v) => l.startsWith(`let ${v} `)));
  assert.equal(vars.length, lets.length);
  return new Function(...Object.keys(uses), `${vars.join('\n')}\n${code.join('\n')}\nreturn { ${names}, state: () => ({ names: screensDraft?.map((s) => s.name), dirty: screensDirty, say: screensNote(), sent: screensSent }) };`)(...Object.values(uses));
};
function screensPage() {
  const o = { sent: [], open: true, shown: '' };
  const p = living('editor.html', ['startDraft', 'takeScreens', 'screensChanged', 'saveScreens', 'onScreensSaved', 'screensRefused', 'screensNote'], ['screensDraft', 'screensSent', 'screensHeld', 'draftHeld', 'screensSay', 'perAircraft'], {
    screens: [], AWAY: 'away', clone: structuredClone, refreshPreview() {}, renderScreensToolbar() {}, setTimeout() {}, $: () => ({ set textContent(v) { o.shown = v; } }), renderScreens: () => p.startDraft(), send: (m) => o.open && !!o.sent.push(m),
  });
  const list = (...names) => names.map((name, i) => ({ id: String(i + 1), name }));
  return Object.assign(o, p, { told: (held, ...names) => { p.takeScreens({ screens: list(...names), held }); p.startDraft(); }, state: p.state });
}
test('Screens: "Saved" only after the host saved, and the changes stay until then', () => {
  const p = screensPage();
  p.told(false, 'Mine'); p.screensChanged(); p.saveScreens();
  assert.deepEqual([p.sent[0].held, p.state().dirty, p.shown], [false, true, '']);
  p.screensRefused('not saved: full');
  assert.deepEqual([p.state().dirty, p.state().say], [true, 'not saved: full']);
  p.screensRefused('about something else');
  assert.equal(p.state().say, 'not saved: full', 'an error that is not the answer');
  p.saveScreens(); p.screensChanged(); p.onScreensSaved();
  assert.equal(p.state().dirty, true, 'changed again before the answer');
  p.saveScreens(); p.told(false, 'Mine'); p.onScreensSaved();
  assert.deepEqual([p.state().dirty, p.state().say, p.shown], [false, '', 'Saved. Screens update straight away.']);
  p.screensChanged(); p.open = false; p.saveScreens();
  assert.deepEqual([p.state().dirty, p.state().say, p.state().sent], [true, 'away', false]);
});
test('Screens: what was changed on the default screens does not replace people\'s own', () => {
  const p = screensPage();
  p.told(true, 'Screen 1');
  assert.match(p.state().say, /these are the default ones/);
  p.screensChanged(); p.saveScreens();
  assert.equal(p.sent[0].held, true);
  p.told(false, 'Mine', 'Too');
  assert.deepEqual([p.state().names, p.state().dirty], [['Mine', 'Too'], false]);
  assert.match(p.state().say, /not saved/);
  // Without a change of their own: nothing to say.
  const q = screensPage();
  q.told(true, 'Screen 1'); q.told(false, 'Mine');
  assert.deepEqual([q.state().names, q.state().say], [['Mine'], '']);
});
test('Screens: a change of people\'s own screens stays when CockpitCast starts again and cannot read them', () => {
  const p = screensPage();
  p.told(false, 'Mine'); p.screensChanged(); p.told(true, 'Screen 1');
  assert.deepEqual([p.state().names, p.state().dirty], [['Mine'], true]);
  assert.match(p.state().say, /nothing can be saved/); assert.doesNotMatch(p.state().say, /default/);
  p.told(false, 'Mine'); p.saveScreens();
  assert.deepEqual([p.state().say, p.sent[0].held], ['', false]);
});

test('Status without a flight: the demo shows the layout for other aircraft as an example, and only then', () => {
  const six = { id: 'six', name: 'Six-pack', width: 3, height: 2, gauges: [] }, other = { ...six, id: 'other', name: 'Other' };
  const waits = { id: '1', steam: 'six', show: { kind: 'waiting' } }, shows = { id: '2', steam: 'six', show: { kind: 'layout', id: 'other' } };
  const shown = (screens, { flying = false, dataMode = 'demo', draft = null, currentId = null } = {}) => {
    const examples = taken('editor.html', 'examples')({ screens, dataMode, flying });
    const content = taken('editor.html', 'previewContent')({ examples, draft, currentId, layouts: [six, other], dname: String, pictureSize: () => [4, 3] });
    return screens.map((s) => content(s).what);
  };
  assert.deepEqual(shown([waits]), ['Six-pack (example)']);
  assert.deepEqual(shown([{ ...waits, steam: null }]), ['nothing yet']);
  assert.deepEqual(shown([waits], { dataMode: 'live' }), ['nothing yet']);
  assert.equal(taken('editor.html', 'examples')({ screens: [], dataMode: 'demo', flying: false })(), false, 'before the screens are known');
  assert.deepEqual(shown([waits], { flying: true }), ['nothing yet'], 'a flight whose displays are not known yet');
  assert.deepEqual(shown([waits, shows]), ['nothing yet', 'Other'], 'no example beside what a screen really shows');
  assert.deepEqual(shown([waits], { draft: { ...six, name: 'Changed' }, currentId: 'six' }), ['Changed (example)']);
});

test('Status in flight: a cockpit with steam gauges is not called a glass cockpit, also when displays in it are captured', () => {
  const text = (mode, glass, cs = 'ok') => taken('shell.js', 'flightText')({ screens: mode ? [{ id: '1', mode }] : [] })(glass, cs);
  assert.equal(text('glass', ['PFD', 'MFD']), 'Glass cockpit \u00b7 PFD, MFD captured');
  assert.equal(text('steam', ['AS5 1', 'GTN750']), 'Steam gauges are drawn from the sim\'s data \u00b7 AS5 1, GTN750 captured');
  assert.equal(text('steam', []), 'Steam gauges are drawn from the sim\'s data');
  for (const mode of ['waiting', null]) assert.equal(text(mode, ['GTN750']), 'GTN750 captured', 'not decided yet');
  assert.equal(text('glass', []), 'Glass cockpit', 'no screen shows a display of it');
  for (const mode of ['waiting', 'glass']) assert.equal(text(mode, [], 'warn'), 'Getting the displays ready\u2026');
  assert.equal(text('glass', [], 'bad'), 'No glass displays: see Glass capture below', 'a file is missing, or DirectX 11');
});

test('the library of components: people\'s own groups first, each group as a whole', () => {
  const c = (id, group) => ({ id, name: id, group }), lib = [c('toggle', 'Switches'), c('lamp', 'Lights'), c('pump', 'Cessna'), c('dimmer', 'Cessna'), c('mine', 'Switches'), c('first')];
  const readyMade = { toggle: 'same', lamp: 'same', dimmer: 'changed', gone: 'deleted' }, groups = taken('designer.js', 'groups')({ lib, readyMade });
  const names = (list) => groups(list).map(([g, l]) => `${g}: ${l.map((x) => x.id)}`);
  assert.deepEqual(names(lib), ['My components: first', 'Cessna: pump,dimmer', 'Switches: toggle,mine', 'Lights: lamp'], 'also with a ready-made one that was changed and moved there');
  assert.deepEqual(names([lib[1], lib[4], lib[2]]), ['Cessna: pump', 'Lights: lamp', 'Switches: mine'], 'a search does not move a group');
});

test('Status: a missing capture or injector file is an error that says what to do, not "starting"', () => {
  const state = (injector, over, connected = false) => taken('shell.js', 'captureState')({ connected: true, shell: { status: { sim: { connected: true, inFlight: true, ...over }, capture: { connected, injector } } }, liveDisplays: () => [] })();
  for (const [injector, file] of [['no-dll', 'cockpitcast-capture.dll'], ['no-injector', 'cockpitcast-injector.exe']]) for (const inFlight of [true, false]) {
    const [level, short, text] = state(injector, { inFlight });
    assert.deepEqual([level, short], ['bad', 'file missing']);
    assert.match(text, new RegExp(`^${file} .*install CockpitCast again`));
  }
  assert.deepEqual(state('no-injector', {}, true).slice(0, 2), ['ok', 'ready'], 'gone after it did its work: the displays are there');
  assert.deepEqual(state('stabilizing').slice(0, 2), ['warn', 'starting']);
  assert.deepEqual(state('waiting-flight', { inFlight: false }).slice(0, 2), ['idle', 'waiting']);
});

test('The update card: what it says and where the plane is', () => {
  let wait = '';
  const cardOn = (isLocalPage) => taken('shell.js', 'updateCard')({ isLocalPage, whyNotInstall: () => wait }), card = cardOn(true), u = { current: '1.0.0', latest: '1.1.0', available: true, error: null, updated: null, tried: 1 };
  assert.equal(card(null), null);
  for (const state of ['idle', 'available']) assert.equal(card({ ...u, state }), null, state);
  const at = (over) => { const c = card({ ...u, ...over }); return [c.kind, c.from, c.to, c.at, c.step]; };
  assert.deepEqual(at({ state: 'downloading' }), ['busy', '1.0.0', '1.1.0', 0, 'Downloading\u2026'], 'nothing is known yet');
  assert.deepEqual(at({ state: 'downloading', progress: 0.4, mb: [22, 44] }), ['busy', '1.0.0', '1.1.0', 0.4, 'Downloading: 22 of 44 MB']);
  assert.equal(at({ state: 'unpacking', progress: 0.9 })[3], 0.9);
  assert.equal(at({ state: 'installing' })[3], 1);
  assert.deepEqual(at({ state: 'error', error: 'why' }), ['bad', '1.0.0', '1.1.0', 0, 'why']);
  // Refused is not failed; and what is in the way now is said instead of what was.
  assert.deepEqual(['available', 'error'].map((state) => card({ ...u, state, error: 'why.' }).title), ['The update has to wait', 'The update did not work']);
  wait = 'Close MSFS first.';
  assert.deepEqual(['available', 'error'].map((state) => card({ ...u, state, error: 'why.' }).step), ['Close MSFS first.', 'why. Close MSFS first.']);
  assert.equal(cardOn(false)({ ...u, state: 'available', error: 'why.' }).step, 'why.', 'another device says what is wrong on the sim PC');
  wait = '';
  assert.notEqual(card({ ...u, state: 'error', error: 'why' }).id, card({ ...u, state: 'error', error: 'why', tried: 2 }).id, 'closed once, the next failure is shown again');
  const updated = { from: '1.0.0', url: 'news' };
  assert.deepEqual(at({ state: 'idle', current: '1.1.0', available: false, updated }).slice(0, 4), ['done', '1.0.0', '1.1.0', 1]);
  assert.equal(card({ ...u, state: 'available', current: '1.1.0', latest: '1.2.0', updated }).to, '1.1.0', 'a newer one meanwhile does not change what was installed');
  assert.equal(card({ ...u, state: 'downloading', current: '1.1.0', latest: '1.2.0', updated }).kind, 'busy', 'the next update');
});

test('An update can be installed on the sim PC only, and not while MSFS runs', () => {
  const why = (u, { local = true, sim = false, unsaved = false } = {}) => taken('shell.js', 'whyNotInstall')({ isLocalPage: local, unsaved: () => unsaved, shell: { status: { sim: { connected: sim } } } })(u);
  const u = { available: true, canInstall: true };
  assert.equal(why(u), '');
  assert.match(why(u, { sim: true }), /^Close MSFS first/);
  assert.match(why(u, { unsaved: true }), /^Save your changes first/);
  assert.match(why(u, { local: false, sim: true }), /sim PC/);
  assert.match(why({ ...u, canInstall: false }), /download the new version/);
  for (const none of [null, { ...u, available: false }]) assert.equal(why(none, { sim: true }), '', 'no update: nothing to say');
});

test('The update card: closed by hand it stays away, and unsaved changes bring it back', () => {
  const src = fs.readFileSync(new URL('../public/shell.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const part = src.slice(src.indexOf('function updateCard('), src.indexOf("$('setBeta').onchange"));
  const els = {}, saved = {};
  const $ = (id) => (els[id] ??= { style: { setProperty() {} }, open: false, showModal() { this.open = true; }, close() { this.open = false; this.onclose(); } });
  let u, dirty = false;
  const start = () => new Function('$', 'localStorage', 'updateInfo', 'unsaved', 'isLocalPage', 'whyNotInstall', 'installUpdate', `${part}; return renderUpdateCard;`)(
    $, { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } }, () => u, () => dirty, true, () => '', () => {});
  let render = start();
  const show = (o) => { u = { current: '1.1.0', latest: '1.2.0', updated: null, error: null, ...o }; render(); return els.upCard.open; };
  const going = { state: 'downloading', progress: 0.3, tried: 1 }, done = { state: 'available', updated: { from: '1.0.0', url: 'x' } };
  assert.ok(show(done));
  els.upCard.close();
  assert.ok(!show(done));
  assert.ok(show(going));
  els.upCard.close();
  assert.ok(!show({ ...going, progress: 0.4 }));
  dirty = true;
  assert.ok(show({ ...going, progress: 0.5 }), 'edited after the card was closed');
  assert.match(els.upStep.textContent, /not saved/);
  els.upCard.close();
  assert.ok(!show({ ...going, progress: 0.6 }));
  assert.ok(show({ state: 'error', error: 'why', tried: 1 }));
  els.upCard.close();
  els.upCard.open = false;
  render = start(); // the window is opened again
  assert.ok(!show({ state: 'error', error: 'why', tried: 1 }));
  assert.ok(!show(done), '"up to date" does not come back either');
  assert.ok(show({ state: 'error', error: 'why', tried: 2 }), 'another failure');
});
