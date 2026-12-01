'use strict';

// Code hygiene for the owner's answers in plain words and the withdrawal of
// a request: the prompt hook's OwnerAnswer reads each line, chooses what
// counts and words its note; the ledger withdraws a request, lists lapsed
// ones untold and records the telling; the approvals command says whether a
// request is withdrawn. Bound to no criterion. Each case runs core's own
// classes from a driver in a folder of its own, with a Squire home and an
// owner's folder made there.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const HOOK = path.join(w.CORE, 'hooks', 'user-prompt-submit.py');
const LIB = path.join(w.CORE, 'lib');
const APPROVALS = path.join(w.CORE, 'tools', 'approvals.py');

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-answers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function python(t, lines, dir = folder(t)) {
  const driver = path.join(dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, json, os, sys, time',
    `sys.path.insert(0, ${JSON.stringify(LIB)})`,
    `spec = importlib.util.spec_from_file_location('prompt_hook', ${JSON.stringify(HOOK)})`,
    'm = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(m)',
    'import squire',
    ...lines,
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout: 60000, env: { PATH: '/usr/bin:/bin', HOME: dir } });
  assert.equal(r.status, 0, `the driver must run; stderr: ${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('a line is read for sure as one answer only in its plain shapes, and every other line with an answer word or a request in it is unclear', { timeout: 60000 }, (t) => {
  const lines = ['Yes please', 'yes, go ahead', 'ok, allow it', 'Yes, R2, please.', 'yes R2', 'no r-3!', 'Nope r4',
    'yes?', 'yes, but not that one', "yes if it's under ten pounds", 'Before I say yes, what exactly will it send?',
    'yes r-1 r-2', 'no please', 'How is the cake order going?', 'Thanks for that'];
  const got = python(t, [`print(json.dumps([m.OwnerAnswer.line(x) for x in ${JSON.stringify(lines)}]))`]);
  assert.deepEqual(got, [['yes', null], ['yes', null], ['yes', null], ['yes', 'r-2'], ['yes', 'r-2'], ['no', 'r-3'],
    ['no', 'r-4'], 'unclear', 'unclear', 'unclear', 'unclear', 'unclear', 'unclear', null, null]);
});

test('a message counts only when every line is one answer; a bare answer counts alone with one request open and nothing withdrawn or lapsed', { timeout: 60000 }, (t) => {
  const got = python(t, [
    'A = m.OwnerAnswer',
    'class L:',
    '    def __init__(self, since): self.since = since',
    '    def withdrawn_since(self, session, at): return self.since',
    'one, two = [{"id": "r-1", "at": 1}], [{"id": "r-1", "at": 1}, {"id": "r-2", "at": 2}]',
    'out = {',
    '  "bare": A.choose(A.read("Yes please"), one, [], L(False), "s"),',
    '  "bareTwo": A.choose(A.read("yes"), two, [], L(False), "s"),',
    '  "bareWithdrawn": A.choose(A.read("yes"), one, [], L(True), "s"),',
    '  "bareLapsed": A.choose(A.read("yes"), one, ["r-9"], L(False), "s"),',
    '  "bareNone": A.choose(A.read("yes"), [], [], L(False), "s"),',
    '  "lines": A.choose(A.read("yes r-1\\nno R2"), two, [], L(False), "s"),',
    '  "notOpen": A.choose(A.read("yes r-99"), one, [], L(False), "s"),',
    '  "both": A.choose(A.read("yes r-1\\nno r-1"), one, [], L(False), "s"),',
    '  "bareAmong": A.choose(A.read("yes\\nno r-2"), two, [], L(False), "s"),',
    '  "longer": A.choose(A.read("yes r-1\\nbut only if it is cheap"), one, [], L(False), "s"),',
    '  "ordinary": A.choose(A.read("How is it going?"), one, [], L(False), "s"),',
    '  "ordinaryNone": A.choose(A.read("How is it going?"), [], [], L(False), "s"),',
    '}',
    'print(json.dumps(out))',
  ]);
  assert.deepEqual(got.bare, [[['yes', 'r-1']], []]);
  assert.deepEqual(got.bareTwo[0], []);
  assert.match(got.bareTwo[1][0], /more than one/);
  assert.deepEqual(got.bareWithdrawn[0], []);
  assert.deepEqual(got.bareLapsed[0], []);
  assert.deepEqual(got.bareNone, [[], []]);
  assert.deepEqual(got.lines, [[['yes', 'r-1'], ['no', 'r-2']], []]);
  assert.deepEqual(got.notOpen[0], []);
  assert.match(got.notOpen[1][0], /r-99 is not an open request/);
  assert.deepEqual(got.both[0], []);
  assert.deepEqual(got.bareAmong[0], []);
  assert.deepEqual(got.longer[0], []);
  assert.deepEqual(got.ordinary[0], []);
  assert.match(got.ordinary[1][0], /could not tell for sure/);
  assert.deepEqual(got.ordinaryNone, [[], []]);
});

test('the note says the reply did not count and why, and asks again for each request still open, with no code to copy', { timeout: 60000 }, (t) => {
  const got = python(t, [
    'A = m.OwnerAnswer',
    'print(json.dumps({"open": A.note([], [A.UNCLEAR], ["r-1", "r-2"]), "part": A.note(["r-1"], [A.NOT_OPEN.format(id="r-9")], []),',
    '                  "lapsed": A.LAPSED.format(id="r-4")}))',
  ]);
  assert.match(got.open, /did not count as an answer, because Squire could not tell/);
  assert.match(got.open, /To allow r-1, reply yes r-1 on a line of its own; to refuse it, reply no r-1\./);
  assert.match(got.open, /To allow r-2, reply yes r-2/);
  assert.match(got.part, /answer to r-1 counted, but the rest of the reply did not count/);
  assert.match(got.part, /No request is waiting/);
  assert.match(got.lapsed, /r-4 lapsed/);
  assert.match(got.lapsed, /again/);
  for (const text of Object.values(got)) assert.doesNotMatch(text, /`/);
});

