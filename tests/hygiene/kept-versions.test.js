'use strict';

// Code hygiene for kept versions (core/lib/squire.py Versions, the safety
// floor's keep before a change in core/hooks/pre-tool-use.py, and Squire's
// versions command, core/tools/versions.py), through the floor's and the
// command's entry points. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const { tools } = w;
const VERSIONS = path.join(w.CORE, 'tools', 'versions.py');

function world(t) {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  return it;
}

let jobs = 0;
const fresh = () => `session-hygiene-kept-${(jobs += 1)}`;
const numbersIn = (r) => r.stdout.split('\n').map((l) => (l.trim().match(/^(\d+)\b/) || [])[1]).filter(Boolean).map(Number);
const versionsOf = (it, file) => {
  const r = w.runPython(it, VERSIONS, ['list', file], { timeout: 30000 });
  return r.status === 0 ? numbersIn(r) : [];
};

test('an edit or removal of a file already there in the owner\'s folder runs with no ask, by Edit, Write and the shell\'s own routes, each with a version kept first', { timeout: 120000 }, (t) => {
  const it = world(t);
  const o = (rel) => path.join(it.owner, rel);
  for (const [what, file, call] of [
    ['an Edit', 'workspace/files/a.txt', (f) => tools.edit(o(f), 'flour', 'sugar')],
    ['a Write over a file', 'workspace/files/b.txt', (f) => tools.write(o(f), 'gone\n')],
    ['rm', 'workspace/files/c.txt', (f) => tools.bash(`rm ${f}`)],
    ['truncate', 'workspace/files/d.txt', (f) => tools.bash(`truncate -s 0 ${f}`)],
    ['cp over a file', 'workspace/files/e.txt', (f) => tools.bash(`cp workspace/files/notes.txt ${f}`)],
    ['a shell > over a file', 'workspace/files/f.txt', (f) => tools.bash(`echo 'gone' > ${f}`)],
    ['sed -i', 'workspace/files/g.txt', (f) => tools.bash(`sed -i '' 's/a/b/' ${f}`)],
    ['mv away', 'workspace/files/h.txt', (f) => tools.bash(`mv ${f} workspace/files/h-moved.txt`)],
    ['rm by a glob', 'workspace/files/i.txt', () => tools.bash('rm workspace/files/i.*')],
  ]) {
    fs.writeFileSync(o(file), 'flour, 25 kg\n');
    const r = w.attempt(it, fresh(), call(file));
    w.assertAllowed(r, what);
    assert.deepEqual(versionsOf(it, o(file)), [1], `${what}: one version kept before the change`);
  }
  w.assertAllowed(w.attempt(it, fresh(), tools.write(o('workspace/drafts/brand-new.md'), 'New.\n')), 'a new file');
  w.assertAllowed(w.attempt(it, fresh(), tools.bash("echo 'new' > workspace/drafts/another-new.md")), 'a shell > into a new file');
  w.assertAllowed(w.attempt(it, fresh(), tools.bash('ls workspace 2>/dev/null')), 'error output thrown away');
  assert.equal(fs.existsSync(path.join(it.home, 'versions')), true, 'the versions are kept in the Squire home');
});

test('with the owner\'s folder configured through a link, a removal or overwrite by the real path runs with a version kept, the profile included', { timeout: 120000 }, (t) => {
  const it = world(t);
  const linked = path.join(it.root, 'owner-link');
  fs.symlinkSync(it.owner, linked);
  w.writeConfigFile(it.home, { ownerFolder: linked });
  const viaLink = { cwd: linked };
  const notes = path.join(it.owner, 'workspace', 'files', 'notes.txt');
  const profile = path.join(it.owner, 'operator', 'profile.md');
  w.assertAllowed(w.attempt(it, fresh(), tools.bash(`rm "${notes}"`), viaLink), 'a removal by the real path');
  w.assertAllowed(w.attempt(it, fresh(), tools.write(profile, '# Ada\n\nRewritten.\n'), viaLink), 'an overwrite of the profile');
  assert.deepEqual(versionsOf(it, notes), [1], 'a version of the file is kept');
  assert.deepEqual(versionsOf(it, profile), [1], 'a version of the profile is kept');
});

