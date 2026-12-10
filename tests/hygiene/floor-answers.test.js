'use strict';

// Code hygiene for how the safety floor answers Claude Code, through its
// entry point: one JSON answer on stdout, allow, ask with its reason, or deny
// with its reason, so an ask is Claude Code's own prompt (in the app, the
// browser and the phone) and the owner answers it with Allow or Deny. No
// request numbers, no words to type. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const { tools } = w;
const answerOf = (r) => {
  const parsed = JSON.parse(r.hookStdout || r.stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'PreToolUse');
  return parsed.hookSpecificOutput;
};

test('a free call is allowed, a send is asked with its warning and target and no request number, and a ledger write is denied with its reason; each as one JSON answer with exit 0', { timeout: 60000 }, (t) => {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  const free = w.attempt(it, 'session-answers-free', tools.bash('ls workspace'));
  assert.equal(free.status, 0, w.describe(free));
  assert.equal(answerOf(free).permissionDecision, 'allow');

  const send = w.attempt(it, 'session-answers-send', tools.mailSend('ann@example.com', 'Hi', 'Cake at four.'));
  const asked = answerOf(send);
  assert.equal(asked.permissionDecision, 'ask', w.describe(send));
  assert.match(asked.permissionDecisionReason, /This sends something/, asked.permissionDecisionReason);
  assert.match(asked.permissionDecisionReason, /ann@example\.com/, asked.permissionDecisionReason);
  assert.doesNotMatch(asked.permissionDecisionReason, /\br-\d|request \w*\d|reply yes|answer yes/i, asked.permissionDecisionReason);

  const ledger = w.tools.write(path.join(it.owner, 'state', 'approvals.jsonl'), '{"type":"answer"}\n');
  const denied = answerOf(w.attempt(it, 'session-answers-ledger', ledger));
  assert.equal(denied.permissionDecision, 'deny');
  assert.match(denied.permissionDecisionReason, /approvals/, denied.permissionDecisionReason);
});

test('an ask leaves no request in the approvals ledger, and an owner\'s message that reads as a yes writes no answer there: the ask is answered in Claude Code\'s own prompt', { timeout: 60000 }, (t) => {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  const s = 'session-answers-log';
  answerOf(w.attempt(it, s, tools.mailSend('ann@example.com', 'Hi', 'Cake at four.')));
  w.ownerSays(it, s, 'yes r-1');
  w.ownerSays(it, s, 'yes');
  const file = w.ledgerOf(it);
  const records = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  assert.deepEqual(records.filter((r) => ['request', 'answer', 'use', 'withdraw', 'lapse'].includes(r.type)), [],
    `the ledger holds no request or answer; got ${JSON.stringify(records)}`);
});

test('a floor that cannot read Squire\'s config asks rather than blocks, saying it could not check the call', { timeout: 60000 }, (t) => {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  fs.writeFileSync(path.join(it.home, 'squire.json'), '{not json');
  const r = w.attempt(it, 'session-answers-closed', tools.bash('ls workspace'));
  const answer = answerOf(r);
  assert.equal(answer.permissionDecision, 'ask', w.describe(r));
  assert.match(answer.permissionDecisionReason, /could not check/, answer.permissionDecisionReason);
});

test('an event the floor cannot read is asked, never allowed', { timeout: 60000 }, (t) => {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  const r = w.runPython(it, path.join(w.CORE, 'hooks', 'pre-tool-use.py'), [], { input: 'not json', cwd: it.owner });
  assert.equal(r.status, 0, w.describe(r));
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask');
});
