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

test('the library of components: people\'s own groups first, each group as a whole', () => {
  const c = (id, group) => ({ id, name: id, group }), lib = [c('toggle', 'Switches'), c('lamp', 'Lights'), c('pump', 'Cessna'), c('dimmer', 'Cessna'), c('mine', 'Switches'), c('first')];
  const readyMade = { toggle: 'same', lamp: 'same', dimmer: 'changed', gone: 'deleted' }, groups = taken('designer.js', 'groups')({ lib, readyMade });
  const names = (list) => groups(list).map(([g, l]) => `${g}: ${l.map((x) => x.id)}`);
  assert.deepEqual(names(lib), ['My components: first', 'Cessna: pump,dimmer', 'Switches: toggle,mine', 'Lights: lamp'], 'also with a ready-made one that was changed and moved there');
  assert.deepEqual(names([lib[1], lib[4], lib[2]]), ['Cessna: pump', 'Lights: lamp', 'Switches: mine'], 'a search does not move a group');
});
