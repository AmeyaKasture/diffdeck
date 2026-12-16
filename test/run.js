'use strict';

// Minimal test runner: node test/run.js

const assert = require('assert');
const { parseDiff } = require('../lib/diff');
const { resolve } = require('../lib/breakdown');
const { sanitize, render } = require('../lib/feedback');

const PATCH = `diff --git a/src/a.js b/src/a.js
index 1111111..2222222 100644
--- a/src/a.js
+++ b/src/a.js
@@ -1,4 +1,5 @@ function top() {
 const x = 1;
-const y = 2;
+const y = 3;
+const z = 4;

 module.exports = x;
@@ -10,2 +11,2 @@
-old
+new
\\ No newline at end of file
diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/new.txt
@@ -0,0 +1 @@
+hello
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/old name.md b/new name.md
similarity index 100%
rename from old name.md
rename to new name.md
diff --git a/img.png b/img.png
Binary files a/img.png and b/img.png differ
`;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('parses files, statuses and paths', () => {
  const files = parseDiff(PATCH);
  assert.deepStrictEqual(files.map((f) => [f.path, f.status]), [
    ['src/a.js', 'modified'], ['new.txt', 'added'], ['gone.txt', 'deleted'], ['new name.md', 'renamed'], ['img.png', 'modified'],
  ]);
  assert.strictEqual(files[3].oldPath, 'old name.md');
  assert.strictEqual(files[4].binary, true);
});

test('tracks line numbers per side and counts', () => {
  const [a] = parseDiff(PATCH);
  assert.strictEqual(a.hunks.length, 2);
  assert.strictEqual(a.hunks[0].context, 'function top() {');
  const lines = a.hunks[0].lines;
  assert.deepStrictEqual(lines[1], { t: 'del', o: 2, s: 'const y = 2;' });
  assert.deepStrictEqual(lines[2], { t: 'add', n: 2, s: 'const y = 3;' });
  assert.deepStrictEqual(lines[4], { t: 'ctx', o: 3, n: 4, s: '' });
  assert.strictEqual(a.additions, 3);
  assert.strictEqual(a.deletions, 2);
  assert.strictEqual(a.hunks[1].lines[1].noEol, true);
});

test('resolves refs by hunk, line range and whole file; reports problems', () => {
  const files = parseDiff(PATCH);
  const base = { title: 't', summary: 's' };
  const ok = resolve({ ...base, cards: [
    { id: 'one', title: 'One', summary: '', kind: 'fix', risk: 'low', refs: [{ file: 'src/a.js', hunks: [0] }] },
    { id: 'two', title: 'Two', summary: '', kind: 'chore', risk: 'low', refs: [{ file: 'src/a.js', lines: [11, 11] }, { file: 'new.txt' }, { file: 'gone.txt' }] },
  ] }, files);
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(ok.cards[1].hunks.map((h) => `${h.file}#${h.hunk}`), ['src/a.js#1', 'new.txt#0', 'gone.txt#0']);
  assert.strictEqual(ok.uncovered.length, 0);

  const bad = resolve({ ...base, cards: [
    { id: 'Bad Id', title: 'x', summary: '', kind: 'nope', risk: 'low', refs: [{ file: 'missing.js' }, { file: 'src/a.js', hunks: [9] }],
      decisions: [{ question: 'q', chosen: { label: 'a', description: '', pros: [], cons: [] }, alternatives: [] }] },
  ] }, files);
  const text = bad.errors.join('\n');
  assert.match(text, /kebab-case/);
  assert.match(text, /kind/);
  assert.match(text, /missing\.js/);
  assert.match(text, /no hunk 9/);
  assert.match(text, /alternatives/);
  assert.ok(bad.uncovered.length > 0);
});

test('validates system and logic flows', () => {
  const files = parseDiff(PATCH);
  const card = (flow) => ({ id: 'one', title: 'One', summary: '', kind: 'fix', risk: 'low', refs: [{ file: 'src/a.js' }],
    decisions: [{ question: 'q', chosen: { label: 'a', description: '', pros: [], cons: [] }, alternatives: [{ label: 'b', description: '', pros: [], cons: [] }] }], flow });
  const good = resolve({ title: 't', summary: 's',
    flow: { nodes: [{ id: 'a', label: 'A', type: 'actor' }, { id: 'b', label: 'B', type: 'component', change: 'added', card: 'one' }], edges: [{ from: 'a', to: 'b', label: 'calls' }] },
    cards: [card({ nodes: [{ id: 's', label: 'start', shape: 'start' }, { id: 'd', label: 'ok?', shape: 'decision', decision: 0, ref: { file: 'src/a.js', lines: [2, 3] } }], edges: [{ from: 's', to: 'd' }] })],
  }, files);
  assert.deepStrictEqual(good.errors, []);
  const bad = resolve({ title: 't', summary: 's',
    flow: { nodes: [{ id: 'a', label: 'A', type: 'robot' }, { id: 'a', label: 'B', type: 'component', card: 'nope' }], edges: [{ from: 'a', to: 'zzz' }] },
    cards: [card({ nodes: [{ id: 's', label: 'S', shape: 'oval' }, { id: 'd', label: 'D', shape: 'step', decision: 4, ref: { file: 'x.js', lines: [1] } }], edges: [] })],
  }, files);
  const text = bad.errors.join('\n');
  for (const re of [/type: one of/, /duplicate "a"/, /no card with id "nope"/, /unknown node "zzz"/, /shape: one of/, /no decision 4/, /"x\.js" is not in the diff/, /\[start, end\]/]) assert.match(text, re);
});

