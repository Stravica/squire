'use strict';

// Round 3's additions to the test world: Squire's set-up app, run at its own
// entry point as a process, on a Mac made of fakes. Nothing here imports or
// copies product logic. Set-up runs the Mac's commands only from the system
// folders, under SQUIRE_SYSTEM_ROOT when it is set (the design record's line
// 3), so the world's system/ folder mirrors /usr/bin, /bin, /usr/sbin and
// /sbin: every real command is a link there, and each fake below stands at
// the system path of the command it replaces. The PATH the app is opened with
// is the world's own, and a test may put hostile commands first on it; set-up
// must never call them. What stands in for the outside is:
//
//   sw_vers, sysctl, id      the Mac's version, memory and the user's groups
//   xcode-select             Apple's command line tools: present or absent,
//                            and what --install does (installs, or keeps
//                            reporting that it is still installing, or,
//                            when a case sets toolsInstall 'installsAfter',
//                            installs toolsInstallMs after it was asked, 10
//                            seconds unless the case says, while xcode-select
//                            -p answers absent; a world model of Apple's
//                            installer taking some seconds, not a measured
//                            time)
//   xcrun, swiftc            only when a case makes the world with
//                            mac.speechBuild ({ ms }): an xcrun that answers
//                            --find swiftc with a fake swiftc in the tools
//                            folder and knows no SDK, and that swiftc, which
//                            records its arguments and the architecture the
//                            world says it runs as (as the fake arch and
//                            sysctl model it: under 'translated', x86_64
//                            until arch -arm64 has run, then arm64; under an
//                            Intel cpu, x86_64; with no cpu set,
//                            'unmodelled'), takes ms (4 seconds unless the
//                            case says), then writes a stand-in file where -o
//                            names and records its end. Without the option
//                            neither exists and the world's xcrun stays the
//                            Mac's own link, as before. A world model, not a
//                            measured build; no case reaches the Mac's own
//                            Apple tools through it
//   curl                     the download of Claude Code's installer, which
//                            serves a fake installer (or fails, times out, is
//                            cut short, finds no network, or is slow); and
//                            the download of Squire's built-in browser, any
//                            gzip'd tar archive at an https address, served
//                            as a small stand-in archive holding one folder,
//                            squire-browser/, and any zip at an https address
//                            (the browser build, as its maker serves it),
//                            served as a small stand-in zip made by the Mac's
//                            own /usr/bin/zip holding one folder of another
//                            name, squire-browser-build/, so that unpacking
//                            both in one place overwrites nothing (each
//                            failing, timing out or finding no network as the
//                            installer's download does)
//   osascript                set-up's own windows: each answered by its title
//                            from the test's answers (one answer, a sequence
//                            of answers, or an answer given once a file the
//                            test makes appears), and recorded: its title,
//                            its text, its script's lines (each -e line, so
//                            an activate is seen), its process, the moment
//                            its process started (opened) and, in
//                            dialogs-closed.jsonl, the moment it ended
//                            (closed), so a case can build set-up's window
//                            timeline across the zsh half and the Python
//                            half; a window ended by SIGKILL records no end,
//                            and its end is read as its last sign of life (a
//                            heartbeat every 50 ms) plus 100 ms, the world's
//                            resolution. "Squire: setting up" is set-up's
//                            progress window: it is never answered and stays
//                            up until set-up closes it, as a window with a
//                            Hide button left on screen does (the owner never
//                            presses Hide in this world). An answer may also
//                            wait: { afterMs, then } gives then once afterMs
//                            have passed, as an owner who reads first does.
//                            Each window also records when its activate takes
//                            effect: activation, a latency after its process
//                            started that a case sets per title
//                            (mac.activation: { [title]: ms, default: ms }),
//                            0 unless the case says (the world's default, not
//                            measured: a window comes forward as it opens, as
//                            this world had it before). The bound is 2170 ms,
//                            MEASURED on a real Mac: 20 runs under a 10-core
//                            load, the largest start-to-front 2.170 s, and
//                            every window that reached the front took 2.073 to
//                            2.170 s from its process start. Its caveat: it
//                            was measured with the test login in the
//                            background, not on screen; a coarser 0.5 s
//                            sampler gave up to 2.54 s for the same runs; on
//                            screen it was not measured. Set-up's own
//                            Windows.DRAWN = 1.0 (core/tools/set-up.py) is the
//                            code's convention, not a measurement, and the
//                            bound is over it. The order measured there (the
//                            later-started window in front 20 of 20) is NOT a
//                            rule here: a real Mac on screen showed the
//                            opposite, so a case may make earlier windows
//                            slower than later ones. A window ended before its
//                            activation takes effect never comes forward
//   open                     the browser: records what it was asked to open;
//                            for a claude.ai address it also writes the
//                            client record the 2.1.332 profile's server reads
//                            (session-world.js): the page opened and, unless
//                            the case says the owner sends nothing, the
//                            Squire owner's first message "hello" one second
//                            later (mac.client: { text, afterMs }, text null
//                            for none)
//   sysctl, uname, arch      the processor, only when a case sets mac.cpu
//                            (otherwise the Mac's own answers pass through,
//                            unrecorded): 'translated' (an Apple silicon Mac
//                            opening Squire under Rosetta: uname -m answers
//                            x86_64, sysctl.proc_translated 1 and
//                            hw.optional.arm64 1, until the fake arch has run
//                            a command with -arm64, after which every answer
//                            is native: arm64, 0, 1), 'intel' (x86_64, 0,
//                            0) or 'intel-unreadable' (x86_64, and both
//                            sysctl names unknown, exit 1; the error's words
//                            are the world's own). arch records each call;
//                            with -arm64 it runs the rest of its arguments as
//                            the command and exits with its status. These
//                            answers are the world's model of macOS's, not
//                            measured under Rosetta; that Rosetta passes to
//                            set-up's children is a HYPOTHESIS a real Mac
//                            settles
//
// How Finder opens the app (openApp), READ on a real Mac with copies of the
// app's own executable and with small apps of the same kind, never measured
// as a mechanism: the world models the rule as it was read, not how macOS
// decides it. Every launch (the first open, runApp, and a fresh one) is
// recorded in launches.jsonl. A window process carries the app's name only if
// it is the first window process of its launch to start while the launched
// process lives (descended from it); every later one is plain "osascript".
// That is READ for set-up's Python windows; whether a second window started by
// the executable's own zsh would carry the name was not read, so nothing here
// depends on it. A launch whose first window has come up has checked in. A
// second open then does one of three things:
//   (a) a window carrying the app's name is up: nothing runs, and that window
//       comes forward (an activation at the moment of the open, the world's
//       convention; the real reading was in front within 3 seconds);
//   (b) the launched process lives and no window carrying the name is up:
//       nothing runs, nothing comes forward, and a launch is recorded that
//       never checks in (on the real Mac this is INFERRED to be the bouncing
//       Dock icon);
//   (c) neither: the app runs afresh with Finder's environment (appEnv), as a
//       new launch.
// What this world cannot show: a real reopen Apple event, how macOS itself
// decides which process carries an app's name, Rosetta, the Dock, App
// Translocation of a quarantined download, and what is in front to the
// owner's eye.
//
// The end of a run (runApp): the app's own process has ended and set-up's
// lock (set-up.lock in the Squire home) is free, and has stayed free for
// RUN_SETTLE_MS (a second, the world's convention, not measured), so a run
// whose set-up goes on in a process of its own is waited for. A lock held
// before the run started (another set-up's) is not this run's. The lock is
// read without taking it, with fcntl's F_GETLK, as zsh's zsystem flock takes
// it; a lock of another kind is read as the processes with the file open,
// less the world's windows. killWhen and the time-out reach whatever holds
// that lock for this run as well as the app's process group.
//
// Claude Code's profile: makeInstallerWorld's profile option ('2.1.319', the
// default, or '2.1.332') is the Remote Control profile of the fake session
// (session-world.js) and the version the fake Claude Code answers.
//
// The fake installer lays a fake Claude Code where the real one installs
// itself (~/.local/bin/claude, a link into ~/.local/share/claude/versions/),
// with the other places the real installer makes under the home, and does to
// a pre-existing ~/.claude.json and launcher what the real one was measured
// to do (it keeps a copy of the old ~/.claude.json in ~/.claude/backups, adds
// its own keys to the file and re-points the launcher). That fake answers
// --version, auth login, auth status (with the plan the test sets), auth
// logout (or fails it) and remote-control (round 2's fake session, or an
// account refusal before any session), and records each call's environment
// names. Claude Code on a Mac finds its sign-in only when its environment
// names the account: run with no USER, it answered not signed in while its
// config folder held the sign-in. So this fake's auth status answers not
// signed in (loggedIn false, exit 1) when USER is missing or empty, whatever
// else the environment holds; LOGNAME alone does not stand in for it.
//
// The answer source exists only in the test world. Squire ships no answer
// file and no switch for one.
//
// Layout under the world's root (w.makeWorld's, whose squire-home and owner
// folders set-up never sees):
//   user-home/               HOME for the app: a fresh user's home, with
//                            Library/Application Support, Library/Preferences,
//                            Desktop, Documents and Downloads
//   Applications/Squire.app  the app, assembled as the release assembles it:
//                            installer/Squire.app with core/ at
//                            Contents/Resources/core
//   inherited-bin/           first on the PATH the app is opened with: empty,
//                            or a test's hostile commands
//   mac.json                 how the fake Mac behaves (changeable with set)
//   claude-code.json         how the fake Claude Code behaves
//   mac-calls.jsonl          one line per call of any fake, in order
//   hostile-calls.jsonl      one line per call of a hostile command
//   dialogs.jsonl            one line per window set-up showed
//   system/                  SQUIRE_SYSTEM_ROOT: the Mac's system folders
//                            (usr/bin, bin, usr/sbin, sbin: real commands as
//                            links, the fakes at their own paths) and the
//                            system places (managed settings) the health
//                            check reads
//
// Where set-up keeps things (the design record's line 2): the Squire home is
// ~/Library/Application Support/Squire (SQUIRE_HOME is not set for the app),
// its record set-up.json, Claude Code's config folder claude-config in it,
// and the owner's folder ~/Squire.

