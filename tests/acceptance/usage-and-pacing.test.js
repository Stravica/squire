'use strict';

// Squire knows the owner's Claude plan and usage, and paces itself
// (AC-1301-1), through the real entry points: set-up's app as Finder runs it
// (the installer world), Claude Code's status line command exactly as core's
// settings set it, Squire's job command (core/tools/heavy-job.py) for a big
// job's start, and the prompt hook (core/hooks/user-prompt-submit.py) on the
// owner's messages. The design record for plan awareness and the heavy-job
// gate (ADR-006) names the paths, the records and the key words read here;
// the rest of the wording is the builder's.
//
// Usage model for the thresholds (every figure an assumption, none measured;
// ADR-006's consequences):
//   typical  a Pro owner with a few light conversations a day and about one
//            big job a week: five-hour window 30 to 60%, weekly 20 to 50%.
//            Cases use five-hour 35% and weekly 40%: nothing could wait, no
//            weekly line.
//   heavy    a deep research and an app build on the same day beside everyday
//            chat: five-hour 85 to 100% two or three times a week, weekly past
//            70% by mid-week. Cases use five-hour 85% and weekly 75%: the big
//            job could wait, with the reset time, the weekly line once a day.
//   unknown  no snapshot, or one older than an hour (a session idle for an
//            hour, or a status line that never ran): the job command says
//            Squire has no recent reading of the plan's usage.
// The thresholds are strictly above: 80% of the five-hour window, 70% of the
// weekly window. A job that can wait is a big job (ADR-006 line 4).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const w = require('../fixtures/squire-world.js');
const I = require('../fixtures/installer-world.js');
const U = require('../fixtures/usage-world.js');

const { TITLES } = I;

test("the plan the owner declares at set-up is asked once and kept in the owner's squire.json", { timeout: 420000 }, async (t) => {
  // The owner's answer is Max, not the world's default Pro, so the kept value can only be the one declared.
  const iw = I.makeInstallerWorld(t, { mac: { answers: { [TITLES.plan]: 'Max' } } });
  const run = await I.runApp(iw, { killWhen: (x) => I.doneSteps(x).includes('ownerFolder') });
  assert.ok(I.doneSteps(iw).includes('ownerFolder'), `set-up must reach the owner's folder; got ${I.describeRun(run)}`);
  const config = I.ownerConfig(iw);
  assert.ok(config, `the owner's squire.json must exist in ~/Squire; got ${I.describeRun(run)}`);
  assert.equal(config.claudePlan, 'Max',
    `the owner's squire.json must keep the plan the owner declared as claudePlan (the design record's line 1); it holds ${JSON.stringify(config)}`);
  assert.equal(I.dialogsTitled(run, TITLES.plan).length, 1, `the plan must be asked once in set-up; got ${I.describeRun(run)}`);
  assert.equal(config.squireName, 'Juniper', 'the name kept beside it');

  // Set-up run again over it: the plan is not asked again, and the plan kept is the one first declared.
  const again = await I.runApp(iw, { killWhen: (x) => I.doneSteps(x).includes('layDown') });
  assert.equal(I.dialogsTitled(again, TITLES.plan).length, 0, `set-up run again must not ask the plan again; got ${I.describeRun(again)}`);
  const kept = I.ownerConfig(iw);
  assert.equal(kept && kept.claudePlan, 'Max',
    `set-up run again must keep the plan first declared as claudePlan, not ask it, drop it or overwrite it; it holds ${JSON.stringify(kept)}`);

  // Another owner declares "I'm not sure": the word chosen is kept exactly as the window gives it.
  const unsure = I.makeInstallerWorld(t, { mac: { answers: { [TITLES.plan]: "I'm not sure" } } });
  const unsureRun = await I.runApp(unsure, { killWhen: (x) => I.doneSteps(x).includes('ownerFolder') });
  assert.ok(I.doneSteps(unsure).includes('ownerFolder'), `set-up with "I'm not sure" must reach the owner's folder; got ${I.describeRun(unsureRun)}`);
  const unsureConfig = I.ownerConfig(unsure);
  assert.equal(unsureConfig && unsureConfig.claudePlan, "I'm not sure",
    `the owner's squire.json must keep the plan declared, "I'm not sure", exactly; it holds ${JSON.stringify(unsureConfig)}`);
  assert.equal(I.dialogsTitled(unsureRun, TITLES.plan).length, 1, `the plan must be asked once in set-up; got ${I.describeRun(unsureRun)}`);
});

