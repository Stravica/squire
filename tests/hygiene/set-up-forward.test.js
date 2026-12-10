'use strict';

// Code hygiene for the wait before a window that asks the owner something:
// set-up's Windows.forward_last waits until the progress window left up was
// asked for Windows.START and Windows.FORWARD ago, returns at once when it
// was, when no
// progress window is up or when it has ended, and settles any hand-over still
// waiting first. Bound to no criterion. Runs set-up.py's own class with a
// stand-in process for the window; no window is drawn.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const SET_UP = path.join(w.CORE, 'tools', 'set-up.py');

function python(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-forward-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const driver = path.join(dir, 'driver.py');
  fs.writeFileSync(driver, [
    'import importlib.util, json, os, subprocess, sys, time',
    `spec = importlib.util.spec_from_file_location('set_up', ${JSON.stringify(SET_UP)})`,
    'm = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(m)',
    ...lines,
  ].join('\n') + '\n');
  const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, `the driver must run; stderr: ${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('forward_last waits until the progress window was asked for START and FORWARD ago, and no longer once it was', { timeout: 60000 }, (t) => {
  const got = python(t, [
    'win = m.Windows(lambda line: None)',
    "win.up = subprocess.Popen(['/bin/sleep', '10'])",
    'win.up_at = time.monotonic()',
    'a = time.monotonic(); win.forward_last(); fresh = time.monotonic() - a',
    'a = time.monotonic(); win.forward_last(); again = time.monotonic() - a',
    'win.up_at = time.monotonic() - 5',
    'a = time.monotonic(); win.forward_last(); old = time.monotonic() - a',
    'win.up.kill(); win.up.wait()',
    'win.up_at = time.monotonic()',
    'a = time.monotonic(); win.forward_last(); ended = time.monotonic() - a',
    'win.up = None',
    'a = time.monotonic(); win.forward_last(); none = time.monotonic() - a',
    'print(json.dumps({"forward": m.Windows.FORWARD, "start": m.Windows.START, "fresh": fresh, "again": again, "old": old, "ended": ended, "none": none}))',
  ]);
  assert.ok(got.forward >= 2.17 && got.start >= 0, `the wait must be at least the measured bound, 2.17 seconds; FORWARD is ${got.forward}, START ${got.start}`);
  const wait = got.forward + got.start;
  assert.ok(got.fresh >= wait - 0.05 && got.fresh < wait + 1, `a fresh progress window is waited for until START and FORWARD have passed; waited ${got.fresh}`);
  assert.ok(got.again < 0.2, `a progress window already up for FORWARD is not waited for again; waited ${got.again}`);
  assert.ok(got.old < 0.2 && got.ended < 0.2 && got.none < 0.2, `no wait when the window is old, ended or absent; waited ${JSON.stringify(got)}`);
});

test('forward_last settles a hand-over still waiting, closing the window before the one left up', { timeout: 60000 }, (t) => {
  const got = python(t, [
    'win = m.Windows(lambda line: None)',
    "before = subprocess.Popen(['/bin/sleep', '10'])",
    'closed = []',
    'win.pending.append((type("T", (), {"cancel": lambda s: None, "join": lambda s: None})(), lambda: (before.kill(), before.wait(), closed.append(True))))',
    'win.forward_last()',
    'print(json.dumps({"closed": closed, "pending": len(win.pending), "before": before.poll() is not None}))',
  ]);
  assert.deepEqual(got, { closed: [true], pending: 0, before: true }, `the waiting hand-over must be done first; got ${JSON.stringify(got)}`);
});
