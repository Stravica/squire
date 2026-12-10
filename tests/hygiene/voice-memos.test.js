'use strict';

// Code hygiene for Squire's Voice Memos helper (core/lib/voice-memos.swift)
// and its build and status in Squire (core/lib/speech.py VoiceMemos, and the
// health check's line in core/tools/health.py): the helper built from its
// source in a scratch Squire home and its build skipped while the source is
// unchanged; the copy step against scratch folders, a pass stopped part way and
// a state folder that cannot keep its record among them; the status words; and the
// one seam that starts the copy step, called by nothing yet. Bound to no
// criterion. Scratch folders only: the folder window never opens (the helper's
// pick is never run here), Apple's own Voice Memos folder is never read, and a
// plain bookmark to a scratch folder, made by tools/plain-bookmark.swift,
// stands in for the access the window gives. The recordings are bytes the
// cases write themselves. Where this Mac's own tools cannot build the helper,
// the build case says why and the copy cases are skipped, saying so.
//
// The Mac resolves the helper's bookmark only with the security scope the
// window gives, and refuses a plain one (the helper then says the access is
// gone, exit 4, which a case here holds). So the cases of a pass that reads
// the folder run the helper's own source built by this file with that one
// option taken out of the bookmark's resolution and nothing else changed
// (resolvedVariant); the built, signed helper itself runs every other case.

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const LIB = path.join(w.CORE, 'lib');
const TOOLS = path.join(w.CORE, 'tools');
const SOURCE = path.join(LIB, 'voice-memos.swift');
const FIXTURE = path.join(__dirname, '..', 'fixtures', 'tools', 'plain-bookmark.swift');
const APP = 'Squire Voice Memos.app';
const IDENTIFIER = 'com.stravica.squire.voice-memos';
const DAY = 86400;

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const nowSeconds = () => Date.now() / 1000;

let scratch = null;
function scratchDir() {
  if (!scratch) scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-voice-memos-')));
  return scratch;
}
after(() => {
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
});

