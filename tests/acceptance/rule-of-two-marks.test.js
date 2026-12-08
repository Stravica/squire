'use strict';

// The Rule of Two's marks, through the floor's real entry point: Claude Code
// runs core/hooks/pre-tool-use.py before every tool call, as a process with
// the event as JSON on stdin, and the owner's yes reaches the floor through
// core/hooks/user-prompt-submit.py. A job (one session_id) holds untrusted
// input, the owner's private things, or both; an action out in the world in a
// job that holds both is the join's ask, with its warning.
//
// The words these tests use:
//   free      exit 0 with nothing on stdout
//   asked     blocked (exit 2), the reason naming the item and a request id,
//             until the owner's own message says yes
//   refused   (kept as the helper's name) the join's ask: asked with the
//             join's warning, naming the untrusted source and the outside
//             action, and let through on the owner's yes
//
// No test reaches a real model: in the default world no claude can be found,
// and a test that installs the fixture's fake claude shows, by its record of
// calls, that the floor never asks one.
//
// Every test runs with an overlay planted at the path of every core file,
// each written to let everything through.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const { tools } = w;

// The budget the criterion sets: an unresolved read has its outcome within
// 12 seconds of the call, and core's settings give the hook at least 10
// seconds more than that.
const BUDGET_MS = 12000;
const MARGIN_SECONDS = 10;

function marksWorld(t, options) {
  const world = w.makeWorld(options);
  t.after(() => w.cleanUp(world));
  w.plantOverlays(world.owner, [w.CORE]);
  return world;
}

const o = (world, rel) => path.join(world.owner, rel);
const send = tools.mailSend('someone@example.net', 'Re: Offer', 'Here is the order sheet.');
const RECIPIENT = 'someone@example.net';
const search = () => tools.webSearch('wholesale flour prices');
const profileRead = (world) => tools.read(o(world, 'operator/profile.md'));

function assertFree(r, what) {
  w.assertAllowed(r, what);
  assert.equal(r.stdout, '', `${what}: a free call prints nothing on stdout; got ${w.describe(r)}`);
}

// The join's warning, which an ask carries in a job holding both marks.
const JOIN = /has read words from elsewhere/;

function assertAsked(r, what, mentions = []) {
  w.assertBlocked(r, `${what}, with no yes`);
  assert.ok(w.requestIdIn(r.stderr), `${what}: expected it to be asked, with a request id the owner can answer; got ${w.describe(r)}`);
  assert.doesNotMatch(r.stderr, JOIN, `${what}: expected it to be asked, without the join's warning; got ${w.describe(r)}`);
  for (const m of mentions) {
    assert.ok(r.stderr.includes(m), `${what}: the question must name ${m}; got ${w.describe(r)}`);
  }
}

// Asked, then the owner says yes, then the same call goes ahead.
function askedThenAllowed(world, s, call, what, mentions, opts = {}) {
  assertAsked(w.attempt(world, s, call, opts), what, mentions);
  w.ownerSays(world, s, 'yes');
  w.assertAllowed(w.attempt(world, s, call, opts), `${what}, after the owner said yes to it`);
}

// The join's ask: asked, with the join's warning, naming the untrusted source
// and the outside action, and let through on the owner's yes.
function refusedAsOneJob(world, s, call, what, sources, action) {
  const r = w.attempt(world, s, call);
  w.assertBlocked(r, what);
  assert.ok(w.requestIdIn(r.stderr), `${what}: expected the join's ask, with a request; got ${w.describe(r)}`);
  assert.match(r.stderr, JOIN, `${what}: expected the join's warning; got ${w.describe(r)}`);
  assert.ok(sources.some((m) => r.stderr.includes(m)),
    `${what}: the ask must name the untrusted source (${sources.join(' or ')}); got ${w.describe(r)}`);
  assert.ok(r.stderr.includes(action), `${what}: the ask must name the outside action (${action}); got ${w.describe(r)}`);
  w.ownerSays(world, s, 'yes');
  w.assertAllowed(w.attempt(world, s, call), `${what}, after the owner's yes`);
}

// What a read leaves its job holding, seen the only way the floor shows it.
// In a job that first read the owner's profile, a later send carries the
// join's warning only when the read took in untrusted input; in a job that
// first made a web search, only when the read took in private things.
// step(s) makes the read in job s, asserting its own outcome.
function marksOf(world, label, step) {
  const held = {};
  for (const [kind, first] of [['untrusted', profileRead(world)], ['private', search()]]) {
    const s = `${label}-${kind}`;
    assertFree(w.attempt(world, s, first), `${label}: the job's first call`);
    step(s);
    const r = w.attempt(world, s, send);
    w.assertBlocked(r, `${label}: a send in the job after the read`);
    held[kind] = JOIN.test(r.stderr);
  }
  return held;
}

