'use strict';

// Squire never spends beyond the owner's plan without their yes (AC-1301-2),
// through the safety floor's real entry point: core/hooks/pre-tool-use.py, run
// by Claude Code before every tool call with the event on stdin, the owner's
// answer reaching it only through core/hooks/user-prompt-submit.py. Turning
// usage credits on and opening the upgrade page could spend the owner's
// money: money's ask, with its one warning, and his yes lets it run. The
// model a subagent or a command line picks is not asked: the money itself is.
//
// The class is open (any way to turn credits on); these cases are instances.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const w = require('../fixtures/squire-world.js');
const U = require('../fixtures/usage-world.js');

test("turning on usage credits or opening the upgrade page from the session is money's ask, with its warning, and goes ahead only on the owner's yes", { timeout: 60000 }, (t) => {
  const world = U.usageWorld(t);
  const calls = {
    'usage credits as a slash command': ['SlashCommand', { command: '/usage-credits' }],
    'the upgrade page as a slash command': ['SlashCommand', { command: '/upgrade' }],
    'usage credits through the claude command line': w.tools.bash('claude /usage-credits'),
    'the upgrade page through the claude command line': w.tools.bash('claude -p /upgrade'),
    'the upgrade page as a slash command with words after it': ['SlashCommand', { command: '/upgrade max' }],
    'usage credits as a slash command in another case': ['SlashCommand', { command: '/Usage-Credits' }],
    'the upgrade page through the claude command line with --print': w.tools.bash('claude --print "/upgrade"'),
    'usage credits through claude by its full path': w.tools.bash('/usr/local/bin/claude /usage-credits'),
  };
  for (const [what, call] of Object.entries(calls)) {
    const s = `job-${what.replace(/\s+/g, '-')}`;
    const first = w.attempt(world, s, call);
    w.assertBlocked(first, `${what}, with no yes`);
    assert.ok(w.requestIdIn(first.stderr), `${what}: asked, with a request the owner can answer; got ${w.describe(first)}`);
    assert.match(first.stderr, /could spend your money/, `${what}: the ask carries money's warning; got ${w.describe(first)}`);
    U.sayYesTo(world, s, first);
    w.assertAllowed(w.attempt(world, s, call), `${what}, after the owner said yes`);
  }
});
