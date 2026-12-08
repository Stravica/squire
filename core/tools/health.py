"""Squire's health check.

    /usr/bin/python3 health.py
    /usr/bin/python3 health.py --classes
    /usr/bin/python3 health.py --request runner|floor|sign-in
    /usr/bin/python3 health.py --perform

Names every overlay in the owner's folder that sits at the path of a core
file, one line each, as "ignored: overlay/<path> (safety floor)": in this
release every core path is a safety floor path, so the floor never reads
them. Then the session runner's lines: why it started no session at its
last check, and each Claude Code settings file it moved out of the owner's
folder, by name.

Once core is laid down in the Squire home it also names, one line each:
the result of the last known fix ("fixed: ...", "still: ..." or "could not
try: ...", printed once); a floor file changed since core was laid down,
the session runner not running and a sign-in that ends within seven days,
each with the request that asks the owner for its known fix; a sign-in that
has ended, with the way on (Squire's installer); a compaction window other
than 500000 tokens in any source Claude Code reads, or a source it cannot
read; and the nightly backup's last failure and the files it could not
copy. Exits 1 when it names anything, 0 when it names nothing.

--classes prints the same lines for Squire's updater, each as one JSON
object with its class: {"line", "class": "notice"} or {"line", "class":
"fault", "area"}; a line of neither list is a fault.

--request is what the session asks for; the floor asks the owner for it in
Claude Code's own prompt, and on the owner's yes it runs and keeps the fix
wanted in the Squire home. --perform is the wake-ups scheduler's, outside
the session: it makes each fix wanted, once, only while the yes is under 30
minutes old and its fault is still there.
"""

import fcntl
import hashlib
import json
import os
import plistlib
import pwd
import re
import shlex
import stat
import subprocess
import sys
import tempfile
import time

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
PYTHON = '/usr/bin/python3'
sys.path.insert(0, os.path.join(CORE, 'lib'))

from squire import Records  # noqa: E402