test('renders actionable feedback and approved cards', () => {
  const cards = [
    { id: 'retry', title: 'Retry', hunks: [{ file: 'src/a.js', hunk: 0 }], decisions: [{
      question: 'Which errors?', chosen: { label: 'All', description: 'everything', pros: [], cons: [] },
      alternatives: [{ label: 'Idempotent only', description: 'GET/PUT', pros: ['safe'], cons: ['less coverage'] }],
    }] },
    { id: 'docs', title: 'Docs', hunks: [{ file: 'new.txt', hunk: 0 }], decisions: [] },
  ];
  const fb = sanitize({
    cards: { retry: { status: 'changes' }, docs: { status: 'approved' } },
    decisions: { 'retry::0': { preferred: 0, comment: 'no POST retries' } },
    lines: [{ id: '1', cardId: 'retry', file: 'src/a.js', side: 'new', line: 2, code: 'const y = 3;', comment: 'use a constant' }, { id: '2', comment: '   ' }],
  });
  assert.strictEqual(fb.lines.length, 1, 'blank comments are dropped');
  const { markdown, actionable } = render({ label: 'main...HEAD' }, cards, fb);
  assert.strictEqual(actionable, 2);
  assert.match(markdown, /Switch to: \*\*Idempotent only\*\*/);
  assert.match(markdown, /`src\/a\.js:2`/);
  assert.match(markdown, /## Approved — do not change\n\n- Docs `docs`/);
});

test('github review maps lines to the PR diff and summarises the rest', () => {
  const { buildReview } = require('../lib/github');
  const files = parseDiff(PATCH);
  const cards = [{ id: 'retry', title: 'Retry', hunks: [], decisions: [{
    question: 'Which errors?', chosen: { label: 'All', description: 'everything', pros: [], cons: [] },
    alternatives: [{ label: 'Idempotent only', description: 'GET/PUT', pros: ['safe'], cons: [] }] }] },
    { id: 'docs', title: 'Docs', hunks: [], decisions: [] }];
  const fb = sanitize({
    cards: { retry: { status: 'changes' }, docs: { status: 'approved' } },
    decisions: { 'retry::0': { preferred: 0 } },
    lines: [
      { id: '1', cardId: 'retry', file: 'src/a.js', side: 'new', line: 2, comment: 'inline me' },
      { id: '2', cardId: 'retry', file: 'src/a.js', side: 'old', line: 2, comment: 'old side' },
      { id: '3', cardId: 'retry', file: 'src/a.js', side: 'new', line: 99, comment: 'not in diff' },
    ],
  });
  const r = buildReview(cards, fb, files);
  assert.deepStrictEqual(r.inline.map((c) => [c.path, c.line, c.side]), [['src/a.js', 2, 'RIGHT'], ['src/a.js', 2, 'LEFT']]);
  assert.strictEqual(r.unplaced.length, 1);
  assert.match(r.body, /switch from \*All\* to \*\*Idempotent only\*\*/);
  assert.match(r.body, /`src\/a\.js:99`: not in diff/);
  assert.match(r.body, /### Looks good\n- Docs/);
  assert.strictEqual(r.suggestedEvent, 'REQUEST_CHANGES');
  const ok = buildReview([cards[1]], sanitize({ cards: { docs: { status: 'approved' } } }), files);
  assert.strictEqual(ok.suggestedEvent, 'APPROVE');
});

test('hub gives each repository its own address', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-hub-'));
  process.env.DIFFDECK_HOME = path.join(tmp, 'home');
  delete require.cache[require.resolve('../lib/hub')];
  const hub = require('../lib/hub');
  const mk = (rel) => { const r = path.join(tmp, rel); fs.mkdirSync(path.join(r, '.diffdeck'), { recursive: true }); fs.writeFileSync(path.join(r, '.diffdeck', 'diff.json'), '{}'); return r; };
  const a = mk('one/My Repo'); const b = mk('two/My Repo'); const c = mk('api');
  assert.strictEqual(hub.register(a), 'my-repo');
  assert.strictEqual(hub.register(b), 'my-repo-2', 'same folder name, different repo');
  assert.strictEqual(hub.register(a), 'my-repo', 'stable for the same repo');
  assert.strictEqual(hub.register(c, 'demo'), 'demo');
  assert.deepStrictEqual(Object.keys(hub.repos()).sort(), ['demo', 'my-repo', 'my-repo-2']);
  assert.strictEqual(hub.unregister(b), 'my-repo-2');
  fs.rmSync(path.join(c, '.diffdeck'), { recursive: true });
  assert.deepStrictEqual(Object.keys(hub.repos()), ['my-repo'], 'unprepared repos are dropped');
  fs.rmSync(tmp, { recursive: true, force: true });
  delete process.env.DIFFDECK_HOME;
});

function gitRepo() {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { execFileSync } = require('child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-git-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (root, f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  return { fs, path, tmp, git, write, done: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

const lines = (n, tag) => Array.from({ length: n }, (_, i) => `line ${i + 1}${tag && tag[i + 1] ? ` ${tag[i + 1]}` : ''}`).join('\n') + '\n';

test('prefers origin/main when local main is behind, and says so', () => {
  const { tmp, git, write, path, done } = gitRepo();
  const origin = path.join(tmp, 'origin.git');
  const work = path.join(tmp, 'work');
  git(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
  git(tmp, 'clone', '-q', origin, work);
  write(work, 'a.txt', 'one\n'); git(work, 'add', '.'); git(work, 'commit', '-qm', 'one'); git(work, 'push', '-q', 'origin', 'main');
  git(work, 'checkout', '-qb', 'feature');
  write(work, 'b.txt', 'feature\n'); git(work, 'add', '.'); git(work, 'commit', '-qm', 'feature');
  // Someone else lands two commits on main; this clone only fetches them.
  const other = path.join(tmp, 'other');
  git(tmp, 'clone', '-q', origin, other);
  write(other, 'c.txt', 'c\n'); git(other, 'add', '.'); git(other, 'commit', '-qm', 'c');
  write(other, 'd.txt', 'd\n'); git(other, 'add', '.'); git(other, 'commit', '-qm', 'd'); git(other, 'push', '-q', 'origin', 'main');
  git(work, 'fetch', '-q');
  git(work, 'rebase', '-q', 'origin/main');

  delete require.cache[require.resolve('../lib/source')];
  const source = require('../lib/source');
  assert.strictEqual(source.defaultBranch(work), 'origin/main');
  const { meta, files } = source.collect(work, { branch: 'feature' });
  assert.deepStrictEqual(files.map((f) => f.path), ['b.txt'], 'only the feature change, not main\'s new commits');
  assert.strictEqual(meta.base, 'origin/main');
  assert.match(meta.notes[0], /local main is 2 commit\(s\) behind origin\/main; using origin\/main/);
  assert.strictEqual(meta.baseSha, git(work, 'rev-parse', 'origin/main'));
  const explicit = source.collect(work, { branch: 'feature', base: 'main' });
  assert.match(explicit.meta.notes[0], /behind origin\/main.*--base origin\/main/);
  const md = require('../lib/feedback').render(meta, [], require('../lib/feedback').sanitize({})).markdown;
  assert.match(md, new RegExp(`- Base: \`origin/main\` @ \`${meta.baseSha.slice(0, 7)}\``));
  assert.match(md, new RegExp(`- Head: \`feature\` @ \`${meta.head}\``));
  done();
});

test('a new round keeps unchanged cards and approvals, and marks changed ones stale', () => {
  const { tmp, git, write, fs, path, done } = gitRepo();
  git(tmp, 'init', '-q', '-b', 'main');
  write(tmp, 'a.txt', lines(40)); write(tmp, 'b.txt', lines(10));
  git(tmp, 'add', '.'); git(tmp, 'commit', '-qm', 'base');
  write(tmp, 'a.txt', lines(40, { 5: 'changed', 30: 'also' })); write(tmp, 'b.txt', lines(10, { 2: 'b' }));

  delete require.cache[require.resolve('../lib/source')];
  const { prepare } = require('../lib/source');
  const { load } = require('../lib/breakdown');
  const r1 = prepare(tmp, {});
  assert.strictEqual(r1.meta.round, 1);
  const dir = r1.dir;
  const card = (id, refs, flow) => ({ id, title: id, summary: 's', kind: 'fix', risk: 'low', refs, flow });
  const flow = { nodes: [{ id: 's', label: 'start', shape: 'start' }, { id: 'x', label: 'x', shape: 'step', ref: { file: 'a.txt', lines: [30, 30] } }], edges: [{ from: 's', to: 'x' }] };
  fs.writeFileSync(path.join(dir, 'breakdown.json'), JSON.stringify({ title: 't', summary: 's', cards: [
    card('top', [{ file: 'a.txt', hunks: [0] }]), card('bottom', [{ file: 'a.txt', hunks: [1] }], flow), card('other', [{ file: 'b.txt' }]),
  ] }));
  fs.writeFileSync(path.join(dir, 'feedback.json'), JSON.stringify({ cards: { top: { status: 'approved' }, bottom: { status: 'approved' }, other: { status: 'changes' } }, lines: [] }));

  // Round 2: a.txt grows by two lines at the top-hunk, b.txt's change is reworked.
  write(tmp, 'a.txt', lines(40, { 5: 'changed', 30: 'also' }).replace('line 1\n', 'line 1\nnew 1\nnew 2\n'));
  write(tmp, 'b.txt', lines(10, { 2: 'reworked' }));
  const r2 = prepare(tmp, {});
  assert.strictEqual(r2.meta.round, 2);
  assert.ok(fs.existsSync(path.join(dir, 'rounds', '1', 'breakdown.json')), 'round 1 archived');
  const { kept, stale, removed, approvals } = r2.rounds;
  assert.deepStrictEqual(kept.map((c) => c.id), ['bottom']);
  assert.deepStrictEqual(stale.map((c) => c.id), ['top', 'other'], 'edited hunks follow their cards, which become stale');
  assert.deepStrictEqual(removed.map((c) => c.id), []);
  assert.deepStrictEqual(approvals, ['bottom']);
  const loaded = load(dir);
  assert.deepStrictEqual(loaded.errors, []);
  const bottom = loaded.cards.find((c) => c.id === 'bottom');
  assert.deepStrictEqual(bottom.flow.nodes[1].ref.lines, [32, 32], 'flow step follows its code down two lines');
  assert.strictEqual(bottom.carried, 1);
  assert.match(loaded.warnings.join('\n'), /top\) is stale/);
  assert.match(fs.readFileSync(path.join(dir, 'refresh.md'), 'utf8'), /`top`.*1 of its 1 hunk\(s\) were edited/);
  assert.strictEqual(loaded.uncovered.length, 0, 'every hunk still has a card');

  // Preparing again with no change keeps everything.
  const r3 = prepare(tmp, {});
  assert.strictEqual(r3.unchanged, true);
  assert.strictEqual(r3.meta.round, 2);
  assert.ok(fs.existsSync(path.join(dir, 'breakdown.json')));

  // Reverting b.txt removes the card that only covered it.
  write(tmp, 'b.txt', lines(10));
  const r4 = prepare(tmp, {});
  assert.deepStrictEqual(r4.rounds.removed.map((c) => c.id), ['other']);
  assert.deepStrictEqual(r4.rounds.stale.map((c) => c.id), ['top'], 'still stale until the agent updates it');
  assert.strictEqual(r4.meta.round, 3);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'feedback.json'), 'utf8')).cards.bottom.status, 'approved');
  done();
});

