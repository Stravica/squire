'use strict';

// Code hygiene for how the app's executable hands set-up to a process of its
// own, the holder: the process Finder launched ends once the holder has
// set-up's lock, the holder and not the launched process holds it, a kill
// reaches the holder, and a holder whose launching process is killed before
// the hand-over ends too and leaves no window up. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const s = require('../fixtures/session-world.js');
const I = require('../fixtures/installer-world.js');

test("the launched process ends once the holder has set-up's lock, the holder alone holds it, and a kill reaches the holder", { timeout: 200000 }, async (t) => {
  const iw = I.makeInstallerWorld(t, { mac: { answers: { [I.TITLES.name]: { hang: true } } } });
  const app = I.startApp(iw);
  t.after(() => app.kill());
  const waiting = await s.waitFor(() => I.readJsonLines(iw.dialogsFile).some((d) => d.title === I.TITLES.name), 150000, 200);
  assert.ok(waiting, 'set-up must reach the naming window');
  assert.ok(app.exited(), 'the launched process must have ended once set-up was handed over');
  const holders = I.lockHolders(iw);
  assert.ok(holders && holders.length === 1 && holders[0] !== app.pid,
    `one process, not the launched one, must hold set-up's lock; read ${JSON.stringify(holders)} against the launched ${app.pid}`);
  await app.kill();
  assert.equal(I.lockHolders(iw), null, "a kill must reach the holder and leave set-up's lock free");
});

test('a holder whose launching process is killed before the hand-over ends too and leaves no window up', { timeout: 120000 }, async (t) => {
  const iw = I.makeInstallerWorld(t, { mac: { answers: { [I.TITLES.plan]: { hang: true } } } });
  const app = I.startApp(iw);
  t.after(() => app.kill());
  const asking = await s.waitFor(() => I.readJsonLines(iw.dialogsFile).some((d) => d.title === I.TITLES.plan), 60000, 100);
  assert.ok(asking, 'set-up must reach the plan window');
  assert.equal(app.exited(), null, 'before the one yes no lock is held, so set-up is not yet handed over');
  try { process.kill(-app.pid, 'SIGKILL'); } catch (e) { /* gone */ }
  const closed = await s.waitFor(() => I.windowTimeline(iw).every((x) => x.closed !== null), 15000, 200);
  assert.ok(closed, `no window may be left up once the launching process is killed before the hand-over; up: ${JSON.stringify(I.windowTimeline(iw).filter((x) => x.closed === null).map((x) => x.title))}`);
});
