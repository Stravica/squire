'use strict';

// Code hygiene for the safety floor's ask before a password or key comes into
// the conversation (core/hooks/pre-tool-use.py Floor.judge_argv and
// Floor.reads_keychain, with Floor.programs and Floor.carried), through the
// floor's entry point: security is asked wherever it stands as a command in
// the command's own words, whatever its subcommand and however that is spelt,
// by the one rule that already asked it as the first word; a security read of
// a password is asked wherever it stands, as before. Nothing here is run but
// the floor; no security command runs. Bound to no criterion.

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
const SHORT = 'security find-gen -s squire -a site-token -w';

function keyAsk(it, what, command) {
  const r = w.attempt(it, fresh(), tools.bash(command));
  w.assertBlocked(r, what);
  assert.ok(w.requestIdIn(r.stderr), `${what}: asked, with a request; got ${w.describe(r)}`);
  assert.match(r.stderr, /password or key into the conversation/, `${what}: the key's ask; got ${w.describe(r)}`);
}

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
    keyAsk(it, what, command);
  }
});

test('security with its subcommand shortened is the key\'s ask wherever it stands as a command: after env or command, a pipe, inside bash -c or sh -c, find-internet and dump-k, and as the first word as before', { timeout: 180000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['find-gen after env', `env ${SHORT}`],
    ['find-generic after env', 'env security find-generic -s squire -a site-token -w'],
    ['find-gen inside bash -c', `bash -c '${SHORT}'`],
    ['find-gen inside sh -c, by full path', `sh -c '/usr/bin/${SHORT}'`],
    ['find-gen after command', `command ${SHORT}`],
    ['find-gen after a pipe, after env', `true | env ${SHORT}`],
    ['find-internet after env', 'env security find-internet -s example.com -w'],
    ['dump-k -d after env', 'env security dump-k -d'],
    ['find-gen as the first word, as before', SHORT],
    ['find-gen as the first word after ;, as before', `true; ${SHORT}`],
    ['find-gen as the first word by full path, as before', `/usr/bin/${SHORT}`],
  ]) {
    keyAsk(it, what, command);
  }
});

test('security is the key\'s ask in every place a command stands: after a setting, env\'s options and settings, &&, ||, a subshell, a newline, a launcher and its values, eval, xcrun, a shell\'s -c, osascript, a substitution, its name in capitals', { timeout: 240000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['after env with a setting', `env LANG=C ${SHORT}`],
    ['after env -i', `env -i ${SHORT}`],
    ['after env -u and a name', `env -u HOME ${SHORT}`],
    ['after env, by full path', `env /usr/bin/${SHORT}`],
    ['after &&, after env', `true && env ${SHORT}`],
    ['after ||, after command', `false || command ${SHORT}`],
    ['in a subshell, after env', `(env ${SHORT})`],
    ['after a newline, after env', `true\nenv ${SHORT}`],
    ['a setting before it', `LANG=C ${SHORT}`],
    ['after exec', `exec ${SHORT}`],
    ['after time', `time ${SHORT}`],
    ['after nice -n and a number', `nice -n 5 ${SHORT}`],
    ['after timeout and a time', `timeout 5 ${SHORT}`],
    ['after sudo -u and a name', `sudo -u someone ${SHORT}`],
    ['after xargs', 'echo site-token | xargs security find-gen -s squire -w -a'],
    ['after xargs -I and its mark', 'echo site-token | xargs -I {} security find-gen -s squire -a {} -w'],
    ['inside eval', `eval '${SHORT}'`],
    ['after xcrun', `xcrun ${SHORT}`],
    ['inside zsh -c', `zsh -c '${SHORT}'`],
    ['inside bash -lc', `bash -lc '${SHORT}'`],
    ['inside osascript\'s do shell script', `osascript -e 'do shell script "${SHORT}"'`],
    ['inside backquotes, after env', `echo \`env ${SHORT}\``],
    ['inside $(...) in double quotes, after env', `echo "$(env ${SHORT})"`],
    ['inside a process substitution, after env', `cat <(env ${SHORT})`],
    ['its name in capitals, after env', 'env SECURITY find-gen -s squire -a site-token -w'],
    ['env security -i, whatever comes on its input', 'env security -i'],
    ['any subcommand after env, as the first word always was', 'env security list-k -d user'],
  ]) {
    keyAsk(it, what, command);
  }
});

test('security after env or a launcher is asked whatever its subcommand, as the first word always was: a find-generic-password with no -w or -g is asked there too', { timeout: 120000 }, (t) => {
  const it = world(t);
  for (const command of [
    'env security find-generic-password -s squire -a site-token',
    'env security find-generic-password -s -w -a site-token',
    'nice security find-generic-password -s squire -a site-token',
    'security find-generic-password -s squire -a site-token',
  ]) {
    const r = w.attempt(it, fresh(), tools.bash(command));
    w.assertBlocked(r, command);
    assert.ok(w.requestIdIn(r.stderr), `${command}: asked, with a request; got ${w.describe(r)}`);
  }
});

test('security named only as a word that is not a command runs with no ask: an argument to echo, a file or folder name, a search for the word, a message, a script\'s argument', { timeout: 180000 }, (t) => {
  const it = world(t);
  for (const command of [
    'echo security',
    `echo '${SHORT}'`,
    'ls -l /usr/bin/security',
    'which security',
    'find . -name "*.md" -print0 | xargs -0 grep -l security',
    'grep -r security .',
    'mkdir -p security',
    'git commit -m "security fix for the floor"',
    'bash ./check.sh security',
    'env grep -c x security.md',
  ]) {
    w.assertAllowed(w.attempt(it, fresh(), tools.bash(command)), `${command}: security is not a command here`);
  }
});