test('validate warns about flow steps that cannot open code', () => {
  const files = parseDiff(PATCH);
  const r = resolve({ title: 't', summary: 's', cards: [{ id: 'one', title: 'One', summary: '', kind: 'fix', risk: 'low', refs: [{ file: 'src/a.js', hunks: [0] }],
    flow: { nodes: [
      { id: 's', label: 'start', shape: 'start' },
      { id: 'u', label: 'unchanged', shape: 'step', ref: { file: 'src/a.js', lines: [7, 8] } },
      { id: 'o', label: 'other hunk', shape: 'step', ref: { file: 'src/a.js', lines: [11, 11] } },
      { id: 'n', label: 'nothing', shape: 'step' },
      { id: 'e', label: 'end', shape: 'end' },
    ], edges: [] } }] }, files);
  const text = r.warnings.join('\n');
  assert.match(text, /"unchanged": src\/a\.js:7-8 is not in the diff/);
  assert.match(text, /"other hunk": src\/a\.js:11-11 is outside this card's hunks/);
  assert.match(text, /"nothing" has no ref/);
  assert.doesNotMatch(text, /"start"|"end"/);
});

test('questions are listed separately with their replies', () => {
  const fb = sanitize({ lines: [
    { id: 'q1', cardId: 'retry', file: 'src/a.js', side: 'new', line: 2, comment: 'why is this needed?', kind: 'question' },
    { id: 'c1', cardId: 'retry', file: 'src/a.js', side: 'new', line: 3, comment: 'rename it' },
  ] });
  const cards = [{ id: 'retry', title: 'Retry', hunks: [{ file: 'src/a.js', hunk: 0 }], decisions: [] }];
  const { sanitizeReplies } = require('../lib/feedback');
  const replies = sanitizeReplies({ q1: 'Because the API retries.', c1: ['Renamed to maxRetries.'], bad: 5 });
  assert.deepStrictEqual(Object.keys(replies), ['q1', 'c1']);
  const { markdown, actionable, questions } = render({ label: 'x' }, cards, fb, replies);
  assert.strictEqual(actionable, 1);
  assert.strictEqual(questions, 1);
  const [changes, qs] = markdown.split('## Questions');
  assert.match(changes, /rename it/);
  assert.doesNotMatch(changes, /why is this needed/);
  assert.match(qs, /why is this needed\?[\s\S]*comment id `q1`|comment id `q1`[\s\S]*why is this needed/);
  assert.match(qs, /Agent replied: Because the API retries\./);
  assert.match(markdown, /replies\.json/);
});

test('init writes commands to the home folder and none to the repository', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { execFileSync } = require('child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diffdeck-init-'));
  const home = path.join(tmp, 'home');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  // A copy left by an older version that wrote into repositories.
  fs.writeFileSync(path.join(repo, '.claude', 'commands', 'diffdeck-breakdown.md'), 'old diffdeck command');
  const run = (...a) => execFileSync(process.execPath, [path.join(__dirname, '..', 'bin', 'diffdeck.js'), ...a], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home } });

  run('init', '--quiet');
  for (const dir of ['.claude/commands', '.cursor/commands', '.config/opencode/command']) {
    assert.ok(fs.existsSync(path.join(home, dir, 'diffdeck-breakdown.md')), dir);
  }
  assert.strictEqual(git('status', '--porcelain'), '');
  assert.ok(!fs.existsSync(path.join(repo, '.claude')));

  run('init', '--repo', 'claude');
  assert.ok(fs.existsSync(path.join(repo, '.claude', 'commands', 'diffdeck-apply.md')));
  assert.strictEqual(git('status', '--porcelain'), '');

  run('init', '--uninstall');
  assert.ok(!fs.existsSync(path.join(home, '.claude')));
  assert.ok(!fs.existsSync(path.join(repo, '.claude')));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('explain: the demo explanation is valid; mistakes are reported', () => {
  const fs = require('fs');
  const path = require('path');
  const { check } = require('../lib/explain');
  const demo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'demo', 'explain.json'), 'utf8'));
  const cards = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'demo', 'breakdown.json'), 'utf8')).cards.map((c) => c.id));
  const ok = check(demo, cards);
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(ok.warnings, []);

  const bad = JSON.parse(JSON.stringify(demo));
  bad.scenarios[0].after[1].to = 'nobody';
  bad.after.flow.edges.push({ from: 'client', to: 'ghost' });
  bad.concepts[0].refs = [{ file: '../etc/passwd', lines: [1, 2] }];
  bad.sections[0].card = 'no-such-card';
  bad.extra = 1;
  const r = check(bad, cards);
  const all = r.errors.join('\n');
  assert.match(all, /scenarios\[0\]\.after\[1\]\.to: unknown participant "nobody"/);
  assert.match(all, /after\.flow\.edges\[6\]\.to: unknown node "ghost"/);
  assert.match(all, /concepts\[0\]\.refs\[0\]\.file: must be a path inside the repository/);
  assert.match(all, /extra: unknown field/);
  assert.match(r.warnings.join('\n'), /sections\[0\]\.card: no card "no-such-card"/);

  assert.match(check({ ...demo, scenarios: [] }, cards).errors.join('\n'), /scenarios: at least one scenario required/);
  const renamed = JSON.parse(JSON.stringify(demo));
  renamed.before.flow.nodes.forEach((n) => { n.id = `old-${n.id}`; });
  renamed.before.flow.edges.forEach((e) => { e.from = `old-${e.from}`; e.to = `old-${e.to}`; });
  assert.match(check(renamed, cards).warnings.join('\n'), /share no node ids/);

  // Walls of text are flagged; the same words as a list are not.
  const words = Array.from({ length: 70 }, (_, i) => `word${i}`).join(' ');
  const wall = check({ ...demo, sections: [{ id: 'a', title: 'A', body: words }] }, cards);
  assert.match(wall.warnings.join('\n'), /sections\[0\]\.body: a paragraph of \d+ characters; break it into bullets/);
  const listed = check({ ...demo, sections: [{ id: 'a', title: 'A', body: `Lead.\n${Array.from({ length: 7 }, () => `- ${words.slice(0, 60)}`).join('\n')}` }] }, cards);
  assert.deepStrictEqual(listed.warnings, []);
});

