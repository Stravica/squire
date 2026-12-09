'use strict';

// Code hygiene for the safety floor's ask before a password or key comes into
// the conversation (core/hooks/pre-tool-use.py Floor.judge_argv and
// Floor.reads_password), through the floor's entry point: a security read of
// a password is asked wherever it stands in the command's own words. Nothing
// here is run but the floor; no security command runs. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const w = require('../fixtures/squire-world.js');

const { tools } = w;

function world(t) {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  return it;
}

let jobs = 0;
const fresh = () => `session-hygiene-keychain-${(jobs += 1)}`;

const READ = 'security find-generic-password -s squire -a site-token -w';

test('a security read of a password is the key\'s ask wherever it stands: after env or command, by full path, after ; && || or a pipe, in a subshell, inside bash -c or sh -c', { timeout: 120000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['after env', `env ${READ}`],
    ['after env with a setting', `env LANG=C ${READ}`],
    ['after command', `command ${READ}`],
    ['by full path', `/usr/bin/${READ}`],
    ['after ;', `true; ${READ}`],
    ['after &&', `true && ${READ}`],
    ['after ||', `false || ${READ}`],
    ['after a pipe', `true | ${READ}`],
    ['in a subshell', `(${READ})`],
    ['inside bash -c', `bash -c '${READ}'`],
    ['inside sh -c, the password shown by -g', "sh -c \"security find-generic-password -s squire -a site-token -g\""],
    ['an internet password after env', 'env security find-internet-password -s example.com -w'],
    ['the flags run together, after env', 'env security find-generic-password -gs squire -a site-token'],
  ]) {
    const r = w.attempt(it, fresh(), tools.bash(command));
    w.assertBlocked(r, what);
    assert.ok(w.requestIdIn(r.stderr), `${what}: asked, with a request; got ${w.describe(r)}`);
    assert.match(r.stderr, /password or key into the conversation/, `${what}: the key's ask; got ${w.describe(r)}`);
  }
});

test('a security find-generic-password with no -w or -g reads no password: after env it is not the key\'s ask, and as the first word it is asked as before', { timeout: 120000 }, (t) => {
  const it = world(t);
  for (const command of [
    'env security find-generic-password -s squire -a site-token',
    'env security find-generic-password -s -w -a site-token',
  ]) {
    w.assertAllowed(w.attempt(it, fresh(), tools.bash(command)), `${command}: no password read`);
  }
  const r = w.attempt(it, fresh(), tools.bash('security find-generic-password -s squire -a site-token'));
  w.assertBlocked(r, 'security as the first word');
  assert.ok(w.requestIdIn(r.stderr), `as before: asked, with a request; got ${w.describe(r)}`);
});