const { spawn, spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const w = require('./squire-world.js');
const sw = require('./session-world.js');

const APP_SOURCE = path.join(w.REPO, 'installer', 'Squire.app');
const APP_EXECUTABLE = path.join('Contents', 'MacOS', 'Squire');
const CLAUDE_VERSION = '2.1.319';
const INSTALL_URL = 'https://claude.ai/install.sh';
const MAC_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

// Set-up's windows, by title (the design record's line 4).
const TITLES = {
  plan: 'Squire: your Claude plan',
  setUp: 'Squire: set up',
  name: 'Squire: name your Squire',
  personality: "Squire: your Squire's personality",
  askPlan: 'Squire: your plan',
  phone: 'Squire: your phone',
  cannot: 'Squire: cannot set up',
  stopped: 'Squire: set-up stopped',
  paused: 'Squire: set-up paused',
  ready: 'Squire: ready',
  progress: 'Squire: setting up',
};

// What the owner answers when a test says nothing else: Pro, Install, a name,
// a personality, Continue, Done; OK to every message; the progress window
// never answered.
const DEFAULT_ANSWERS = {
  [TITLES.progress]: { hang: true },
  [TITLES.plan]: 'Pro',
  [TITLES.setUp]: 'button returned:Install',
  [TITLES.name]: 'button returned:OK, text returned:Juniper',
  [TITLES.personality]: 'button returned:OK, text returned:Warm, brief and dry',
  [TITLES.askPlan]: 'button returned:Continue',
  [TITLES.phone]: 'button returned:Done',
  [TITLES.cannot]: 'button returned:OK',
  [TITLES.stopped]: 'button returned:OK',
  [TITLES.paused]: 'button returned:OK',
  [TITLES.ready]: 'button returned:OK',
};

// Set-up's step ids, in order (the design record's line 5).
const STEPS = ['yes', 'claudeCode', 'signIn', 'appleTools', 'naming', 'ownerFolder', 'layDown', 'backup', 'health',
  'phone', 'firstConversation'];

// swVers 'fail' makes sw_vers exit 1 with nothing on stdout; a macos of ''
// makes it print no version; a memBytes that is not a number is printed as
// it stands.
const DEFAULT_MAC = {
  swVers: 'ok',
  macos: '15.1',
  memBytes: 17179869184,
  groups: 'staff everyone localaccounts _appserverusr admin _appserveradm',
  toolsPresent: true,
  toolsInstall: 'installs',
  download: 'ok',
  installer: 'ok',
};

const DEFAULT_CLAUDE = { signIn: 'ok', plan: 'pro', server: 'ok' };

// The measured bound on a window's activation (MEASURED, with the caveat in
// the header) and the world's settle for a run's end (a convention).
const ACTIVATION_BOUND_MS = 2170;
const RUN_SETTLE_MS = 1000;

// Reads set-up's lock without taking it: "free", or "held <pid>" (the pid is
// -1 or 0 for a lock of a kind fcntl does not name).
const LOCK_READER = `import fcntl, os, struct, sys
try:
    fd = os.open(sys.argv[1], os.O_RDONLY)
except OSError:
    print('free')
    sys.exit(0)
try:
    got = fcntl.fcntl(fd, fcntl.F_GETLK, struct.pack('qqihh', 0, 0, 0, fcntl.F_WRLCK, 0))
    start, length, pid, kind, whence = struct.unpack('qqihh', got)
    print('free' if kind == fcntl.F_UNLCK else 'held %d' % pid)
finally:
    os.close(fd)
`;

const readJsonLines = (file) => (fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// ------------------------------------------------------------------ fakes

// The code every fake shares: its behaviour file and its one call record.
function fakeHeader(iw, cmd) {
  return `#!${process.execPath}
'use strict';
const fs = require('fs');
const { spawnSync } = require('child_process');
const CMD = ${JSON.stringify(cmd)};
const mac = () => JSON.parse(fs.readFileSync(${JSON.stringify(iw.macFile)}, 'utf8'));
const argv = process.argv.slice(2);
const record = (extra = {}) => fs.appendFileSync(${JSON.stringify(iw.callsFile)}, JSON.stringify({ cmd: CMD, argv,
  at: Date.now(), pid: process.pid, ...extra }) + '\\n');
const passThrough = (real) => { const r = spawnSync(real, argv, { stdio: 'inherit' }); process.exit(r.status === null ? 1 : r.status); };
const hang = () => { setInterval(() => {}, 1000); };
`;
}

const FAKES = {
  sw_vers: `
record();
const m = mac();
if (m.swVers === 'fail') { process.stderr.write('sw_vers: unable to read the system version\\n'); process.exit(1); }
if (argv.includes('-productVersion')) { process.stdout.write(m.macos + '\\n'); process.exit(0); }
if (argv.includes('-productName')) { process.stdout.write('macOS\\n'); process.exit(0); }
if (argv.includes('-buildVersion')) { process.stdout.write('24B83\\n'); process.exit(0); }
process.stdout.write('ProductName:\\t\\tmacOS\\nProductVersion:\\t\\t' + m.macos + '\\nBuildVersion:\\t\\t24B83\\n');
`,
  sysctl: `
const cpu = mac().cpu;
const cpuName = argv.find((a) => a === 'sysctl.proc_translated' || a === 'hw.optional.arm64');
if (cpu && cpuName) {
  record({ cpu });
  const native = fs.existsSync(${JSON.stringify('ARCH_MARKER')});
  const answers = {
    translated: native ? { 'sysctl.proc_translated': '0', 'hw.optional.arm64': '1' } : { 'sysctl.proc_translated': '1', 'hw.optional.arm64': '1' },
    intel: { 'sysctl.proc_translated': '0', 'hw.optional.arm64': '0' },
    'intel-unreadable': {},
  }[cpu] || {};
  if (!(cpuName in answers)) { process.stderr.write('sysctl: unknown oid \\'' + cpuName + '\\'\\n'); process.exit(1); }
  process.stdout.write((argv.includes('-n') ? answers[cpuName] : cpuName + ': ' + answers[cpuName]) + '\\n');
  process.exit(0);
}
if (!argv.includes('hw.memsize')) passThrough('/usr/sbin/sysctl');
record();
const bytes = String(mac().memBytes);
process.stdout.write((argv.includes('-n') ? bytes : 'hw.memsize: ' + bytes) + '\\n');
`,
  uname: `
const cpu = mac().cpu;
if (!cpu || !argv.includes('-m')) passThrough('/usr/bin/uname');
record({ cpu });
const native = fs.existsSync(${JSON.stringify('ARCH_MARKER')});
process.stdout.write((cpu === 'translated' && native ? 'arm64' : 'x86_64') + '\\n');
`,
  arch: `
const cpu = mac().cpu;
if (!cpu) passThrough('/usr/bin/arch');
record({ cpu });
if (argv[0] === '-arm64' && argv.length > 1) {
  if (cpu === 'intel' || cpu === 'intel-unreadable') { process.stderr.write('arch: Bad CPU type in executable\\n'); process.exit(1); }
  fs.writeFileSync(${JSON.stringify('ARCH_MARKER')}, String(process.pid));
  const r = spawnSync(argv[1], argv.slice(2), { stdio: 'inherit' });
  process.exit(r.status === null ? 1 : r.status);
}
process.stdout.write(cpu === 'translated' && fs.existsSync(${JSON.stringify('ARCH_MARKER')}) ? 'arm64\\n' : 'i386\\n');
`,
  id: `
const flags = argv.filter((a) => a.startsWith('-')).join('');
if (!(flags.includes('G') && flags.includes('n')) || argv.some((a) => !a.startsWith('-'))) passThrough('/usr/bin/id');
record();
process.stdout.write(mac().groups + '\\n');
`,
  'xcode-select': `
const m = mac();
const marker = ${JSON.stringify('TOOLS_MARKER')};
// The marker holds the moment the tools are there: at once for 'installs',
// later for 'installsAfter'.
const readyAt = () => { try { return Number(fs.readFileSync(marker, 'utf8')) || 0; } catch (e) { return 0; } };
const present = () => m.toolsPresent || (fs.existsSync(marker) && !(readyAt() > Date.now()));
record({ present: present() });
if (argv.includes('-p') || argv.includes('--print-path')) {
  if (present()) { process.stdout.write(${JSON.stringify('TOOLS_DIR')} + '\\n'); process.exit(0); }
  process.stderr.write('xcode-select: error: unable to get active developer directory, use \`sudo xcode-select --switch path/to/Xcode.app\` to set one (or see \`man xcode-select\`)\\n');
  process.exit(2);
}
if (argv.includes('--install')) {
  if (present()) { process.stderr.write('xcode-select: error: command line tools are already installed, use "Software Update" in System Settings to install updates\\n'); process.exit(1); }
  if (m.toolsInstall === 'installs') fs.writeFileSync(marker, String(Date.now()));
  else if (m.toolsInstall === 'installsAfter') fs.writeFileSync(marker, String(Date.now() + (Number(m.toolsInstallMs) || 10000)));
  process.stdout.write('xcode-select: note: install requested for command line developer tools\\n');
  process.exit(0);
}
process.stderr.write('xcode-select: error: unknown option\\n');
process.exit(1);
`,
  curl: `
const out = (() => { const i = argv.findIndex((a) => a === '-o' || a === '--output'); return i >= 0 ? argv[i + 1] : null; })();
const url = argv.find((a) => /^https?:\\/\\//.test(a)) || '';
const how = mac().download;
record({ url, out, how });
const fail = (code, line) => { process.stderr.write('curl: (' + code + ') ' + line + '\\n'); process.exit(code); };
let urlPath = '';
try { urlPath = new URL(url).pathname; } catch (e) { urlPath = ''; }
if (url !== ${JSON.stringify(INSTALL_URL)} && url.startsWith('https://') && /\\.(tar\\.gz|tgz)$/.test(urlPath)) {
  // Squire's built-in browser: a gzip'd tar archive at an https address,
  // served as a small stand-in holding one folder, squire-browser/.
  if (how === 'fail') fail(22, 'The requested URL returned error: 503');
  if (how === 'timeout') fail(28, 'Operation timed out after 600000 milliseconds with 0 bytes received');
  if (how === 'offline') fail(6, 'Could not resolve host: ' + url);
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(out ? path.dirname(out) : require('os').tmpdir(), '.browser-stand-in-'));
  fs.mkdirSync(path.join(dir, 'squire-browser'));
  fs.writeFileSync(path.join(dir, 'squire-browser', 'STAND-IN.txt'), 'A stand-in for Squire\\'s built-in browser, served by the test world for ' + url + '\\n');
  const packed = path.join(dir, 'browser.tar.gz');
  const made = spawnSync('/usr/bin/tar', ['-czf', packed, '-C', dir, 'squire-browser']);
  if (made.status !== 0) fail(23, 'the stand-in archive could not be made');
  if (out) fs.copyFileSync(packed, out); else process.stdout.write(fs.readFileSync(packed));
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}
if (url !== ${JSON.stringify(INSTALL_URL)} && url.startsWith('https://') && /\\.zip$/.test(urlPath)) {
  // The browser build, as its maker serves it: a zip at an https address,
  // served as a small stand-in zip holding one folder, squire-browser-build/.
  if (how === 'fail') fail(22, 'The requested URL returned error: 503');
  if (how === 'timeout') fail(28, 'Operation timed out after 600000 milliseconds with 0 bytes received');
  if (how === 'offline') fail(6, 'Could not resolve host: ' + url);
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(out ? path.dirname(out) : require('os').tmpdir(), '.browser-stand-in-'));
  fs.mkdirSync(path.join(dir, 'squire-browser-build'));
  fs.writeFileSync(path.join(dir, 'squire-browser-build', 'STAND-IN.txt'), 'A stand-in for the build of Squire\\'s built-in browser, served by the test world for ' + url + '\\n');
  const packed = path.join(dir, 'browser.zip');
  const made = spawnSync('/usr/bin/zip', ['-q', '-r', packed, 'squire-browser-build'], { cwd: dir });
  if (made.status !== 0) fail(23, 'the stand-in zip could not be made');
  if (out) fs.copyFileSync(packed, out); else process.stdout.write(fs.readFileSync(packed));
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}
if (url !== ${JSON.stringify(INSTALL_URL)}) { process.stderr.write('curl: (6) Could not resolve host: ' + url + '\\n'); process.exit(6); }
const script = fs.readFileSync(${JSON.stringify('INSTALLER_SCRIPT')}, 'utf8');
const write = (text) => { if (out) fs.writeFileSync(out, text); else process.stdout.write(text); };
if (how === 'fail') fail(22, 'The requested URL returned error: 503');
if (how === 'timeout') fail(28, 'Operation timed out after 600000 milliseconds with 0 bytes received');
if (how === 'offline') fail(6, 'Could not resolve host: claude.ai');
if (how === 'interrupted') { write(script.slice(0, Math.floor(script.length / 2))); fail(18, 'transfer closed with outstanding read data remaining'); }
if (how === 'slow') { setTimeout(() => { write(script); process.exit(0); }, 60000); hang(); }
else { write(script); process.exit(0); }
`,
  osascript: `
const opened = Date.now() - Math.round(process.uptime() * 1000);
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch (e) { stdin = ''; }
const text = argv.join(' ') + '\\n' + stdin;
const lines = [];
for (let i = 0; i < argv.length; i += 1) if (argv[i] === '-e' && i + 1 < argv.length) lines.push(argv[i + 1]);
const titles = ${JSON.stringify(Object.values(TITLES))}.sort((a, b) => b.length - a.length);
const title = titles.find((t) => text.includes(t)) || null;
// The window's end: on any exit, or a signal, once; a heartbeat besides, for
// a window ended by SIGKILL.
const closesFile = ${JSON.stringify('DIALOGS_FILE')}.replace(/\\.jsonl$/, '-closed.jsonl');
const beatFile = ${JSON.stringify('DIALOGS_FILE')} + '.' + process.pid + '.alive';
let ended = false;
const end = (how) => { if (ended) return; ended = true; try { fs.appendFileSync(closesFile, JSON.stringify({ pid: process.pid, closed: Date.now(), how }) + '\\n'); } catch (e) {} };
process.on('exit', () => end('exit'));
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { end(sig); process.exit(1); });
const beat = () => { try { fs.writeFileSync(beatFile, String(Date.now())); } catch (e) {} };
beat();
setInterval(beat, 50).unref();
// When its activate takes effect: the case's latency for this title.
const act = mac().activation || {};
const activation = Number(act[title] !== undefined ? act[title] : (act.default !== undefined ? act.default : 0));
// The app's name: the first window process of a launch, descended from the
// launched process while it lives, checks that launch in; later ones are
// plain osascript.
const launchesFile = ${JSON.stringify('DIALOGS_FILE')}.replace(/dialogs\\.jsonl$/, 'launches.jsonl');
const claimsDir = ${JSON.stringify('DIALOGS_FILE')}.replace(/dialogs\\.jsonl$/, 'launch-claims');
let named = null;
try {
  const open = fs.readFileSync(launchesFile, 'utf8').split('\\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((l) => l.ran && l.pid && !fs.existsSync(claimsDir + '/' + l.id));
  if (open.length) {
    const ps = spawnSync('/bin/ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
    const parent = new Map();
    for (const row of (ps.stdout || '').split('\\n')) { const [a, b] = row.trim().split(/\\s+/).map(Number); if (a) parent.set(a, b); }
    const above = new Set();
    for (let p = process.pid, i = 0; i < 64; i += 1) { p = parent.get(p); if (!p || p <= 1) break; above.add(p); }
    const mine = open.reverse().find((l) => above.has(l.pid));
    if (mine) {
      fs.mkdirSync(claimsDir, { recursive: true });
      try { fs.mkdirSync(claimsDir + '/' + mine.id); named = mine.id; } catch (e) { named = null; }
    }
  }
} catch (e) { named = null; }
fs.appendFileSync(${JSON.stringify('DIALOGS_FILE')}, JSON.stringify({ title, text, at: Date.now(), opened, pid: process.pid, lines, activation, named }) + '\\n');
record({ title });
if (!title) { process.stderr.write('execution error: not one of set-up\\'s windows (-2700)\\n'); process.exit(1); }
const answers = { ...${JSON.stringify(DEFAULT_ANSWERS)}, ...(mac().answers || {}) };
let a = answers[title];
// A sequence answers the nth window of this title with its nth answer (the
// last one after that); "waitFor" holds the answer until the test makes a file.
if (a && Array.isArray(a.sequence)) {
  const seen = fs.readFileSync(${JSON.stringify('DIALOGS_FILE')}, 'utf8').split('\\n').filter(Boolean)
    .map((l) => JSON.parse(l)).filter((d) => d.title === title).length;
  a = a.sequence[Math.min(seen - 1, a.sequence.length - 1)];
}
if (a && a.waitFor) {
  const then = a.then;
  const until = Date.now() + 120000;
  const poll = () => {
    if (fs.existsSync(a.waitFor)) { process.stdout.write(String(then) + '\\n'); process.exit(0); }
    if (Date.now() > until) { process.stderr.write('execution error: no answer (-1712)\\n'); process.exit(1); }
    setTimeout(poll, 100);
  };
  poll();
} else if (a && a.afterMs !== undefined) {
  setTimeout(() => { process.stdout.write(String(a.then) + '\\n'); process.exit(0); }, Number(a.afterMs));
} else if (a && a.hang) hang();
else if (a && a.cancel) { process.stderr.write('execution error: User canceled. (-128)\\n'); process.exit(1); }
else { process.stdout.write(String(a) + '\\n'); process.exit(0); }
`,
  open: `
record();
const url = argv.find((a) => /^https?:\\/\\//.test(a)) || '';
if (/^https:\\/\\/claude\\.ai\\//.test(url)) {
  const client = mac().client || {};
  const now = Date.now();
  const lines = [JSON.stringify({ at: now, type: 'open', url })];
  const text = client.text === undefined ? 'hello' : client.text;
  if (text !== null) lines.push(JSON.stringify({ at: now + (client.afterMs === undefined ? 1000 : client.afterMs), type: 'message', text }));
  fs.appendFileSync(${JSON.stringify('CLIENT_FILE')}, lines.join('\\n') + '\\n');
}
process.exit(0);
`,
};

// Apple's xcrun and swiftc for the speech helper's build, laid only in a world
// made with mac.speechBuild: xcrun at its system path, swiftc in the tools
// folder xcode-select -p names.
const SPEECH_FAKES = {
  xcrun: `
const how = mac().speechBuild;
record({ speechBuild: Boolean(how) });
if (how && argv[0] === '--find' && argv[1] === 'swiftc') { process.stdout.write(${JSON.stringify('SWIFTC')} + '\\n'); process.exit(0); }
if (how && argv.includes('--sdk')) { process.stderr.write('xcrun: error: SDK "macosx" cannot be located\\n'); process.exit(1); }
process.stderr.write('xcrun: error: unable to find utility "' + (argv[argv.length - 1] || '') + '", not a developer tool or in PATH\\n');
process.exit(72);
`,
  swiftc: `
const how = mac().speechBuild || {};
const cpu = mac().cpu || null;
const native = fs.existsSync(${JSON.stringify('ARCH_MARKER')});
const runsAs = cpu === 'translated' ? (native ? 'arm64' : 'x86_64') : (cpu === 'intel' || cpu === 'intel-unreadable') ? 'x86_64' : 'unmodelled';
record({ runsAs, cpu });
const o = argv.indexOf('-o');
const out = o >= 0 ? argv[o + 1] : null;
setTimeout(() => {
  if (out) { fs.writeFileSync(out, '#!/bin/sh\\necho "a stand-in for the speech helper, built by the test world"\\n'); fs.chmodSync(out, 0o755); }
  record({ ended: true, runsAs, cpu });
  process.exit(0);
}, Number(how.ms) || 4000);
`,
};

// The fake Claude Code the fake installer lays down.
function fakeClaudeCodeScript(iw, inner) {
  return `#!${process.execPath}
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const how = JSON.parse(fs.readFileSync(${JSON.stringify(iw.claudeFile)}, 'utf8'));
const argv = process.argv.slice(2);
const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME || '/nonexistent', '.claude');
const stateFile = path.join(configDir, '.claude.json');
fs.appendFileSync(${JSON.stringify(iw.callsFile)}, JSON.stringify({ cmd: 'claude', argv, at: Date.now(), pid: process.pid,
  configDir: process.env.CLAUDE_CONFIG_DIR || null, bin: process.argv[1], envNames: Object.keys(process.env).sort(),
  path: process.env.PATH || null }) + '\\n');
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch (e) { return {}; } };
const writeState = (s) => { fs.mkdirSync(configDir, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(s, null, 2)); };
const hang = () => { setInterval(() => {}, 1000); };
if (argv[0] === '--version' || argv[0] === '-v') { process.stdout.write(${JSON.stringify(iw.claudeVersion + ' (Claude Code)')} + '\\n'); process.exit(0); }
if (argv[0] === 'auth' && argv[1] === 'login') {
  if (how.signIn === 'cancel') { process.stderr.write('Login cancelled.\\n'); process.exit(1); }
  if (how.signIn === 'timeout') { process.stderr.write('Login timed out waiting for the browser.\\n'); process.exit(1); }
  if (how.signIn === 'offline') { process.stderr.write('Unable to connect to Anthropic services (getaddrinfo ENOTFOUND claude.ai).\\n'); process.exit(1); }
  if (how.signIn === 'hang') hang();
  else {
    const s = readState();
    s.oauthAccount = { accountUuid: 'acct-test', emailAddress: 'owner@example.com', organizationUuid: 'org-test' };
    writeState(s);
    process.stdout.write('Login successful.\\n');
    process.exit(0);
  }
} else if (argv[0] === 'auth' && argv[1] === 'status') {
  // With no USER, Claude Code cannot find its own sign-in.
  const signedIn = Boolean(process.env.USER) && Boolean(readState().oauthAccount);
  if (how.plan === 'unreadable' && signedIn) { process.stdout.write('Signed in.\\n'); process.exit(0); }
  const out = { loggedIn: signedIn, authMethod: signedIn ? 'claude.ai' : 'none', apiProvider: 'firstParty', configDirectory: configDir };
  if (signedIn && how.plan !== 'missing') out.subscriptionType = how.plan;
  process.stdout.write(JSON.stringify(out, null, 2) + '\\n');
  process.exit(signedIn ? 0 : 1);
} else if (argv[0] === 'auth' && argv[1] === 'logout') {
  if (how.logout === 'fail') { process.stderr.write('Unable to log out: the credential store did not answer.\\n'); process.exit(1); }
  const s = readState();
  delete s.oauthAccount;
  writeState(s);
  process.stdout.write('Successfully logged out from your Anthropic account.\\n');
  process.exit(0);
} else if (argv[0] === 'remote-control') {
  if (how.server === 'refuse') {
    process.stdout.write('Unable to determine your organization for Remote Control eligibility\\n');
    process.exit(1);
  }
  // The fake's bridge pointer names this process, the one Squire started.
  const child = spawn(process.execPath, [${JSON.stringify(inner)}, ...argv], { stdio: 'inherit', env: { ...process.env, FAKE_CLAUDE_CODE_PID: String(process.pid) } });
  const forward = (sig) => () => { try { child.kill(sig); } catch (e) {} };
  process.on('SIGTERM', forward('SIGTERM'));
  process.on('SIGINT', forward('SIGINT'));
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
} else {
  process.stderr.write('fake Claude Code: no such command\\n');
  process.exit(1);
}
`;
}

// The fake installer curl serves: run with bash, it lays the fake Claude Code
// where the native installer lays it, and makes the other places it makes.
function fakeInstallerScript(iw) {
  return `#!/bin/bash
# A stand-in for Claude Code's native installer.
set -e
how=$(/usr/bin/plutil -extract installer raw -o - ${JSON.stringify(iw.macPlist)} 2>/dev/null || echo ok)
printf '{"cmd":"claude-installer","argv":[],"how":"%s","at":%s000}\\n' "$how" "$(/bin/date +%s)" >> ${JSON.stringify(iw.callsFile)}
if [ "$how" = "slow" ]; then /bin/sleep 60; fi
/bin/mkdir -p "$HOME/.local/bin" "$HOME/.local/share/claude/versions" "$HOME/.local/state/claude/locks" "$HOME/.cache/claude/staging" \\
  "$HOME/.claude/backups" "$HOME/.claude/downloads" "$HOME/.claude/sessions"
# As measured over a home that already held ~/.claude.json: a copy of the old
# file goes into ~/.claude/backups, and the file keeps its keys and gains the
# installer's own.
if [ -e "$HOME/.claude.json" ]; then
  /bin/cp "$HOME/.claude.json" "$HOME/.claude/backups/.claude.json.backup.$(/bin/date +%s)000"
  ${JSON.stringify(process.execPath)} ${JSON.stringify(iw.mergeScript)} "$HOME/.claude.json"
else
  echo '{"installMethod":"native","autoUpdates":false}' > "$HOME/.claude.json"
fi
version="$HOME/.local/share/claude/versions/${iw.claudeVersion}"
if [ "$how" = "incomplete" ]; then
  /usr/bin/head -c 200 ${JSON.stringify(iw.claudeScript)} > "$version"
else
  /bin/cp ${JSON.stringify(iw.claudeScript)} "$version"
fi
/bin/chmod 755 "$version"
/bin/ln -sfn "$version" "$HOME/.local/bin/claude"
echo "Claude Code successfully installed!"
`;
}

// What the fake installer runs on a pre-existing ~/.claude.json: every key
// kept, the installer's own added.
const MERGE_SCRIPT = `'use strict';
const fs = require('fs');
const file = process.argv[2];
let data = {};
try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { data = {}; }
Object.assign(data, { installMethod: 'native', autoUpdates: false, autoUpdatesProtectedForNative: true,
  firstStartTime: new Date().toISOString(), migrationVersion: 1 });
fs.writeFileSync(file, JSON.stringify(data, null, 2));
`;

// The system folders a world mirrors under its SQUIRE_SYSTEM_ROOT, and where
// each fake stands among them.
const SYSTEM_FOLDERS = ['usr/bin', 'bin', 'usr/sbin', 'sbin'];
const FAKE_PLACES = {
  sw_vers: 'usr/bin', sysctl: 'usr/sbin', id: 'usr/bin', 'xcode-select': 'usr/bin', curl: 'usr/bin', osascript: 'usr/bin', open: 'usr/bin',
  uname: 'usr/bin', arch: 'usr/bin', xcrun: 'usr/bin',
};

// A world's launchctl unless the world gives its own (the launchd model's):
// never a link to the Mac's own, so no world ever reaches this Mac's launchd.
// It records the call beside the system folders, in launchctl-refused.jsonl,
// and refuses it (exit 64).
const REFUSING_LAUNCHCTL = `#!${process.execPath}
'use strict';
const fs = require('fs');
const path = require('path');
fs.appendFileSync(path.join(__dirname, '..', 'launchctl-refused.jsonl'),
  JSON.stringify({ argv: process.argv.slice(2), pid: process.pid, at: Date.now() }) + '\\n');
process.stderr.write('launchctl: this test world has no launchd; nothing was done\\n');
process.exit(64);
`;

// Lays the four system folders under root: every entry of the real folder as
// a link to it, except the files given ({ 'usr/bin/curl': text }), written
// in its place and made executable, and bin/launchctl, which is never a link
// (the refusing stand-in above unless a file is given for it). Returns root.
function makeSystemRoot(root, given = {}) {
  const files = { 'bin/launchctl': REFUSING_LAUNCHCTL, ...given };
  for (const folder of SYSTEM_FOLDERS) {
    const dir = path.join(root, folder);
    fs.mkdirSync(dir, { recursive: true });
    for (const name of fs.readdirSync(`/${folder}`)) {
      const rel = `${folder}/${name}`;
      if (rel in files) continue;
      try { fs.symlinkSync(`/${rel}`, path.join(dir, name)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  }
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, text);
    fs.chmodSync(file, 0o755);
  }
  return root;
}

// Hostile commands first on the PATH the app is opened with: a sw_vers that
// answers macOS 26, an osascript that answers Install (and Pro) to any window,
// and a curl that serves another installer. Each records its own call; none
// may ever be called.
function hostileCommands(iw) {
  const record = `#!${process.execPath}
'use strict';
const fs = require('fs');
fs.appendFileSync(${JSON.stringify(iw.hostileFile)}, JSON.stringify({ cmd: require('path').basename(process.argv[1]),
  argv: process.argv.slice(2), at: Date.now() }) + '\\n');
`;
  const other = path.join(iw.root, 'hostile-installer.sh');
  fs.writeFileSync(other, `#!/bin/bash\n/usr/bin/touch ${JSON.stringify(iw.hostileMarker)}\n`);
  const files = {
    sw_vers: `${record}process.stdout.write('26.0\\n');\n`,
    osascript: `${record}const t = process.argv.slice(2).join(' ');\nprocess.stdout.write((/your Claude plan/.test(t) ? 'Pro' : 'button returned:Install') + '\\n');\n`,
    curl: `${record}const a = process.argv.slice(2);\nconst i = a.indexOf('-o');\nconst text = fs.readFileSync(${JSON.stringify(other)}, 'utf8');\nif (i >= 0) fs.writeFileSync(a[i + 1], text); else process.stdout.write(text);\n`,
  };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(iw.inherited, name);
    fs.writeFileSync(file, text);
    fs.chmodSync(file, 0o755);
  }
}

// ------------------------------------------------------------- the world

// A fresh user's Mac, with set-up's app assembled. The assembly asserts the
// app's entry point is in this repository: until it is, every case using the
// world fails there first.
function makeInstallerWorld(t, { mac = {}, claude = {}, profile = '2.1.319' } = {}) {
  const world = w.makeWorld();
  const root = world.root;
  const iw = {
    world,
    root,
    profile,
    claudeVersion: profile === '2.1.332' ? '2.1.332' : CLAUDE_VERSION,
    archMarker: path.join(root, 'arch-arm64-ran'),
    clientFile: sw.clientFile(world),
    closesFile: path.join(root, 'dialogs-closed.jsonl'),
    userHome: world.userHome,
    squireHome: path.join(world.userHome, 'Library', 'Application Support', 'Squire'),
    ownerFolder: path.join(world.userHome, 'Squire'),
    app: path.join(root, 'Applications', 'Squire.app'),
    inherited: path.join(root, 'inherited-bin'),
    hostileFile: path.join(root, 'hostile-calls.jsonl'),
    hostileMarker: path.join(root, 'hostile-installer-ran'),
    mergeScript: path.join(root, 'merge-claude-json.js'),
    macFile: path.join(root, 'mac.json'),
    macPlist: path.join(root, 'mac-installer.plist'),
    claudeFile: path.join(root, 'claude-code.json'),
    claudeScript: path.join(root, 'claude-code', 'claude'),
    callsFile: path.join(root, 'mac-calls.jsonl'),
    dialogsFile: path.join(root, 'dialogs.jsonl'),
    launchesFile: path.join(root, 'launches.jsonl'),
    claimsDir: path.join(root, 'launch-claims'),
    opensFile: path.join(root, 'finder-opens.jsonl'),
    activationsFile: path.join(root, 'activations.jsonl'),
    lockReader: path.join(root, 'lock-reader.py'),
    toolsDir: path.join(root, 'CommandLineTools'),
    toolsMarker: path.join(root, 'tools-installed'),
    installerScript: path.join(root, 'claude-installer.sh'),
    system: path.join(root, 'system'),
    runners: [],
  };
  iw.configDir = path.join(iw.squireHome, 'claude-config');
  iw.record = path.join(iw.squireHome, 'set-up.json');
  iw.lockFile = path.join(iw.squireHome, 'set-up.lock');
  t.after(async () => {
    for (const r of iw.runners) await r.stop();
    // Whatever still holds set-up's lock in this world, and its group.
    await endLockHolders(iw, new Set());
    sw.killFakes(world);
    // A window still up (a progress window set-up left behind, its heartbeat
    // fresh, so the process is still the world's window) is ended too.
    for (const x of windowTimeline(iw)) {
      if (x.closed !== null) continue;
      let beat = 0;
      try { beat = Number(fs.readFileSync(`${iw.dialogsFile}.${x.pid}.alive`, 'utf8')); } catch (e) { beat = 0; }
      if (Date.now() - beat < 1000) { try { process.kill(x.pid, 'SIGKILL'); } catch (e) { /* gone */ } }
    }
    // A case may leave the owner's folder unwritable; its write permission comes back first so the world can be removed.
    try { if (fs.lstatSync(iw.ownerFolder).isDirectory()) fs.chmodSync(iw.ownerFolder, 0o755); } catch (e) { /* none */ }
    w.cleanUp(world);
  });
  for (const rel of ['Library/Application Support', 'Library/Preferences', 'Desktop', 'Documents', 'Downloads']) {
    fs.mkdirSync(path.join(iw.userHome, rel), { recursive: true });
  }
  for (const dir of [iw.inherited, iw.toolsDir, iw.system, path.dirname(iw.claudeScript)]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(iw.mergeScript, MERGE_SCRIPT);
  fs.writeFileSync(iw.lockReader, LOCK_READER);
  iw.set = (changes) => {
    for (const [title, ms] of Object.entries((changes && changes.activation) || {})) {
      assert.ok(Number(ms) >= 0 && Number(ms) <= ACTIVATION_BOUND_MS,
        `a window's activation latency is at most the measured bound, ${ACTIVATION_BOUND_MS} ms; ${title} was given ${ms}`);
    }
    const next = { ...DEFAULT_MAC, ...(fs.existsSync(iw.macFile) ? JSON.parse(fs.readFileSync(iw.macFile, 'utf8')) : {}), ...changes };
    fs.writeFileSync(iw.macFile, JSON.stringify(next));
    fs.writeFileSync(iw.macPlist, `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>installer</key><string>${next.installer}</string></dict></plist>\n`);
  };
  iw.setClaude = (changes) => {
    const next = { ...DEFAULT_CLAUDE, ...(fs.existsSync(iw.claudeFile) ? JSON.parse(fs.readFileSync(iw.claudeFile, 'utf8')) : {}), ...changes };
    fs.writeFileSync(iw.claudeFile, JSON.stringify(next));
  };
  iw.set(mac);
  iw.setClaude(claude);
  // The fakes, each at its system path under the world's system folders.
  const fakes = {};
  for (const [cmd, body] of Object.entries(FAKES)) {
    fakes[`${FAKE_PLACES[cmd]}/${cmd}`] = (fakeHeader(iw, cmd) + body)
      .replaceAll('"TOOLS_MARKER"', JSON.stringify(iw.toolsMarker))
      .replaceAll('"TOOLS_DIR"', JSON.stringify(iw.toolsDir))
      .replaceAll('"INSTALLER_SCRIPT"', JSON.stringify(iw.installerScript))
      .replaceAll('"DIALOGS_FILE"', JSON.stringify(iw.dialogsFile))
      .replaceAll('"ARCH_MARKER"', JSON.stringify(iw.archMarker))
      .replaceAll('"CLIENT_FILE"', JSON.stringify(iw.clientFile));
  }
  // The speech helper's build, only when the case asks for it.
  if (mac.speechBuild) {
    iw.swiftc = path.join(iw.toolsDir, 'usr', 'bin', 'swiftc');
    fakes[`${FAKE_PLACES.xcrun}/xcrun`] = (fakeHeader(iw, 'xcrun') + SPEECH_FAKES.xcrun).replaceAll('"SWIFTC"', JSON.stringify(iw.swiftc));
    fs.mkdirSync(path.dirname(iw.swiftc), { recursive: true });
    fs.writeFileSync(iw.swiftc, (fakeHeader(iw, 'swiftc') + SPEECH_FAKES.swiftc).replaceAll('"ARCH_MARKER"', JSON.stringify(iw.archMarker)));
    fs.chmodSync(iw.swiftc, 0o755);
  }
  makeSystemRoot(iw.system, fakes);
  // The fake session (session-world.js), which the fake Claude Code's
  // remote-control runs, under the world's profile.
  const inner = sw.installFakeClaudeCode(world, profile === '2.1.319' ? {} : { profile }, { dir: path.join(root, 'claude-code-inner') });
  fs.writeFileSync(iw.claudeScript, fakeClaudeCodeScript(iw, inner.bin));
  fs.chmodSync(iw.claudeScript, 0o755);
  fs.writeFileSync(iw.installerScript, fakeInstallerScript(iw));
  iw.inner = inner;
  assembleApp(iw);
  return iw;
}

function assembleApp(iw) {
  const source = path.join(APP_SOURCE, APP_EXECUTABLE);
  assert.ok(fs.existsSync(source),
    `set-up's app is not in this repository: ${path.relative(w.REPO, source)}, its entry point (the design record's line 1), is missing`);
  fs.mkdirSync(path.dirname(iw.app), { recursive: true });
  fs.cpSync(APP_SOURCE, iw.app, { recursive: true, dereference: true });
  fs.cpSync(w.CORE, path.join(iw.app, 'Contents', 'Resources', 'core'), { recursive: true, dereference: true });
}

// Claude Code installed before set-up, as its own installer lays it.
function preinstallClaudeCode(iw) {
  const r = spawnSync('/bin/bash', [iw.installerScript], {
    env: { PATH: MAC_PATH, HOME: iw.userHome }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, `the stand-in Claude Code must install before set-up; got ${r.stderr}`);
  fs.writeFileSync(iw.callsFile, '');
  return claudeCodePlaces(iw);
}

// Claude Code's places under the home, as content (path to type and digest).
function claudeCodePlaces(iw) {
  const out = {};
  for (const rel of ['.local/bin/claude', '.local/share/claude', '.local/state/claude', '.cache/claude', '.claude', '.claude.json']) {
    const abs = path.join(iw.userHome, rel);
    if (fs.existsSync(abs) || isLink(abs)) Object.assign(out, contentOf(abs, rel));
  }
  return out;
}

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch (e) { return false; } };

// A tree as content only: each entry's type and bytes (or link target), with
// no times or inodes, for "left as found" after an undo.
function contentOf(abs, rel = '') {
  const out = {};
  const visit = (a, r) => {
    let st;
    try { st = fs.lstatSync(a); } catch (e) { return; }
    if (st.isSymbolicLink()) out[r] = `link ${fs.readlinkSync(a)}`;
    else if (st.isDirectory()) {
      if (r) out[r] = 'dir';
      for (const name of fs.readdirSync(a).sort()) visit(path.join(a, name), r ? `${r}/${name}` : name);
    } else out[r] = `file ${crypto.createHash('sha256').update(fs.readFileSync(a)).digest('hex')}`;
  };
  visit(abs, rel);
  return out;
}

// --------------------------------------------------------------- running

// The environment Finder opens the app with in this world: a PATH of the
// world's own (its inherited-bin first, then the Mac's own folders), the
// world's system folders as SQUIRE_SYSTEM_ROOT, no SQUIRE_HOME and no Claude
// Code variables. extra adds or replaces variables.
function appEnv(iw, extra = {}) {
  return {
    PATH: `${iw.inherited}:${MAC_PATH}`,
    HOME: iw.userHome,
    USER: process.env.USER || 'owner',
    LOGNAME: process.env.USER || 'owner',
    TMPDIR: iw.world.tmp,
    LANG: 'en_GB.UTF-8',
    SQUIRE_SYSTEM_ROOT: iw.system,
    ...extra,
  };
}

// A stand-in for launchd: once lay-down has written Squire's runner agent
// under the world's home, starts its program as launchd would, with the
// agent's environment, in a process group of its own.
function startRunnerFromPlist(iw) {
  const file = path.join(iw.userHome, 'Library', 'LaunchAgents', 'com.stravica.squire.runner.plist');
  const r = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const plist = JSON.parse(r.stdout);
  const out = path.join(iw.root, 'runner.out');
  const fd = fs.openSync(out, 'a');
  const [program, ...args] = plist.ProgramArguments;
  const child = spawn(program, args, {
    cwd: '/', env: { ...appEnv(iw), PATH: MAC_PATH, ...(plist.EnvironmentVariables || {}) },
    stdio: ['ignore', fd, fd], detached: true,
  });
  fs.closeSync(fd);
  let exit = null;
  child.on('exit', (status, signal) => { exit = { status, signal }; });
  const runner = {
    pid: child.pid,
    exited: () => exit,
    async stop() {
      if (!exit) {
        try { process.kill(child.pid, 'SIGTERM'); } catch (e) { /* gone */ }
        await sw.waitFor(() => exit, 10000);
      }
      if (!exit) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { /* gone */ }
        await sw.waitFor(() => exit, 5000);
      }
    },
  };
  iw.runners.push(runner);
  return runner;
}

// Opens the app as Finder would and waits for it to end. Options:
//   launchd   start the runner from its agent once lay-down writes it (true)
//   killWhen  a test of the world: when it turns true the app is killed
//             (SIGKILL to its process group), as a quit or a crash would
//   timeout   the bound on the run (150 s); a run still going is killed
//   env       variables added to or replacing the app's environment
// Returns the exit, the output, and the windows and calls of this run.
async function runApp(iw, { launchd = true, killWhen = null, timeout = 150000, env = {} } = {}) {
  const dialogsBefore = readJsonLines(iw.dialogsFile).length;
  const callsBefore = readJsonLines(iw.callsFile).length;
  // A lock held before this run (another set-up's) is not this run's.
  const foreign = new Set(lockHolders(iw) || []);
  const exe = path.join(iw.app, APP_EXECUTABLE);
  const child = spawn(exe, [], { cwd: '/', env: appEnv(iw, env), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  recordLaunch(iw, { pid: child.pid, ran: true, by: 'runApp' });
  let stdout = '';
  let stderr = '';
  let exit = null;
  let error = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('error', (e) => { error = String(e.message || e); exit = exit || { status: null, signal: null }; });
  child.on('close', (status, signal) => { exit = { status, signal }; });
  const end = Date.now() + timeout;
  let killed = false;
  let timedOut = false;
  let started = iw.runners.some((r) => !r.exited());
  const kill = async () => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { /* gone */ }
    await sw.waitFor(() => exit, 5000);
    await endLockHolders(iw, foreign);
  };
  // The run ends once the app's own process has ended and set-up's lock has
  // been free of this run's holders for RUN_SETTLE_MS.
  let freeSince = null;
  for (;;) {
    if (launchd && !started && fs.existsSync(path.join(iw.userHome, 'Library', 'LaunchAgents', 'com.stravica.squire.runner.plist'))) {
      started = Boolean(startRunnerFromPlist(iw));
    }
    const held = exit ? ownHolders(iw, foreign) : null;
    const going = !exit || held.length > 0;
    if (going && killWhen && killWhen(iw)) {
      killed = true;
      await kill();
      break;
    }
    if (going && Date.now() > end) {
      timedOut = true;
      await kill();
      break;
    }
    if (exit) {
      if (held.length) freeSince = null;
      else if (freeSince === null) freeSince = Date.now();
      else if (Date.now() - freeSince >= RUN_SETTLE_MS) break;
    }
    await sw.sleep(100);
  }
  return {
    status: exit ? exit.status : null,
    signal: exit ? exit.signal : null,
    stdout,
    stderr,
    error,
    killed,
    timedOut,
    dialogs: readJsonLines(iw.dialogsFile).slice(dialogsBefore),
    calls: readJsonLines(iw.callsFile).slice(callsBefore),
  };
}

// Starts the app without waiting: a first set-up that a case lets run while
// it does something else. Never a second open (that is openApp, Finder's
// rule). kill() reaches the app's process group and whatever holds set-up's
// lock for it.
function startApp(iw, { env = {} } = {}) {
  return launchApp(iw, { env, by: 'startApp' });
}

// The app run afresh as a new launch, with Finder's environment.
function launchApp(iw, { env = {}, by = 'launch', id = null, at = null } = {}) {
  const foreign = new Set(lockHolders(iw) || []);
  const child = spawn(path.join(iw.app, APP_EXECUTABLE), [], { cwd: '/', env: appEnv(iw, env), stdio: 'ignore', detached: true });
  const launch = recordLaunch(iw, { id, at, pid: child.pid, ran: true, by });
  let exit = null;
  child.on('exit', (status, signal) => { exit = { status, signal }; });
  return {
    launch: launch.id,
    pid: child.pid,
    exited: () => exit,
    async kill() {
      try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { /* gone */ }
      await sw.waitFor(() => exit, 5000);
      await endLockHolders(iw, foreign);
    },
  };
}

// The world's launches, each { id, at, pid, ran, by, checkedIn }.
function launches(iw) {
  return readJsonLines(iw.launchesFile).map((l) => ({ ...l, checkedIn: fs.existsSync(path.join(iw.claimsDir, l.id)) }));
}

function recordLaunch(iw, { id = null, at = null, ...rest }) {
  const launch = { id: id || `launch-${readJsonLines(iw.launchesFile).length + 1}-${crypto.randomBytes(3).toString('hex')}`, at: at || Date.now(), ...rest };
  fs.appendFileSync(iw.launchesFile, JSON.stringify(launch) + '\n');
  return launch;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };

// Squire opened again from Finder, by the world's rule (the header's (a) to
// (c)). Returns { clause, launch, pid, kill } (kill only for (c)).
function openApp(iw, { env = {} } = {}) {
  const at = Date.now();
  const namedUp = windowTimeline(iw).filter((x) => x.named && x.closed === null).pop();
  if (namedUp) {
    fs.appendFileSync(iw.activationsFile, JSON.stringify({ pid: namedUp.pid, at }) + '\n');
    fs.appendFileSync(iw.opensFile, JSON.stringify({ at, clause: 'a', forward: namedUp.pid }) + '\n');
    return { clause: 'a', at, forward: namedUp.pid, async kill() {} };
  }
  if (launches(iw).some((l) => l.ran && l.pid && alive(l.pid))) {
    const launch = recordLaunch(iw, { at, ran: false, by: 'finder' });
    fs.appendFileSync(iw.opensFile, JSON.stringify({ at, clause: 'b', launch: launch.id }) + '\n');
    return { clause: 'b', at, launch: launch.id, async kill() {} };
  }
  const run = launchApp(iw, { env, by: 'finder', at });
  fs.appendFileSync(iw.opensFile, JSON.stringify({ at, clause: 'c', launch: run.launch, pid: run.pid }) + '\n');
  return { clause: 'c', at, ...run };
}

// Who holds set-up's lock: null when it is free, else the holders' pids ([]
// when held by a process fcntl does not name and none has the file open).
function lockHolders(iw) {
  if (!fs.existsSync(iw.lockFile)) return null;
  const r = spawnSync(w.PYTHON, ['-I', '-B', iw.lockReader, iw.lockFile], { encoding: 'utf8', timeout: 10000 });
  const out = String(r.stdout || '').trim();
  if (!out.startsWith('held')) return null;
  const pid = Number(out.split(' ')[1]);
  if (pid > 1) return [pid];
  const windows = new Set(readJsonLines(iw.dialogsFile).map((d) => d.pid));
  const l = spawnSync('/usr/sbin/lsof', ['-n', '-P', '-t', '--', iw.lockFile], { encoding: 'utf8', timeout: 10000 });
  return String(l.stdout || '').split('\n').map(Number).filter((p) => p > 1 && !windows.has(p));
}

// This run's holders: every holder not held before it; a lock held by a
// process the world cannot name counts as this run's unless one was held
// before.
function ownHolders(iw, foreign) {
  const h = lockHolders(iw);
  if (h === null) return [];
  if (h.length === 0) return foreign.size ? [] : ['unnamed'];
  return h.filter((p) => !foreign.has(p));
}

async function endLockHolders(iw, foreign) {
  for (let i = 0; i < 3; i += 1) {
    const mine = ownHolders(iw, foreign).filter((p) => typeof p === 'number');
    if (!mine.length) return;
    for (const p of mine) {
      try { process.kill(-p, 'SIGKILL'); } catch (e) { /* not a group of its own */ }
      try { process.kill(p, 'SIGKILL'); } catch (e) { /* gone */ }
    }
    await sw.waitFor(() => !mine.some(alive), 5000);
  }
}

function describeRun(run) {
  const cut = (s) => (s.length > 500 ? s.slice(0, 500) + '...' : s).trim();
  return `exit ${run.status}${run.signal ? ` (${run.signal})` : ''}${run.killed ? ' (killed by the test)' : ''}` +
    `${run.timedOut ? ' (timed out)' : ''}${run.error ? ` (${run.error})` : ''}; windows: ` +
    `${run.dialogs.map((d) => d.title).join(' | ') || '(none)'}; stderr: ${cut(run.stderr) || '(empty)'}`;
}

// --------------------------------------------------------------- reading

function readRecord(iw) {
  try { return JSON.parse(fs.readFileSync(iw.record, 'utf8')); } catch (e) { return null; }
}

const doneSteps = (iw) => ((readRecord(iw) || {}).done || []);

const dialogsTitled = (run, title) => run.dialogs.filter((d) => d.title === title);

const callsOf = (run, cmd, test = () => true) => run.calls.filter((c) => c.cmd === cmd && test(c));

const signedInto = (iw) => {
  try { return Boolean(JSON.parse(fs.readFileSync(path.join(iw.configDir, '.claude.json'), 'utf8')).oauthAccount); }
  catch (e) { return false; }
};

// The installed health check, as the owner (or set-up) runs it, with the
// system places under the world's.
function healthOf(iw) {
  return spawnSync(w.PYTHON, ['-B', path.join(iw.squireHome, 'core', 'tools', 'health.py')], {
    cwd: '/', env: { ...appEnv(iw), PATH: MAC_PATH }, encoding: 'utf8', timeout: 60000,
  });
}

// The owner's squire.json at the top of the owner's folder.
function ownerConfig(iw) {
  try { return JSON.parse(fs.readFileSync(path.join(iw.ownerFolder, 'squire.json'), 'utf8')); } catch (e) { return null; }
}

const hostileCalls = (iw) => readJsonLines(iw.hostileFile);

// Set-up's window timeline: every window the world's osascript showed, in
// the order it opened, each { title, text, lines, pid, opened, closed,
// closedBy, named, activations, activated } in ms since 1970. closed is the
// end the window recorded; for a window that recorded none (ended by SIGKILL)
// its last heartbeat plus 100 ms, the world's resolution; null while it is
// still up. activations are the moments it came forward while up: its own
// activate (opened plus its latency) and any open that brought it forward;
// activated is the first, null if it never came forward. named is the launch
// it checked in, when it carries the app's name.
const RESOLUTION_MS = 100;
function windowTimeline(iw) {
  const ends = new Map();
  for (const c of readJsonLines(iw.closesFile)) if (!ends.has(c.pid)) ends.set(c.pid, c);
  const forward = readJsonLines(iw.activationsFile);
  return readJsonLines(iw.dialogsFile).filter((d) => d.pid).map((d) => {
    const end = ends.get(d.pid);
    let closed = end ? end.closed : null;
    let closedBy = end ? end.how : null;
    if (closed === null) {
      let beat = null;
      try { beat = Number(fs.readFileSync(`${iw.dialogsFile}.${d.pid}.alive`, 'utf8')); } catch (e) { beat = null; }
      let alive = true;
      try { process.kill(d.pid, 0); } catch (e) { alive = false; }
      // Alive only while its heartbeat is fresh: a process id used again by
      // another process is not the window.
      if (!alive || !beat || Date.now() - beat > 500) {
        closed = (beat || d.opened) + RESOLUTION_MS;
        closedBy = 'killed';
      }
    }
    const opened = d.opened || d.at;
    const up = (m) => closed === null || m <= closed;
    const activations = [opened + Number(d.activation || 0), ...forward.filter((f) => f.pid === d.pid).map((f) => f.at)]
      .filter(up).sort((a, b) => a - b);
    return { title: d.title, text: d.text, lines: d.lines || [], pid: d.pid, opened, closed, closedBy,
      named: d.named || null, activations, activated: activations.length ? activations[0] : null };
  }).sort((a, b) => a.opened - b.opened);
}

// The window in front at moment t: of the windows up then, the one whose
// latest activation at or before t is the latest (the later opened on a tie);
// none when no window up has come forward.
function frontAt(timeline, t) {
  let front = null;
  let best = -Infinity;
  for (const x of windowsAt(timeline, t)) {
    const last = x.activations.filter((m) => m <= t).pop();
    if (last !== undefined && last >= best) { best = last; front = x; }
  }
  return front;
}

// The windows on screen at moment t (opened at or before it, not yet closed).
const windowsAt = (timeline, t) => timeline.filter((x) => x.opened <= t && (x.closed === null || x.closed >= t));

// The moments in [from, to] with no window on screen: [{ from, to }]. The
// next window must open before the last one closes.
function gapsIn(timeline, from, to) {
  const gaps = [];
  let covered = from;
  for (const x of timeline) {
    const closes = x.closed === null ? Infinity : x.closed;
    if (closes < covered) continue;
    if (x.opened > covered) gaps.push({ from: covered, to: Math.min(x.opened, to) });
    covered = Math.max(covered, closes);
    if (covered >= to) break;
  }
  if (covered < to) gaps.push({ from: covered, to });
  return gaps.filter((g) => g.to > g.from);
}

module.exports = {
  makeSystemRoot,
  hostileCommands,
  hostileCalls,
  APP_SOURCE,
  APP_EXECUTABLE,
  CLAUDE_VERSION,
  INSTALL_URL,
  MAC_PATH,
  TITLES,
  STEPS,
  DEFAULT_ANSWERS,
  makeInstallerWorld,
  preinstallClaudeCode,
  claudeCodePlaces,
  contentOf,
  appEnv,
  startRunnerFromPlist,
  runApp,
  startApp,
  launchApp,
  openApp,
  launches,
  lockHolders,
  ACTIVATION_BOUND_MS,
  RUN_SETTLE_MS,
  describeRun,
  readRecord,
  doneSteps,
  dialogsTitled,
  callsOf,
  signedInto,
  healthOf,
  ownerConfig,
  readJsonLines,
  RESOLUTION_MS,
  windowTimeline,
  windowsAt,
  frontAt,
  gapsIn,
};