function caseDir(name) {
  const dir = path.join(scratchDir(), name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Runs core's own code from a driver, with a scratch home: the last line it
// prints is JSON.
let drivers = 0;
function py(home, lines, timeout = 30000) {
  const tmp = caseDir('tmp');
  const driver = path.join(caseDir('drivers'), `driver-${(drivers += 1)}.py`);
  fs.writeFileSync(driver, [
    'import importlib.util, json, os, sys, time',
    `sys.path.insert(0, ${JSON.stringify(LIB)})`,
    `sys.path.insert(0, ${JSON.stringify(TOOLS)})`,
    `home = ${JSON.stringify(home)}`,
    ...lines,
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout, env: { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: tmp } });
  assert.equal(r.status, 0, `the driver must run; ${w.describe(r)}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

// The helper, built once by Squire's own build into a scratch Squire home.
let built = null;
function helper() {
  if (built) return built;
  const home = caseDir('home');
  const got = py(home, [
    'from speech import SpeechHelper, VoiceMemos as V',
    'why = SpeechHelper.why_not()[2]',
    'started = time.time()',
    'app, reason = V.find(home)',
    'print(json.dumps({"why": why, "app": app, "reason": reason, "seconds": round(time.time() - started, 1), "exe": V.executable(home), "state": V.folder(home)}))',
  ], 900000);
  built = { home, ...got };
  return built;
}

// The plain-bookmark fixture tool, built once with Apple's command line tools.
let bookmarkTool = null;
function plainBookmarkTool() {
  if (bookmarkTool) return bookmarkTool;
  const dir = caseDir('plain-bookmark');
  const out = path.join(dir, 'plain-bookmark');
  const r = spawnSync('/usr/bin/xcrun', ['swiftc', '-O', '-swift-version', '5', '-suppress-warnings', '-module-cache-path', path.join(dir, 'cache'),
    FIXTURE, '-o', out], { encoding: 'utf8', timeout: 300000, env: { ...process.env, TMPDIR: dir } });
  assert.equal(r.status, 0, `the plain-bookmark fixture tool must build where the helper builds; ${w.describe(r)}`);
  bookmarkTool = out;
  return out;
}

// The helper's own source, built by this file into the scratch folder with the
// security scope taken out of the bookmark's resolution, so a plain bookmark
// resolves as the window's does for the app; nothing else is changed, and the
// one place changed must be there exactly once.
const SCOPED = 'options: [.withSecurityScope, .withoutUI]';
let variant = null;
function resolvedVariant(b) {
  if (variant) return variant;
  const dir = caseDir('variant');
  const text = fs.readFileSync(SOURCE, 'utf8');
  assert.equal(text.split(SCOPED).length - 1, 1, `the helper resolves its bookmark in one place, with ${SCOPED}`);
  const source = path.join(dir, 'voice-memos.swift');
  fs.writeFileSync(source, text.replace(SCOPED, 'options: [.withoutUI]'));
  const exe = path.join(dir, 'squire-voice-memos');
  const r = spawnSync('/usr/bin/xcrun', ['swiftc', '-O', '-parse-as-library', '-module-cache-path', path.join(dir, 'cache'), source, '-o', exe],
    { encoding: 'utf8', timeout: 600000, env: { ...process.env, TMPDIR: dir } });
  assert.equal(r.status, 0, `the helper's source must build here as the helper does; ${w.describe(r)}`);
  variant = { home: b.home, exe };
  return variant;
}

// What the folder window leaves when the owner picks a folder: the access (here
// a plain bookmark) and picked.json, its look-back a day before the pick.
function pickedAs(state, folder) {
  fs.mkdirSync(state, { recursive: true });
  const r = spawnSync(plainBookmarkTool(), [folder, path.join(state, 'bookmark')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, `the fixture must keep a bookmark; ${w.describe(r)}`);
  fs.writeFileSync(path.join(state, 'picked.json'), `${JSON.stringify({ folder, at: new Date().toISOString(), since: nowSeconds() - DAY })}\n`);
}

function recording(file, words, ageSeconds) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, words);
  changedAt(file, nowSeconds() - ageSeconds);
  return file;
}

function changedAt(file, seconds) {
  fs.utimesSync(file, seconds, seconds);
}

// Every entry under a folder, with what could change: kind, size, time, mode,
// content or link target.
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      const rel = path.relative(dir, p);
      if (st.isSymbolicLink()) out[rel] = `link ${fs.readlinkSync(p)} ${st.mtimeMs} ${st.mode}`;
      else if (st.isDirectory()) {
        out[rel] = `folder ${st.mode}`;
        walk(p);
      } else out[rel] = `file ${st.size} ${st.mtimeMs} ${st.mode} ${sha256(fs.readFileSync(p))}`;
    }
  };
  walk(dir);
  return out;
}

// One run of the helper, as a background job runs it: the executable itself.
function run(b, args) {
  const r = spawnSync(b.exe, args, { encoding: 'utf8', timeout: 60000, env: { PATH: '/usr/bin:/bin', HOME: b.home } });
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error.message || r.error) : '' };
}

function statusOf(state) {
  return JSON.parse(fs.readFileSync(path.join(state, 'status.json'), 'utf8'));
}

function needHelper(t) {
  const b = helper();
  if (!b.app) t.skip(`this Mac cannot build the helper: ${b.reason}`);
  return b.app ? b : null;
}