test("the usage snapshot: the status line command core's settings set writes runtime/usage.json with the model, the context used, both windows and their resets and the time, and nothing else", { timeout: 60000 }, (t) => {
  const world = U.usageWorld(t);
  const fiveReset = U.now() + 3 * 3600;
  const weekReset = U.now() + 4 * U.DAY;
  const before = U.now();
  const r = U.runStatusLine(world, U.statusInput(world, {
    context: 41, rateLimits: { fiveHour: { used: 23.5, resetsAt: fiveReset }, sevenDay: { used: 41.2, resetsAt: weekReset } },
  }));
  assert.equal(r.status, 0, `the status line command must exit 0; got ${w.describe(r)}`);
  const snap = U.readSnapshot(world);
  assert.ok(snap, `the status line command must write runtime/usage.json in the Squire home; got ${w.describe(r)}`);
  assert.deepEqual(Object.keys(snap).sort(), ['at', 'contextUsedPercent', 'fiveHour', 'model', 'sevenDay'],
    `the snapshot holds exactly the model, the context used, both windows and the time; got ${JSON.stringify(snap)}`);
  assert.equal(snap.model, 'claude-opus-5-5');
  assert.equal(snap.contextUsedPercent, 41);
  assert.deepEqual(snap.fiveHour, { usedPercent: 23.5, resetsAt: fiveReset });
  assert.deepEqual(snap.sevenDay, { usedPercent: 41.2, resetsAt: weekReset });
  assert.ok(snap.at >= before - 1 && snap.at <= U.now() + 1, `at is when it was written, in seconds since 1970; got ${snap.at}`);
  const text = fs.readFileSync(U.snapshotFile(world), 'utf8');
  for (const kept of ['job-status', world.transcript, world.owner, '550e8400', 'total_cost_usd', '0.01234', 'Juniper']) {
    assert.ok(!text.includes(kept), `the snapshot must hold no session id, path, prompt, name or cost; it holds ${JSON.stringify(kept)}`);
  }
  assert.equal(fs.statSync(U.snapshotFile(world)).mode & 0o777, 0o600, 'the snapshot is readable by its user only');

  // Before the first response (or on a plan without it) rate_limits is absent: both windows unknown.
  U.runStatusLine(world, U.statusInput(world, { context: 3, rateLimits: null }));
  let now = U.readSnapshot(world);
  assert.equal(now.fiveHour, null, `an absent five-hour window is null; got ${JSON.stringify(now)}`);
  assert.equal(now.sevenDay, null, `an absent weekly window is null; got ${JSON.stringify(now)}`);
  assert.equal(now.contextUsedPercent, 3);
  // A window can be absent on its own.
  U.runStatusLine(world, U.statusInput(world, { context: 12, rateLimits: { fiveHour: { used: 64, resetsAt: fiveReset } } }));
  now = U.readSnapshot(world);
  assert.deepEqual(now.fiveHour, { usedPercent: 64, resetsAt: fiveReset });
  assert.equal(now.sevenDay, null, `the weekly window absent on its own is null; got ${JSON.stringify(now)}`);
  // A window whose used_percentage is not a number is written null.
  U.runStatusLine(world, U.statusInput(world, {
    context: 14, rateLimits: { fiveHour: { used: null, resetsAt: fiveReset }, sevenDay: { used: 41.2, resetsAt: weekReset } },
  }));
  now = U.readSnapshot(world);
  assert.equal(now.fiveHour, null, `a five-hour used_percentage that is null is written as a null window; got ${JSON.stringify(now)}`);
  assert.deepEqual(now.sevenDay, { usedPercent: 41.2, resetsAt: weekReset }, `the other window stays as read; got ${JSON.stringify(now)}`);

  // Input it cannot read changes nothing and still exits 0: the snapshot only ages.
  const bytes = fs.readFileSync(U.snapshotFile(world));
  const bad = U.runStatusLine(world, '{"model": {"id": "claude-opus-5-5"}, "rate_limits": ');
  assert.equal(bad.status, 0, `input that is not JSON must still exit 0; got ${w.describe(bad)}`);
  assert.deepEqual(fs.readFileSync(U.snapshotFile(world)), bytes, 'input that is not JSON leaves the snapshot as it was');
});