test('explain: kept across an unchanged prepare, marked stale when the code changes', () => {
  const { tmp, git, write, fs, path, done } = gitRepo();
  git(tmp, 'init', '-q', '-b', 'main');
  write(tmp, 'a.txt', lines(20));
  git(tmp, 'add', '.'); git(tmp, 'commit', '-qm', 'base');
  write(tmp, 'a.txt', lines(20, { 3: 'x' }));
  delete require.cache[require.resolve('../lib/source')];
  const { prepare } = require('../lib/source');
  const r1 = prepare(tmp, {});
  assert.ok(fs.existsSync(path.join(r1.dir, 'EXPLAIN_TASK.md')));
  assert.ok(fs.existsSync(path.join(r1.dir, 'explain.schema.json')));
  const file = path.join(r1.dir, 'explain.json');
  fs.writeFileSync(file, JSON.stringify({ title: 't', tldr: 'x' }));

  prepare(tmp, {});
  assert.ok(!JSON.parse(fs.readFileSync(file, 'utf8')).stale, 'same diff: kept as is');

  write(tmp, 'a.txt', lines(20, { 3: 'y' }));
  const r3 = prepare(tmp, {});
  assert.strictEqual(r3.rounds.explained, true);
  const x = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(x.stale, /Written for round 1/);
  assert.strictEqual(x.title, 't');
  assert.ok(fs.existsSync(path.join(r1.dir, 'rounds', '1', 'explain.json')), 'archived');
  done();
});

