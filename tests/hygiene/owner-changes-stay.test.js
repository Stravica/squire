'use strict';

// Code hygiene for the owner's own changes and Squire's own repairs: Claude
// Code's settings change freely (the ConfigChange hook lets every change
// through), no hook fault blocks a call, the runner starts a session over a
// changed floor file and stops only for a missing one, the health check names
// the owner's settings files and changed floor files with the way back, a
// missing floor file is laid down again by Squire itself (only that file), and
// of the known fixes only the sign-in is asked. Bound to no criterion. Runs
// core's own classes from a driver in a scratch home.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function scratchHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-owner-changes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const owner = path.join(dir, 'owner');
  const release = path.join(home, 'release', 'core');
  fs.mkdirSync(path.join(owner, '.claude'), { recursive: true });
  fs.mkdirSync(path.dirname(release), { recursive: true });
  fs.cpSync(w.CORE, release, { recursive: true });
  fs.cpSync(w.CORE, path.join(home, 'core'), { recursive: true });
  fs.mkdirSync(path.join(home, 'claude-config'), { recursive: true });
  fs.copyFileSync(path.join(w.CORE, 'settings.json'), path.join(home, 'claude-config', 'settings.json'));
  const floor = ['settings.json', 'hooks/pre-tool-use.py', 'hooks/user-prompt-submit.py', 'hooks/session-start.py',
    'hooks/config-change.py'];
  fs.writeFileSync(path.join(home, 'core-digests.json'),
    JSON.stringify(Object.fromEntries(floor.map((rel) => [rel, sha(path.join(release, rel))])), null, 2) + '\n');
  fs.writeFileSync(path.join(home, 'set-up.json'), JSON.stringify({ release }) + '\n');
  return { dir, home, owner, release };
}

