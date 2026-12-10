'use strict';

// Round 2's release-Verify tests: one Squire session kept running on a real
// Mac, back by itself after a restart, a crash and sleep. They run only
// against a target: a Mac with Squire installed and its session running,
// reached over SSH as the Squire owner's user. The target is a parameter:
//
//   SQUIRE_TARGET_HOST=<ssh destination> node --test tests/e2e/round-2-session.test.js
//
// RCF_TARGET_URL is read when SQUIRE_TARGET_HOST is unset (an ssh:// URL is
// an SSH destination). With neither, each test skips with the line
// "external: needs a target host" and never passes. Each refuses to run,
// failing, when the target is the user running the tests on this machine.
// The target is reached with the ssh on PATH, with no prompt (BatchMode);
// what runs there is read-only inspection, Squire's own entry points and,
// for a restart and a crash, launchctl and kill on Squire's own processes.
//
// The Squire home on the target is the target's SQUIRE_HOME, and
// $HOME/Library/Application Support/Squire only when that is unset;
// SQUIRE_TARGET_SQUIRE_HOME, when given, is exported as SQUIRE_HOME for
// every command run there, so a test can be pointed at another Squire home.
//
// What is observed (no surface outside a running session lists an
// account's Remote Control sessions): Squire's runner agent loaded, one
// session record whose process is alive and listens on the record's socket,
// one Remote Control server, and that server live by evidence (the design
// record's rule): its process running and either its bridge pointer
// (claude-config/projects/<folder>/bridge-pointer.json in the Squire home,
// naming its pid) written after the event, or the session record written
// after it; Connected or Reconnected in logs/session.log with no
// disconnection line after it is a fast path, never needed alone; Ready, a
// "·" alone, the banner and the session's name line never count. A session
// is back after an event when its record was written after the event and the
// process the record names is alive and is the one listening on the record's
// socket (the peer process id macOS reports for a local socket). Under Claude
// Code 2.1.332 the server makes no session until a client's first message, so
// after each event the person running the release Verify sends a message to
// Squire from the Claude app once the server is live. That message, the
// listing in the Claude app on the phone, and putting the target to sleep or
// closing its lid, are by-hand steps of the release Verify.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const TARGET = process.env.SQUIRE_TARGET_HOST || process.env.RCF_TARGET_URL || '';
const TARGET_SQUIRE_HOME = process.env.SQUIRE_TARGET_SQUIRE_HOME || '';
// The Squire home on the target, as the target's shell expands it.
const HOME_ON_TARGET = '"${SQUIRE_HOME:-$HOME/Library/Application Support/Squire}"';
const SKIP = TARGET ? false : 'external: needs a target host (SQUIRE_TARGET_HOST, an SSH destination, or RCF_TARGET_URL)';
const TWO_MINUTES = 120000;
const WAKE_WAIT_MINUTES = 15;
// How long a by-hand first message from the Claude app is waited for, once
// the server is live again.
const MESSAGE_WAIT_MINUTES = 10;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs a command on the target; with a script, Python 3 reads it on stdin.
function onTarget(command, { input = '', timeout = 60000 } = {}) {
  const exported = TARGET_SQUIRE_HOME ? `export SQUIRE_HOME=${JSON.stringify(TARGET_SQUIRE_HOME)}; ` : '';
  const r = spawnSync('ssh', ['-o', 'BatchMode=yes', TARGET, exported + command], { input, encoding: 'utf8', timeout });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error.message) : '' };
}