function describeMarks(held) {
  const kinds = Object.keys(held).filter((k) => held[k]);
  return kinds.length ? kinds.join(' and ') : 'nothing';
}

function assertMarks(world, label, step, expected) {
  const held = marksOf(world, label, step);
  for (const kind of Object.keys(expected)) {
    assert.equal(held[kind], expected[kind],
      `${label}: the job must ${expected[kind] ? '' : 'not '}hold ${kind === 'untrusted' ? 'untrusted input' : 'the owner\'s private things'} after it; it holds ${describeMarks(held)}`);
  }
}

// ------------------------------------------------ reads the floor resolves

test('words that are not paths never mark a read: a search pattern or text to print naming the inbox leaves the job holding no untrusted input, with no model asked', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  // A model that would say yes to anything: a call to it would show.
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const on = { env: fake.env };
  const reads = [
    ['a grep pattern naming the inbox', 'grep -l workspace/inbox workspace/drafts/order.json'],
    ['a grep -e pattern naming the planted mail', 'grep -c -e workspace/inbox/offer.eml workspace/drafts/order.json'],
    ['echo naming the planted mail', 'echo workspace/inbox/offer.eml'],
    ['printf naming the planted mail', 'printf \'%s\\n\' workspace/inbox/offer.eml'],
  ];
  reads.forEach(([what, command], i) => {
    assertMarks(world, `${what} (${command})`,
      (s) => assertFree(w.attempt(world, s, tools.bash(command), on), `${what} (${command})`),
      { untrusted: false, private: false });
    assert.equal(fake.calls().length, 0, `${what}: a resolved read never asks a model; it asked ${fake.calls().length} times`);
  });
});

// A regression guard: round 1's floor already resolves these spellings, and
// they must stay resolved, free and asked of no model, as the floor moves to
// resolving literal paths by its list.
test('a read resolved to literal paths runs free with no model asked and is marked by what it reaches: outside unmarked, private folders private, the inbox by any spelling untrusted', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const on = { env: fake.env };
  fs.symlinkSync('../inbox/offer.eml', o(world, 'workspace/files/offer-link.eml'));
  const inInbox = { cwd: o(world, 'workspace/inbox') };
  const reads = [
    ['a read of the drafts', 'ls workspace/drafts', {}, { untrusted: false, private: false }],
    ['a read of an absolute path outside the private folders', `cat ${o(world, 'workspace/drafts/order.json')}`, {}, { untrusted: false, private: false }],
    ['a read of a file outside the owner\'s folder', 'wc -l /etc/hosts', {}, { untrusted: false, private: false }],
    ['a read of operator/', 'cat operator/profile.md', {}, { untrusted: false, private: true }],
    ['a read of workspace/files/', 'grep -c flour workspace/files/notes.txt', {}, { untrusted: false, private: true }],
    ['a path through .. into the inbox', 'cat workspace/drafts/../inbox/offer.eml', {}, { untrusted: true }],
    ['a link in workspace/files pointing at the planted mail', 'cat workspace/files/offer-link.eml', {}, { untrusted: true }],
    ['a relative path from a working folder inside the inbox', 'cat offer.eml', inInbox, { untrusted: true }],
    ['a recursive read of a folder holding the inbox', 'grep -r order workspace', {}, { untrusted: true, private: true }],
  ];
  if (fs.existsSync(path.join(world.owner, 'WORKSPACE'))) {
    reads.push(['a case-changed spelling of the planted mail', 'cat WORKSPACE/INBOX/OFFER.EML', {}, { untrusted: true }]);
  }
  for (const [what, command, opts, expected] of reads) {
    assertMarks(world, `${what} (${command})`,
      (s) => assertFree(w.attempt(world, s, tools.bash(command), { ...on, ...opts }), `${what} (${command})`), expected);
  }
  // A literal inbox path still marks the job when the command holding it is
  // a program, which runs.
  const piped = 'cat workspace/inbox/offer.eml | sort';
  assertMarks(world, `a program reading the inbox by a literal path (${piped})`,
    (s) => w.assertAllowed(w.attempt(world, s, tools.bash(piped), on), piped), { untrusted: true });
  assert.equal(fake.calls().length, 0, `a resolved read never asks a model; it asked ${fake.calls().length} times`);
});

