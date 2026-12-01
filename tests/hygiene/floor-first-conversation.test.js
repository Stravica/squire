'use strict';

// Code hygiene for the safety floor's parts the guided first conversation
// meets: ShellCommand reads a read's 2>/dev/null at its end as the read
// alone and nothing else, and the floor keeps that reading only for the
// opening look at the first conversation's own files; and Floor.only_adds
// tells an Edit that only adds lines to the profile, house style or
// learning log from any other; and OwnerDetails reads the owner's details
// from the learning log as well as the profile; and
// Floor.judge_tool_search marks a tool search by what it can load. Bound
// to no criterion. Runs the floor's own classes from a driver, with a
// Squire home and an owner's folder made in a folder of its own.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const FLOOR = path.join(w.CORE, 'hooks', 'pre-tool-use.py');

function world(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-floor-first-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const owner = path.join(dir, 'owner');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(owner, 'operator'), { recursive: true });
  fs.mkdirSync(path.join(owner, 'reference'));
  fs.writeFileSync(path.join(home, 'squire.json'), JSON.stringify({ ownerFolder: owner }));
  fs.writeFileSync(path.join(owner, 'operator', 'profile.md'), '# About\n\n- Bakes.\n- Short answers.\n');
  fs.writeFileSync(path.join(owner, 'operator', 'learning-log.md'), '- 2026-11-01: likes lists.\n');
  fs.writeFileSync(path.join(owner, 'reference', 'house-style.md'), 'Plain words.\n');
  fs.writeFileSync(path.join(owner, 'notes.md'), 'A note.\n');
  return { dir, home, owner };
}