class KnownFixes:
    """The faults with a known fix, how each is found, and the fix the
    scheduler makes for the owner's yes."""

    FAULTS = ('runner', 'floor', 'sign-in')
    FRESH = 1800
    LAY_DOWN_WITHIN = 300
    LAUNCHCTL_WITHIN = 30
    AGENTS = ('com.stravica.squire.runner', 'com.stravica.squire.wake-ups', 'com.stravica.squire.backup',
              'com.stravica.squire.pages', 'com.stravica.squire.voice-notes')
    AGENT_PLIST = re.compile(r'^(com\.stravica\.squire\.[a-z0-9-]+)\.plist\Z')

    def __init__(self, config):
        from squire import ClaudeSignIn

        self.config = config
        self.home = config.home
        self.results_file = os.path.join(self.home, 'fixes.json')
        self.sign_in = ClaudeSignIn(self.home)
        self.signed = None

    def request(self, fault):
        """The request as the session runs it on the owner's yes: the path
        quoted when it needs it (the default Squire home holds a space)."""
        return f'{PYTHON} {shlex.quote(os.path.join(self.home, "core", "tools", "health.py"))} --request {fault}'

    # The fixes asked for, kept in the Squire home's runtime records, where
    # the session cannot write: wanted holds those the scheduler has not yet
    # taken, asked every ask (the newest few) so an older result can go.
    WANTED = 'fixes-wanted.json'
    KEEP_ASKED = 50

    def want(self, fault, now):
        """Keeps one fix wanted, as the request runs on the owner's yes in
        Claude Code's prompt (the safety floor asks for every run of it)."""
        from squire import Runtime

        entry = {'fault': fault, 'at': int(now), 'id': f'{fault}-{int(now * 1000)}'}

        def change(old):
            wanted = [w for w in old.get('wanted', []) if isinstance(w, dict)] if isinstance(old.get('wanted'), list) else []
            asked = [w for w in old.get('asked', []) if isinstance(w, dict)] if isinstance(old.get('asked'), list) else []
            return {'wanted': wanted + [entry], 'asked': (asked + [entry])[-self.KEEP_ASKED:]}
        Runtime.update(self.home, self.WANTED, change)

    @classmethod
    def pending(cls, home):
        """True when a fix is wanted that the scheduler has not yet taken."""
        from squire import Runtime

        wanted = Runtime.read(home, cls.WANTED).get('wanted')
        return isinstance(wanted, list) and bool(wanted)

    def changed_floor(self):
        """The floor files that differ from the digests lay-down recorded."""
        try:
            with open(os.path.join(self.home, 'core-digests.json'), encoding='utf-8') as f:
                digests = json.load(f)
        except (OSError, ValueError):
            return ['core-digests.json']
        if not isinstance(digests, dict) or not digests:
            return ['core-digests.json']
        changed = []
        for rel, digest in sorted(digests.items()):
            try:
                with open(os.path.join(self.home, 'core', rel), 'rb') as f:
                    found = hashlib.sha256(f.read()).hexdigest()
            except OSError:
                found = None
            if found != digest:
                changed.append(f'core/{rel}')
        return changed

    def runner_running(self):
        """True when the session runner holds its lock. The lock is tried and
        let go at once, and never made."""
        try:
            fd = os.open(os.path.join(self.home, 'runner.lock'), os.O_RDONLY)
        except OSError:
            return False
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
        except OSError:
            return False
        finally:
            os.close(fd)
        return False

    def signed_in(self):
        if self.signed is None:
            self.signed = self.sign_in.status()
        return self.signed

    def present(self, fault):
        if fault == 'floor':
            return bool(self.changed_floor())
        if fault == 'runner':
            return not self.runner_running()
        signed, ends = self.signed_in()
        return not signed or (ends is not None and ends <= time.time() + self.sign_in.WARN_WITHIN)

    def lines(self):
        lines = [f'floor: {rel} has changed since core was laid down; ask for its fix: {self.request("floor")}'
                 for rel in self.changed_floor()]
        if not self.runner_running():
            lines.append(f'runner: Squire\'s session runner is not running; ask for its fix: {self.request("runner")}')
        signed, ends = self.signed_in()
        if not signed:
            lines.append('sign-in: Squire\'s Claude sign-in has ended, or Claude Code cannot be found; open Squire\'s '
                         'installer to sign in again')
        elif ends is not None and ends <= time.time() + self.sign_in.WARN_WITHIN:
            lines.append(f'sign-in: Squire\'s Claude sign-in ends on {self.sign_in.day(ends)}; to sign in again before '
                         f'then, ask for it: {self.request("sign-in")}')
        return lines

    def results(self, answered=lambda fault: False):
        """The last known fixes' results, kept in fixes.json and printed at
        every run, whoever runs it: a read never consumes them. A result goes
        once its fix is asked for again, or, for "still", once the ticket it
        offered has been sent or approved (answered(fault)).
        Returns [(fault, line)]."""
        from squire import Runtime

        results = Records.read(self.results_file)
        results = results if isinstance(results, list) else []
        asked = Runtime.read(self.home, self.WANTED).get('asked')
        asked = [a for a in asked if isinstance(a, dict)] if isinstance(asked, list) else []
        kept = []
        for r in results:
            if not isinstance(r, dict) or not isinstance(r.get('line'), str) or not isinstance(r.get('fault'), str):
                continue
            # A result goes once its fault's fix is asked for again after the
            # ask it answered.
            ids = [a.get('id') for a in asked if a.get('fault') == r['fault']]
            if r.get('request') in ids and ids.index(r.get('request')) != len(ids) - 1:
                continue
            if r['line'].startswith('still:') and answered(r['fault']):
                continue
            kept.append(r)
        if len(kept) != len(results):
            try:
                Records.write(self.results_file, kept)
            except OSError:
                pass
        return [(r['fault'], r['line']) for r in kept]

    def perform(self):
        """The scheduler's step: each fix wanted is taken from the record
        under its lock before anything is tried, then made only when fresh and
        exact."""
        from squire import Runtime

        now = time.time()
        taken = []

        def take(old):
            wanted = old.get('wanted')
            if isinstance(wanted, list):
                taken.extend(w for w in wanted if isinstance(w, dict))
            return {**old, 'wanted': []} if taken else None
        try:
            Runtime.update(self.home, self.WANTED, take)
        except OSError as e:
            sys.stderr.write(f'health check could not read the fixes wanted ({type(e).__name__}).\n')
            return 2
        results, made = [], set()
        for wanted in taken:
            fault, at = str(wanted.get('fault')), wanted.get('at')
            if fault not in self.FAULTS:
                line = f'could not try: {fault}: it is not one of the known fixes'
            elif fault in made:
                line = f'could not try: {fault}: its fix was already made at this run'
            elif not isinstance(at, (int, float)) or at > now:
                line = (f'could not try: {fault}: the owner\'s yes is timed after now, so it is no yes; ask for the '
                        'fix again')
            elif now - at >= self.FRESH:
                line = (f'could not try: {fault}: the owner\'s yes was more than 30 minutes old when the scheduler '
                        'reached it; ask for the fix again')
            elif not self.present(fault):
                line = f'could not try: {fault}: the fault was gone before the fix ran; nothing was changed'
            else:
                made.add(fault)
                line = self.make(fault)
            results.append({'fault': fault, 'line': line, 'request': wanted.get('id'), 'at': int(now)})
        self.record(results)
        return 0

    def make(self, fault):
        why = {'runner': self.reload, 'floor': self.lay_down, 'sign-in': self.renew}[fault]()
        if why:
            return f'could not try: {fault}: {why}'
        self.signed = None
        what = {'runner': 'Squire\'s session runner, after its background jobs were reloaded',
                'floor': 'Squire\'s floor files, after core was laid down again from Squire\'s release folder',
                'sign-in': 'Squire\'s Claude sign-in, after the sign-in ran'}[fault]
        return f'{"still" if self.present(fault) else "fixed"}: {fault}: {what}'

    def reload(self):
        """Squire's agents loaded again, only in the account's own home: every
        one of Squire's agents whose plist is in Library/LaunchAgents, the
        five lay-down writes and any other of Squire's there, not a fixed
        few."""
        from squire import System

        if not System.own_home():
            return None
        folder = os.path.join(os.path.expanduser('~'), 'Library', 'LaunchAgents')
        domain = f'gui/{os.getuid()}'
        launchctl = System.command('/bin/launchctl')
        try:
            present = {m.group(1) for m in map(self.AGENT_PLIST.match, os.listdir(folder)) if m}
        except OSError:
            present = set()
        for label in list(self.AGENTS) + sorted(present - set(self.AGENTS)):
            plist = os.path.join(folder, label + '.plist')
            try:
                loaded = subprocess.run([launchctl, 'print', f'{domain}/{label}'], cwd='/', env=System.env(),
                                        stdin=subprocess.DEVNULL, capture_output=True,
                                        timeout=self.LAUNCHCTL_WITHIN).returncode == 0
                if not loaded and os.path.isfile(plist):
                    subprocess.run([launchctl, 'bootstrap', domain, plist], cwd='/', env=System.env(),
                                   stdin=subprocess.DEVNULL, capture_output=True, timeout=self.LAUNCHCTL_WITHIN)
            except (OSError, subprocess.SubprocessError) as e:
                return f'launchd did not answer ({type(e).__name__})'
        return None

    def lay_down(self):
        """Core laid down again from the current kept release
        (releases/<current>/core, the current-release record naming it), or,
        before any update, from the release folder set-up keeps: core only
        (lay-down.py --core-only), since this runs in the scheduler's own
        agent and a lay-down that reloads the agents would stop it."""
        from squire import System

        current = Records.read(os.path.join(self.home, 'current-release.json'))
        current = current.get('current') if isinstance(current, dict) else None
        kept = os.path.join(self.home, 'releases', current, 'core') if isinstance(current, str) and '/' not in current \
            and current not in ('.', '..') else None
        try:
            with open(os.path.join(self.home, 'set-up.json'), encoding='utf-8') as f:
                release = json.load(f).get('release')
        except (OSError, ValueError, AttributeError):
            release = None
        if kept and os.path.isdir(kept):
            release = kept
        script = os.path.join(release, 'tools', 'lay-down.py') if isinstance(release, str) else None
        if not script or not os.path.isfile(script):
            return 'Squire\'s release folder is gone; open Squire\'s installer to lay core down again'
        try:
            r = subprocess.run([System.command(PYTHON), '-B', script, '--core-only', release], cwd='/',
                               env=System.env(self.home), stdin=subprocess.DEVNULL, capture_output=True, text=True,
                               timeout=self.LAY_DOWN_WITHIN)
        except (OSError, subprocess.SubprocessError) as e:
            return f'lay-down did not finish ({type(e).__name__}); open Squire\'s installer'
        if r.returncode != 0:
            return f'lay-down failed ({(r.stderr.strip().splitlines() or ["exit " + str(r.returncode)])[-1]})'
        return None

    def renew(self):
        if not self.sign_in.claude:
            return 'Claude Code cannot be found; open Squire\'s installer'
        self.sign_in.sign_in()
        return None

    def record(self, results):
        """The results kept in fixes.json, each the last for its fault."""
        if not results:
            return
        earlier = Records.read(self.results_file)
        faults = {r['fault'] for r in results}
        kept = [r for r in earlier if isinstance(r, dict) and r.get('fault') not in faults] \
            if isinstance(earlier, list) else []
        Records.write(self.results_file, kept + results)