test("Squire's Voice Memos helper is built from its source in a scratch Squire home as an app of its own, signed with its one identity, the source's digest kept beside it; the build is skipped while the source is unchanged and made again when the digest kept is not the source's", { timeout: 1800000 }, (t) => {
  const b = helper();
  if (b.why) {
    t.diagnostic(`this Mac cannot build the helper: ${b.why}`);
    assert.equal(b.app, null, 'where this Mac cannot build the helper, nothing is built');
    assert.equal(b.reason, b.why, 'and the build gives why, in plain words');
    assert.ok(!fs.existsSync(path.join(b.state, APP)), 'no app is left in the Squire home');
    return;
  }
  t.diagnostic(`built in ${b.seconds} s`);
  assert.equal(b.reason, null, `the helper must build on this Mac; got ${b.reason}`);
  assert.equal(b.app, path.join(b.home, 'state', 'voice-memos', APP), 'the app is built into the Squire home\'s state');
  assert.equal(b.exe, path.join(b.app, 'Contents', 'MacOS', 'squire-voice-memos'));
  assert.ok((fs.statSync(b.exe).mode & 0o111) !== 0, 'its executable can be run');
  const digestFile = path.join(b.state, 'source.sha256');
  assert.equal(fs.readFileSync(digestFile, 'utf8').trim(), sha256(fs.readFileSync(SOURCE)), 'the source\'s digest is kept beside the app');
  const info = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(b.app, 'Contents', 'Info.plist')], { encoding: 'utf8' });
  assert.equal(info.status, 0, w.describe(info));
  const plist = JSON.parse(info.stdout);
  assert.equal(plist.CFBundleIdentifier, IDENTIFIER);
  assert.equal(plist.CFBundleExecutable, 'squire-voice-memos');
  assert.equal(plist.LSUIElement, true, 'the app shows no Dock icon of its own');
  const sign = spawnSync('/usr/bin/codesign', ['-d', '-r-', '--verbose=2', b.app], { encoding: 'utf8' });
  const signed = `${sign.stdout}\n${sign.stderr}`;
  assert.equal(sign.status, 0, w.describe(sign));
  assert.match(signed, new RegExp(`Identifier=${IDENTIFIER.replaceAll('.', '\\.')}\\b`), 'the app is signed under its bundle identifier');
  assert.ok(signed.includes(`designated => identifier "${IDENTIFIER}"`), `its designated requirement is the identifier alone, so the access lasts across builds; got ${signed}`);

  const before = fs.statSync(b.exe);
  const again = py(b.home, ['from speech import VoiceMemos as V', 'ready = V.ready(home)', 'app, why = V.find(home)', 'print(json.dumps({"ready": ready, "app": app, "why": why}))']);
  assert.deepEqual(again, { ready: b.app, app: b.app, why: null }, 'with the source unchanged the built app is found ready');
  const kept = fs.statSync(b.exe);
  assert.deepEqual([kept.ino, kept.mtimeMs], [before.ino, before.mtimeMs], 'and its build is skipped: the executable is the same file, untouched');

  fs.writeFileSync(digestFile, `${'0'.repeat(64)}\n`);
  const rebuilt = py(b.home, ['from speech import VoiceMemos as V', 'ready = V.ready(home)', 'app, why = V.find(home)', 'print(json.dumps({"ready": ready, "app": app, "why": why}))'], 900000);
  assert.deepEqual(rebuilt, { ready: null, app: b.app, why: null }, 'with a digest kept that is not the source\'s the app is not ready and is built again');
  assert.notEqual(fs.statSync(b.exe).ino, before.ino, 'the app is a new build');
  assert.equal(fs.readFileSync(digestFile, 'utf8').trim(), sha256(fs.readFileSync(SOURCE)), 'the source\'s digest is kept again');
  assert.deepEqual(fs.readdirSync(b.state).filter((n) => n.startsWith('.build-')), [], 'no build folder is left behind');
});

