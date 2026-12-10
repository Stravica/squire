'use strict';

// Code hygiene for the plan usage reader (core/tools/plan-usage.py and
// squire.PlanUsage), through its entry point, with a stand-in claude at the
// place Squire looks for it. Bound to no criterion. No case reaches a model.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const SCRIPT = path.join(w.CORE, 'tools', 'plan-usage.py');
const NOW = Math.floor(Date.now() / 1000);
const event = (type, utilization, resetsAt) => JSON.stringify({
  type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: type, utilization, resetsAt },
});
const BOTH = [
  JSON.stringify({ type: 'system', subtype: 'init' }),
  event('five_hour', 0.42, NOW + 3 * 3600),
  event('seven_day', 0.17, NOW + 4 * 86400),
  JSON.stringify({ type: 'result', subtype: 'success', result: 'ok' }),
].join('\n') + '\n';
const WEEK_ONLY = [event('seven_day', 0.63, NOW + 2 * 86400), JSON.stringify({ type: 'result', result: 'ok' })].join('\n') + '\n';

function setUp(t, answer) {
  const world = w.makeWorld();
  t.after(() => w.cleanUp(world));
  const fake = w.installFakeClaude(world, { answer });
  const run = (args = []) => w.runPython(world, SCRIPT, args, { cwd: world.owner });
  return { world, fake, run };
}

test('a read makes one small headless call in Squire\'s own folder, its output streamed, and says the week and the five hours as Claude Code gave them, kept as the usage snapshot on this Mac', { timeout: 60000 }, (t) => {
  const { world, fake, run } = setUp(t, BOTH);
  const r = run();
  assert.equal(r.status, 0, w.describe(r));
  assert.match(r.stdout, /This week: 17%/, w.describe(r));
  assert.match(r.stdout, /The last five hours: 42%/, w.describe(r));
  const calls = fake.calls();
  assert.equal(calls.length, 1, `one call; got ${JSON.stringify(calls)}`);
  const argv = calls[0].argv;
  assert.ok(argv.includes('-p') && argv.join(' ').includes('--output-format stream-json'), `a headless call, its output streamed; got ${JSON.stringify(argv)}`);
  assert.ok(calls[0].cwd.startsWith(world.home), `the call runs in Squire's own folder; got ${calls[0].cwd}`);
  const snapshot = JSON.parse(fs.readFileSync(path.join(world.home, 'runtime', 'usage.json'), 'utf8'));
  assert.equal(snapshot.source, 'claude-code');
  assert.equal(Math.round(snapshot.sevenDay.usedPercent), 17);
  assert.equal(Math.round(snapshot.fiveHour.usedPercent), 42);
});

test('when Claude Code gives only the week, the read says so plainly and points at /usage for the five hours', { timeout: 60000 }, (t) => {
  const { run } = setUp(t, WEEK_ONLY);
  const r = run();
  assert.equal(r.status, 0, w.describe(r));
  assert.match(r.stdout, /This week: 63%/, w.describe(r));
  assert.match(r.stdout, /did not give Squire the five-hour figure; type \/usage/, w.describe(r));
});

test('switched off, a read makes no call and points at /usage; switched on, it reads again', { timeout: 60000 }, (t) => {
  const { world, fake, run } = setUp(t, BOTH);
  const off = run(['off']);
  assert.equal(off.status, 0, w.describe(off));
  assert.equal(JSON.parse(fs.readFileSync(path.join(world.home, 'squire.json'), 'utf8')).planUsage, 'off');
  const r = run();
  assert.match(r.stdout, /switched off.*\/usage/s, w.describe(r));
  assert.equal(fake.calls().length, 0, 'no call while it is off');
  assert.equal(run(['on']).status, 0);
  run();
  assert.equal(fake.calls().length, 1, 'switched on, it reads again');
});

test('past the day\'s few reads, no call is made and the last reading is given with its time', { timeout: 120000 }, (t) => {
  const { fake, run } = setUp(t, BOTH);
  for (let i = 0; i < 6; i += 1) assert.equal(run().status, 0);
  const r = run();
  assert.equal(fake.calls().length, 6, 'six calls in a day at most');
  assert.match(r.stdout, /already read your plan's usage 6 times today/, w.describe(r));
  assert.match(r.stdout, /This week: 17%/, w.describe(r));
});

test('when Claude Code gives no usage figures, the read says why and points at /usage', { timeout: 60000 }, (t) => {
  const { run } = setUp(t, `${JSON.stringify({ type: 'result', result: 'ok' })}\n`);
  const r = run();
  assert.equal(r.status, 0, w.describe(r));
  assert.match(r.stdout, /could not read your plan's usage just now: Claude Code gave no usage figures/, w.describe(r));
  assert.match(r.stdout, /\/usage/, w.describe(r));
});
