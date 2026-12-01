'use strict';

// Code hygiene for the voice-note reasons a conversation is told: core's
// VoiceNoteReasons reads the voice-notes job's record, words Squire's note
// with each name on one line and marks what each conversation was told, so
// each is told once per conversation and the told record holds digests,
// never a recording's name. Bound to no criterion. Runs core's own class from
// a driver, with a Squire home made in a folder of its own.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const LIB = path.join(w.CORE, 'lib');

test('each recording not turned into text is told to a conversation once, another conversation is told it too, a new reason is told again, and the told record names no recording', { timeout: 60000 }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'squire-test-voice-told-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, 'state'));
  const record = (reason) => fs.writeFileSync(path.join(home, 'state', 'voice-notes.json'), JSON.stringify({
    notTranscribed: { 'Shop meeting.wav': { reason, at: '2026-11-30T10:00:00Z' }, 'Line\nbreak.wav': { reason: 'too short', at: '2026-11-30T09:00:00Z' } },
  }));
  record('speech recognition is not available');
  const driver = path.join(home, 'driver.py');
  fs.writeFileSync(driver, [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(LIB)})`,
    'from squire import VoiceNoteReasons as V',
    `home = ${JSON.stringify(home)}`,
    'found = V.found(home)',
    'first = V.untold(home, "job-a", found)',
    'again = V.untold(home, "job-a", found)',
    'other = V.untold(home, "job-b", found)',
    'print(json.dumps({"found": [x[1] for x in found], "first": len(first), "again": len(again), "other": len(other), "lines": V.lines(found)}))',
  ].join('\n') + '\n');
  const run = () => {
    const r = spawnSync(w.PYTHON, ['-B', driver], { encoding: 'utf8', timeout: 30000, env: { PATH: '/usr/bin:/bin', HOME: home } });
    assert.equal(r.status, 0, `the driver must run; stderr: ${r.stderr}`);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const got = run();
  assert.deepEqual(got.found, ['Line\nbreak.wav', 'Shop meeting.wav'], 'oldest first');
  assert.deepEqual([got.first, got.again, got.other], [2, 0, 2]);
  assert.equal(got.lines.length, 3);
  assert.ok(got.lines.every((line) => !line.includes('\n')), 'each name on one line');
  assert.match(got.lines[1], /"Line\\nbreak\.wav"/);
  const told = fs.readFileSync(path.join(home, 'runtime', 'voice-notes-told.json'), 'utf8');
  assert.doesNotMatch(told, /Shop meeting|break\.wav/, 'the told record names no recording');
  record('the recording could not be read');
  const later = run();
  assert.deepEqual([later.first, later.again], [1, 0], 'a new reason for a recording is told again, once');
});