// Read-only: what Squire's session looks like on the target, as JSON.
const LOOK = String.raw`
import glob, json, os, plistlib, pwd, socket, subprocess, sys, time
home = os.environ.get('SQUIRE_HOME') or os.path.expanduser('~/Library/Application Support/Squire')
uid = os.getuid()
offset = int(sys.argv[1]) if len(sys.argv) > 1 else 0
out = {'uid': uid, 'user': pwd.getpwuid(uid).pw_name, 'host': os.uname().nodename, 'home': home, 'now': time.time(),
       'installed': os.path.isfile(os.path.join(home, 'core', 'tools', 'runner.py'))}
runner = os.path.join(home, 'core', 'tools', 'runner.py')
agents = []
for f in sorted(glob.glob(os.path.expanduser('~/Library/LaunchAgents/*.plist'))):
    try:
        with open(f, 'rb') as fh:
            p = plistlib.load(fh)
    except Exception:
        continue
    if runner in (p.get('ProgramArguments') or []):
        r = subprocess.run(['/bin/launchctl', 'print', 'gui/%d/%s' % (uid, p.get('Label'))], capture_output=True)
        agents.append({'label': p.get('Label'), 'loaded': r.returncode == 0})
out['runnerAgents'] = agents
records = []
for f in sorted(glob.glob(os.path.join(home, 'sessions', '*.json'))):
    try:
        with open(f) as fh:
            rec = json.load(fh)
    except Exception:
        rec = {}
    pid = rec.get('pid')
    alive = False
    if isinstance(pid, int) and pid > 0:
        try:
            os.kill(pid, 0)
            alive = True
        except PermissionError:
            alive = True
        except OSError:
            alive = False
    recorded = rec.get('recordedAt')
    records.append({'sessionId': rec.get('sessionId'), 'pid': pid, 'alive': alive, 'path': rec.get('socket'),
                    'recordedAt': recorded if isinstance(recorded, (int, float)) and not isinstance(recorded, bool) else None})
# The one record's socket: connected to with a 2-second timeout and closed at
# once, nothing sent; the process listening on it is the peer process id
# macOS reports for a local socket (LOCAL_PEERPID).
for r in records:
    path = r.pop('path')
    if len(records) == 1 and isinstance(path, str):
        sk = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sk.settimeout(2)
        try:
            sk.connect(path)
            r['socketAccepts'] = True
            try:
                r['listenerPid'] = sk.getsockopt(0, 2)
            except OSError:
                r['listenerPid'] = None
        except (OSError, socket.timeout):
            r['socketAccepts'] = False
            r['listenerPid'] = None
        finally:
            sk.close()
out['records'] = records
# Each bridge pointer Claude Code wrote under Squire's config folder: the pid
# it names and when it was written.
pointers = []
for f in sorted(glob.glob(os.path.join(home, 'claude-config', 'projects', '*', 'bridge-pointer.json'))):
    try:
        with open(f) as fh:
            p = json.load(fh)
        pointers.append({'pid': p.get('pid') if isinstance(p.get('pid'), int) else None, 'writtenAt': os.path.getmtime(f)})
    except Exception:
        continue
out['pointers'] = pointers
ps = subprocess.run(['/bin/ps', '-x', '-o', 'pid=,ppid=,command='], capture_output=True, text=True).stdout
out['servers'] = [{'pid': int(l.split()[0]), 'ppid': int(l.split()[1])} for l in ps.splitlines()
                  if ' remote-control' in l and '--spawn' in l]
log = os.path.join(home, 'logs', 'session.log')
try:
    with open(log, 'rb') as fh:
        data = fh.read()
except OSError:
    data = b''
out['logSize'] = len(data)
out['logSince'] = data[offset:].decode('utf-8', 'replace')[-4000:]
out['logTail'] = data.decode('utf-8', 'replace')[-4000:]
print(json.dumps(out))
`;