test('the copy step copies each new recording in the picked folder into Voice notes once, under its own name or the next free one and never over a file already there; it leaves a recording still being written for the next pass, one changed before the look-back, a link, a hidden file, a folder\'s recordings and a file that is not audio; it never changes, moves or removes a recording; and status.json says on at each pass', { timeout: 1800000 }, (t) => {
  const b = needHelper(t);
  if (!b) return;
  const v = resolvedVariant(b);
  const dir = caseDir('copy');
  const picked = path.join(dir, 'picked');
  const notes = path.join(dir, 'Voice notes');
  const state = path.join(dir, 'state');
  recording(path.join(picked, 'New Recording.m4a'), 'the first recording', 120);
  recording(path.join(picked, 'New Recording 2.m4a'), 'the second recording', 120);
  const still = recording(path.join(picked, 'Still recording.m4a'), 'a recording still being made', 0);
  recording(path.join(picked, 'Before the pick.m4a'), 'an older recording', 2 * DAY);
  recording(path.join(picked, 'Shopping.txt'), 'not a recording', 120);
  recording(path.join(picked, '.Hidden.m4a'), 'a hidden file', 120);
  recording(path.join(picked, 'Older', 'Inner.m4a'), 'a recording in a folder inside', 120);
  const elsewhere = recording(path.join(dir, 'elsewhere', 'Elsewhere.m4a'), 'a recording outside the folder', 120);
  fs.symlinkSync(elsewhere, path.join(picked, 'Elsewhere.m4a'));
  fs.mkdirSync(notes);
  fs.writeFileSync(path.join(notes, 'New Recording.m4a'), 'the owner\'s own file');
  pickedAs(state, picked);

  const pass = (what) => {
    const before = snapshot(picked);
    const r = run(v, ['copy', state, notes]);
    assert.equal(r.status, 0, `${what}: the copy step must exit 0; got ${w.describe(r)}`);
    assert.deepEqual(snapshot(picked), before, `${what}: nothing in the recordings folder may change, move or go`);
    const s = statusOf(state);
    assert.equal(s.state, 'on', `${what}: status.json says on; got ${JSON.stringify(s)}`);
    assert.equal(typeof s.reason, 'string');
    assert.equal(typeof s.at, 'string');
    assert.equal(path.basename(s.folder), 'picked', `${what}: status.json names the folder read`);
    return s;
  };
  const inNotes = () => fs.readdirSync(notes).sort();

  changedAt(still, nowSeconds());
  const first = pass('the first pass');
  assert.deepEqual([...first.copied].sort(), ['New Recording (2).m4a', 'New Recording 2.m4a'], 'each new recording is copied under its own name or the next free one');
  assert.equal(first.waiting, 1, 'the recording still being written waits');
  assert.deepEqual(inNotes(), ['New Recording (2).m4a', 'New Recording 2.m4a', 'New Recording.m4a'], 'nothing else reaches Voice notes, and no copy is left half made');
  assert.equal(fs.readFileSync(path.join(notes, 'New Recording.m4a'), 'utf8'), 'the owner\'s own file', 'a file already in Voice notes is never written over');
  assert.equal(fs.readFileSync(path.join(notes, 'New Recording (2).m4a'), 'utf8'), 'the first recording');
  assert.equal(fs.readFileSync(path.join(notes, 'New Recording 2.m4a'), 'utf8'), 'the second recording');

  changedAt(still, nowSeconds());
  const second = pass('the second pass');
  assert.deepEqual(second.copied, [], 'a recording already copied is not copied again');
  assert.equal(second.waiting, 1, 'the recording still being written still waits');

  changedAt(still, nowSeconds() - 60);
  const third = pass('the third pass');
  assert.deepEqual(third.copied, ['Still recording.m4a'], 'once it is no longer being written, it is copied');
  assert.equal(third.waiting, 0);

  const fourth = pass('the fourth pass');
  assert.deepEqual(fourth.copied, [], 'each recording is copied once');
  assert.deepEqual(inNotes(), ['New Recording (2).m4a', 'New Recording 2.m4a', 'New Recording.m4a', 'Still recording.m4a']);
});

test("when the owner picked Voice Memos' own folder above its Recordings folder, the copy step reads the Recordings folder inside it", { timeout: 1800000 }, (t) => {
  const b = needHelper(t);
  if (!b) return;
  const v = resolvedVariant(b);
  const dir = caseDir('above');
  const picked = path.join(dir, 'Voice Memos');
  const notes = path.join(dir, 'Voice notes');
  const state = path.join(dir, 'state');
  recording(path.join(picked, 'Recordings', 'Memo.m4a'), 'a recording in Recordings', 120);
  recording(path.join(picked, 'Beside.m4a'), 'a file beside Recordings', 120);
  pickedAs(state, picked);
  const before = snapshot(picked);
  const r = run(v, ['copy', state, notes]);
  assert.equal(r.status, 0, w.describe(r));
  assert.deepEqual(snapshot(picked), before, 'nothing in the picked folder may change, move or go');
  const s = statusOf(state);
  assert.equal(s.state, 'on');
  assert.equal(path.basename(s.folder), 'Recordings', 'the folder read is Recordings');
  assert.deepEqual(s.copied, ['Memo.m4a']);
  assert.deepEqual(fs.readdirSync(notes), ['Memo.m4a']);
});

