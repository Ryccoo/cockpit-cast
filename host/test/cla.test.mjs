// The CLA check of the pull requests (.github/cla.mjs), against a stand-in for GitHub's API.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SENTENCE, missing, wish, withSignature } from '../../.github/cla.mjs';

const owner = { id: 1, login: 'owner', type: 'User' }, ann = { id: 2, login: 'ann', type: 'User' }, bob = { id: 3, login: 'bob', type: 'User' };
const script = fileURLToPath(new URL('../../.github/cla.mjs', import.meta.url));

test('only a comment that is the sentence signs', () => {
  assert.equal(wish(SENTENCE), 'sign');
  assert.equal(wish(`  ${SENTENCE}.\r\n`), 'sign');
  assert.equal(wish('Recheck'), 'recheck');
  assert.equal(wish(`> ${SENTENCE}\n\nWhat does this mean?`), null);
  assert.equal(wish(`I do not say "${SENTENCE}"`), null);
  assert.equal(wish(null), null);
});

test('who still has to sign', () => {
  const ask = (author, authors, signed = []) => missing({ author, commits: authors.map((a) => ({ author: a, commit: { author: { name: 'Someone' } } })), owner, signed });
  assert.deepEqual(ask(owner, [owner]), { users: [], unknown: [] });
  assert.deepEqual(ask(ann, [ann, ann]), { users: ['ann'], unknown: [] });
  assert.deepEqual(ask(ann, [ann, bob], [{ id: 2 }]), { users: ['bob'], unknown: [] });
  assert.deepEqual(ask(owner, [ann]), { users: ['ann'], unknown: [] });
  assert.deepEqual(ask({ id: 9, login: 'dependabot[bot]', type: 'Bot' }, []), { users: [], unknown: [] });
  assert.deepEqual(ask(ann, [null], [{ id: 2 }]), { users: [], unknown: ['Someone'] });
  // By number, not by name: a name can be given up and taken by another person.
  assert.deepEqual(ask(ann, [ann], [{ id: 77, name: 'ann' }]).users, ['ann']);
});

test('nobody is on the list twice', () => {
  const comment = { id: 5, user: ann, created_at: 'then' };
  const list = withSignature([], { comment, repoId: 8, number: 4 });
  assert.deepEqual(list, [{ name: 'ann', id: 2, comment_id: 5, created_at: 'then', repoId: 8, pullRequestNo: 4 }]);
  assert.equal(withSignature(list, { comment, repoId: 8, number: 6 }), null);
});

test('not signed: the check fails; the comment signs and starts it again; then it passes', async () => {
  let list = [], run = { id: 70, run_number: 1, status: 'completed', conclusion: 'failure' };
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const url = req.url.split('?')[0].replace('/repos/o/r', '');
    calls.push(`${req.method} ${url}`);
    const send = (o) => res.end(o === undefined ? '' : JSON.stringify(o));
    if (url === '/contents/signatures/cla.json' && req.method === 'GET') return send({ sha: 's', content: Buffer.from(JSON.stringify({ signedContributors: list })).toString('base64') });
    if (url === '/contents/signatures/cla.json') { const p = JSON.parse(body); assert.equal(p.branch, 'cla-signatures'); assert.equal(p.sha, 's'); list = JSON.parse(Buffer.from(p.content, 'base64')).signedContributors; return send({}); }
    if (url === '/pulls/4/commits') return send([{ author: ann, commit: { author: { name: 'Ann' } } }]);
    if (url === '/pulls/4') return send({ head: { sha: 'abc' } });
    if (url === '/actions/workflows/cla.yml/runs') return send({ workflow_runs: [run] });
    if (url === '/actions/runs/70/rerun') return send();
    res.statusCode = 404; send({});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpitcast-cla-'));
  const start = async (mode, event) => {
    const file = path.join(dir, 'event.json'); fs.writeFileSync(file, JSON.stringify(event));
    const child = spawn(process.execPath, [script, mode], { env: { ...process.env, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: 'o/r', GITHUB_EVENT_PATH: file, GITHUB_TOKEN: 't', GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md') } });
    let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d));
    return { code: await new Promise((r) => child.on('close', r)), out };
  };
  try {
    const repository = { id: 8, owner, html_url: 'https://example.test/o/r' };
    const pr = { pull_request: { number: 4, user: ann }, repository };
    const comment = (body) => ({ comment: { id: 5, body, user: ann, created_at: 'then' }, issue: { number: 4 }, repository });
    const first = await start('check', pr);
    assert.equal(first.code, 1, first.out); assert.match(first.out, /Not signed yet: ann/); assert.ok(first.out.includes(SENTENCE));
    assert.ok(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8').includes(SENTENCE));

    calls.length = 0;
    assert.equal((await start('sign', comment('Nice project'))).code, 0);
    assert.deepEqual(calls, []);

    const signed = await start('sign', comment(SENTENCE));
    assert.equal(signed.code, 0, signed.out); assert.equal(list[0].id, 2); assert.ok(calls.includes('POST /actions/runs/70/rerun'));
    assert.equal((await start('check', pr)).code, 0);

    // Signed before, and the check is good: nothing is written or started.
    calls.length = 0; run = { ...run, conclusion: 'success' };
    assert.equal((await start('sign', comment(SENTENCE))).code, 0);
    assert.ok(calls.every((c) => c.startsWith('GET ')), calls.join());
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
