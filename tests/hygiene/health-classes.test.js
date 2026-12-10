'use strict';

// Code hygiene for the health check's classified mode and the updater's
// reading of it: health.py classes each of its lines as a notice or a fault
// (a fault naming its area, a line of neither list a fault); the updater
// reads a classified line by its class, counts a line with no class or
// another class word as a fault, and still reads a plain line by its own
// lists. Bound to no criterion. Runs core's own classes from a driver.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const TOOLS = path.join(w.CORE, 'tools');

test('the health check classes its lines, and the updater counts faults by class, a line with no class or another class word as a fault, and a plain line by its lists', { timeout: 60000 }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-health-classes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const driver = path.join(dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, json, sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(w.CORE, 'lib'))})`,
    `sys.path.insert(0, ${JSON.stringify(TOOLS)})`,
    'def load(name, file):',
    '    spec = importlib.util.spec_from_file_location(name, file)',
    '    m = importlib.util.module_from_spec(spec)',
    '    spec.loader.exec_module(m)',
    '    return m',
    `health = load('squire_health', ${JSON.stringify(path.join(TOOLS, 'health.py'))})`,
    `update = load('squire_update', ${JSON.stringify(path.join(TOOLS, 'update.py'))})`,
    'H, L = health.HealthCheck, update.HealthLines',
    'lines = ["runner: the runner is not running", "backup: the nightly backup ran", "something new: hello"]',
    'classed = [H.classed(x) for x in lines]',
    'read = [L.classed(json.dumps(x)) for x in classed] + [L.classed("not json"), L.classed(json.dumps({"line": "x", "class": "remark"}))]',
    'print(json.dumps({',
    '  "classed": classed,',
    '  "notice": L.faults([{"line": "a", "class": "notice"}]),',
    '  "fault": L.faults([{"line": "a", "class": "fault", "area": "voice notes"}]),',
    '  "read": L.faults(read),',
    '  "plain": L.faults(["backup: ran", "runner: down", "what is this"]),',
    '}))',
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout: 30000, env: { PATH: '/usr/bin:/bin', HOME: dir } });
  assert.equal(r.status, 0, `the driver must run; stderr: ${r.stderr}`);
  const got = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(got.classed, [
    { line: 'runner: the runner is not running', class: 'fault', area: 'runner' },
    { line: 'backup: the nightly backup ran', class: 'notice' },
    { line: 'something new: hello', class: 'fault', area: 'unknown' },
  ]);
  assert.deepEqual(got.notice, []);
  assert.deepEqual(got.fault, ['voice notes']);
  assert.deepEqual(got.read, ['runner', 'unknown', 'unclassed']);
  assert.deepEqual(got.plain, ['runner', 'unknown']);
});