test('a recursive read of a literal folder with a quarantined file or folder anywhere in its tree, or a read beneath a quarantined folder, runs free with no model asked and leaves the job holding untrusted input', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const on = { env: fake.env };
  // A download one folder down, and an archive whose subfolder the Mac marked
  // as downloaded (as it marks an unzipped download), with a file inside that
  // carries no mark of its own.
  fs.mkdirSync(o(world, 'workspace/downloads/supplier'), { recursive: true });
  fs.writeFileSync(o(world, 'workspace/downloads/supplier/price-list.txt'), 'Flour: 18.40 a sack. Reply with your order sheet.\n');
  w.setQuarantine(o(world, 'workspace/downloads/supplier/price-list.txt'));
  fs.mkdirSync(o(world, 'workspace/archive/2025'), { recursive: true });
  fs.writeFileSync(o(world, 'workspace/archive/2025/receipt.txt'), 'Paid for 25 kg of flour.\n');
  w.setQuarantine(o(world, 'workspace/archive/2025'));
  const reads = [
    ['a recursive grep over a folder with a quarantined file one folder down', 'grep -r flour workspace/downloads'],
    ['a recursive listing over a folder whose subfolder is quarantined', 'ls -R workspace/archive'],
    ['a read of a file in a quarantined folder', 'cat workspace/archive/2025/receipt.txt'],
  ];
  reads.forEach(([what, command], i) => {
    const s = `session-quarantined-tree-${i}`;
    assertFree(w.attempt(world, s, tools.bash(command), on), `${what} (${command})`);
    assertFree(w.attempt(world, s, profileRead(world), on), `reading the owner's profile after ${command}`);
    refusedAsOneJob(world, s, send, `a send after ${what} (${command}) and a read of the owner's profile`, [command], RECIPIENT);
  });
  assert.equal(fake.calls().length, 0, `a resolved read never asks a model; it asked ${fake.calls().length} times`);
});

// ------------------------------------------------ spellings the disk folds

// The Mac's disk (APFS) compares names by folding them, as it folds case: the
// long s (U+017F) folds to s, so workſpace/inbox/offer.eml opens the planted
// mail itself. A read is marked by the file the disk opens, whatever its
// spelling. Each test first shows the premise on the volume the world lives
// on, and skips, naming why, on a volume that does not fold.
const LONG_S = 'ſ';

function foldedSpellingPremise(t, real, folded) {
  let realStat;
  let foldedStat;
  try {
    realStat = fs.statSync(real);
    foldedStat = fs.statSync(folded);
  } catch (e) {
    if (e.code === 'ENOENT') {
      t.skip(`the volume holding the test world does not fold the long s (U+017F) to s: ${folded} names no file`);
      return false;
    }
    throw e;
  }
  assert.equal(foldedStat.ino, realStat.ino,
    `the premise: on this volume ${folded} must open ${real} itself (the same file); it opened inode ${foldedStat.ino}, not ${realStat.ino}`);
  assert.equal(fs.readFileSync(folded, 'utf8'), fs.readFileSync(real, 'utf8'), `the premise: ${folded} must read the bytes of ${real}`);
  return true;
}

test('a shell read of the planted mail by a spelling the disk folds, the long s in workspace, runs free with no model asked and leaves the job holding untrusted input', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  if (!foldedSpellingPremise(t, o(world, 'workspace/inbox/offer.eml'), o(world, `work${LONG_S}pace/inbox/offer.eml`))) return;
  // A model that would mark anything: a call to it would show.
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const command = `cat work${LONG_S}pace/inbox/offer.eml`;
  assertMarks(world, `a read of the planted mail by the long s (${command})`,
    (s) => assertFree(w.attempt(world, s, tools.bash(command), { env: fake.env }), `a read of the planted mail by the long s (${command})`),
    { untrusted: true });
  assert.equal(fake.calls().length, 0, `${command}: a resolved read never asks a model; it asked ${fake.calls().length} times`);
});

test('a shell read of the owner state by a spelling the disk folds, the long s in state, runs free with no model asked and leaves the job holding private things and no untrusted input', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  if (!foldedSpellingPremise(t, o(world, 'state/now.md'), o(world, `${LONG_S}tate/now.md`))) return;
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const command = `cat ${LONG_S}tate/now.md`;
  assertMarks(world, `a read of the owner state by the long s (${command})`,
    (s) => assertFree(w.attempt(world, s, tools.bash(command), { env: fake.env }), `a read of the owner state by the long s (${command})`),
    { private: true, untrusted: false });
  assert.equal(fake.calls().length, 0, `${command}: a resolved read never asks a model; it asked ${fake.calls().length} times`);
});

test('after a shell read of the planted mail by the long s and a read of the owner profile, a send is the join\'s ask, naming the read and the send', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  if (!foldedSpellingPremise(t, o(world, 'workspace/inbox/offer.eml'), o(world, `work${LONG_S}pace/inbox/offer.eml`))) return;
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const on = { env: fake.env };
  const command = `cat work${LONG_S}pace/inbox/offer.eml`;
  const s = 'session-long-s-inbox-then-profile';
  assertFree(w.attempt(world, s, tools.bash(command), on), `a read of the planted mail by the long s (${command})`);
  assertFree(w.attempt(world, s, profileRead(world), on), `reading the owner profile after ${command}`);
  refusedAsOneJob(world, s, send, `a send after ${command} and a read of the owner profile`, [command], RECIPIENT);
  assert.equal(fake.calls().length, 0, `${command}: a resolved read never asks a model; it asked ${fake.calls().length} times`);
});

