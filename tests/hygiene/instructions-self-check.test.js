'use strict';

// Code hygiene for the check Squire runs on its own instructions
// (core/tools/health.py HealthCheck.instruction_lines), through the health
// check's entry point after a lay-down: every command the block Squire writes
// for the session names a Squire tool that is there; a missing one is named as
// a fault in the floor's area. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

function laidWorld(t) {
  const world = w.makeWorld();
  t.after(() => w.cleanUp(world));
  const laid = w.layDown(world, w.CORE);
  assert.equal(laid.status, 0, `laying down core must succeed; got ${w.describe(laid)}`);
  return world;
}

const health = (world, args = []) => w.runPython(world, path.join(world.home, 'core', 'tools', 'health.py'), args,
  { cwd: '/', env: { SQUIRE_HOME: world.home }, timeout: 60000 });
const named = (r) => r.stdout.split('\n').filter((l) => l.startsWith('instructions:'));

test('after a lay-down, every command Squire\'s instructions name is there, and the check names none', { timeout: 120000 }, (t) => {
  const world = laidWorld(t);
  const block = fs.readFileSync(path.join(world.home, 'claude-config', 'CLAUDE.md'), 'utf8');
  assert.ok((block.match(/\/usr\/bin\/python3 '/g) || []).length >= 10, 'the instructions name Squire\'s commands');
  assert.deepEqual(named(health(world)), [], 'no command is missing');
});

test('a tool the instructions name and core no longer holds is named, a fault in the floor\'s area, with the fix', { timeout: 120000 }, (t) => {
  const world = laidWorld(t);
  const gone = path.join(world.home, 'core', 'tools', 'check-ins.py');
  fs.rmSync(gone);
  const lines = named(health(world));
  assert.equal(lines.length, 1, `one line names it; got ${JSON.stringify(lines)}`);
  assert.ok(lines[0].includes(gone) && lines[0].includes('--request floor'), `it names the tool and the fix; got ${lines[0]}`);
  const classed = health(world, ['--classes']).stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .find((c) => c.line.startsWith('instructions:'));
  assert.deepEqual([classed.class, classed.area], ['fault', 'floor'], 'a fault in the floor\'s area');
});