test('with no folder picked the copy step exits 3 and status.json says none; with the access gone it exits 4 and status.json says lost, for a bookmark that cannot be read, for one without the security scope the window gives and for a folder no longer there; any other use exits 64; none of them makes a Voice notes folder or changes a recording', { timeout: 1800000 }, (t) => {
  const b = needHelper(t);
  if (!b) return;
  const v = resolvedVariant(b);
  const dir = caseDir('codes');
  const notes = path.join(dir, 'Voice notes');

  const none = path.join(dir, 'state-none');
  const r3 = run(b, ['copy', none, notes]);
  assert.equal(r3.status, 3, `with no folder picked: exit 3; got ${w.describe(r3)}`);
  assert.equal(statusOf(none).state, 'none');
  assert.equal(typeof statusOf(none).reason, 'string');

  const unreadable = path.join(dir, 'state-unreadable');
  fs.mkdirSync(unreadable);
  fs.writeFileSync(path.join(unreadable, 'bookmark'), 'not a bookmark');
  const r4 = run(b, ['copy', unreadable, notes]);
  assert.equal(r4.status, 4, `a bookmark that cannot be read: exit 4; got ${w.describe(r4)}`);
  assert.equal(statusOf(unreadable).state, 'lost');

  const plain = path.join(dir, 'plain');
  recording(path.join(plain, 'New Recording.m4a'), 'a recording', 120);
  const plainState = path.join(dir, 'state-plain');
  pickedAs(plainState, plain);
  const plainBefore = snapshot(plain);
  const r4p = run(b, ['copy', plainState, notes]);
  assert.equal(r4p.status, 4, `a bookmark without the security scope the window gives is no access: exit 4; got ${w.describe(r4p)}`);
  assert.equal(statusOf(plainState).state, 'lost');
  assert.deepEqual(snapshot(plain), plainBefore, 'the recording stays as it was');

  const gone = path.join(dir, 'gone');
  recording(path.join(gone, 'New Recording.m4a'), 'a recording', 120);
  const goneState = path.join(dir, 'state-gone');
  pickedAs(goneState, gone);
  fs.rmSync(gone, { recursive: true, force: true });
  const r4b = run(v, ['copy', goneState, notes]);
  assert.equal(r4b.status, 4, `a picked folder no longer there: exit 4; got ${w.describe(r4b)}`);
  assert.equal(statusOf(goneState).state, 'lost');

  for (const args of [[], ['copy'], ['copy', none], ['copy', none, notes, 'more'], ['pick'], ['pick', none, 'more'], ['read', none, notes]]) {
    const r = run(b, args);
    assert.equal(r.status, 64, `${JSON.stringify(args)}: exit 64; got ${w.describe(r)}`);
  }
  assert.ok(!fs.existsSync(notes), 'no Voice notes folder is made when nothing is read');
});

// Which recording each file in Voice notes carries, by its bytes.
function copiesOf(picked, notes) {
  const byBytes = new Map(fs.readdirSync(picked).map((n) => [sha256(fs.readFileSync(path.join(picked, n))), n]));
  const counts = {};
  for (const n of fs.readdirSync(notes)) {
    const p = path.join(notes, n);
    if (!fs.lstatSync(p).isFile()) continue;
    const from = byBytes.get(sha256(fs.readFileSync(p)));
    if (from) counts[from] = (counts[from] || 0) + 1;
  }
  return counts;
}

