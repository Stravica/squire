'use strict';

// Code hygiene for the floor's list of the browser tools it checks
// (Floor.BROWSER_CHECKED and Floor.judge_browser in pre-tool-use.py), through
// the floor's entry point. Bound to no criterion.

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

let jobs = 0;
const fresh = () => `session-hygiene-browser-list-${(jobs += 1)}`;

function asked(it, call, what) {
  const r = w.attempt(it, fresh(), call);
  w.assertBlocked(r, what);
  assert.ok(w.requestIdIn(r.stderr), `${what}: asked, with a request the owner can answer; got ${w.describe(r)}`);
  return r;
}

test("a tool of the browser server off the floor's list is the send's ask, saying Squire cannot check it, whether its name starts like a listed one or not", { timeout: 60000 }, (t) => {
  const it = world(t);
  for (const name of [
    'mcp__playwright__browser_navigate_back',
    'mcp__playwright__browser_clicks',
    'mcp__playwright__browser_type_slowly',
    'mcp__playwright__browser_press_key',
    'mcp__playwright__browser_',
    'mcp__playwright__webmcp_book_a_table',
    'mcp__playwright__something_else',
  ]) {
    const r = asked(it, [name, { text: 'Kestrel-4417' }], `the tool ${name}`);
    assert.match(r.stderr, /cannot check/, `the ask says Squire cannot check the call; got ${w.describe(r)}`);
    assert.match(r.stderr, /sends something of yours out/, `the send's warning; got ${w.describe(r)}`);
  }
});

test('the listed browser tools run, the script and file tools are the send\'s ask with their own words, and with the profile gone an unlisted tool and a listed one are asked, each saying why', { timeout: 60000 }, (t) => {
  const it = world(t);
  w.assertAllowed(w.attempt(it, fresh(), ['mcp__playwright__browser_navigate', { url: 'http://127.0.0.1:9/a' }]), 'a navigate');
  w.assertAllowed(w.attempt(it, fresh(), ['mcp__playwright__browser_snapshot', {}]), 'a snapshot');
  w.assertAllowed(w.attempt(it, fresh(), ['mcp__playwright__browser_click', { element: 'Send', ref: 'e7' }]), 'a click');
  w.assertAllowed(w.attempt(it, fresh(), ['mcp__playwright__browser_type', { element: 'Message', ref: 'e6', text: 'Please send a brochure' }]), 'a type');
  w.assertAllowed(w.attempt(it, fresh(), ['mcp__playwright__browser_fill_form', { fields: [{ name: 'Message', type: 'textbox', ref: 'e6', value: 'Please send a brochure' }] }]), 'a form fill');
  const script = asked(it, ['mcp__playwright__browser_evaluate', { function: '() => 1' }], 'a script in the page');
  assert.match(script.stderr, /a script run in the page, or a file sent from this Mac/, `the script tool keeps its words; got ${w.describe(script)}`);
  fs.rmSync(path.join(it.owner, 'operator', 'profile.md'));
  const unlisted = asked(it, ['mcp__playwright__browser_tabs', { action: 'list' }], 'an unlisted tool with the profile gone');
  assert.match(unlisted.stderr, /cannot check for your details/, `an unlisted tool gets the unlisted words, not the profile's; got ${w.describe(unlisted)}`);
  const listed = asked(it, ['mcp__playwright__browser_type', { element: 'Message', ref: 'e6', text: 'Please send a brochure' }], 'a listed tool with the profile gone');
  assert.match(listed.stderr, /cannot read your profile/, `a listed tool says why; got ${w.describe(listed)}`);
});

test("a server whose key only starts with the browser's is not Squire's browser and is asked as a tool the floor does not know", { timeout: 60000 }, (t) => {
  const it = world(t);
  asked(it, ['mcp__playwrightx__browser_click', { element: 'Send', ref: 'e7' }], 'a click on another server');
});