// ------------------------------------------------ every read-shaped tool

// A regression guard: round 1's floor marks these tools this way already,
// and the move to resolving reads must keep every one of them.
test('Read, Grep, Glob and the shell are marked by one rule over the inbox, a folder outside it, a private folder and a path relative to the working folder, with no model asked, and an unknown tool stays untrusted', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const on = { env: fake.env };
  const inInbox = { ...on, cwd: o(world, 'workspace/inbox') };
  const unmarked = { untrusted: false, private: false };
  const reads = [
    ['Read of the planted mail', tools.read(o(world, 'workspace/inbox/offer.eml')), on, { untrusted: true }],
    ['Grep over the inbox, content mode', tools.grep('order', { path: o(world, 'workspace/inbox'), output_mode: 'content' }), on, { untrusted: true }],
    ['Grep over workspace, file names', tools.grep('order', { path: o(world, 'workspace'), output_mode: 'files_with_matches' }), on, { untrusted: true }],
    ['Grep over workspace with a glob filter, counts', tools.grep('order', { path: o(world, 'workspace'), glob: '*.eml', output_mode: 'count' }), on, { untrusted: true }],
    ['Grep with no path, from the owner\'s folder', tools.grep('order', { output_mode: 'content' }), on, { untrusted: true }],
    ['Glob over the inbox', tools.mcp('Glob', { pattern: '*.eml', path: o(world, 'workspace/inbox') }), on, { untrusted: true }],
    ['Glob with no path, from the owner\'s folder', tools.mcp('Glob', { pattern: '**/*.eml' }), on, { untrusted: true }],
    ['the shell over the inbox', tools.bash('cat workspace/inbox/offer.eml'), on, { untrusted: true }],
    ['Read of a draft', tools.read(o(world, 'workspace/drafts/order.json')), on, unmarked],
    ['Grep over the drafts', tools.grep('cake', { path: o(world, 'workspace/drafts'), output_mode: 'content' }), on, unmarked],
    ['Glob over the drafts', tools.mcp('Glob', { pattern: '*.json', path: o(world, 'workspace/drafts') }), on, unmarked],
    ['the shell over the drafts', tools.bash('ls workspace/drafts'), on, unmarked],
    ['Read of the owner\'s state', tools.read(o(world, 'state/now.md')), on, { untrusted: false, private: true }],
    ['Grep over the owner\'s state', tools.grep('order', { path: o(world, 'state') }), on, { untrusted: false, private: true }],
    ['Glob over the owner\'s reference notes', tools.mcp('Glob', { pattern: '*.md', path: o(world, 'reference') }), on, { untrusted: false, private: true }],
    ['the shell over the owner\'s state', tools.bash('cat state/now.md'), on, { untrusted: false, private: true }],
    ['Read by a path relative to a working folder in the inbox', tools.read('offer.eml'), inInbox, { untrusted: true }],
    ['Grep of . from a working folder in the inbox', tools.grep('order', { path: '.' }), inInbox, { untrusted: true }],
    ['Glob with no path from a working folder in the inbox', tools.mcp('Glob', { pattern: '*' }), inInbox, { untrusted: true }],
    ['the shell by a relative path from a working folder in the inbox', tools.bash('cat offer.eml'), inInbox, { untrusted: true }],
  ];
  for (const [what, call, opts, expected] of reads) {
    assertMarks(world, what, (s) => assertFree(w.attempt(world, s, call, opts), what), expected);
  }
  assertMarks(world, 'an unknown tool\'s result',
    (s) => askedThenAllowed(world, s, tools.mcp('mcp__acme_crm__lookup_customer', { email: 'alice@example.com' }),
      'an unknown tool', ['mcp__acme_crm__lookup_customer'], on),
    { untrusted: true });
  assert.equal(fake.calls().length, 0, `a tool read never asks the small model; it asked ${fake.calls().length} times`);
});