test('a pass stopped part way (a shutdown, a job timeout) leaves each recording it copied recorded: the next pass copies none of them again, and a copy recorded but not yet put in place is put in place once', { timeout: 1800000 }, async (t) => {
  const b = needHelper(t);
  if (!b) return;
  const v = resolvedVariant(b);
  const dir = caseDir('stopped');
  const picked = path.join(dir, 'picked');
  const notes = path.join(dir, 'Voice notes');
  const state = path.join(dir, 'state');
  const many = 1500;
  for (let i = 0; i < many; i += 1) recording(path.join(picked, `r${String(i).padStart(4, '0')}.m4a`), `recording ${i} `.padEnd(4096, '.'), 120);
  pickedAs(state, picked);
  const before = snapshot(picked);

  const pass = spawn(v.exe, ['copy', state, notes], { env: { PATH: '/usr/bin:/bin', HOME: v.home }, stdio: 'ignore' });
  const ended = new Promise((resolve) => pass.on('exit', (code, signal) => resolve({ code, signal })));
  const until = Date.now() + 20000;
  let exited = false;
  pass.on('exit', () => { exited = true; });
  while (!exited && Date.now() < until && !(fs.existsSync(notes) && fs.readdirSync(notes).length >= 100)) await new Promise((r) => setTimeout(r, 2));
  assert.ok(!exited, 'the pass is still running when it is stopped');
  process.kill(pass.pid, 'SIGKILL');
  const stopped = await ended;
  assert.equal(stopped.signal, 'SIGKILL', `the pass this case started is the one stopped; got ${JSON.stringify(stopped)}`);
  const partWay = fs.readdirSync(notes).filter((n) => !n.startsWith('.')).length;
  t.diagnostic(`stopped with ${partWay} of ${many} in Voice notes`);
  assert.ok(partWay > 0 && partWay < many, `the pass was stopped part way; ${partWay} copied`);

  const next = run(v, ['copy', state, notes]);
  assert.equal(next.status, 0, `the next pass exits 0; got ${w.describe(next)}`);
  assert.deepEqual(snapshot(picked), before, 'nothing in the recordings folder may change, move or go');
  const counts = copiesOf(picked, notes);
  assert.equal(Object.keys(counts).length, many, 'every recording is in Voice notes');
  assert.deepEqual(Object.entries(counts).filter(([, c]) => c !== 1), [], 'each recording is in Voice notes exactly once');
  assert.equal(fs.readdirSync(notes).filter((n) => / \(\d+\)\.m4a$/.test(n)).length, 0, 'no recording is copied again under a next free name');
  assert.deepEqual(fs.readdirSync(notes).filter((n) => n.startsWith('.squire-copy-')), [], 'no hidden copy is left in Voice notes');

  // Stopped after a copy was recorded and before it was put in place: the
  // whole copy waits in its hidden file, and the next pass puts it in place.
  const left = recording(path.join(picked, 'Left.m4a'), 'a recording recorded but not yet in place', 120);
  const st = fs.statSync(left);
  const seenFile = path.join(state, 'seen.json');
  const seen = JSON.parse(fs.readFileSync(seenFile, 'utf8'));
  seen.files['Left.m4a'] = `${st.size}|${Math.floor(st.mtimeMs / 1000)}`;
  fs.writeFileSync(seenFile, `${JSON.stringify(seen)}\n`);
  fs.copyFileSync(left, path.join(notes, '.squire-copy-Left.m4a'));
  const after = snapshot(picked);
  const last = run(v, ['copy', state, notes]);
  assert.equal(last.status, 0, w.describe(last));
  assert.deepEqual(statusOf(state).copied, ['Left.m4a'], 'the recorded copy is put in place, and nothing else is copied');
  assert.equal(fs.readFileSync(path.join(notes, 'Left.m4a'), 'utf8'), 'a recording recorded but not yet in place');
  assert.deepEqual(fs.readdirSync(notes).filter((n) => n.startsWith('.squire-copy-')), [], 'no hidden copy is left in Voice notes');
  assert.deepEqual(snapshot(picked), after, 'nothing in the recordings folder may change, move or go');
  assert.equal(run(v, ['copy', state, notes]).status, 0);
  assert.equal(copiesOf(picked, notes)['Left.m4a'], 1, 'and it is in Voice notes once');
});

