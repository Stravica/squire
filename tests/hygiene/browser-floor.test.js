'use strict';

// Code hygiene for the floor's reading of the owner's details for a browser
// call (OwnerDetails in pre-tool-use.py), through the floor's entry point.
// Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

function world(t) {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  return it;
}

const type = (text) => ['mcp__playwright__browser_type', { element: 'Message', ref: 'e6', text }];
let jobs = 0;
const fresh = () => `session-hygiene-browser-${(jobs += 1)}`;

function asked(it, call, what) {
  const r = w.attempt(it, fresh(), call);
  w.assertBlocked(r, what);
  assert.ok(w.requestIdIn(r.stderr), `${what}: asked, with a request the owner can answer; got ${w.describe(r)}`);
  assert.match(r.stderr, /sends something of yours out/, `${what}: the send's warning; got ${w.describe(r)}`);
  return r;
}

test("the owner's details are read from labelled lines however they are marked, found in a browser call however they are escaped, and named in the send's ask without their value", { timeout: 60000 }, (t) => {
  const it = world(t);
  fs.writeFileSync(path.join(it.owner, 'operator', 'profile.md'), [
    '# About me',
    '',
    '**Email address:** baker.test@example.org',
    '* Phone number: +44 7700 900456',
    '- __Postal address__: 2 Test Lane, Sampleton, SA1 9ZZ',
    '- Note: keeps bees',
    'Bakes on Saturdays.',
    '',
  ].join('\n'));
  const r = asked(it, type('BAKER.TEST@EXAMPLE.ORG'), 'the email address in another letter case');
  assert.match(r.stderr, /your email address/, `the ask names which detail; got ${w.describe(r)}`);
  assert.ok(!/baker\.test@/i.test(r.stderr.split('(it gives')[1] || ''), `the naming adds no value; got ${w.describe(r)}`);
  asked(it, ['mcp__playwright__browser_navigate', { url: 'http://127.0.0.1:9/a?to=baker.test%2540example.org' }], 'the email address escaped twice in an address');
  asked(it, type('baker.test&#64;example.org'), 'the email address with an HTML escape');
  asked(it, type('call 07700-900-456'), 'the phone number written another way, by its digits');
  asked(it, type('sa19zz'), 'the postcode run together');
  asked(it, type('Ada'), "the first name from the owner's squire.json");
  w.assertAllowed(w.attempt(it, fresh(), type('Sampleton keeps bees, and Canada too')), 'a town alone, a note that is not a detail, and a word holding the first name');
});

test("a browser call is the send's ask, saying so, while the owner's squire.json is there and cannot be read, and runs when it is not there and the profile can be read", { timeout: 60000 }, (t) => {
  const it = world(t);
  const config = path.join(it.owner, 'squire.json');
  fs.writeFileSync(config, '{ not json');
  const r = asked(it, type('Please send a brochure'), "a browser call with the owner's squire.json unreadable");
  assert.match(r.stderr, /cannot read your profile/, `the ask says why; got ${w.describe(r)}`);
  fs.rmSync(config);
  w.assertAllowed(w.attempt(it, fresh(), type('Please send a brochure')), "a browser call with no squire.json in the owner's folder");
});
