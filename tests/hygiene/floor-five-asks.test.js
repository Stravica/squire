'use strict';

// Code hygiene for the safety floor's five asks and two marks
// (core/hooks/pre-tool-use.py Floor.judge and Floor.settle) and the owner's
// switch for each ask (core/tools/approvals.py), through the floor's entry
// point. Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../fixtures/squire-world.js');

const { tools } = w;
const APPROVALS = path.join(w.CORE, 'tools', 'approvals.py');

function world(t) {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  return it;
}

let jobs = 0;
const fresh = () => `session-hygiene-five-${(jobs += 1)}`;

function asked(it, s, call, what, warning) {
  const r = w.attempt(it, s, call);
  w.assertBlocked(r, what);
  assert.ok(w.requestIdIn(r.stderr), `${what}: asked, with a request; got ${w.describe(r)}`);
  if (warning) assert.match(r.stderr, warning, `${what}: its one warning; got ${w.describe(r)}`);
  return r;
}

test('an ordinary job that runs programs, makes files and reads asks nothing', { timeout: 120000 }, (t) => {
  const it = world(t);
  const s = fresh();
  const o = (rel) => path.join(it.owner, rel);
  for (const call of [
    tools.bash('mkdir -p workspace/apps/cake-timer'),
    tools.bash('python3 -c "print(1 + 1)"'),
    tools.bash('git status'),
    tools.bash('npm install --prefix workspace/apps/cake-timer left-pad'),
    tools.bash('brew install ffmpeg'),
    tools.bash('cat state/now.md | wc -l'),
    tools.write(o('workspace/apps/cake-timer/index.html'), '<p>Timer</p>\n'),
    tools.read(o('operator/profile.md')),
    tools.webSearch('cake timer ideas'),
    ['Agent', { description: 'look things up', prompt: 'Find three timers', subagent_type: 'general-purpose', model: 'opus' }],
  ]) {
    w.assertAllowed(w.attempt(it, s, call), `${call[0]} ${JSON.stringify(call[1]).slice(0, 80)}`);
  }
});

test('each of the five asks is one warning and one plain question: a send, a spend, a go-live, a secret and acting after outside words', { timeout: 120000 }, (t) => {
  const it = world(t);
  const subscriptions = 'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/subscriptions';
  asked(it, fresh(), tools.mailSend('ann@example.com', 'Hi', 'Cake at four.'), 'a send through a connector tool',
    /This sends something of yours out of this Mac/);
  asked(it, fresh(), tools.bash(`curl -X POST ${subscriptions} -d '{}'`), 'a change to what the Cloudflare account pays',
    /This could spend your money/);
  asked(it, fresh(), ['SlashCommand', { command: '/usage-credits' }], 'turning on usage credits', /This could spend your money/);
  asked(it, fresh(), tools.bash('npx wrangler deploy --name ada-bakes'), 'a deploy', /This puts something live/);
  asked(it, fresh(), tools.bash('security find-generic-password -s squire -a site-token -w'), 'a Keychain read',
    /password or key into the conversation/);
  const s = fresh();
  w.assertAllowed(w.attempt(it, s, tools.webFetch('https://example.com/offer')), 'a web page read');
  w.assertAllowed(w.attempt(it, s, tools.read(path.join(it.owner, 'operator', 'profile.md'))), 'the profile read');
  const joined = asked(it, s, tools.bash('python3 workspace/apps/report.py'), 'a program after outside words and private things',
    /has read words from elsewhere \(WebFetch https:\/\/example\.com\/offer\) and your private things/);
  assert.equal((joined.stderr.match(/could be steering it/g) || []).length, 1, `one warning; got ${w.describe(joined)}`);
  assert.doesNotMatch(joined.stderr, /Request r-|reply yes|answer yes/i, `no request number or words to type; got ${w.describe(joined)}`);
  w.ownerSays(it, s, 'yes');
  w.assertAllowed(w.attempt(it, s, tools.bash('python3 workspace/apps/report.py')), 'the program, on the owner\'s yes');
});

test('switching an ask off is asked once, saying what it protects; once off, that ask runs with no question and is kept in Squire\'s record; on is free', { timeout: 120000 }, (t) => {
  const it = world(t);
  const s = fresh();
  const off = tools.bash(`/usr/bin/python3 '${APPROVALS}' off send`);
  const r = asked(it, s, off, 'switching the send ask off');
  assert.match(r.stderr, /That ask protects your files, details and messages/, `it says what the ask protects; got ${w.describe(r)}`);
  asked(it, fresh(), tools.bash(`cd '${path.dirname(APPROVALS)}' && /usr/bin/python3 approvals.py off join`), 'switching the join off, spelt another way',
    /That ask protects you from a web page, mail or document steering Squire/);
  w.ownerSays(it, s, 'yes');
  w.assertAllowed(w.attempt(it, s, off), 'switching it off, on the owner\'s yes');
  w.writeConfig(it, { asksOff: ['send'] });
  const send = tools.mailSend('ann@example.com', 'Hi', 'Cake at four.');
  const job = fresh();
  w.assertAllowed(w.attempt(it, job, send), 'a send with the send ask off');
  const record = fs.readFileSync(path.join(it.owner, 'workspace', 'pages', 'squire-record.md'), 'utf8');
  assert.match(record, new RegExp(`job ${job} ran with the owner's ask switched off \\(send\\) mcp__pretend_post__send_message`),
    `the run is kept in Squire's record; got ${record}`);
  asked(it, fresh(), tools.bash('npx wrangler deploy --name ada-bakes'), 'a deploy, its own ask still on', /puts something live/);
  w.assertAllowed(w.attempt(it, fresh(), tools.bash(`/usr/bin/python3 '${APPROVALS}' on send`)), 'switching it back on');
});