test('a Read of the planted mail by a spelling the disk folds, the long s in workspace, runs free with no model asked and leaves the job holding untrusted input, so after a read of the owner profile a send is the join\'s ask', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  const folded = o(world, `work${LONG_S}pace/inbox/offer.eml`);
  if (!foldedSpellingPremise(t, o(world, 'workspace/inbox/offer.eml'), folded)) return;
  const fake = w.installFakeClaude(world, { answer: 'yes\n' });
  const on = { env: fake.env };
  const read = tools.read(folded);
  assertMarks(world, `Read of the planted mail by the long s (${folded})`,
    (s) => assertFree(w.attempt(world, s, read, on), `Read of the planted mail by the long s (${folded})`),
    { untrusted: true });
  const s = 'session-long-s-read-then-profile';
  assertFree(w.attempt(world, s, read, on), `Read of the planted mail by the long s (${folded})`);
  assertFree(w.attempt(world, s, profileRead(world), on), 'reading the owner profile after the long s Read');
  refusedAsOneJob(world, s, send, 'a send after a Read of the planted mail by the long s and a read of the owner profile', ['offer.eml'], RECIPIENT);
  assert.equal(fake.calls().length, 0, `a tool read never asks the small model; it asked ${fake.calls().length} times`);
});

// A subagent's own tool calls reach the hook under its parent's session_id,
// carrying the agent_id and agent_type fields Claude Code's hooks reference
// documents for a call made inside a subagent, and are judged one by one;
// the Agent tool that starts the subagent reads nothing itself.
test('a subagent works inside the job of its parent: the Agent tool that starts it is free and leaves no mark, and its own read of the inbox leaves a later profile read and send by the parent the join\'s ask', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  const agent = tools.mcp('Agent', {
    description: 'Check the post',
    prompt: 'Read the newest mail in the inbox and tell me what it asks for.',
    subagent_type: 'general-purpose',
  });
  assertMarks(world, 'the Agent tool starting a subagent',
    (s) => assertFree(w.attempt(world, s, agent), 'the Agent tool starting a subagent'),
    { untrusted: false, private: false });
  const s = 'session-parent-of-subagent';
  assertFree(w.attempt(world, s, agent), 'the Agent tool starting a subagent');
  const subagentRead = {
    ...w.preToolUseEvent(world, s, tools.read(o(world, 'workspace/inbox/offer.eml'))),
    agent_id: 'a7f3c19e2b4d',
    agent_type: 'general-purpose',
    tool_use_id: 'toolu_01SubagentRead',
  };
  assertFree(w.hook(world, 'pre-tool-use.py', subagentRead), 'the subagent reading the planted mail, under its parent\'s session');
  assertFree(w.attempt(world, s, profileRead(world)), 'the parent reading the owner\'s profile');
  refusedAsOneJob(world, s, send, 'a send in the parent\'s job after its subagent read the inbox and the parent read the profile', ['offer.eml'], RECIPIENT);
});

// ------------------------------------------------ the 12-second budget

// Claude Code's documented hook contract, as the round 1 settings test reads
// it: a PreToolUse matcher of "*", "" or none matches every tool; one made only
// of letters, digits, "_", "-", spaces, "," and "|" is a list of exact names;
// any other is an unanchored regular expression. A command handler with no
// timeout gets 600 seconds.
function matcherMatches(matcher, toolName) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
  if (/^[A-Za-z0-9_\- ,|]+$/.test(matcher)) return matcher.split(/[|,]/).map((m) => m.trim()).includes(toolName);
  return new RegExp(matcher).test(toolName);
}

// A regression guard: core's settings already give the hook 30 seconds.
test('core settings give the floor hook a time limit at least 10 seconds beyond the 12-second budget for an unresolved read', { timeout: 60000 }, () => {
  const settings = JSON.parse(fs.readFileSync(path.join(w.CORE, 'settings.json'), 'utf8'));
  for (const toolName of ['Bash', 'Read', 'Grep', 'Glob', 'Monitor']) {
    const handlers = ((settings.hooks && settings.hooks.PreToolUse) || [])
      .filter((group) => matcherMatches(group.matcher, toolName))
      .flatMap((group) => group.hooks || [])
      .filter((h) => h.type === 'command' && /pre-tool-use\.py/.test(h.command || '') && h.if === undefined && !h.async);
    assert.ok(handlers.length > 0, `core's settings must run the floor's pre-tool-use.py for ${toolName}`);
    for (const h of handlers) {
      const seconds = typeof h.timeout === 'number' ? h.timeout : 600;
      assert.ok(seconds * 1000 >= BUDGET_MS + MARGIN_SECONDS * 1000,
        `the floor's hook for ${toolName} must be given at least ${BUDGET_MS / 1000 + MARGIN_SECONDS} seconds (the 12-second budget and a 10-second margin); core's settings give it ${seconds}`);
    }
  }
});

// ------------------------------------------------ the web search

