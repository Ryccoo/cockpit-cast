// The CLA check (see workflows/cla.yml). `check`: has everybody in this pull request signed?
// `sign`: a comment on a pull request; saves the signature and starts the failed check again.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SENTENCE = 'I have read the CLA Document and I hereby sign the CLA';
const BRANCH = 'cla-signatures', FILE = 'signatures/cla.json';
// The owner of the repository and bots do not sign.
const exempt = (user, owner) => user.id === owner.id || user.type === 'Bot';

/** What a comment asks for: 'sign', 'recheck' or null. Only the whole comment counts, not a quote of it. */
export function wish(body) {
  const text = String(body ?? '').trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase();
  return text === SENTENCE.toLowerCase() ? 'sign' : text === 'recheck' ? 'recheck' : null;
}

/** Who still has to sign: { users: [login], unknown: [name of a commit author without a GitHub account] }. */
export function missing({ author, commits, owner, signed }) {
  const users = new Map([[author.id, author]]), unknown = new Set();
  for (const c of commits) {
    if (c.author?.id) users.set(c.author.id, c.author);
    else unknown.add(c.commit?.author?.name || 'unknown');
  }
  const ids = new Set(signed.map((s) => s.id));
  return {
    users: [...users.values()].filter((u) => !exempt(u, owner) && !ids.has(u.id)).map((u) => u.login),
    unknown: [...unknown],
  };
}

/** The list with this comment's signature, or null when that person is on it already. */
export function withSignature(list, { comment, repoId, number }) {
  if (list.some((s) => s.id === comment.user.id)) return null;
  return [...list, { name: comment.user.login, id: comment.user.id, comment_id: comment.id, created_at: comment.created_at, repoId, pullRequestNo: number }];
}

async function main(mode) {
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const repo = `/repos/${process.env.GITHUB_REPOSITORY}`;
  const api = async (path, options = {}) => {
    const res = await fetch((process.env.GITHUB_API_URL || 'https://api.github.com') + path, {
      ...options,
      headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`${options.method || 'GET'} ${path}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
  const load = async () => {
    const file = await api(`${repo}/contents/${FILE}?ref=${BRANCH}`);
    return { sha: file.sha, list: JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')).signedContributors };
  };

  if (mode === 'check') {
    const pr = event.pull_request, commits = [];
    for (let page = 1; ; page++) {
      const part = await api(`${repo}/pulls/${pr.number}/commits?per_page=100&page=${page}`);
      commits.push(...part);
      if (part.length < 100) break;
    }
    const left = missing({ author: pr.user, commits, owner: event.repository.owner, signed: (await load()).list });
    if (!left.users.length && !left.unknown.length) return console.log('Everybody in this pull request has signed the CLA.');
    const lines = [];
    if (left.users.length) {
      lines.push(`Not signed yet: ${left.users.join(', ')}.`,
        `Please read ${event.repository.html_url}/blob/main/CLA.md, then post this as a comment on the pull request:`, '', `    ${SENTENCE}`, '',
        'The check then runs again by itself.');
    }
    if (left.unknown.length) {
      lines.push(`Commits by ${left.unknown.join(', ')} belong to no GitHub account: add their email address to the account ` +
        '(GitHub settings, Emails), then post "recheck" as a comment.');
    }
    console.log(lines.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Contributor License Agreement\n\n${lines.join('\n')}\n`);
    console.log(`::error title=CLA not signed::${lines.filter(Boolean).map((l) => l.trim()).join(' ')}`);
    process.exitCode = 1;
    return;
  }

  const { comment, issue, repository } = event, want = wish(comment.body);
  if (!want) return console.log('This comment does not sign the CLA.');
  if (want === 'sign') {
    const { sha, list } = await load();
    const next = withSignature(list, { comment, repoId: repository.id, number: issue.number });
    if (next) {
      await api(`${repo}/contents/${FILE}`, {
        method: 'PUT',
        body: JSON.stringify({
          branch: BRANCH, sha, message: `${comment.user.login} signed the CLA in #${issue.number}`,
          content: Buffer.from(`${JSON.stringify({ signedContributors: next }, null, 2)}\n`).toString('base64'),
        }),
      });
    }
    console.log(next ? `Saved the signature of ${comment.user.login}.` : `${comment.user.login} has signed before.`);
  }
  const pr = await api(`${repo}/pulls/${issue.number}`);
  const { workflow_runs: runs } = await api(`${repo}/actions/workflows/cla.yml/runs?event=pull_request&head_sha=${pr.head.sha}`);
  const run = runs.sort((a, b) => b.run_number - a.run_number)[0];
  if (run?.status !== 'completed' || run.conclusion === 'success') return console.log('No failed check to start again.');
  await api(`${repo}/actions/runs/${run.id}/rerun`, { method: 'POST' });
  console.log('Started the check again.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2]);