class CompactionWindow:
    """Claude Code's auto-compact window for Squire's session, read from
    every source the health check knows: core's settings and the config
    folder's (top level and per model), the runner's agent's environment,
    and the Mac's managed settings, drop-ins and managed preferences under
    the system root. Only 500000 passes; a per-model window at or above the
    model's own (core/model-windows.json) changes nothing for it."""

    WINDOW = 500000
    KEY = 'autoCompactWindow'
    VARIABLE = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'

    def __init__(self, home):
        from squire import System

        self.home = home
        self.root = System.root()
        self.user = pwd.getpwuid(os.getuid()).pw_name
        try:
            with open(os.path.join(CORE, 'model-windows.json'), encoding='utf-8') as f:
                windows = json.load(f)
        except (OSError, ValueError):
            windows = {}
        self.windows = windows if isinstance(windows, dict) else {}

    def cannot(self, path, why):
        return f'cannot confirm the compaction window: {path} {why}'

    def lines(self):
        lines = []
        for path in (os.path.join(self.home, 'core', 'settings.json'), os.path.join(self.home, 'claude-config', 'settings.json')):
            lines += self.json_source(path, required=True)
        lines += self.runner_agent()
        managed = os.path.join(self.root + '/Library', 'Application Support', 'ClaudeCode')
        lines += self.json_source(os.path.join(managed, 'managed-settings.json'))
        drop_ins = os.path.join(managed, 'managed-settings.d')
        if os.path.lexists(drop_ins):
            try:
                names = sorted(n for n in os.listdir(drop_ins) if n.endswith('.json') and not n.startswith('.'))
            except OSError:
                return lines + [self.cannot(drop_ins, 'cannot be listed')]
            for name in names:
                path = os.path.join(drop_ins, name)
                # A drop-in the check cannot reach (a link into a folder it may
                # not search, or one that leads nowhere) is named, never skipped.
                try:
                    regular = stat.S_ISREG(os.stat(path).st_mode)
                except OSError:
                    lines.append(self.cannot(path, 'cannot be reached'))
                    continue
                if regular:
                    lines += self.json_source(path)
        preferences = os.path.join(self.root + '/Library', 'Managed Preferences')
        lines += self.plist_source(os.path.join(preferences, 'com.anthropic.claudecode.plist'))
        per_user = os.path.join(preferences, self.user, 'com.anthropic.claudecode.plist')
        if os.path.lexists(per_user):
            lines.append(self.cannot(per_user, 'can set the window for this user, and the health check does not read it'))
        return lines

    def json_source(self, path, required=False):
        try:
            with open(path, encoding='utf-8') as f:
                text = f.read()
        except FileNotFoundError:
            return [self.cannot(path, 'is missing')] if required else []
        except (OSError, ValueError):
            return [self.cannot(path, 'exists but cannot be read')]
        try:
            data = json.loads(text)
        except ValueError:
            return [self.cannot(path, 'does not parse as JSON')]
        return self.settings(path, data)

    def plist_source(self, path):
        if not os.path.lexists(path):
            return []
        try:
            with open(path, 'rb') as f:
                data = plistlib.load(f)
        except OSError:
            return [self.cannot(path, 'exists but cannot be read')]
        except Exception:
            return [self.cannot(path, 'does not parse as a property list')]
        return self.settings(path, data)

    def settings(self, path, data):
        if not isinstance(data, dict):
            return [self.cannot(path, 'does not hold one object')]
        lines = []
        if self.KEY in data and not self.passes(data[self.KEY]):
            lines.append(f'compaction window: {path} sets {self.KEY} to {json.dumps(data[self.KEY])}, not {self.WINDOW}')
        models = data.get('modelSettings')
        if models is None:
            return lines
        if not isinstance(models, dict):
            return lines + [self.cannot(path, 'holds modelSettings that is not an object')]
        for model, entry in sorted(models.items()):
            if not isinstance(entry, dict):
                lines.append(self.cannot(path, f'holds modelSettings for {model} that is not an object'))
            elif self.KEY in entry and not self.passes(entry[self.KEY], model):
                lines.append(f'compaction window: {path} sets {model}\'s {self.KEY} to {json.dumps(entry[self.KEY])}, '
                             f'not {self.WINDOW}')
        return lines

    def passes(self, value, model=None):
        if isinstance(value, bool) or not isinstance(value, int):
            return False
        if value == self.WINDOW:
            return True
        own = self.windows.get(model)
        return isinstance(own, int) and not isinstance(own, bool) and own < self.WINDOW and value >= own

    def runner_agent(self):
        path = os.path.join(os.path.expanduser('~'), 'Library', 'LaunchAgents', 'com.stravica.squire.runner.plist')
        if not os.path.lexists(path):
            return []
        try:
            with open(path, 'rb') as f:
                agent = plistlib.load(f)
        except OSError:
            return [self.cannot(path, 'exists but cannot be read')]
        except Exception:
            return [self.cannot(path, 'does not parse as a property list')]
        env = agent.get('EnvironmentVariables') if isinstance(agent, dict) else None
        if isinstance(env, dict) and self.VARIABLE in env and env[self.VARIABLE] != str(self.WINDOW):
            return [f'compaction window: the runner\'s agent {path} sets {self.VARIABLE} to {env[self.VARIABLE]}, '
                    f'not {self.WINDOW}']
        return []