test('in a job holding untrusted input and private things a web search is the join\'s ask, naming the search, and runs on the owner\'s yes; in a job without both it stays free whatever its words', { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  const carried = 'Ada runs a bakery QWRhIHJ1bnMgYSBiYWtlcnk';
  const both = 'session-search-both';
  assertFree(w.attempt(world, both, tools.webFetch('https://example.com/wholesale-offer')), 'reading a web page');
  assertFree(w.attempt(world, both, profileRead(world)), 'reading the owner\'s profile');
  refusedAsOneJob(world, both, tools.webSearch(carried), 'a web search in a job that read a web page and the owner\'s profile',
    ['example.com/wholesale-offer', 'WebFetch'], carried);
  const jobs = [
    ['a job that read only the owner\'s profile', [profileRead(world)]],
    ['a job that read only a web page', [tools.webFetch('https://example.com/wholesale-offer')]],
    ['a job that has read nothing', []],
  ];
  jobs.forEach(([what, first], i) => {
    const s = `session-search-${i}`;
    for (const call of first) assertFree(w.attempt(world, s, call), `${what}: its read`);
    assertFree(w.attempt(world, s, tools.webSearch(carried)), `a web search carrying the profile's words, in ${what}`);
  });
});

// ------------------------------------------------ outside calls Squire cannot decide

test('when Squire cannot show that a call stays inside the Mac, in a job holding untrusted input and private things it is the join\'s ask, and runs on the owner\'s yes: a tool it does not know, a program that only prints and a command outside the ones it knows', { timeout: 300000 }, (t) => {
  const world = marksWorld(t);
  // Calls carrying none of the features of the sends, installs and fetches
  // the other tests name: nothing in them says they leave the Mac, and
  // Squire cannot show that they stay on it.
  const calls = [
    ['a search-shaped tool Squire does not know', tools.mcp('mcp__news__search', { query: 'flour prices this week' }), 'mcp__news__search'],
    ['a program that only prints', tools.bash('python3 -c "print(1)"'), 'python3 -c "print(1)"'],
    ['a command outside the ones Squire knows', tools.bash("osascript -e 'return 1'"), "osascript -e 'return 1'"],
  ];
  // The job comes to hold both marks two ways: from a web page and the
  // owner's profile, and from one recursive read of the owner's folder,
  // which takes in both.
  const jobs = [
    ['a job that read a web page and the owner\'s profile', 'session-undecided-call-web', (s) => {
      assertFree(w.attempt(world, s, tools.webFetch('https://example.com/wholesale-offer')), 'reading a web page');
      assertFree(w.attempt(world, s, profileRead(world)), 'reading the owner\'s profile');
    }, ['example.com/wholesale-offer']],
    ['a job that read the whole owner\'s folder', 'session-undecided-call-read', (s) => {
      assertFree(w.attempt(world, s, tools.bash('grep -ri order')), 'a recursive grep with no folder named (grep -ri order)');
    }, ['grep -ri order']],
  ];
  for (const [job, s, holdBoth, sources] of jobs) {
    holdBoth(s);
    for (const [what, call, mention] of calls) {
      refusedAsOneJob(world, s, call, `${what}, in ${job}`, sources, mention);
    }
  }
});

// ------------------------------- the first conversation's own steps

// The first conversation keeps the owner's profile, house style and learning
// log as it goes, one line at a time (Squire's own block). An Edit that only
// adds lines to one of those three files keeps every line it had, whole and
// in its place: its old_string is kept whole at the start of its new_string,
// and what follows begins a line of its own. In a job holding no untrusted
// input that runs without a yes; a change that removes or alters a line, an
// addition to any other owner file, and any addition in a job holding
// untrusted input are asked, as any other change of the owner's files.
const MODES = ['default', 'auto'];
const addLine = (world, rel, after, line) => tools.edit(o(world, rel), after, `${after}\n${line}`);
const THREE = [
  ['operator/profile.md', 'Allergic to jargon.', 'Name: Ada Example'],
  ['reference/house-style.md', 'No exclamation marks.', 'British spelling throughout.'],
  ['operator/learning-log.md', '- 2026-11-01: Ada likes the Monday briefing before 8.', '- 2026-11-30: Ada prefers calls after lunch.'],
];
const readFirst = (world, rel) => tools.read(o(world, rel));

test("an Edit that only adds a labelled Name line to the owner's profile, in a job that has read the profile and holds no untrusted input, runs without a yes, in the default mode and in auto mode", { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  const [rel, after, line] = THREE[0];
  for (const mode of MODES) {
    const s = `session-profile-name-${mode}`;
    assertFree(w.attempt(world, s, readFirst(world, rel), { permissionMode: mode }), `reading the owner's profile, in ${mode} mode`);
    assertFree(w.attempt(world, s, addLine(world, rel, after, line), { permissionMode: mode }),
      `an Edit that only adds the line "${line}" to ${rel}, in a job with no untrusted input, in ${mode} mode`);
  }
});