test('api/file serves tracked files outside the diff, never untracked ones', async () => {
  const { tmp, git, write, path, done } = gitRepo();
  git(tmp, 'init', '-q', '-b', 'main');
  write(tmp, 'a.txt', lines(5)); write(tmp, 'lib/keep.js', 'const keep = 1;\n');
  git(tmp, 'add', '.'); git(tmp, 'commit', '-qm', 'base');
  write(tmp, 'a.txt', lines(5, { 2: 'x' }));
  write(tmp, '.env', 'SECRET=1\n');
  delete require.cache[require.resolve('../lib/source')];
  const { prepare } = require('../lib/source');
  const { repoApp } = require('../lib/server');
  const { dir } = prepare(tmp, {});
  const handle = repoApp(dir);
  const get = (p, side = 'new') => new Promise((resolve) => {
    const res = { writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, body: JSON.parse(body) }); } };
    handle({ method: 'GET', headers: {} }, res, '/api/file', new URLSearchParams({ path: p, side }));
  });
  const kept = await get('lib/keep.js');
  assert.strictEqual(kept.status, 200, JSON.stringify(kept.body));
  assert.strictEqual(kept.body.text, 'const keep = 1;\n');
  assert.strictEqual((await get('lib/keep.js', 'old')).body.text, 'const keep = 1;\n');
  assert.strictEqual((await get('.env')).status, 404);
  assert.strictEqual((await get('../outside.txt')).status, 404);
  assert.ok(path.isAbsolute(dir));
  done();
});