// A big job's start through Squire's job command, as the session runs it: it
// prints which job starts and the plan's usage, for the session to tell the
// owner before the job starts.
function bigJob(world, kind) {
  const r = w.runPython(world, U.heavyJobScript(world), [kind], { env: U.UTC });
  assert.equal(r.status, 0, `Squire's job command (${kind}) must exit 0; got ${w.describe(r)}`);
  return r.stdout;
}

test('pacing: above 80% of the five-hour window or 70% of the weekly window the job command says a big job could wait, naming the usage and when the allowance resets; below both it says nothing of waiting', { timeout: 60000 }, (t) => {
  const fiveReset = U.onMinute(U.now() + 2 * 3600 + 600);
  const weekReset = U.onMinute(U.now() + 3 * U.DAY + 1200);

  // Typical: five-hour 35%, weekly 40%.
  const calm = U.usageWorld(t);
  U.writeSnapshot(calm, { fiveHour: { used: 35, resetsAt: fiveReset }, sevenDay: { used: 40, resetsAt: weekReset } });
  const quiet = bigJob(calm, 'research');
  assert.match(quiet, /deep research/i, `the command names the job; got ${JSON.stringify(quiet)}`);
  assert.ok(quiet.includes('35%') && quiet.includes('40%'), `the command names the usage of both windows; got ${JSON.stringify(quiet)}`);
  assert.doesNotMatch(quiet, /could wait/i, `below both thresholds nothing could wait; got ${JSON.stringify(quiet)}`);

  // Heavy, five-hour: 85%, the weekly window calm.
  const busy = U.usageWorld(t);
  U.writeSnapshot(busy, { fiveHour: { used: 85, resetsAt: fiveReset }, sevenDay: { used: 40, resetsAt: weekReset } });
  const deferred = bigJob(busy, 'research');
  assert.match(deferred, /could wait/i, `above 80% of the five-hour window the job could wait; got ${JSON.stringify(deferred)}`);
  assert.ok(deferred.includes(U.hhmm(fiveReset)), `it says when the five-hour allowance resets (${U.hhmm(fiveReset)}); got ${JSON.stringify(deferred)}`);
  assert.ok(deferred.includes('85%'), `it names the five-hour usage; got ${JSON.stringify(deferred)}`);

  // Heavy, weekly: 75%, the five-hour window calm.
  const week = U.usageWorld(t);
  U.writeSnapshot(week, { fiveHour: { used: 20, resetsAt: fiveReset }, sevenDay: { used: 75, resetsAt: weekReset } });
  const weekly = bigJob(week, 'app');
  assert.match(weekly, /could wait/i, `above 70% of the weekly window the job could wait; got ${JSON.stringify(weekly)}`);
  assert.ok(weekly.includes(U.hhmm(weekReset)), `it says when the weekly allowance resets (${U.hhmm(weekReset)}); got ${JSON.stringify(weekly)}`);
  assert.ok(weekly.includes('75%'), `it names the weekly usage; got ${JSON.stringify(weekly)}`);
});