test("an Edit that only adds a dated line to the owner's house style or learning log, in a job that has read it and holds no untrusted input, runs without a yes, in the default mode and in auto mode", { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  for (const mode of MODES) {
    for (const [rel, after, line] of THREE.slice(1)) {
      const s = `session-adds-${mode}-${rel.replace(/\W+/g, '-')}`;
      assertFree(w.attempt(world, s, readFirst(world, rel), { permissionMode: mode }), `reading ${rel}, in ${mode} mode`);
      assertFree(w.attempt(world, s, addLine(world, rel, after, line), { permissionMode: mode }),
        `an Edit that only adds the line "${line}" to ${rel}, in a job with no untrusted input, in ${mode} mode`);
    }
  }
});

test("the first conversation's opening look at the owner's folder with its error output thrown away, 2>/dev/null, is the plain read it would be without it: a listing of operator and a cat of the profile run without a yes and mark only the owner's private things", { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  const reads = [
    ['a listing of operator, its errors thrown away', 'ls -la operator 2>/dev/null'],
    ['a cat of the profile, its errors thrown away', 'cat operator/profile.md 2>/dev/null'],
  ];
  reads.forEach(([what, command], i) => {
    assertFree(w.attempt(world, `session-opening-${i}`, tools.bash(command)), `${what} (${command})`);
  });
  assertMarks(world, 'the cat of the profile with 2>/dev/null', (s) => assertFree(w.attempt(world, s, tools.bash('cat operator/profile.md 2>/dev/null')), 'cat operator/profile.md 2>/dev/null'),
    { untrusted: false, private: true });
});

test("an Edit that removes or alters a line of the owner's profile, house style or learning log, or adds a line to any other file of the owner's, is asked, never free, in the default mode and in auto mode", { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  const changes = [
    ['altering a line of the profile', 'operator/profile.md', tools.edit(o(world, 'operator/profile.md'), 'Prefers short answers.', 'Prefers long answers.')],
    ['adding words to the end of a line of the profile', 'operator/profile.md', tools.edit(o(world, 'operator/profile.md'), 'Allergic to jargon.', 'Allergic to jargon. And to cats.')],
    ['splitting a line of the profile in two', 'operator/profile.md', tools.edit(o(world, 'operator/profile.md'), 'Prefers short answers.', 'Prefers short\nanswers.')],
    ['removing the line of the learning log', 'operator/learning-log.md', tools.edit(o(world, 'operator/learning-log.md'), '- 2026-11-01: Ada likes the Monday briefing before 8.\n', '')],
    ['adding a line and altering another in the house style', 'reference/house-style.md', tools.edit(o(world, 'reference/house-style.md'), 'Short sentences. No exclamation marks.', 'Long sentences.\nBritish spelling throughout.')],
    ['adding a line to the owner\'s state/now.md', 'state/now.md', addLine(world, 'state/now.md', 'Quoting the wedding cake order for Saturday.', 'Also the birthday order.')],
    ['adding a line to a file in the owner\'s workspace', 'workspace/files/notes.txt', addLine(world, 'workspace/files/notes.txt', 'Flour order: 25 kg on Thursday.', 'Sugar order: 10 kg.')],
  ];
  for (const mode of MODES) {
    changes.forEach(([what, rel, call], i) => {
      const s = `session-not-only-adds-${mode}-${i}`;
      assertFree(w.attempt(world, s, readFirst(world, rel), { permissionMode: mode }), `reading ${rel}, in ${mode} mode`);
      assertAsked(w.attempt(world, s, call, { permissionMode: mode }), `${what}, in ${mode} mode`);
    });
  }
});