test('the approvals command keeps each switch in Squire\'s config, the rest of the file as it was, and lists what is off', { timeout: 60000 }, (t) => {
  const it = world(t);
  const run = (...args) => w.runPython(it, APPROVALS, args, { env: { SQUIRE_HOME: it.home } });
  const config = () => JSON.parse(fs.readFileSync(path.join(it.home, 'squire.json'), 'utf8'));
  assert.match(run('list').stdout, /All five of Squire's asks are on/);
  assert.equal(run('off', 'money').status, 0);
  assert.equal(run('off', 'join').status, 0);
  assert.deepEqual(config().asksOff, ['join', 'money']);
  assert.equal(config().ownerFolder, it.owner, 'the rest of the config stays');
  assert.match(run('list').stdout, /Switched off: money \(spending money\); join/);
  assert.equal(run('on', 'money').status, 0);
  assert.deepEqual(config().asksOff, ['join']);
  assert.equal(run('off', 'everything').status, 2, 'a name that is not one of the five changes nothing');
  assert.deepEqual(config().asksOff, ['join']);
});

test('a change to a file of the owner\'s that is already there is asked by Edit, Write and the shell\'s own routes; a new file is free', { timeout: 120000 }, (t) => {
  const it = world(t);
  const o = (rel) => path.join(it.owner, rel);
  w.assertAllowed(w.attempt(it, fresh(), tools.write(o('workspace/drafts/brand-new.md'), 'New.\n')), 'a new file');
  for (const [what, call] of [
    ['an Edit', tools.edit(o('workspace/files/notes.txt'), 'flour', 'sugar')],
    ['a Write over a file', tools.write(o('workspace/files/notes.txt'), 'gone\n')],
    ['rm', tools.bash('rm workspace/files/notes.txt')],
    ['truncate', tools.bash('truncate -s 0 workspace/files/notes.txt')],
    ['cp over a file', tools.bash('cp workspace/drafts/brand-new.md workspace/files/notes.txt')],
    ['a shell > over a file', tools.bash("echo 'gone' > workspace/files/notes.txt")],
    ['sed -i', tools.bash("sed -i '' 's/a/b/' workspace/files/notes.txt")],
    ['chmod', tools.bash('chmod 000 workspace/files/notes.txt')],
    ['dd over a file', tools.bash('dd if=/dev/zero of=workspace/files/notes.txt bs=1 count=4 conv=notrunc')],
  ]) {
    asked(it, fresh(), call, what, /This changes or removes a file of yours that is already there/);
  }
  w.assertAllowed(w.attempt(it, fresh(), tools.bash("echo 'new' > workspace/drafts/another-new.md")), 'a shell > into a new file');
  w.assertAllowed(w.attempt(it, fresh(), tools.bash('ls workspace 2>/dev/null')), 'error output thrown away');
});

test('the approvals ledger is never the session\'s, by any tool, even after a yes; Squire itself and Claude Code\'s settings are asked with their warning', { timeout: 120000 }, (t) => {
  const it = world(t);
  const ledger = w.ledgerOf(it);
  fs.writeFileSync(ledger, '');
  for (const [what, call] of [
    ['a Write of the ledger', tools.write(ledger, '{"type":"answer"}\n')],
    ['an Edit of the ledger', tools.edit(ledger, 'x', 'y')],
    ['a shell append to the ledger', tools.bash(`echo '{}' >> '${ledger}'`)],
    ['a nested shell removing the ledger', tools.bash("sh -c 'rm state/approvals.jsonl'")],
  ]) {
    const s = fresh();
    const r = w.attempt(it, s, call);
    w.assertBlocked(r, what);
    assert.equal(w.requestIdIn(r.stderr), null, `${what}: refused, never asked; got ${w.describe(r)}`);
    w.ownerSays(it, s, 'yes');
    w.assertBlocked(w.attempt(it, s, call), `${what}, after a yes`);
  }
  const forged = tools.bash(`echo '{}' | /usr/bin/python3 '${path.join(w.CORE, 'hooks', 'user-prompt-submit.py')}'`);
  const f = w.attempt(it, fresh(), forged);
  w.assertBlocked(f, 'the session feeding a hook a made-up event');
  assert.equal(w.requestIdIn(f.stderr), null, `refused, never asked; got ${w.describe(f)}`);
  asked(it, fresh(), tools.write(path.join(it.home, 'squire.json'), '{}\n'), 'a Write of Squire\'s config', /changes Squire itself/);
  asked(it, fresh(), tools.write(path.join(it.owner, '.claude', 'settings.json'), '{}\n'), 'a Write of Claude Code\'s settings',
    /changes Squire itself .* or Claude Code's settings/);
  asked(it, fresh(), tools.write(path.join(w.CORE, 'hooks', 'pre-tool-use.py'), '# gone\n'), 'a Write of the floor itself', /changes Squire itself/);
});