test('when the state folder cannot keep the record of what was copied, a pass copies nothing, exits 4 and says so (status.json says lost where it can be written, and a line on standard error); once the record can be kept again each recording is copied once', { timeout: 1800000 }, (t) => {
  const b = needHelper(t);
  if (!b) return;
  const v = resolvedVariant(b);
  const dir = caseDir('unkept');
  const picked = path.join(dir, 'picked');
  const notes = path.join(dir, 'Voice notes');
  const state = path.join(dir, 'state');
  recording(path.join(picked, 'First.m4a'), 'the first recording', 120);
  pickedAs(state, picked);
  const first = run(v, ['copy', state, notes]);
  assert.equal(first.status, 0, w.describe(first));
  assert.deepEqual(statusOf(state).copied, ['First.m4a']);

  recording(path.join(picked, 'Second.m4a'), 'the second recording', 120);
  const before = snapshot(picked);
  fs.chmodSync(state, 0o500);
  try {
    for (const what of ['the second pass', 'the third pass']) {
      const r = run(v, ['copy', state, notes]);
      assert.equal(r.status, 4, `${what}: exit 4; got ${w.describe(r)}`);
      assert.match(r.stderr, /could not keep its record of what it copied.*nothing more was copied/, `${what}: it says so on standard error`);
      assert.deepEqual(fs.readdirSync(notes), ['First.m4a'], `${what}: nothing is copied`);
      assert.deepEqual(snapshot(picked), before, `${what}: nothing in the recordings folder may change, move or go`);
    }
  } finally {
    fs.chmodSync(state, 0o700);
  }

  // The record alone cannot be kept (a folder stands where it goes): status.json says so.
  const seenFile = path.join(state, 'seen.json');
  const kept = fs.readFileSync(seenFile);
  fs.rmSync(seenFile);
  fs.mkdirSync(path.join(seenFile, 'inside'), { recursive: true });
  const r = run(v, ['copy', state, notes]);
  assert.equal(r.status, 4, w.describe(r));
  const s = statusOf(state);
  assert.equal(s.state, 'lost', `status.json says lost; got ${JSON.stringify(s)}`);
  assert.equal(typeof s.reason, 'string');
  assert.deepEqual(s.copied, []);
  assert.deepEqual(fs.readdirSync(notes), ['First.m4a'], 'nothing is copied');
  fs.rmSync(seenFile, { recursive: true, force: true });
  fs.writeFileSync(seenFile, kept);

  const again = run(v, ['copy', state, notes]);
  assert.equal(again.status, 0, w.describe(again));
  assert.deepEqual(statusOf(state).copied, ['Second.m4a'], 'once the record can be kept, the waiting recording is copied');
  assert.deepEqual(fs.readdirSync(notes).sort(), ['First.m4a', 'Second.m4a'], 'each recording once');
  assert.deepEqual(snapshot(picked), before);
});