test('design: the demo design is valid; mistakes are reported', () => {
  const fs = require('fs');
  const path = require('path');
  const { check } = require('../lib/design');
  const demo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'demo', 'design.json'), 'utf8'));
  const ok = check(demo, null);
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(ok.warnings, []);
  const bad = JSON.parse(JSON.stringify(demo));
  bad.workflow.source = 'mine';
  bad.decisions[0].recommended = 'nope';
  bad.decisions[1].options = [bad.decisions[1].options[0]];
  delete bad.decisions[2].options[1].flow;
  bad.decisions[2].options[0].flow.edges.push({ from: 's', to: 'ghost' });
  const r = check(bad, null);
  const all = r.errors.join('\n');
  assert.match(all, /workflow\.source: "user"/);
  assert.match(all, /decisions\[0\]\.recommended: no option with id "nope"/);
  assert.match(all, /decisions\[1\]\.options: at least two options required/);
  assert.match(all, /decisions\[2\]\.options\[0\]\.flow\.edges\[\d+\]\.to: unknown node "ghost"/);
  assert.match(r.warnings.join('\n'), /decisions\[2\]\.options\[1\]\.flow: missing/);
  assert.match(check({ ...demo, decisions: [] }, null).errors.join('\n'), /decisions: at least one decision required/);
});