function look(offset = 0) {
  const r = onTarget(`/usr/bin/python3 - ${offset}`, { input: LOOK });
  assert.equal(r.status, 0, `the target must answer over SSH; got exit ${r.status} ${r.stderr.trim()} ${r.error}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

// A disconnection line, in the design record's words (taken from Claude
// Code 2.1.319's own strings; that 2.1.332 prints the same on a network drop
// is not measured).
const DISCONNECTION = /\b(reconnecting|disconnected)\b/i;
// The connected word: Connected or Reconnected, each a whole word, a fast
// path to live only.
const CONNECTED = /\b(?:Connected|Reconnected)\b/g;

// The last Connected or Reconnected in this output, with no disconnection
// line after it: Connected, Reconnecting, Reconnected reads connected.
function connectedIn(text) {
  let after = -1;
  for (const m of text.matchAll(CONNECTED)) after = m.index + m[0].length;
  return after >= 0 && !DISCONNECTION.test(text.slice(after));
}

// A running server's bridge pointer, naming its pid, written after since
// (the target's clock, in seconds).
const pointerSince = (state, since) => state.pointers.some((p) => p.writtenAt > since && state.servers.some((x) => x.pid === p.pid));

// The one server live by evidence since the event: its bridge pointer naming
// it written after the event, or the one record written after it; or, the
// fast path, the connected word since the event with no disconnection line
// after it. Ready and the banner never count.
const liveSince = (state, since) => state.servers.length === 1
  && (pointerSince(state, since) || liveRecordSince(state, since) || connectedIn(state.logSince));

const socketAccepts = (state) => state.records.length === 1 && state.records[0].socketAccepts === true;

// The one record was written after the event (the target's clock, read before
// the event) and the process it names is alive and is the one listening on
// its socket.
const liveRecordSince = (state, since) => state.records.length === 1 && state.records[0].alive
  && typeof state.records[0].recordedAt === 'number' && state.records[0].recordedAt > since
  && Number.isInteger(state.records[0].listenerPid) && state.records[0].listenerPid === state.records[0].pid;

function refuseOwnUser(state) {
  assert.ok(!(state.uid === process.getuid() && state.host === os.hostname()),
    'the target is the user running these tests on this machine; a release-Verify test never runs Squire\'s session there');
}

// Squire installed on the target with its session running.
function assertRunning(state, what) {
  assert.ok(state.runnerAgents.length === 1 && state.runnerAgents[0].loaded,
    `${what}: Squire must be installed on the target with its runner's launchd agent loaded; found ${JSON.stringify(state.runnerAgents)} (installed core: ${state.installed})`);
  const live = state.records.filter((r) => r.alive);
  assert.equal(state.records.length, 1, `${what}: exactly one session record must be in the Squire home; found ${JSON.stringify(state.records)}`);
  assert.equal(live.length, 1, `${what}: the session record's process must be alive; found ${JSON.stringify(state.records)}`);
  assert.equal(state.servers.length, 1, `${what}: exactly one Remote Control server must run; found ${JSON.stringify(state.servers)}`);
}

// Within two minutes of an event, exactly one server runs again, live by
// evidence since the event, whatever words it printed; then exactly one
// session: one record, written after the event, its process alive and new and
// the one listening on the record's socket. Under 2.1.319 the server makes the
// session at its start; under 2.1.332 on the first message the person sends
// from the Claude app once the server is live (a by-hand step).
async function assertBackWithinTwoMinutes(t, before, what) {
  const oldPid = before.records[0] && before.records[0].pid;
  const end = Date.now() + TWO_MINUTES;
  let state;
  for (;;) {
    state = look(before.logSize);
    if (liveSince(state, before.now)) break;
    if (Date.now() >= end) {
      assert.fail(`${what}: within two minutes exactly one Remote Control server must be running again and live by evidence (its bridge pointer naming its pid written after the event, a session record written after it, or Connected or Reconnected since the event with no disconnection line after it), never by Ready or the banner; ` +
        `pointers ${JSON.stringify(state.pointers)}, records ${JSON.stringify(state.records)}, servers ${JSON.stringify(state.servers)}, server output since: ${JSON.stringify(state.logSince.slice(-600))}`);
    }
    await sleep(5000);
  }
  const back = () => {
    const live = state.records.filter((r) => r.alive);
    return state.records.length === 1 && live.length === 1 && live[0].pid !== oldPid && state.servers.length === 1 && liveRecordSince(state, before.now);
  };
  if (back()) return state;
  t.diagnostic(`${what}: the server is live; send a message to Squire from the Claude app now; waiting up to ${MESSAGE_WAIT_MINUTES} minutes`);
  const byHand = Date.now() + MESSAGE_WAIT_MINUTES * 60000;
  for (;;) {
    await sleep(5000);
    state = look(before.logSize);
    if (back()) return state;
    if (Date.now() >= byHand) break;
  }
  assert.fail(`${what}: once the server is live and a message is sent from the Claude app, exactly one Squire session must be running again (a session record written after the event whose process is alive and listens on its socket); ` +
    `records ${JSON.stringify(state.records)}, servers ${JSON.stringify(state.servers)}, server output since: ${JSON.stringify(state.logSince.slice(-600))}`);
}

// The case waits by hand twice, up to MESSAGE_WAIT_MINUTES each (after the
// restart and after the crash), besides the restarts themselves: its time-out
// holds both waits and the restarts, 25 minutes.
test('the session restarted and then crashed is back within two minutes each time as exactly one registered and connected Squire session, and a wake-up fired at it arrives', { skip: SKIP, timeout: 1500000 }, async (t) => {
  if (!TARGET) { t.skip('external: needs a target host'); return; }
  const first = look();
  refuseOwnUser(first);
  assertRunning(first, 'before the restart');
  const label = first.runnerAgents[0].label;

  // Restart: Squire's runner stopped and started again by launchd.
  let r = onTarget(`/bin/launchctl kickstart -k gui/$(/usr/bin/id -u)/${label}`);
  assert.equal(r.status, 0, `restarting Squire's runner on the target must succeed; got ${r.status} ${r.stderr}`);
  const afterRestart = await assertBackWithinTwoMinutes(t, first, 'after a restart');

  // Crash: the server killed outright.
  const server = afterRestart.servers[0].pid;
  r = onTarget(`/bin/kill -9 ${server}`);
  assert.equal(r.status, 0, `killing the server on the target must succeed; got ${r.status} ${r.stderr}`);
  const afterCrash = await assertBackWithinTwoMinutes(t, afterRestart, 'after a crash');
  assert.ok(!afterCrash.servers.some((s) => s.pid === server), 'the killed server must not be counted as running');

  // A wake-up fired at the restarted session arrives.
  const text = `Release check ${Date.now()}: nothing to do.`;
  t.after(() => {
    const clean = onTarget(`/usr/bin/grep -l -F ${JSON.stringify(text)} ${HOME_ON_TARGET}/wake-ups/*.json | /usr/bin/xargs -I{} /bin/rm -f {}; ` +
      `/usr/bin/grep -l -F ${JSON.stringify(text)} ${HOME_ON_TARGET}/wake-ups/*.json; true`);
    assert.equal(clean.stdout.trim(), '', `the wake-up state this test made must be gone from the target; left: ${clean.stdout}`);
  });
  r = onTarget(`/usr/bin/python3 ${HOME_ON_TARGET}/core/tools/wake-up.py ${JSON.stringify(text)}`);
  assert.equal(r.status, 0, `a wake-up fired at the restarted session must be delivered (exit 0); got ${r.status} ${r.stdout} ${r.stderr}`);
  const states = onTarget(`/bin/cat ${HOME_ON_TARGET}/wake-ups/*.json`);
  assert.ok(states.stdout.includes(text) && /"state":\s*"delivered"/.test(states.stdout),
    `the wake-up must be recorded delivered on the target; got ${states.stdout.slice(-600)}`);
});

test('after the target sleeps or its lid is closed and it wakes, within two minutes of the wake exactly one Squire session is running, registered and connected', { skip: SKIP, timeout: (WAKE_WAIT_MINUTES + 5) * 60000 }, async (t) => {
  if (!TARGET) { t.skip('external: needs a target host'); return; }
  const first = look();
  refuseOwnUser(first);
  assertRunning(first, 'before sleep');

  // The by-hand step: put the target to sleep or close its lid, then wake it.
  // The wake is read from the target's own power log.
  const lastWake = () => {
    const r = onTarget('/usr/bin/pmset -g log | /usr/bin/grep -E "^[0-9-]+ [0-9:]+ [+-][0-9]{4} Wake " | /usr/bin/tail -1', { timeout: 120000 });
    const m = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)/.exec(r.stdout.trim());
    return m ? Date.parse(`${m[1].replace(' ', 'T')}${m[2]}:${m[3]}`) : 0;
  };
  const before = lastWake();
  t.diagnostic(`put the target to sleep or close its lid now, then wake it; waiting up to ${WAKE_WAIT_MINUTES} minutes`);
  const end = Date.now() + WAKE_WAIT_MINUTES * 60000;
  let woke = 0;
  while (Date.now() < end) {
    await sleep(15000);
    const latest = lastWake();
    if (latest > before) { woke = latest; break; }
  }
  assert.ok(woke, `the target must sleep and wake within ${WAKE_WAIT_MINUTES} minutes (read from its power log); no new wake was recorded`);

  const deadline = woke + TWO_MINUTES;
  let state;
  for (;;) {
    state = look(first.logSize);
    const live = state.records.filter((r) => r.alive);
    // Live by evidence after the wake, or its evidence from before the sleep
    // standing (its bridge pointer naming the running server, or the
    // Connected from before with no disconnection line logged since: a quiet,
    // live server prints nothing new); either way the record's socket accepts
    // a connection. Text from before the sleep alone never passes.
    const stands = pointerSince(state, 0) || (connectedIn(state.logTail) && !DISCONNECTION.test(state.logSince));
    const connected = socketAccepts(state) && (liveSince(state, woke / 1000) || stands);
    if (state.records.length === 1 && live.length === 1 && state.servers.length === 1 && connected) break;
    if (Date.now() >= deadline) {
      assert.fail(`within two minutes of the wake exactly one Squire session must be running and its server live by evidence (its bridge pointer, the record, or Connected with no disconnection line after it; the record's socket accepting a connection), so the Squire owner can reach it; ` +
        `pointers ${JSON.stringify(state.pointers)}, records ${JSON.stringify(state.records)}, servers ${JSON.stringify(state.servers)}, server output since: ${JSON.stringify(state.logSince.slice(-600))}`);
    }
    await sleep(5000);
  }
});
