'use strict';

// Code hygiene for the two requests that run on the owner's yes in Claude
// Code's own prompt and hand their work to the scheduler: a known fix
// (core/tools/health.py --request) keeps the fix wanted, and a support ticket
// (core/tools/ticket.py --send) is approved only while it is exactly what
// the floor showed. Each through its own command line. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const tool = (name) => path.join(w.CORE, 'tools', name);
const wantedOf = (world) => {
  const file = path.join(world.home, 'runtime', 'fixes-wanted.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};

test('a known fix asked for is kept as wanted with its time, an unknown one is refused, and the asks kept are capped at fifty', { timeout: 120000 }, (t) => {
  const world = w.makeWorld();
  t.after(() => w.cleanUp(world));
  const unknown = w.runPython(world, tool('health.py'), ['--request', 'everything'], { cwd: world.root });
  assert.equal(unknown.status, 2, w.describe(unknown));
  assert.equal(wantedOf(world), null, 'an unknown fix keeps nothing');

  const before = Math.floor(Date.now() / 1000);
  const r = w.runPython(world, tool('health.py'), ['--request', 'floor'], { cwd: world.root });
  assert.equal(r.status, 0, w.describe(r));
  assert.match(r.stdout, /within a minute/, w.describe(r));
  const kept = wantedOf(world);
  assert.equal(kept.wanted.length, 1, JSON.stringify(kept));
  assert.equal(kept.wanted[0].fault, 'floor');
  assert.ok(kept.wanted[0].at >= before - 1 && kept.wanted[0].at <= before + 60, JSON.stringify(kept));

  for (let i = 0; i < 52; i += 1) {
    const again = w.runPython(world, tool('health.py'), ['--request', 'runner'], { cwd: world.root });
    assert.equal(again.status, 0, w.describe(again));
  }
  const many = wantedOf(world);
  assert.equal(many.wanted.length, 53, 'every wish waits for the scheduler');
  assert.equal(many.asked.length, 50, 'the asks kept for the health check are capped at fifty');
});

test('a support ticket is approved only by an id of the right shape that waits in the outbox and that the floor showed as it is now', { timeout: 120000 }, (t) => {
  const world = w.makeWorld();
  t.after(() => w.cleanUp(world));
  const send = (id) => w.runPython(world, tool('ticket.py'), ['--send', id], { cwd: world.root });

  const badId = send('t-NOT-AN-ID');
  assert.equal(badId.status, 2, w.describe(badId));

  const id = `t-${'a'.repeat(32)}`;
  const missing = send(id);
  assert.equal(missing.status, 1, w.describe(missing));
  assert.match(missing.stderr, /nothing was sent/, w.describe(missing));

  // A ticket in the outbox that the floor never showed.
  const outbox = path.join(world.home, 'outbox');
  fs.mkdirSync(outbox, { recursive: true, mode: 0o700 });
  const bytes = '{"ticketId":"' + id + '"}\n';
  fs.writeFileSync(path.join(outbox, `${id}.json`), bytes);
  const digest = w.sha256(Buffer.from(bytes));
  fs.writeFileSync(path.join(outbox, `${id}.state.json`), JSON.stringify({ attempts: [], digest, request: null }) + '\n');
  const unshown = send(id);
  assert.equal(unshown.status, 1, w.describe(unshown));
  assert.match(unshown.stderr, /not as Squire last showed it/, w.describe(unshown));
  const state = JSON.parse(fs.readFileSync(path.join(outbox, `${id}.state.json`), 'utf8'));
  assert.equal(state.request, null, 'a ticket the floor never showed is not approved');
});