test('design: a design-only workspace, choices in feedback.md, kept across a later prepare', async () => {
  const { tmp, git, write, fs, path, done } = gitRepo();
  git(tmp, 'init', '-q', '-b', 'main');
  write(tmp, 'a.txt', lines(5));
  git(tmp, 'add', '.'); git(tmp, 'commit', '-qm', 'base');
  delete require.cache[require.resolve('../lib/source')];
  const { prepareDesign, prepare } = require('../lib/source');
  const { repoApp } = require('../lib/server');
  const { dir, meta, fresh } = prepareDesign(tmp);
  assert.ok(fresh);
  assert.strictEqual(meta.source, 'design');
  assert.ok(fs.existsSync(path.join(dir, 'DESIGN_TASK.md')) && fs.existsSync(path.join(dir, 'design.schema.json')));
  assert.strictEqual(git(tmp, 'status', '--porcelain'), '', '.diffdeck stays out of git status');
  const design = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'demo', 'design.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'design.json'), JSON.stringify(design));

  const handle = repoApp(dir);
  const call = (method, sub, body) => new Promise((resolve) => {
    const req = new (require('events'))();
    Object.assign(req, { method, headers: { 'content-type': 'application/json' } });
    const res = { writeHead(status) { this.status = status; }, end(b) { resolve({ status: this.status, body: JSON.parse(b) }); } };
    handle(req, res, sub, new URLSearchParams());
    if (body !== undefined) { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); }
  });
  const state = (await call('GET', '/api/state')).body;
  assert.strictEqual(state.design.title, design.title);
  assert.deepStrictEqual(state.designErrors, []);
  const saved = await call('POST', '/api/feedback', { design: { scope: { preferred: 'per-url', comment: 'partial outages matter more' }, 'bad id!': { preferred: 'x' } } });
  assert.strictEqual(saved.status, 200);
  const md = fs.readFileSync(path.join(dir, 'feedback.md'), 'utf8');
  assert.match(md, /## Design choices: A circuit breaker for fetchJson/);
  assert.match(md, /Build: \*\*One breaker per URL\*\*: \*\*chosen by the reviewer\*\*/);
  assert.match(md, /Build: \*\*A call that fails after retries\*\*: the recommended option \(the reviewer did not change it\)/);
  assert.match(md, /Reviewer note: partial outages matter more/);
  assert.match(md, /skip `diffdeck refresh`/);
  assert.doesNotMatch(md, /## Requested changes/, 'a design-only workspace has no review sections');
  assert.ok(!JSON.parse(fs.readFileSync(path.join(dir, 'feedback.json'), 'utf8')).design['bad id!']);

  // Reviewing a real change later keeps the design and the choices made on it.
  write(tmp, 'a.txt', lines(5, { 2: 'x' }));
  prepare(tmp, {});
  assert.ok(fs.existsSync(path.join(dir, 'design.json')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'feedback.json'), 'utf8')).design.scope.preferred, 'per-url');
  done();
});