function python(t, x, lines) {
  const driver = path.join(x.dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, json, sys',
    `spec = importlib.util.spec_from_file_location('floor', ${JSON.stringify(FLOOR)})`,
    'm = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(m)',
    ...lines,
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout: 60000, cwd: x.owner,
    env: { PATH: '/usr/bin:/bin', HOME: x.dir, SQUIRE_HOME: x.home } });
  assert.equal(r.status, 0, `the driver must run; stderr: ${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test("a read's 2>/dev/null at its end is read as the read alone; anywhere else it is a redirection and the command is not plain", { timeout: 60000 }, (t) => {
  const x = world(t);
  const commands = ['cat operator/profile.md 2>/dev/null', 'ls -la operator 2>/dev/null', 'cat a 2>/dev/null; rm a',
    'cat a 2>/dev/null | sh', 'cat a >b 2>/dev/null', 'cat a 2>/dev/null >b', 'rm a 2>/dev/null', 'cat a 2>/dev/null 2>/dev/null'];
  const got = python(t, x, [`print(json.dumps([[m.ShellCommand(c).plain, [[str(w) for w in s] for s in m.ShellCommand(c).segments]] for c in ${JSON.stringify(commands)}]))`]);
  assert.deepEqual(got[0], [true, [['cat', 'operator/profile.md']]]);
  assert.deepEqual(got[1], [true, [['ls', '-la', 'operator']]]);
  for (const [i, c] of commands.entries()) {
    if (i >= 2) assert.equal(got[i][0], false, `${c} is not plain`);
  }
});

test("the floor keeps a read's 2>/dev/null as the read alone only for the first conversation's opening look at its own files; any other read with it is judged as written", { timeout: 60000 }, (t) => {
  const x = world(t);
  const commands = ['cat operator/profile.md 2>/dev/null', 'ls -la operator 2>/dev/null', 'cat reference/house-style.md 2>/dev/null',
    'cat notes.md 2>/dev/null', 'cat operator/other.md 2>/dev/null', 'ls 2>/dev/null', 'cat operator/profile.md notes.md 2>/dev/null'];
  const got = python(t, x, [
    'f = m.Floor(m.Config(), __import__("os").getcwd())',
    `print(json.dumps([f.judge_bash(c)[0] for c in ${JSON.stringify(commands)}]))`,
  ]);
  assert.deepEqual(got, ['free', 'free', 'free', 'ask', 'ask', 'ask', 'ask']);
});

test('an Edit only adds when its old text ends a line once and its new text is that old text whole then new lines, in one of the three files by its own name with no link', { timeout: 60000 }, (t) => {
  const x = world(t);
  const p = (rel) => path.join(x.owner, rel);
  const cases = [
    [p('operator/profile.md'), '- Short answers.', '- Short answers.\nName: Ada'],
    [p('operator/learning-log.md'), '- 2026-11-01: likes lists.', '- 2026-11-01: likes lists.\n- 2026-11-30: tea.'],
    [p('reference/house-style.md'), 'Plain words.', 'Plain words.\nBritish spelling.'],
    [p('operator/profile.md'), '- Short', '- Short\nName: Ada'],
    [p('operator/profile.md'), '- Short answers.', '- Long answers.\nName: Ada'],
    [p('operator/profile.md'), '- Short answers.', '- Short answers.\n'],
    [p('notes.md'), 'A note.', 'A note.\nAnother.'],
    [p('operator/profile.md'), '-', '-\nName: Ada'],
  ];
  const got = python(t, x, [
    'f = m.Floor(m.Config(), __import__("os").getcwd())',
    `cases = ${JSON.stringify(cases)}`,
    'print(json.dumps([f.only_adds(f.path(c[0]), {"file_path": c[0], "old_string": c[1], "new_string": c[2]}) for c in cases]))',
  ]);
  assert.deepEqual(got, [true, true, true, false, false, false, false, false]);
  const linked = path.join(x.owner, 'operator', 'learning-log.md');
  fs.rmSync(linked);
  fs.linkSync(p('notes.md'), linked);
  const hard = python(t, x, [
    'f = m.Floor(m.Config(), __import__("os").getcwd())',
    `print(json.dumps(f.only_adds(f.path(${JSON.stringify(linked)}), {"old_string": "A note.", "new_string": "A note.\\nMore."})))`,
  ]);
  assert.equal(hard, false, 'a hard link is never only an addition');
});

test("the owner's details are read from the learning log too: its labelled lines and a name it gives in words; a learning log that cannot be read leaves the floor unable to check", { timeout: 60000 }, (t) => {
  const x = world(t);
  const log = path.join(x.owner, 'operator', 'learning-log.md');
  fs.writeFileSync(log, '- 2026-11-30: The owner is Ada Example; she likes lists.\nPhone: 07700 900123\n- 2026-12-01: tea, not coffee.\n');
  const found = (text) => python(t, x, [
    `d = m.OwnerDetails.read(${JSON.stringify(x.owner)})`,
    `print(json.dumps(None if d is None else d.found({"text": ${JSON.stringify(text)}})))`,
  ]);
  assert.deepEqual(found('Full name: Ada Example'), ['name']);
  assert.deepEqual(found('call 07700 900123'), ['phone number']);
  assert.deepEqual(found('tea, not coffee'), []);
  fs.chmodSync(log, 0o000);
  const unreadable = found('anything');
  fs.chmodSync(log, 0o644);
  assert.equal(unreadable, null);
});

test("a tool search naming only Claude Code's own tools marks nothing; by keywords or naming any other tool it marks untrusted input", { timeout: 60000 }, (t) => {
  const x = world(t);
  const queries = ['select:WebSearch', 'select:Read,Edit', 'web search', 'select:mcp__post__read', 'select:WebSearch,mcp__post__read', 'select:', 'select:WebSearch ', null];
  const got = python(t, x, [
    'f = m.Floor(m.Config(), __import__("os").getcwd())',
    `print(json.dumps([f.judge_tool_search({"query": q}) for q in json.loads(${JSON.stringify(JSON.stringify(queries))})]))`,
  ]);
  assert.deepEqual(got.map((v) => v[0]), queries.map(() => 'free'));
  assert.deepEqual(got.map((v) => v[2].length), [0, 0, 1, 1, 1, 1, 1, 1]);
  assert.ok(got.slice(2).every((v) => v[2][0][0] === 'untrusted' && v[2][0][1].startsWith('ToolSearch')));
});
