'use strict';

// Code hygiene for the safety floor's reading of Squire's website command
// and a site's preview (core/hooks/pre-tool-use.py WebsiteCommand and the
// Floor's deploy-target and money reading), through the laid floor as the
// session runs it: the set-up runs as a program does; a deploy after a
// preview the floor does not pin is asked with a note that the owner has not
// previewed it; a deploy route whose name is in a variable says it cannot
// tell where; a write to what the Cloudflare account pays is money's ask,
// and a plain read of it runs. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');
const U = require('../fixtures/usage-world.js');
const W = require('../fixtures/website-world.js');
const B = require('../fixtures/browser-world.js');

test('the set-up runs as a program does, in any spelling, and asks nothing in a job that holds no marks', { timeout: 120000 }, (t) => {
  const ctx = W.websiteWorld(t, { laid: true });
  const { world } = ctx;
  const floor = U.laidFloor(world, U.UTC);
  const tool = `/usr/bin/python3 '${W.websiteTool(world)}'`;
  const job = 'job-site-set-up-runs';
  for (const command of [`${tool} set-up ${W.ACCOUNT}`, `${tool} set-up ${W.ACCOUNT} --force`, `${tool} publish`]) {
    w.assertAllowed(floor.run(job, w.tools.bash(command)), command);
  }
});

test('a deploy after a preview the floor does not pin is asked, saying the owner has not previewed it; a deploy route with its name in a variable is asked, saying it cannot tell where', { timeout: 120000 }, (t) => {
  const ctx = W.websiteWorld(t, { laid: true });
  const { world } = ctx;
  const floor = U.laidFloor(world, U.UTC);
  const job = 'job-site-other-previews-asked';
  W.startSite(world, floor, job, 'default');
  const folder = W.writeSite(world, floor, job, 'ada-bakes', 'default');
  const deploy = w.tools.bash(W.deployCommand(world, folder, 'ada-bakes'));
  for (const command of [
    `python3 -m http.server 0 --bind 127.0.0.1 --directory '${folder}'`,
    `/usr/bin/python3 -m http.server 0 --bind 127.0.0.1 --directory '${folder}' --cgi`,
    `/usr/bin/python3 -m http.server 0 --bind 127.0.0.1 --directory '${path.dirname(folder)}'`,
  ]) {
    floor.run(job, w.tools.bash(command));
    const r = floor.run(job, deploy);
    w.assertBlocked(r, `the deploy after ${command}`);
    assert.notEqual(w.requestIdIn(r.stderr), null, `after ${command}: the deploy is asked; got ${w.describe(r)}`);
    assert.match(r.stderr, /has not previewed this folder/, `after ${command}: the ask says so; got ${w.describe(r)}`);
  }
  fs.mkdirSync(path.join(folder, 'img'));
  W.previewSite(world, floor, job, folder, 'default');
  fs.rmdirSync(path.join(folder, 'img'));
  assert.match(floor.run(job, deploy).stderr, /has not previewed this folder/, 'a folder gone from the site since its preview is a change');
  const pages = floor.run(job, w.tools.bash(`npx wrangler pages deploy '${folder}' --project-name="$PROJECT"`));
  w.assertBlocked(pages, 'a Pages deploy with its project in a variable');
  assert.notEqual(w.requestIdIn(pages.stderr), null, `it is asked; got ${w.describe(pages)}`);
  assert.match(pages.stderr, /cannot tell where/, `it says it cannot tell where; got ${w.describe(pages)}`);
});

test('a write to what the Cloudflare account pays is money\'s ask, its host read as the Mac does; a plain read of it runs; a script upload is the go-live ask', { timeout: 120000 }, (t) => {
  const ctx = W.websiteWorld(t, { laid: true });
  const { world } = ctx;
  const floor = U.laidFloor(world, U.UTC);
  const job = 'job-site-money-asked';
  const subscriptions = `https://api.cloudflare.com/client/v4/accounts/${W.ACCOUNT}/subscriptions`;
  for (const command of [
    `curl -sXPOST ${subscriptions} -d '{}'`,
    `curl --request=PUT 'HTTPS://API.CLOUDFLARE.COM./client/v4/accounts/${W.ACCOUNT}/subscriptions/one'`,
    `curl -X PATCH https://api.cloudflare.com/client/v4/zones/abcdabcdabcdabcdabcdabcdabcdabcd --json '{"plan":{"id":"pro"}}'`,
    `curl https://api.cloudflare.com/client/v4/user/billing/profile -F 'x=1'`,
    `node -e "fetch('${subscriptions}', { method: 'POST' })"`,
  ]) {
    const r = floor.run(job, w.tools.bash(command));
    w.assertBlocked(r, command);
    assert.notEqual(w.requestIdIn(r.stderr), null, `${command}: asked; got ${w.describe(r)}`);
    assert.match(r.stderr, /could spend your money/, `${command}: money's warning; got ${w.describe(r)}`);
  }
  for (const command of [`curl -s ${subscriptions}`, `curl -G ${subscriptions} -d page=1`, `wget -q -O - ${subscriptions}`]) {
    w.assertAllowed(floor.run(job, w.tools.bash(command)), command);
  }
  const upload = floor.run(job, w.tools.bash(`curl -X PUT https://api.cloudflare.com/client/v4/accounts/${W.ACCOUNT}/workers/scripts/ada-bakes -F 'metadata=@meta.json'`));
  assert.match(upload.stderr, /puts something live/, `a script upload is the go-live ask; got ${w.describe(upload)}`);
  assert.deepEqual(ctx.standIn.offLoopback(), [], 'no call left the loopback');
});

test('what the session loads names the website command in plain words, by the laid tool\'s path, never in a code span a placeholder could fill', { timeout: 60000 }, (t) => {
  const ctx = W.websiteWorld(t, { laid: true });
  const sites = B.personaSentences(ctx.world).filter((x) => /\bsites?\b/i.test(x) && /website[․.]py/.test(x));
  assert.ok(sites.length > 0, 'the site block names the website command');
  for (const x of sites) {
    assert.doesNotMatch(x, /`/, `the website command is never in a code span; got ${JSON.stringify(x)}`);
    assert.ok(x.includes(`/usr/bin/python3 '${W.websiteTool(ctx.world)}'`), `it is named by the laid tool's path; got ${JSON.stringify(x)}`);
  }
});