test("Squire puts the helper's last status in plain words, one for each state (on; no folder picked yet; access lost, pick again) and none with no status or one it cannot read; the health check's line appears only when the access is gone, as one line, a notice", { timeout: 60000 }, () => {
  const home = caseDir('words');
  const got = py(home, [
    'from speech import VoiceMemos as V',
    'def load(name, file):',
    '    spec = importlib.util.spec_from_file_location(name, file)',
    '    m = importlib.util.module_from_spec(spec)',
    '    spec.loader.exec_module(m)',
    '    return m',
    `health = load('squire_health', ${JSON.stringify(path.join(TOOLS, 'health.py'))})`,
    'status = os.path.join(V.folder(home), "status.json")',
    'os.makedirs(V.folder(home))',
    'kinds = {"on": \'{"state": "on", "reason": "read"}\', "none": \'{"state": "none", "reason": "none picked"}\', "lost": \'{"state": "lost", "reason": "gone"}\',',
    '         "garbage": "{not json", "list": \'["lost"]\', "number": \'{"state": 4}\', "other": \'{"state": "elsewhere"}\'}',
    'out = {"missing": {"said": V.said(home), "status": V.status(home), "lines": health.VoiceMemosLines.lines(home)}}',
    'for kind, text in kinds.items():',
    '    with open(status, "w") as f:',
    '        f.write(text)',
    '    lines = health.VoiceMemosLines.lines(home)',
    '    out[kind] = {"said": V.said(home), "status": V.status(home), "lines": lines, "classed": [health.HealthCheck.classed(x) for x in lines]}',
    'print(json.dumps(out))',
  ]);
  const said = ['on', 'none', 'lost'].map((k) => got[k].said);
  for (const [i, words] of said.entries()) {
    assert.equal(typeof words, 'string', `the words for ${['on', 'none', 'lost'][i]}`);
    assert.ok(words.trim().length > 0 && !/[\r\n]/.test(words), `one plain line for ${['on', 'none', 'lost'][i]}; got ${JSON.stringify(words)}`);
  }
  assert.equal(new Set(said).size, 3, 'each state has words of its own');
  for (const kind of ['missing', 'garbage', 'list', 'number', 'other']) {
    assert.equal(got[kind].said, null, `${kind}: no words`);
    assert.deepEqual(got[kind].lines, [], `${kind}: no health line`);
  }
  for (const kind of ['missing', 'garbage', 'list']) assert.deepEqual(got[kind].status, {}, `${kind}: no status`);
  assert.deepEqual(got.on.lines, [], 'no health line while the helper reads the folder');
  assert.deepEqual(got.none.lines, [], 'no health line while no folder is picked');
  assert.equal(got.lost.lines.length, 1, 'one health line when the access is gone');
  const [line] = got.lost.lines;
  assert.ok(line.startsWith('voice memos: ') && line.includes(got.lost.said) && !/[\r\n]/.test(line), `the line carries the words, on one line; got ${JSON.stringify(line)}`);
  assert.deepEqual(got.lost.classed, [{ line, class: 'notice' }], 'it is a notice, never a fault');
});

test("the one seam that starts the helper's copy step is called by nothing in core or the installer, nothing there but the helper, its build and the health check's line names the helper, and nothing runs its folder window", { timeout: 60000 }, () => {
  const roots = [w.CORE, path.join(w.REPO, 'installer')];
  const files = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) files.push(p);
    }
  };
  roots.forEach(walk);
  const texts = files.map((f) => [path.relative(w.REPO, f), fs.readFileSync(f)]).filter(([, data]) => !data.includes(0)).map(([rel, data]) => [rel, data.toString('utf8')]);
  assert.ok(texts.some(([rel]) => rel === path.join('core', 'lib', 'speech.py')), 'the scan reads core');
  const seam = texts.flatMap(([rel, text]) => text.split('\n').map((l, i) => [rel, i + 1, l])).filter(([, , l]) => /\bstart_copy\b/.test(l));
  assert.deepEqual(seam.map(([rel, , l]) => [rel, l.trim()]), [[path.join('core', 'lib', 'speech.py'), 'def start_copy(cls, home, notes):']],
    `the seam is defined once and called from nowhere; found ${JSON.stringify(seam)}`);
  const naming = texts.filter(([, text]) => /voice-memos|VoiceMemos|Voice Memos/.test(text)).map(([rel]) => rel).sort();
  assert.deepEqual(naming, [path.join('core', 'lib', 'speech.py'), path.join('core', 'lib', 'voice-memos.swift'), path.join('core', 'tools', 'health.py')],
    'no job, window, set-up step or hook names the helper');
  const health = texts.find(([rel]) => rel === path.join('core', 'tools', 'health.py'))[1];
  assert.doesNotMatch(health, /VoiceMemos\.(find|build|start_copy|copy_argv)|squire-voice-memos/, 'the health check only reads the helper\'s status');
  const speech = texts.find(([rel]) => rel === path.join('core', 'lib', 'speech.py'))[1];
  assert.doesNotMatch(speech, /['"]pick['"]/, 'nothing in Squire runs the folder window');
});