test('agent link: threads, queue, long poll, hand-off, cancel', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { agentLink } = require('../lib/agentlink');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-link-'));
  const link = agentLink(dir);

  assert.strictEqual(await link.next(0), null, 'nothing queued');
  // A waiting agent is woken by a new query.
  const waiting = link.next(5000);
  assert.ok(link.connected(), 'an agent that is waiting counts as connected');
  const t = link.ask({ type: 'line', file: 'a.js', side: 'new', line: 3, code: 'x()', evil: 1 }, 'Why x?');
  const item = await waiting;
  assert.strictEqual(item.type, 'query');
  assert.strictEqual(item.thread, t.id);
  assert.strictEqual(item.status, 'delivered');
  assert.deepStrictEqual(Object.keys(t.anchor).sort(), ['cardId', 'code', 'file', 'line', 'side', 'type']);

  link.reply(t.id, '- because');
  link.followUp(t.id, 'And y?');
  const v = link.view();
  assert.strictEqual(v.threads[0].status, 'waiting');
  assert.deepStrictEqual(v.threads[0].messages.map((m) => m.from), ['user', 'agent', 'user']);
  assert.strictEqual((await link.next(0)).thread, t.id, 'the follow-up is queued for the agent');

  // One open hand-off at a time; withdrawn only while queued.
  const h = link.handoff();
  assert.strictEqual(link.handoff().id, h.id);
  assert.strictEqual(link.cancel(h.id).status, 'cancelled');
  const h2 = link.handoff();
  assert.notStrictEqual(h2.id, h.id);
  assert.strictEqual((await link.next(0)).id, h2.id);
  assert.throws(() => link.cancel(h2.id), /already delivered/);
  assert.strictEqual(link.setStatus(h2.id, 'done', 'Renamed it').status, 'done');
  assert.throws(() => link.setStatus(h2.id, 'sleeping'), /state must be/);

  // A request that goes away releases its wait.
  const ctl = new AbortController();
  const p = link.next(10000, ctl.signal);
  ctl.abort();
  assert.strictEqual(await p, null);

  // Answers written to replies.json by an agent without the tools are shown.
  const t2 = link.ask({ type: 'general' }, 'Ready?');
  const merged = link.view({ [t2.id]: [{ text: 'Yes.' }] }).threads.find((x) => x.id === t2.id);
  assert.strictEqual(merged.status, 'answered');
  assert.throws(() => link.ask({ type: 'general' }, '   '), /empty/);
  assert.throws(() => link.reply('nope', 'x'), /no thread/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('diffdeck mcp: protocol, tools, a query answered from the page, cancellation', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { spawn, execFileSync } = require('child_process');
  const BIN = path.join(__dirname, '..', 'bin', 'diffdeck.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-mcp-'));
  const env = { ...process.env, DIFFDECK_HOME: path.join(tmp, 'home'), DIFFDECK_PORT: '4794', DIFFDECK_NO_OPEN: '1' };
  const repo = /created at (\S+)/.exec(execFileSync(process.execPath, [BIN, 'demo'], { env, encoding: 'utf8' }))[1];
  const base = 'http://127.0.0.1:4794/demo/';
  const mcp = spawn(process.execPath, [BIN, 'mcp'], { cwd: repo, env, stdio: ['pipe', 'pipe', 'ignore'] });
  const replies = new Map();
  let buf = '';
  mcp.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (replies.has(m.id)) { replies.get(m.id)(m); replies.delete(m.id); } }
  });
  let id = 0;
  const rpc = (method, params) => new Promise((r) => { const n = ++id; replies.set(n, r); mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  const post = async (p, b) => (await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
  try {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    assert.strictEqual(init.result.serverInfo.name, 'diffdeck');
    assert.ok(init.result.capabilities.tools);
    assert.deepStrictEqual((await rpc('tools/list', {})).result.tools.map((t) => t.name), ['diffdeck_wait', 'diffdeck_reply', 'diffdeck_status']);
    assert.strictEqual((await rpc('nope/method', {})).error.code, -32601);

    const wait = rpc('tools/call', { name: 'diffdeck_wait', arguments: { timeout_seconds: 20 } });
    await new Promise((r) => setTimeout(r, 1500));
    const { thread } = await post('api/threads', { anchor: { type: 'line', cardId: 'retry-loop', file: 'src/client.js', side: 'new', line: 14, code: 'if (res.status >= 500)' }, text: 'Why 500?' });
    const got = (await wait).result.content[0].text;
    assert.match(got, new RegExp(`Thread id: ${thread.id}`));
    assert.match(got, /About: src\/client\.js:14/);
    const r = await rpc('tools/call', { name: 'diffdeck_reply', arguments: { thread_id: thread.id, text: '- often transient' } });
    assert.ok(!r.result.isError);
    const state = await (await fetch(`${base}api/state`)).json();
    assert.strictEqual(state.agent.threads.find((t) => t.id === thread.id).status, 'answered');

    // Cancelling a wait sends no response and leaves new work queued.
    const n = id + 1;
    let answered = false;
    rpc('tools/call', { name: 'diffdeck_wait', arguments: { timeout_seconds: 60 } }).then(() => { answered = true; });
    await new Promise((res) => setTimeout(res, 500));
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: n } })}\n`);
    await new Promise((res) => setTimeout(res, 500));
    const q = (await post('api/threads', { anchor: { type: 'general' }, text: 'Still there?' })).thread;
    await new Promise((res) => setTimeout(res, 500));
    const items = (await (await fetch(`${base}api/state`)).json()).agent.items;
    assert.strictEqual(items.find((i) => i.thread === q.id).status, 'queued');
    assert.ok(!answered);
    assert.ok((await rpc('tools/call', { name: 'diffdeck_reply', arguments: { thread_id: 'nope', text: 'x' } })).result.isError);
  } finally {
    mcp.kill();
    try { execFileSync(process.execPath, [BIN, 'stop', '--all'], { env, stdio: 'ignore' }); } catch { /* stopped */ }
  }
});

test('release notes: one per version, shown once after an upgrade', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { spawnSync } = require('child_process');
  const changes = require('../lib/changes');
  const { version } = require('../package.json');
  assert.strictEqual(changes[0].version, version, 'package.json was bumped without a release note in lib/changes.js');

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-notes-'));
  const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'diffdeck.js'), ...a], { encoding: 'utf8', env: { ...process.env, DIFFDECK_HOME: home } });
  assert.doesNotMatch(run('list').stderr, /What's new/, 'a fresh install says nothing');
  fs.writeFileSync(path.join(home, 'last-version'), '0.0.1\n');
  const first = run('list');
  assert.match(first.stderr, new RegExp(`upgraded to ${version.replace(/\./g, '\\.')}\\. What's new`));
  assert.doesNotMatch(first.stdout, /What's new/, 'notes go to stderr only');
  assert.doesNotMatch(run('list').stderr, /What's new/, 'shown once');
  fs.rmSync(home, { recursive: true, force: true });
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exitCode = failed ? 1 : 0;
})();
