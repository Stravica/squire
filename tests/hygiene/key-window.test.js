'use strict';

// Code hygiene for keys: a key reaches Squire in a Squire window with a hidden
// field (secret.py ask), never on a command line; nothing is shown or stored
// when no Keychain is named; Squire finds its own items by name (the names it
// stored, and website set-up's two) and never lists the Keychain; set-up
// names the owner's login Keychain; website set-up without its key names the
// window; a key stored, from set or from the window, reaches security only on
// its standard input, never in any program's arguments or environment. Bound
// to no criterion. No Keychain is touched: the window is a stand-in osascript
// under a scratch system root, security is a stand-in the driver points the
// helper at, the Keychain check is stood in inside the driver, and no security
// command runs.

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

// A scratch world whose osascript and security are stand-ins that write down
// how they were called (their arguments, their environment and, for
// security, what reached its standard input), and a driver that runs the
// helper's own set and ask with the helper pointed at the stand-in security
// and its Keychain check stood in, so no Keychain is opened.
const WINDOW_KEY = 'window-key 7Qx "quoted" \\ and \'more\'';
const SET_KEY = 'set-key-4Kp9 with "quotes", a \\ and spaces';

function storing(t, { answer = '0' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-key-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const keychain = path.join(dir, 'a folder', 'login.keychain-db');
  fs.mkdirSync(path.join(dir, 'owner'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'squire.json'), JSON.stringify({ ownerFolder: path.join(dir, 'owner'), keychain }) + '\n');
  const calls = path.join(dir, 'calls.jsonl');
  const bin = path.join(dir, 'system', 'usr', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'osascript'), [
    '#!/usr/bin/python3 -I',
    'import json, os, sys',
    `with open(${JSON.stringify(calls)}, 'a') as f:`,
    "    f.write(json.dumps({'program': 'osascript', 'argv': sys.argv, 'env': dict(os.environ)}) + '\\n')",
    `sys.stdout.write(${JSON.stringify(WINDOW_KEY)} + '\\n')`,
  ].join('\n') + '\n', { mode: 0o755 });
  const security = path.join(dir, 'stand-in', 'security');
  fs.mkdirSync(path.dirname(security), { recursive: true });
  fs.writeFileSync(security, [
    '#!/usr/bin/python3 -I',
    'import json, os, sys',
    'given = sys.stdin.buffer.read()',
    `with open(${JSON.stringify(calls)}, 'a') as f:`,
    "    f.write(json.dumps({'program': 'security', 'argv': sys.argv, 'env': dict(os.environ), 'stdin': given.decode('latin-1')}) + '\\n')",
    `code, _, said = ${JSON.stringify(answer)}.partition(' ')`,
    'sys.stderr.write(said)',
    'sys.exit(int(code))',
  ].join('\n') + '\n', { mode: 0o755 });
  const driver = path.join(dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, io, json, sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(w.CORE, 'lib'))})`,
    'spec = importlib.util.spec_from_file_location("squire_secret", ' + JSON.stringify(path.join(TOOLS, 'secret.py')) + ')',
    'm = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(m)',
    `m.SECURITY = ${JSON.stringify(security)}`,
    'm.SecretHelper.check = lambda self, outcome: None',
    'verb, name = sys.argv[1], sys.argv[2]',
    'if verb == "set":',
    '    code = m.SecretHelper.main(["set", name], sys.stdin.buffer)',
    'else:',
    '    code = m.SecretHelper.main(["ask", name, "your set-up key"], io.BytesIO(b""))',
    'print(json.dumps({"code": code}))',
  ].join('\n') + '\n');
  const run = (verb, name, input = '') => {
    const r = spawnSync(w.PYTHON, ['-B', driver, verb, name], { encoding: 'utf8', input, env: env({ dir, home, system: path.join(dir, 'system') }), timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    return { code: JSON.parse(r.stdout.trim().split('\n').pop()).code, stderr: r.stderr };
  };
  const called = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { keychain, run, called };
}

test('a key stored from set and from the key window reaches security only on its standard input: the key is in no program\'s arguments or environment', { timeout: 60000 }, (t) => {
  const s = storing(t);
  assert.equal(s.run('set', 'mail-key', `${SET_KEY}\n`).code, 0);
  assert.equal(s.run('ask', 'cloudflare-set-up').code, 0);
  const calls = s.called();
  assert.deepEqual(calls.map((c) => c.program), ['security', 'osascript', 'security']);
  for (const key of [SET_KEY, WINDOW_KEY]) {
    const forms = [key, Buffer.from(key).toString('hex'), Buffer.from(key).toString('base64')];
    for (const c of calls) {
      for (const word of c.argv) {
        for (const form of forms) assert.ok(!word.includes(form), `${c.program}'s arguments hold the key: ${JSON.stringify(c.argv)}`);
      }
      for (const [name, value] of Object.entries(c.env)) {
        for (const form of forms) assert.ok(!value.includes(form), `${c.program}'s environment holds the key in ${name}`);
      }
    }
  }
  const stores = calls.filter((c) => c.program === 'security');
  for (const [c, key, name] of [[stores[0], SET_KEY, 'mail-key'], [stores[1], WINDOW_KEY, 'cloudflare-set-up']]) {
    const lines = c.stdin.split('\n');
    assert.equal(lines.length, 2, `one command on security's input, then its end; got ${JSON.stringify(c.stdin)}`);
    assert.equal(lines[1], '');
    const words = lines[0].split(' ');
    assert.equal(words[0], 'add-generic-password');
    assert.equal(words[words.indexOf('-X') + 1], Buffer.from(key).toString('hex'), 'the key goes as hexadecimal, on standard input only');
    assert.equal(words[words.indexOf('-a') + 1], name);
    assert.equal(words[words.indexOf('-s') + 1], 'squire');
    assert.ok(words.includes('-U'));
    assert.ok(lines[0].endsWith(` "${s.keychain}"`), `the Keychain is named last, quoted for its space; got ${lines[0]}`);
  }
});

test('a store security does not take is not stored, and a key name with a control character never reaches security', { timeout: 60000 }, (t) => {
  for (const answer of ['1', '0 security: SecKeychainItemCreateFromContent: The specified keychain could not be found.']) {
    const s = storing(t, { answer });
    assert.equal(s.run('set', 'mail-key', `${SET_KEY}\n`).code, 1, `security answering ${JSON.stringify(answer)} is no store`);
    assert.equal(s.called().length, 1);
  }
  const s = storing(t);
  assert.equal(s.run('set', 'mail-key\nfind-generic-password', `${SET_KEY}\n`).code, 1);
  assert.equal(s.called().length, 0, 'security never runs for a name that would end its line');
});
