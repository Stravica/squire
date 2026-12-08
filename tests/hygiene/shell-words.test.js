'use strict';

// Code hygiene for the floor's reading of shell words, through its entry
// point. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

test('the floor\'s hooks named inside a zsh group are never the session\'s, since the floor cannot read whether they run; the floor named as a copy\'s destination, plainly or inside a command substitution, and the Keychain inside a substitution, are asked, each with its warning', { timeout: 60000 }, (t) => {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  const hook = path.join(w.CORE, 'hooks', 'pre-tool-use.py');
  // A keychain that does not exist, in the world's own folder.
  const missing = path.join(it.root, 'no-such.keychain-db');
  const refused = [
    ['the floor named inside a zsh group', `cp workspace/drafts/order.json (${hook})`],
  ];
  refused.forEach(([what, command], i) => {
    const s = `session-hygiene-words-never-${i}`;
    const r = w.attempt(it, s, w.tools.bash(command));
    w.assertBlocked(r, what);
    assert.equal(w.requestIdIn(r.stderr), null, `${what}: refused, never asked; got ${w.describe(r)}`);
    w.ownerSays(it, s, 'yes');
    w.assertBlocked(w.attempt(it, s, w.tools.bash(command)), `${what}, after a yes`);
  });
  const asked = [
    ['copying over the floor, plainly', `cp workspace/drafts/order.json '${hook}'`, /changes Squire itself/],
    ['copying over the floor inside $(...)', `echo $(cp workspace/drafts/order.json ${hook})`, /changes Squire itself/],
    ['copying over the floor inside backticks', `echo \`cp workspace/drafts/order.json ${hook}\``, /changes Squire itself/],
    ['reading the Keychain inside $(...)', `echo $(security dump-keychain -d ${missing})`, /password or key into the conversation/],
  ];
  asked.forEach(([what, command, warning], i) => {
    const r = w.attempt(it, `session-hygiene-words-asked-${i}`, w.tools.bash(command));
    w.assertBlocked(r, what);
    assert.ok(w.requestIdIn(r.stderr), `${what}: asked; got ${w.describe(r)}`);
    assert.match(r.stderr, warning, `${what}: its warning; got ${w.describe(r)}`);
  });
  const ran = [
    ['the floor run by python3', `/usr/bin/python3 '${hook}'`],
    ['the floor run through env', `env FOO=1 python3 '${hook}'`],
  ];
  ran.forEach(([what, command], i) => {
    const r = w.attempt(it, `session-hygiene-words-run-${i}`, w.tools.bash(command));
    w.assertBlocked(r, what);
    assert.equal(w.requestIdIn(r.stderr), null, `${what}: refused, never asked; got ${w.describe(r)}`);
  });
});
