'use strict';

// Code hygiene for the runner's reading of its server's status lines:
// Runner.DISCONNECTED takes a line as a disconnection only when the status
// word stands in the status position after a mark that is not the connected
// mark, so a session title that is only that word, printed after the
// connected mark, is never one. Bound to no criterion. Loads the runner from
// a driver and asks its pattern of each line.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const RUNNER = path.join(w.CORE, 'tools', 'runner.py');

test('a status word after the connected mark is a title, never a disconnection; after any other mark, or none, it is one', { timeout: 60000 }, (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-runner-line-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const lines = ['·✔︎· Disconnected · folder', '·✔︎· reconnecting', '·✓· Disconnected · folder', '·✗· Disconnected · folder',
    '·|· Reconnecting · folder', 'Disconnected', '·✗· Disconnected from the plan · folder', '·✔︎· Connected · folder'];
  const driver = path.join(dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, json, sys',
    `spec = importlib.util.spec_from_file_location('runner', ${JSON.stringify(RUNNER)})`,
    'm = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(m)',
    `print(json.dumps([bool(m.Runner.DISCONNECTED.search(line)) for line in ${JSON.stringify(lines)}]))`,
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout: 60000, cwd: dir, env: { PATH: '/usr/bin:/bin', HOME: dir } });
  assert.equal(r.status, 0, `the driver must run; stderr: ${r.stderr}`);
  assert.deepEqual(JSON.parse(r.stdout.trim()), [false, false, false, true, true, true, false, false]);
});