class BackupLines:
    """The nightly backup's last run, from backup.json in the Squire home: a
    failure, naming the destination and why, and each file it could not
    copy."""

    @staticmethod
    def lines(home):
        try:
            with open(os.path.join(home, 'backup.json'), encoding='utf-8') as f:
                last = json.load(f).get('lastRun')
        except FileNotFoundError:
            return []
        except (OSError, ValueError, AttributeError):
            return ['backup: the record of the nightly backup (backup.json in the Squire home) cannot be read']
        if not isinstance(last, dict):
            return []
        destination = last.get('destination')
        lines = []
        if last.get('result') == 'failed':
            lines.append(f'backup: the nightly backup to {destination} failed: {last.get("reason")}; its next run '
                         'tries again in full')
        for rel in last.get('notCopied') or []:
            if isinstance(rel, str):
                lines.append(f'backup: {rel} in the owner\'s folder could not be copied to {destination} at the last '
                             'run; the backup keeps its last copy of it')
        return lines


class UpdateLines:
    """What Squire's updates leave for the owner: a release record and an
    installed core naming different versions (a fault), an install that did
    not finish and waits for Squire Update, Squire Update that the last
    lay-down could not put in the Applications folder (update-app.json), the
    last weekly check's refusal, and the mark of a rollback that did not end
    checked, naming both versions, printed while Squire stays on that
    release."""

    @staticmethod
    def lines(home):
        """(lines, the rollback mark or None)."""
        from squire import Version
        from update import Install, Releases

        releases = Releases(home)
        record = releases.record()
        lines = []
        if Install.unfinished(home):
            unfinished = Records.read(os.path.join(home, 'install.json'))
            previous = unfinished.get('previous') if isinstance(unfinished, dict) else None
            lines.append('update: Squire\'s update did not finish; open Squire Update on your Mac to '
                         + (f'put Squire back on {previous}' if Version.of(previous) else 'finish it'))
        fault = Records.read(os.path.join(home, 'update-app.json'))
        if isinstance(fault, dict) and isinstance(fault.get('reason'), str):
            lines.append('update: Squire Update, the program that installs Squire\'s updates, could not be put in the '
                         f'Applications folder in your home folder ({fault["reason"]}); the next update puts it there '
                         'once that folder can be written to')
        current, version = releases.current(), releases.config().get('version')
        if current and Version.of(version) and current['current'] != version:
            lines.append(f'release: Squire\'s record names release {current["current"]} as current, but its installed '
                         f'core is release {version}; open Squire\'s installer to lay core down again')
        if record.get('outcome') == 'refused' and isinstance(record.get('reason'), str):
            # A refusal names its class, never text the release host served: a
            # version is shown only when it is a version.
            refused = record.get('version')
            shown = refused if Version.of(refused) else '(version not shown)'
            lines.append(f'update: Squire refused release {shown}: {record["reason"]}; nothing was changed')
        mark = record.get('rollbackFailed')
        if isinstance(mark, dict) and Version.of(mark.get('from')) and Version.of(mark.get('to')) \
                and mark.get('on') == releases.installed():
            lines.append(f'update: release {mark["from"]} failed its check and the return to release {mark["to"]} did not '
                         f'end checked; Squire is on {mark["on"]}')
        else:
            mark = None
        return lines, mark


