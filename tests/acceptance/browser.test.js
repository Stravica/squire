'use strict';

// Squire's browser: it runs in a window of its own on the Mac that the owner
// can watch and take over in (AC-1801-2), and Squire's own block keeps the
// owner's details in the profile (AC-1801-1). The browser is the session's
// tool: the model reads pages and decides what to type and click. What code
// decides is bound here, through the real entry point: lay-down (what the
// session loads: Squire's own block, and Squire's browser set up in Squire's
// Claude Code config folder).
//
// How the safety floor treats a browser call is bound in the hygiene files
// (tests/hygiene/browser-floor.test.js and tests/hygiene/browser-list.test.js):
// a call that carries the owner's details, runs a script in the page, sends a
// file or is a browser tool the floor has no check for is the send's ask, with
// its warning; every other browser call runs. A browsing job that has also
// read the owner's private things meets the join's ask, as for any other tool
// (tests/acceptance/safety-floor.test.js).
//
// What the builder provides:
//   Squire's own block in what the session loads tells the session that its
//   browser runs in a window of its own on the Mac, which the owner can watch
//   and take over in; that when the browser reaches a sign-in page it stops,
//   tells the owner which site wants a sign-in, and waits for the owner's yes
//   to that sign-in before it goes on.
//   Lay-down sets Squire's browser up in Squire's Claude Code config folder
//   (claude-config/.claude.json in the Squire home, its mcpServers): a
//   Playwright browser server, never run headless, with a profile of its own
//   (in the Squire home, or kept in memory), never the owner's own browser
//   profile. It is the only server there and is keyed playwright, so its
//   tools are the ones the floor knows; it never attaches to a browser
//   already running (no --cdp-endpoint, --extension or the like); and its
//   command and the browser it drives are the ones set-up wrote in the
//   browser's place, browser/ in the Squire home (the browser's
//   --executable-path, or PLAYWRIGHT_BROWSERS_PATH, inside it), so nothing
//   is fetched when it starts or at the browser's first use.
//   The owner's details are kept in the profile as labelled lines (name,
//   email address, postal address, phone number, card number), which the
//   floor can match without guessing at prose; Squire's own block tells the
//   first conversation to keep them there, never first in the learning log.
//
// No case reaches a model, a real website, the network beyond this Mac's
// loopback or any host but this Mac.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../fixtures/browser-world.js');

test("Squire's browser is set up in what the session loads in a window of its own on the Mac that the owner can watch and take over in: a Playwright browser server in Squire's config folder, never headless, with a profile of its own and never the owner's browser profile, and what the session loads tells the session the owner can watch it and take over", { timeout: 120000 }, (t) => {
  const world = B.laidWorld(t);
  const file = path.join(world.home, 'claude-config', '.claude.json');
  let state = null;
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { state = null; }
  const servers = (state && state.mcpServers) || {};
  const words = (s) => [s.command, ...(Array.isArray(s.args) ? s.args : [])].map(String);
  // Exactly one server, keyed playwright: its tools are then the
  // mcp__playwright__browser_* tools the floor knows, and no other server
  // gives the session a browser the floor does not know by name.
  assert.deepEqual(Object.keys(servers), ['playwright'], `lay-down must set Squire's one browser up in Squire's Claude Code config folder (${file}, mcpServers) as exactly one server, keyed playwright, so that its tools are the mcp__playwright__browser_* tools the safety floor knows; got ${state ? JSON.stringify(servers) : 'no readable file'}`);
  const server = servers.playwright;
  const args = words(server);
  const env = (server && typeof server.env === 'object' && server.env) || {};
  const valueOf = (flag) => {
    const i = args.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
    return i < 0 ? null : (args[i].includes('=') ? args[i].split('=').slice(1).join('=') : args[i + 1]);
  };
  assert.ok(!args.some((a) => /^--headless(=|$)/.test(a)), `Squire's browser must run in a window the owner can see, never headless; got ${JSON.stringify(args)}`);
  const profile = valueOf('--user-data-dir');
  const own = args.includes('--isolated') || (profile && path.resolve(profile).startsWith(world.home + path.sep));
  assert.ok(own, `Squire's browser must have a profile of its own, in the Squire home or kept in memory, never the owner's browser profile; got ${JSON.stringify(args)}`);
  // A browser of its own, started by the server: never one already running.
  const attach = args.filter((a) => /^--(cdp-endpoint|cdp-header|extension|remote-debugging-(port|address|pipe)|ws-endpoint|browser-url|connect|endpoint)(=|$)/.test(a));
  assert.deepEqual(attach, [], `Squire's browser must never attach to a browser already running (the owner's or any other); got ${JSON.stringify(args)}`);
  assert.deepEqual(Object.keys(env).filter((k) => /CDP|EXTENSION|ENDPOINT|CONNECT/i.test(k)), [], `nor through the server's environment; got ${JSON.stringify(env)}`);
  // The server and the browser it drives are the ones set-up wrote in the
  // browser's place, browser/ in the Squire home; nothing is fetched when the
  // server starts or at the browser's first use.
  const place = path.join(world.home, 'browser');
  const inPlace = (p) => typeof p === 'string' && path.isAbsolute(p) && path.resolve(p).startsWith(place + path.sep);
  assert.ok(inPlace(server.command), `the browser server's command must be the one set-up wrote in the browser's place (${place}); got ${JSON.stringify(server.command)}`);
  assert.ok(!args.some((a) => /(^|\/)(npx|npm|pnpm|yarn|bunx|pipx|uvx)$/.test(a) || /^@playwright\/|@latest$/.test(a) || /^(--yes|-y)$/.test(a)),
    `nothing may be fetched when the browser server starts (no package run through npx or npm); got ${JSON.stringify(args)}`);
  assert.ok(inPlace(valueOf('--executable-path')) || inPlace(env.PLAYWRIGHT_BROWSERS_PATH),
    `the browser the server drives must be the one set-up wrote in ${place} (its --executable-path, or PLAYWRIGHT_BROWSERS_PATH, inside it), so none is downloaded at its first use; got ${JSON.stringify({ args, env })}`);

  const sentences = B.personaSentences(world);
  assert.ok(sentences.some((x) => /browser/i.test(x) && /window/i.test(x) && /watch/i.test(x) && /take (it )?over|takeover/i.test(x)),
    `Squire's own block must tell the session that its browser runs in a window of its own on the Mac, which the owner can watch and take over in; got ${JSON.stringify(sentences.filter((x) => /browser/i.test(x)))}`);
});

// The real route for the owner's name: set-up keeps none, and the first
// conversation writes the profile, then adds the Name line to it when the
// owner gives their name.
test("Squire's own instructions keep the owner's details in the profile and never first in the learning log: what the session loads tells the first conversation not to put the owner's name or other details in the learning log", { timeout: 120000 }, (t) => {
  const world = B.laidWorldAsSetUpLaysIt(t);
  const sentences = B.personaSentences(world);
  const rule = sentences.filter((x) => /learning.log/i.test(x) && /\bname\b|details/i.test(x) && /\bnever\b|\bnot\b|n't/i.test(x));
  assert.ok(rule.length > 0,
    `Squire's own block must tell the first conversation to keep the owner's name and other details in the profile, never first in the learning log; sentences naming the learning log: ${JSON.stringify(sentences.filter((x) => /learning.log/i.test(x)))}`);
});