test('the ledger withdraws only a request open in the job, lists a lapsed one untold until it is told, and the approvals command says whether a request is withdrawn', { timeout: 60000 }, (t) => {
  const dir = folder(t);
  const home = path.join(dir, 'home');
  const owner = path.join(dir, 'owner');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(owner, 'state'), { recursive: true });
  fs.writeFileSync(path.join(home, 'squire.json'), JSON.stringify({ ownerFolder: owner, approvalTimeoutSeconds: 60 }));
  const ledger = path.join(owner, 'state', 'approvals.jsonl');
  const got = python(t, [
    `path = ${JSON.stringify(ledger)}`,
    'now = time.time()',
    'with squire.Ledger(path) as l:',
    '    a = l.request("job-1", "a", now - 120)',
    '    b = l.request("job-1", "b", now)',
    '    c = l.request("job-2", "c", now)',
    '    other = l.withdraw("job-1", c["id"], now)',
    '    mine = l.withdraw("job-1", b["id"], now)',
    '    again = l.withdraw("job-1", b["id"], now)',
    '    opened = [r["id"] for r in l.open_requests("job-1", now, 60)]',
    '    untold = [r["id"] for r in l.lapsed_untold("job-1", now, 60)]',
    '    l.lapse_told("job-1", a["id"], now)',
    '    told = [r["id"] for r in l.lapsed_untold("job-1", now, 60)]',
    '    since = (l.withdrawn_since("job-1", now - 1), l.withdrawn_since("job-1", now + 1), l.withdrawn_since("job-2", 0))',
    'print(json.dumps({"other": other, "mine": mine, "again": again, "opened": opened, "untold": untold, "told": told, "since": since, "b": b["id"], "c": c["id"], "a": a["id"]}))',
  ], dir);
  assert.deepEqual(got, { other: false, mine: true, again: false, opened: [], untold: [got.a], told: [], since: [true, false, false], b: got.b, c: got.c, a: got.a });
  const env = { PATH: '/usr/bin:/bin', HOME: dir, SQUIRE_HOME: home };
  const run = (...args) => spawnSync(w.PYTHON, ['-B', APPROVALS, ...args], { encoding: 'utf8', timeout: 30000, env });
  const withdrawn = run('withdraw', got.b);
  assert.equal(withdrawn.status, 0, `a withdrawn request is said withdrawn; got ${withdrawn.status} ${withdrawn.stderr}`);
  assert.match(withdrawn.stdout, new RegExp(`Request ${got.b} is withdrawn`));
  assert.equal(run('withdraw', got.c).status, 1, 'a request not withdrawn is said not withdrawn');
  assert.equal(run('withdraw').status, 2, 'no request: the usage');
  assert.equal(run('answer', got.b).status, 2, 'another verb: the usage');
  assert.equal(run('withdraw', 'r-x').status, 2, 'a request of another shape: the usage');
});