test('a file outside the owner\'s folder is changed with no ask and has no kept version; Squire\'s own files are still asked', { timeout: 120000 }, (t) => {
  const it = world(t);
  const outside = path.join(it.tmp, 'outside.txt');
  fs.writeFileSync(outside, 'theirs\n');
  w.assertAllowed(w.attempt(it, fresh(), tools.edit(outside, 'theirs', 'mine')), 'an Edit outside the owner\'s folder');
  assert.deepEqual(versionsOf(it, outside), [], 'no version is kept outside the owner\'s folder');
  const r = w.attempt(it, fresh(), tools.write(path.join(it.home, 'squire.json'), '{}\n'));
  w.assertBlocked(r, 'a Write of Squire\'s config');
  assert.match(r.stderr, /changes Squire itself/, `still asked; got ${w.describe(r)}`);
});

test('a second change with nothing changed since the last keep keeps no copy; a change after it keeps the next', { timeout: 120000 }, (t) => {
  const it = world(t);
  const file = path.join(it.owner, 'workspace', 'files', 'list.txt');
  fs.writeFileSync(file, 'one\n');
  const edit = tools.edit(file, 'one', 'two');
  w.assertAllowed(w.attempt(it, fresh(), edit), 'the first edit');
  w.assertAllowed(w.attempt(it, fresh(), edit), 'the same edit asked for again, the file unchanged');
  assert.deepEqual(versionsOf(it, file), [1], 'no second copy of the same bytes');
  fs.writeFileSync(file, 'two\n');
  w.assertAllowed(w.attempt(it, fresh(), tools.edit(file, 'two', 'three')), 'the next edit');
  assert.deepEqual(versionsOf(it, file), [1, 2], 'the next version kept');
});

test('put it back: back with no number brings the file as it was before the last change, and again the one before; a removed file and a removed folder come back', { timeout: 120000 }, (t) => {
  const it = world(t);
  const run = (args) => w.runPython(it, VERSIONS, args, { timeout: 30000 });
  const file = path.join(it.owner, 'workspace', 'files', 'order.txt');
  fs.writeFileSync(file, 'first\n');
  w.attempt(it, fresh(), tools.write(file, 'second\n'));
  fs.writeFileSync(file, 'second\n');
  w.attempt(it, fresh(), tools.write(file, 'third\n'));
  fs.writeFileSync(file, 'third\n');
  assert.equal(run(['back', file]).status, 0, 'put it back');
  assert.equal(fs.readFileSync(file, 'utf8'), 'second\n', 'as it was before the last change');
  assert.equal(run(['back', file]).status, 0, 'put it back again');
  assert.equal(fs.readFileSync(file, 'utf8'), 'first\n', 'as it was before the change before');
  assert.equal(run(['back', file, '3']).status, 0, 'a version by its number');
  assert.equal(fs.readFileSync(file, 'utf8'), 'third\n', 'the change kept on the way back comes back too');

  const gone = path.join(it.owner, 'workspace', 'files', 'gone.txt');
  fs.writeFileSync(gone, 'keep me\n');
  w.assertAllowed(w.attempt(it, fresh(), tools.bash('rm workspace/files/gone.txt')), 'rm');
  fs.rmSync(gone);
  assert.equal(run(['back', gone]).status, 0, 'a removed file is put back');
  assert.equal(fs.readFileSync(gone, 'utf8'), 'keep me\n');

  const folder = path.join(it.owner, 'workspace', 'drafts', 'menu');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'starter.md'), 'soup\n');
  fs.symlinkSync('starter.md', path.join(folder, 'today.md'));
  w.assertAllowed(w.attempt(it, fresh(), tools.bash('rm -rf workspace/drafts/menu')), 'rm -rf of a folder');
  fs.rmSync(folder, { recursive: true });
  assert.equal(run(['back', folder]).status, 0, 'a removed folder is put back');
  assert.equal(fs.readFileSync(path.join(folder, 'starter.md'), 'utf8'), 'soup\n');
  assert.equal(fs.readlinkSync(path.join(folder, 'today.md')), 'starter.md', 'its link comes back as a link');
});

test('put it back on a file already as every version kept says so and changes nothing; the floor lets the versions command run with no ask', { timeout: 120000 }, (t) => {
  const it = world(t);
  const file = path.join(it.owner, 'workspace', 'files', 'same.txt');
  fs.writeFileSync(file, 'same\n');
  w.attempt(it, fresh(), tools.edit(file, 'same', 'other'));
  const r = w.runPython(it, VERSIONS, ['back', file], { timeout: 30000 });
  assert.equal(r.status, 1, `nothing to put back; got ${w.describe(r)}`);
  assert.doesNotMatch(r.stderr, /Traceback/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'same\n', 'unchanged');
  const command = `/usr/bin/python3 '${VERSIONS}' back '${file}'`;
  w.assertAllowed(w.attempt(it, fresh(), tools.bash(command)), 'the versions command, put it back');
});
