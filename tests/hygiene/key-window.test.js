'use strict';

// Code hygiene for keys: a key reaches Squire in a Squire window with a hidden
// field (secret.py ask), never on a command line; nothing is shown or stored
// when no Keychain is named; Squire finds its own items by name (the names it
// stored, and website set-up's two) and never lists the Keychain; set-up
// names the owner's login Keychain; website set-up without its key names the
// window. Bound to no criterion. No Keychain is touched: the window is a
// stand-in osascript under a scratch system root, and no security command runs.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const TOOLS = path.join(w.CORE, 'tools');

function scratch(t, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-key-window-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  fs.mkdirSync(path.join(dir, 'owner'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'squire.json'), JSON.stringify({ ownerFolder: path.join(dir, 'owner'), ...config }) + '\n');
  // A stand-in osascript that records that it ran and answers as a window would.
  const bin = path.join(dir, 'system', 'usr', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'osascript'), `#!/bin/sh\necho ran >> '${path.join(dir, 'osascript.ran')}'\necho typed-in-the-window\n`, { mode: 0o755 });
  return { dir, home, system: path.join(dir, 'system'), ran: () => fs.existsSync(path.join(dir, 'osascript.ran')) };
}

const env = (s) => ({ PATH: '/usr/bin:/bin', HOME: s.dir, LANG: 'en_US.UTF-8', SQUIRE_HOME: s.home, SQUIRE_SYSTEM_ROOT: s.system });

test('with no Keychain named, the key window never opens and nothing is stored; a key name that is not one, or no purpose, is refused before any window', { timeout: 60000 }, (t) => {
  const s = scratch(t, {});
  let r = spawnSync(w.PYTHON, ['-B', path.join(TOOLS, 'secret.py'), 'ask', 'cloudflare-set-up', 'your set-up key'], { encoding: 'utf8', env: env(s), timeout: 30000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /names no keychain\. Open Squire's installer once/);
  assert.equal(s.ran(), false, 'no window may open');
  for (const args of [['ask', 'Bad Name', 'x'], ['ask', 'ok-name'], ['ask', 'ok-name', ' ']]) {
    r = spawnSync(w.PYTHON, ['-B', path.join(TOOLS, 'secret.py'), ...args], { encoding: 'utf8', env: env(s), timeout: 30000 });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ask takes the key's name and what it is for/);
  }
  assert.equal(s.ran(), false);
});

test('the key window has a hidden field and carries no key on its command line; Squire knows its own item names without listing the Keychain, each kept once', { timeout: 60000 }, (t) => {
  const s = scratch(t, {});
  const driver = path.join(s.dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, json, os, sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(w.CORE, 'lib'))})`,
    'spec = importlib.util.spec_from_file_location("squire_secret", ' + JSON.stringify(path.join(TOOLS, 'secret.py')) + ')',
    'm = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(m)',
    'H = m.SecretHelper',
    'helper = object.__new__(H)',
    `helper.home = ${JSON.stringify(s.home)}`,
    'helper.remember("mail-key")',
    'helper.remember("mail-key")',
    'import squire',
    'class C:',
    '    keychain = "/nowhere/at/all.keychain-db"',
    `    home = ${JSON.stringify(s.home)}`,
    'print(json.dumps({"args": H.window_args("cloudflare-set-up", "your set-up key"), "names": H.names(' + JSON.stringify(s.home) + '),',
    '                  "record": list(squire.Record.secrets(C()))}))',
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', env: env(s), timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(got.args[0], path.join(s.system, 'usr', 'bin', 'osascript'));
  assert.ok(got.args.some((a) => /with hidden answer/.test(a)), 'the field is hidden');
  assert.match(got.args[got.args.length - 1], /never goes in the chat/);
  assert.deepEqual(got.names, ['cloudflare-set-up', 'cloudflare-deploy', 'mail-key']);
  assert.deepEqual(got.record, [[], null], 'a Keychain that is not there holds no secret of Squire\'s');
  const lib = fs.readFileSync(path.join(w.CORE, 'lib', 'squire.py'), 'utf8');
  assert.doesNotMatch(lib, /dump-keychain/, 'Squire never lists the Keychain');
});

test('set-up names the owner login Keychain for Squire, and website set-up without its key names the command that opens the key window', { timeout: 60000 }, () => {
  const setUp = fs.readFileSync(path.join(TOOLS, 'set-up.py'), 'utf8');
  assert.match(setUp, /config\.setdefault\('keychain', os\.path\.join\(self\.user_home, 'Library', 'Keychains', 'login\.keychain-db'\)\)/);
  const website = fs.readFileSync(path.join(TOOLS, 'website.py'), 'utf8');
  assert.match(website, /ask \{self\.SET_UP_SECRET\}/);
});
