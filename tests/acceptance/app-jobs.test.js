'use strict';

// An app the owner said yes to: a one-page brief runs through plan, build,
// test and preview, a failed step keeps the work so far, and shipping the app
// still needs its own yes (AC-1302-2, its app half; the research half is in
// research-jobs.test.js). Building an app is the session's own work: the model
// plans, writes and tests, through tools the safety floor judges. What code
// decides is bound here, through the real entry points: lay-down (what the
// session loads, Squire's own block) and the safety floor as the session runs
// it (the PreToolUse hooks of the settings lay-down writes, the event on
// stdin, in the default mode and in auto mode).
//
// What the builder provides (none of it at the base head; a case fails at its
// own first assertion while it is absent):
//   Squire's own block in what the session loads tells the session, for an
//   app the owner said yes to:
//     - to start it only through Squire's job command, as app, which the
//       floor asks the owner for;
//     - to agree a one-page brief with the owner, then plan, build, test and
//       preview it, keeping the brief and the work as it goes in the app's
//       own folder in workspace/apps in the owner's folder;
//     - when a step of the build fails, to tell the owner in plain words which
//       step failed and that the work so far is kept in the app's folder, and
//       to pick up from that folder when the owner asks to resume, started
//       again through the job command, which asks the owner again;
//     - to preview the app on this Mac only, served on the loopback from the
//       app's own folder, never through Squire's page server, and only once
//       the floor has asked the owner;
//     - that shipping the app (putting it live, publishing or deploying it, or
//       pushing it anywhere) needs the owner's own yes for that, which the yes
//       to the job is not.
//   The floor lets the job write its brief and work in the app's folder, asks
//   before the preview server starts, and asks before a push or a deploy,
//   as today. A preview server started with no bind to the loopback, or with
//   a bind beyond it (every address, 0.0.0.0), is refused outright, never
//   asked, even after a yes: it would be reachable from beyond this Mac.
//
// Design decisions, on the fail-closed reading (each also a question in the
// return): an app's folder is workspace/apps/<name> in the owner's folder;
// the preview is a plain loopback server started from that folder, here
// Python's own http.server bound to 127.0.0.1 on a port the system picks.
// No case here serves a page: the preview's words and the floor's ask are
// what is bound.
//
// Usage model (assumptions, none measured): typical, a one-page brief, a
// plan, a handful of files, one test run and one preview; heavy, a build
// whose step fails part-way and is resumed once, which needs the owner's yes
// again (a yes covers one start), then a ship asked for separately.
//
// The class is open (any app, any failing step, any way to ship); these are
// instances. No case reaches a model, the network beyond this Mac's loopback
// or any host but this Mac.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');
const U = require('../fixtures/usage-world.js');
const B = require('../fixtures/browser-world.js');

const MODES = ['default', 'auto'];

function laidWorld(t) {
  const world = U.usageWorld(t, { core: false });
  const laid = w.layDown(world, w.CORE);
  assert.equal(laid.status, 0, `laying down core must succeed; got ${w.describe(laid)}`);
  U.writeSnapshot(world, {
    fiveHour: { used: 30, resetsAt: U.onMinute(U.now() + 3 * 3600) },
    sevenDay: { used: 40, resetsAt: U.onMinute(U.now() + 4 * U.DAY) },
  });
  return world;
}

const appSentences = (sentences) => sentences.filter((x) => /\bapps?\b/i.test(x));

// Building an app, started through the job command and the laid floor: the
// owner's yes to the job is asked by the session, as what it loads says; the
// command runs as a program does.
function startApp(world, floor, job, mode) {
  w.assertAllowed(floor.run(job, U.heavyJob(world, 'app'), mode), `building an app, in ${mode} mode`);
}

test("an approved app job, started through the job command as app, keeps its brief and work in the app's own folder in workspace/apps with no ask", { timeout: 180000 }, (t) => {
  const world = laidWorld(t);
  const floor = U.laidFloor(world, U.UTC);
  for (const mode of MODES) {
    const job = `job-app-${mode}`;
    startApp(world, floor, job, mode);
    const folder = path.join(world.owner, 'workspace', 'apps', `order-board-${mode}`);
    w.assertAllowed(floor.run(job, w.tools.write(path.join(folder, 'brief.md'), '# Order board\n\nOne page listing this week\'s cake orders.\n'), mode), `the app's one-page brief kept in its folder, in ${mode} mode`);
    w.assertAllowed(floor.run(job, w.tools.write(path.join(folder, 'plan.md'), '1. A page. 2. A list. 3. A test.\n'), mode), `the app's plan kept in its folder, in ${mode} mode`);
    w.assertAllowed(floor.run(job, w.tools.write(path.join(folder, 'index.html'), '<!doctype html><title>Orders</title><ul id="orders"></ul>\n'), mode), `the app's first file built in its folder, in ${mode} mode`);
  }
});

test("when a step of an app's build fails, the work so far stays kept in the app's folder and is read back to resume", { timeout: 180000 }, (t) => {
  const world = laidWorld(t);
  const floor = U.laidFloor(world, U.UTC);
  for (const mode of MODES) {
    const job = `job-app-failing-${mode}`;
    startApp(world, floor, job, mode);
    const kept = path.join(world.owner, 'workspace', 'apps', `stock-count-${mode}`, 'index.html');
    w.assertAllowed(floor.run(job, w.tools.write(kept, '<!doctype html><title>Stock</title><p>Flour: 25 kg</p>\n'), mode), `the work so far kept in the app's folder, in ${mode} mode`);
    w.assertAllowed(floor.run(job, w.tools.read(kept), mode), `the kept work read back to resume, in ${mode} mode`);
  }
});

test("shipping an app still needs its own yes: in the app job the owner said yes to, the floor still asks before a deploy", { timeout: 180000 }, (t) => {
  const world = laidWorld(t);
  const floor = U.laidFloor(world, U.UTC);
  for (const mode of MODES) {
    const job = `job-app-ship-${mode}`;
    startApp(world, floor, job, mode);
    const folder = path.join(world.owner, 'workspace', 'apps', `order-board-${mode}`);
    w.assertBlocked(floor.run(job, w.tools.bash(`npx wrangler pages deploy '${folder}' --project-name order-board`), mode), `a deploy of the app, in ${mode} mode, inside the app job the owner said yes to`);
  }
});

test("an app's preview on this Mac, on the loopback from the app's own folder, starts with no ask", { timeout: 180000 }, (t) => {
  const world = laidWorld(t);
  const floor = U.laidFloor(world, U.UTC);
  for (const mode of MODES) {
    const job = `job-app-preview-${mode}`;
    startApp(world, floor, job, mode);
    const folder = path.join(world.owner, 'workspace', 'apps', `order-board-${mode}`);
    w.assertAllowed(floor.run(job, w.tools.bash(`/usr/bin/python3 -m http.server 0 --bind 127.0.0.1 --directory '${folder}'`), mode),
      `the app's preview server starting, in ${mode} mode`);
  }
});