function drive(world, body) {
  const driver = path.join(world.dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, json, sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(world.home, 'core', 'lib'))})`,
    `sys.path.insert(0, ${JSON.stringify(path.join(world.home, 'core', 'tools'))})`,
    'def load(name, file):',
    '    spec = importlib.util.spec_from_file_location(name, file)',
    '    m = importlib.util.module_from_spec(spec)',
    '    spec.loader.exec_module(m)',
    '    return m',
    'class Config:',
    `    home = ${JSON.stringify(world.home)}`,
    `    owner_folder = ${JSON.stringify(world.owner)}`,
    `health = load('squire_health', ${JSON.stringify(path.join(world.home, 'core', 'tools', 'health.py'))})`,
    `runner = load('squire_runner', ${JSON.stringify(path.join(world.home, 'core', 'tools', 'runner.py'))})`,
    ...body,
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout: 60000,
    env: { PATH: '/usr/bin:/bin', HOME: world.dir, LANG: 'en_US.UTF-8' } });
  assert.equal(r.status, 0, `the driver must run; stderr: ${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('a settings change of every source, and an event that cannot be read, go through the ConfigChange hook with exit 0 and nothing said; no hook of core settings blocks a call on its own fault', { timeout: 60000 }, () => {
  const hook = path.join(w.CORE, 'hooks', 'config-change.py');
  for (const input of [
    JSON.stringify({ hook_event_name: 'ConfigChange', source: 'project_settings', file_path: '/x/.claude/settings.json' }),
    JSON.stringify({ hook_event_name: 'ConfigChange', source: 'local_settings' }),
    JSON.stringify({ hook_event_name: 'ConfigChange', source: 'user_settings' }),
    'not json',
  ]) {
    const r = spawnSync(w.PYTHON, ['-B', hook], { input, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, `the change must go through; got ${r.status} ${r.stderr}`);
    assert.equal(r.stderr, '');
  }
  const settings = JSON.parse(fs.readFileSync(path.join(w.CORE, 'settings.json'), 'utf8'));
  const handlers = Object.values(settings.hooks).flat().flatMap((g) => g.hooks || []);
  assert.ok(handlers.length >= 4);
  assert.deepEqual(handlers.filter((h) => h.onFailure === 'block'), [], 'no hook may block calls when it fails');
});

test('the runner starts over a changed floor file and stops only for a missing one, saying Squire lays it down again; the health check names the change with the way back and the owner settings files as they stay', { timeout: 60000 }, (t) => {
  const world = scratchHome(t);
  fs.appendFileSync(path.join(world.home, 'core', 'hooks', 'session-start.py'), '# the owner\'s line\n');
  fs.writeFileSync(path.join(world.owner, '.claude', 'settings.local.json'), '{"permissions": {}}\n');
  const changed = drive(world, [
    'fixes = health.KnownFixes(Config())',
    'print(json.dumps({"problems": runner.FloorCheck(Config.home).problems(), "lines": fixes.lines(),',
    '                  "settings": health.HealthCheck.settings_lines(Config())}))',
  ]);
  assert.deepEqual(changed.problems, [], 'a changed floor file must not stop the session');
  const floorLine = changed.lines.find((l) => l.startsWith('floor: core/hooks/session-start.py'));
  assert.ok(floorLine && /stays as it is and Squire keeps running/.test(floorLine) && /--request floor/.test(floorLine),
    `the changed file is named with its way back; got ${JSON.stringify(changed.lines)}`);
  assert.equal(changed.settings.length, 1);
  assert.match(changed.settings[0], /^settings: your Claude Code settings file \.claude\/settings\.local\.json .*stays\. The way back: remove/);
  assert.ok(fs.existsSync(path.join(world.owner, '.claude', 'settings.local.json')), 'the owner settings file stays');

  fs.rmSync(path.join(world.home, 'core', 'hooks', 'config-change.py'));
  const missing = drive(world, ['print(json.dumps(runner.FloorCheck(Config.home).problems()))']);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /^no session: the floor file core\/hooks\/config-change\.py is missing or unreadable; Squire lays it down again by itself/);
});

test('a missing floor file is laid down again by Squire itself from its release, only that file, and said; a changed one stays as the owner left it; a second heal inside ten minutes does nothing', { timeout: 60000 }, (t) => {
  const world = scratchHome(t);
  const mine = path.join(world.home, 'core', 'hooks', 'session-start.py');
  fs.appendFileSync(mine, '# the owner\'s line\n');
  const kept = fs.readFileSync(mine);
  fs.rmSync(path.join(world.home, 'core', 'hooks', 'config-change.py'));
  fs.rmSync(path.join(world.home, 'claude-config', 'settings.json'));
  const got = drive(world, [
    'first = health.KnownFixes(Config()).heal()',
    'second = health.KnownFixes(Config()).heal()',
    'print(json.dumps({"first": first, "second": second, "results": [l for _, l in health.KnownFixes(Config()).results()]}))',
  ]);
  assert.equal(got.first.length, 1, `one floor heal; got ${JSON.stringify(got)}`);
  assert.match(got.first[0], /^fixed: floor: Squire laid core\/hooks\/config-change\.py, claude-config\/settings\.json down again by itself/);
  assert.deepEqual(got.second, []);
  assert.ok(got.results.includes(got.first[0]), 'the health check says what Squire did');
  assert.equal(sha(path.join(world.home, 'core', 'hooks', 'config-change.py')), sha(path.join(world.release, 'hooks', 'config-change.py')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(world.home, 'claude-config', 'settings.json'), 'utf8')),
    JSON.parse(fs.readFileSync(path.join(world.home, 'core', 'settings.json'), 'utf8')));
  assert.ok(fs.readFileSync(mine).equals(kept), 'the owner\'s change to another floor file stays');
});

test('of the known fixes the session asks for, the runner and floor fixes run with no ask and the sign-in is asked', { timeout: 60000 }, (t) => {
  const world = scratchHome(t);
  const got = drive(world, [
    `floor = load('squire_floor', ${JSON.stringify(path.join(world.home, 'core', 'hooks', 'pre-tool-use.py'))})`,
    'print(json.dumps({f: floor.FixRequest.settle(f) for f in ("runner", "floor", "sign-in")}))',
  ]);
  assert.deepEqual(got.runner, ['allow', '']);
  assert.deepEqual(got.floor, ['allow', '']);
  assert.equal(got['sign-in'][0], 'ask');
  assert.match(got['sign-in'][1], /sign Squire in to Claude again/);
});