test("usage that is stale (older than an hour), missing or unreadable is unknown: the job command says Squire has no recent reading and how to get one, and an unknown reading says nothing of waiting", { timeout: 60000 }, (t) => {
  const fiveReset = U.onMinute(U.now() + 3600);
  const NONE = /no recent reading/i;
  const known = U.usageWorld(t);
  U.writeSnapshot(known, { fiveHour: { used: 35, resetsAt: fiveReset }, sevenDay: { used: 40, resetsAt: U.now() + 3 * U.DAY }, age: 600 });
  assert.doesNotMatch(bigJob(known, 'site'), NONE, 'a snapshot ten minutes old is known');

  const missing = U.usageWorld(t);
  const none = bigJob(missing, 'site');
  assert.match(none, NONE, `with no snapshot the command says there is no recent reading; got ${JSON.stringify(none)}`);
  assert.match(none, /\/usage/, `it says how to read the usage; got ${JSON.stringify(none)}`);

  const old = U.usageWorld(t);
  U.writeSnapshot(old, { fiveHour: { used: 85, resetsAt: fiveReset }, sevenDay: { used: 40, resetsAt: U.now() + 3 * U.DAY }, age: 2 * 3600 });
  const stale = bigJob(old, 'site');
  assert.match(stale, NONE, `a snapshot two hours old is unknown; got ${JSON.stringify(stale)}`);
  assert.doesNotMatch(stale, /could wait/i, `a stale reading defers nothing; got ${JSON.stringify(stale)}`);

  const edge = U.usageWorld(t);
  U.writeSnapshot(edge, { fiveHour: { used: 35, resetsAt: fiveReset }, sevenDay: { used: 40, resetsAt: U.now() + 3 * U.DAY }, age: 3600 + 120 });
  assert.match(bigJob(edge, 'site'), NONE, 'a snapshot an hour and two minutes old is unknown');

  const garbled = U.usageWorld(t);
  fs.mkdirSync(U.runtimeDir(garbled), { recursive: true });
  fs.writeFileSync(U.snapshotFile(garbled), '{"at": 1, "fiveHour": {"usedPercent": 85');
  const unreadable = bigJob(garbled, 'site');
  assert.match(unreadable, NONE, `a snapshot that is not JSON is unknown; got ${JSON.stringify(unreadable)}`);
  assert.doesNotMatch(unreadable, /could wait/i, 'a snapshot that is not JSON defers nothing');
  const shaped = U.usageWorld(t);
  U.writeSnapshot(shaped, { fiveHour: { used: '85', resetsAt: fiveReset }, sevenDay: { used: 40, resetsAt: U.now() + 3 * U.DAY } });
  const wrong = bigJob(shaped, 'site');
  assert.match(wrong, NONE, `a percentage written as a string is unknown; got ${JSON.stringify(wrong)}`);
  assert.doesNotMatch(wrong, /could wait/i, 'a snapshot not of the fixed shape defers nothing');
});

test('pacing: above 70% of the weekly window Squire tells the owner once a day, on their message, and not below it', { timeout: 60000 }, (t) => {
  const weekReset = U.onMinute(U.now() + 3 * U.DAY);
  // Typical: weekly 40%.
  const calm = U.usageWorld(t);
  U.writeSnapshot(calm, { fiveHour: { used: 35, resetsAt: U.now() + 3600 }, sevenDay: { used: 40, resetsAt: weekReset } });
  const quiet = w.ownerSays(calm, 'job-calm', 'What is on the list for today?', { env: U.UTC });
  assert.doesNotMatch(quiet.stdout, /weekly/i, `below 70% of the weekly window there is no weekly line; got ${w.describe(quiet)}`);

  // Heavy: weekly 75%.
  const busy = U.usageWorld(t);
  U.writeSnapshot(busy, { fiveHour: { used: 35, resetsAt: U.now() + 3600 }, sevenDay: { used: 75, resetsAt: weekReset } });
  const first = w.ownerSays(busy, 'job-busy', 'What is on the list for today?', { env: U.UTC });
  assert.match(first.stdout, /weekly/i, `above 70% of the weekly window Squire says so on the owner's message; got ${w.describe(first)}`);
  assert.ok(first.stdout.includes('75%'), `the weekly line names the usage; got ${w.describe(first)}`);
  assert.match(first.stdout, /Squire's own code/, `the weekly line is Squire's own note, not a message from anyone; got ${w.describe(first)}`);
  const second = w.ownerSays(busy, 'job-busy', 'And after that?', { env: U.UTC });
  assert.doesNotMatch(second.stdout, /weekly/i, `the weekly line comes once a day, not on every message; got ${w.describe(second)}`);
  const otherJob = w.ownerSays(busy, 'job-later', 'Anything else today?', { env: U.UTC });
  assert.doesNotMatch(otherJob.stdout, /weekly/i, `once a day means once a day, in any job; got ${w.describe(otherJob)}`);
});