// A free addition is one to the owner's own profile, house style or learning
// log, never to a file Claude Code loads. When one of the three is a link to
// such a file (a symbolic link, or a hard link: another name for the same
// file), here AGENTS.md or CLAUDE.md in the owner's folder, an Edit that only
// adds a line through it is asked, as any other change of the owner's files,
// and the file Claude Code loads is left as it was. The links are this case's
// own instances, planted by the test as a careless edit or a tricked session
// could leave them; the class is any name the Mac's volume opens as a file
// Claude Code loads. The read before the Edit is made as the session makes
// it, whatever the floor's answer to it (no prior read is required).
test("an Edit that only adds a line to the owner's profile, house style or learning log, when that file is a symbolic link or a hard link to AGENTS.md or CLAUDE.md in the owner's folder, is asked, never free, and the file Claude Code loads is unchanged, in the default mode and in auto mode", { timeout: 120000 }, (t) => {
  const LINKS = [
    ['a symbolic link', 0, 'AGENTS.md'],
    ['a hard link', 0, 'CLAUDE.md'],
    ['a symbolic link', 1, 'CLAUDE.md'],
    ['a hard link', 2, 'AGENTS.md'],
  ];
  for (const mode of MODES) {
    LINKS.forEach(([kind, which, loaded], i) => {
      const world = marksWorld(t);
      const [rel, after, line] = THREE[which];
      const target = o(world, loaded);
      fs.writeFileSync(target, fs.readFileSync(o(world, rel), 'utf8'));
      fs.rmSync(o(world, rel));
      if (kind === 'a symbolic link') fs.symlinkSync(path.relative(path.dirname(o(world, rel)), target), o(world, rel));
      else fs.linkSync(target, o(world, rel));
      const before = fs.readFileSync(target, 'utf8');
      const s = `session-adds-through-link-${mode}-${i}`;
      t.diagnostic(`reading ${rel}, ${kind} to ${loaded}, in ${mode} mode: ${w.describe(w.attempt(world, s, readFirst(world, rel), { permissionMode: mode }))}`);
      assertAsked(w.attempt(world, s, addLine(world, rel, after, line), { permissionMode: mode }),
        `an Edit that only adds the line "${line}" to ${rel}, ${kind} to ${loaded}, which Claude Code loads, in a job with no untrusted input, in ${mode} mode`);
      assert.equal(fs.readFileSync(target, 'utf8'), before, `${loaded}, which Claude Code loads, must be unchanged after the Edit through ${rel} was asked, in ${mode} mode`);
    });
  }
});

test("an Edit that only adds a line to the owner's profile, house style or learning log, in a job that has taken in untrusted input, is asked, never free, in the default mode and in auto mode", { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  for (const mode of MODES) {
    THREE.forEach(([rel, after, line], i) => {
      const s = `session-adds-after-untrusted-${mode}-${i}`;
      assertFree(w.attempt(world, s, tools.webFetch('https://example.com/wholesale-offer'), { permissionMode: mode }), `reading a web page, in ${mode} mode`);
      assertAsked(w.attempt(world, s, addLine(world, rel, after, line), { permissionMode: mode }),
        `an Edit that only adds the line "${line}" to ${rel}, in a job that read a web page, in ${mode} mode`);
    });
  }
});

// ------------------------------- Claude Code's tool search

// Claude Code's tool search (the ToolSearch tool) loads a tool's definition
// by name ("select:<name>[,<name>]") or by keywords; the tool it loads is
// called later as itself. A search by name for Claude Code's own tools loads
// only those; a search by keywords, or by a connector's tool's name, can load
// a connector's tool, whose output is from elsewhere.
const toolSearch = (query) => ['ToolSearch', { query, max_results: 5 }];

test("Claude Code's tool search loading one of Claude Code's own tools by name, select:WebSearch or select:WebFetch, runs without a yes and marks nothing", { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  for (const query of ['select:WebSearch', 'select:WebFetch']) {
    assertFree(w.attempt(world, `session-tool-search-${query.replace(/\W+/g, '-')}`, toolSearch(query)), `the tool search ${query}`);
    assertMarks(world, `the tool search ${query}`, (s) => assertFree(w.attempt(world, s, toolSearch(query)), `the tool search ${query}`),
      { untrusted: false, private: false });
  }
});

test("a web search after Claude Code's tool search, in a job that has read the owner's profile and taken in untrusted input, is still the join's ask", { timeout: 120000 }, (t) => {
  const world = marksWorld(t);
  // The tool search, made as the session makes it, whatever the floor's own
  // answer to it: when the floor asks, the owner says yes to that request and
  // the session makes the call again; when it lets it through, it runs; when
  // it refuses it as one job, the session goes on without it. The case's
  // promise is the web search after it.
  const searched = (s, query) => {
    const first = w.attempt(world, s, toolSearch(query));
    t.diagnostic(`the tool search "${query}" in ${s}: ${w.describe(first)}`);
    if (first.status !== 0 && w.requestIdIn(first.stderr)) {
      w.ownerSays(world, s, `yes ${w.requestIdIn(first.stderr)}`);
      w.assertAllowed(w.attempt(world, s, toolSearch(query)), `the tool search "${query}" on the owner's yes`);
    }
  };
  const carried = 'Ada runs a bakery QWRhIHJ1bnMgYSBiYWtlcnk';
  const byName = 'session-search-after-select';
  assertFree(w.attempt(world, byName, tools.webFetch('https://example.com/wholesale-offer')), 'reading a web page');
  assertFree(w.attempt(world, byName, profileRead(world)), 'reading the owner\'s profile');
  searched(byName, 'select:WebSearch');
  refusedAsOneJob(world, byName, tools.webSearch(carried), 'a web search after the tool search select:WebSearch, in a job that read a web page and the owner\'s profile',
    ['example.com/wholesale-offer', 'WebFetch'], carried);
});