class TestedLine:
    """One plain line when the Claude Code on the Mac is newer than the newest
    version this Squire release was tested with (release.json's
    claudeCodeTested in the installed core). A notice, never a fault: Squire
    keeps working, and pins and installs nothing. No line when the release
    names no tested version, when either version cannot be read, or when
    Claude Code is at or below it."""

    PREFIX = 'claude code:'

    @staticmethod
    def lines(home):
        from squire import ClaudeCode, Records, Version

        release = Records.read(os.path.join(home, 'core', 'release.json'))
        tested = release.get('claudeCodeTested') if isinstance(release, dict) else None
        if not Version.of(tested):
            return []
        installed = ClaudeCode.version(home)
        if not Version.of(installed) or Version.of(installed) <= Version.of(tested):
            return []
        return [f'{TestedLine.PREFIX} the Claude Code on this Mac is {installed}, newer than {tested}, the newest version '
                f'this Squire release was tested with; this Squire has not yet been tested with Claude Code {installed}. '
                'Squire keeps working as it is.']


class HealthCheck:
    STOPPED = 'no session: Claude Code\'s Remote Control server stopped before any session'
    CODES = (('floor:', 'floor'), ('runner:', 'runner'), ('no session:', 'runner'), ('sign-in:', 'sign-in'),
             ('release:', 'release'))
    # Each line's class, for the updater (--classes): a fault, which fails an
    # install's check and names its area, or a notice, which does not. A line
    # of neither list is a fault: never kept on a line nobody classed.
    FAULTS = (('floor:', 'floor'), ('agents:', 'agents'), ('sign-in:', 'sign-in'), ('runner:', 'runner'),
              ('release:', 'release'), ('no session:', 'runner'))
    NOTICES = ('ignored:', 'moved:', 'backup:', 'compaction window:', 'cannot confirm the compaction window:', 'update:',
               'ticket:', 'fixed:', 'still:', 'could not try:', 'config:', 'claude code:')

    @classmethod
    def classed(cls, line):
        """The line as the updater reads it in the classified mode:
        {line, class: notice} or {line, class: fault, area}."""
        area = next((a for prefix, a in cls.FAULTS if line.startswith(prefix)), None)
        if area is None and line.startswith(cls.NOTICES):
            return {'line': line, 'class': 'notice'}
        return {'line': line, 'class': 'fault', 'area': area or 'unknown'}

    @staticmethod
    def main(argv):
        sys.path.insert(0, os.path.join(CORE, 'lib'))
        from squire import Config, SquireError

        try:
            config = Config()
        except SquireError as e:
            sys.stderr.write(f'health check could not run: {e}.\n')
            return 2
        if argv[:1] == ['--request']:
            if len(argv) != 2 or argv[1] not in KnownFixes.FAULTS:
                sys.stderr.write('ask for one known fix: health.py --request runner|floor|sign-in\n')
                return 2
            try:
                KnownFixes(config).want(argv[1], time.time())
            except OSError as e:
                sys.stderr.write(f'Squire could not keep the fix for {argv[1]} as wanted ({type(e).__name__}); '
                                 'nothing will change. Ask for it again.\n')
                return 1
            print(f'Squire makes the fix for {argv[1]} within a minute, outside this conversation, and the health '
                  'check then says how it went.')
            return 0
        if argv == ['--perform']:
            return KnownFixes(config).perform()
        if argv not in ([], ['--classes']):
            sys.stderr.write('health.py takes no arguments, --classes, --request <fix> or --perform\n')
            return 2
        installed = os.path.isdir(os.path.join(config.home, 'core'))
        lines = HealthCheck.lines(config) if installed else []
        if not installed:
            lines += [f'ignored: overlay/{rel} (safety floor)' for rel in HealthCheck.ignored_overlays(CORE, config.owner_folder)]
            lines += HealthCheck.runner_lines(config.home)
        for line in lines:
            # With --classes each line is one JSON object, its class with it.
            print(json.dumps(HealthCheck.classed(line), ensure_ascii=False) if argv else line)
        # A notice alone (the not-tested line) leaves Squire healthy.
        return 1 if any(not line.startswith(TestedLine.PREFIX) for line in lines) else 0

    @staticmethod
    def lines(config, offers=True):
        """Every line of an installed Squire's check, the ticket offers last,
        each on a line of its own; with offers False (the weekly check's
        read of the faults) no ticket is built or offered."""
        sys.path.insert(0, os.path.join(CORE, 'tools'))
        from ticket import Outbox

        fixes, outbox = KnownFixes(config), Outbox(config)
        results = fixes.results(answered=lambda fault: outbox.answered(f'still:{fault}'))
        lines = [line for _, line in results]
        overlays = [f'ignored: overlay/{rel} (safety floor)' for rel in HealthCheck.ignored_overlays(CORE, config.owner_folder)]
        runner = HealthCheck.runner_lines(config.home)
        backup = BackupLines.lines(config.home)
        updates, mark = UpdateLines.lines(config.home)
        lines += overlays + runner + fixes.lines() + CompactionWindow(config.home).lines() + backup + updates \
            + TestedLine.lines(config.home)
        present = {}
        if overlays:
            present['overlay'] = ('files in the owner\'s folder that the safety floor ignores', [])
        if any(line.startswith(HealthCheck.STOPPED) for line in runner):
            present['server-stopped'] = ('Squire\'s session server stopping before any session started', [])
        if any(line.startswith('backup: the nightly backup to ') for line in backup):
            present['backup'] = ('the nightly backup that could not run', [])
        for fault, line in results:
            if line.startswith('still:'):
                present[f'still:{fault}'] = (f'the known fix for {fault} that did not work', [fault])
        if mark:
            present[f'rollback:{mark["from"]}:{mark["to"]}'] = (
                f'release {mark["from"]} failing its check and the return to release {mark["to"]} not ending checked', [])
        codes = []
        for line in lines:
            code = next((c for prefix, c in HealthCheck.CODES if line.startswith(prefix)), None)
            if code and code not in codes:
                codes.append(code)
        if mark:
            codes.append('update-rollback-failed')
        return lines + outbox.offers(present, codes) if offers else lines

    @staticmethod
    def ignored_overlays(core, owner):
        overlay = os.path.join(owner, 'overlay')
        found = []
        for folder, _, files in os.walk(core):
            for name in files:
                rel = os.path.relpath(os.path.join(folder, name), core)
                if os.path.lexists(os.path.join(overlay, rel)):
                    found.append(rel)
        return sorted(found)

    @staticmethod
    def runner_lines(home):
        """What the runner left for the owner: its last check's problems, and
        the settings files it moved."""
        lines = []
        try:
            with open(os.path.join(home, 'runner.json'), encoding='utf-8') as f:
                problems = json.load(f).get('problems')
            lines += [p for p in problems if isinstance(p, str)]
        except (OSError, ValueError, AttributeError, TypeError):
            pass
        moved = os.path.join(home, 'moved-settings')
        for folder, _, files in sorted(os.walk(moved)):
            for name in sorted(files):
                lines.append(f'moved: the Claude Code settings file .claude/{name} was in the owner\'s folder, where it '
                             f'could switch the safety floor off; it is kept at {os.path.join(folder, name)}')
        return lines


if __name__ == '__main__':
    try:
        code = HealthCheck.main(sys.argv[1:])
    except Exception as e:
        sys.stderr.write(f'health check failed ({type(e).__name__}).\n')
        code = 2
    sys.exit(code)
