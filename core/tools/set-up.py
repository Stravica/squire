"""Squire's set-up, from the naming step on. Started by the app's own
executable once Apple's command line tools answer, never by the session:

    /usr/bin/python3 -B set-up.py <the app's core folder>

The executable has made the Mac check, taken the one yes, installed Claude
Code, signed Squire in and confirmed Apple's tools, and holds set-up's lock
for as long as this runs. These steps follow, in order, each recorded in
set-up.json in the Squire home only once its end state is seen: naming,
ownerFolder, layDown, backup, health, phone and firstConversation. A step
recorded done whose end state no longer holds runs again; phone and
firstConversation are never repeated once done. Every window is the Mac's own
osascript, every command runs from the system folders in an environment built
from nothing, and a step that cannot finish pauses set-up on "Squire: set-up
paused", naming what went wrong and the way on. Exits 0 when set-up is done.
"""

import hashlib
import importlib.util
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
sys.path.insert(0, os.path.join(CORE, 'lib'))

from squire import Config, Paths, Persona, Records, System, Version  # noqa: E402

STEPS = ('yes', 'claudeCode', 'signIn', 'appleTools', 'naming', 'ownerFolder', 'layDown', 'backup', 'health', 'phone',
         'firstConversation')
TITLES = {
    'name': 'Squire: name your Squire',
    'personality': "Squire: your Squire's personality",
    'phone': 'Squire: your phone',
    'paused': 'Squire: set-up paused',
    'ready': 'Squire: ready',
    'progress': 'Squire: setting up',
}
AGENTS = ('com.stravica.squire.runner', 'com.stravica.squire.wake-ups', 'com.stravica.squire.backup',
          'com.stravica.squire.pages', 'com.stravica.squire.voice-notes')


class Paused(Exception):
    """A step that could not finish: what the owner reads on the paused window."""


class Windows:
    """Set-up's windows, drawn by the Mac's own osascript, each answered from
    osascript's own result. A window that cannot be answered gives None.

    The progress window ("Squire: setting up") is left on screen while the
    work goes on, with one Hide button, as Squire Update's is: the next one is
    opened before the last is closed, and the paused or closing window takes
    its place, opened first, so no moment passes with no window. Hide only
    hides it; it never answers anything. Every window comes to the front when
    it opens (activate first in its script).

    The words of a progress window, as it opens, or of a window taking its
    place, once drawn, are kept in the now file (set-up-now.txt in the Squire
    home), with the address set-up opened on a second line where there is
    one: the app's own half reads it to hand its last window over a second
    later, and Squire opened again during set-up reads it to name the step."""

    WITHIN = 3600
    # A window is counted drawn a second after its osascript starts: the one
    # it replaces stays up that long, so both are on screen for a moment,
    # while the work goes on.
    DRAWN = 1.0
    # A window that asks the owner something opens only once the window under
    # it has been up for the measured bound on a window coming to the front
    # after its osascript starts (2.17 seconds), with START allowed for that
    # osascript to start once it is asked for (a convention, not measured), so
    # the asking window is the last to come forward and stays in front until
    # it is answered; the window under it stays up, so a window is on screen
    # when the owner answers.
    FORWARD = 2.17
    START = 0.5
    CLOSE_WITHIN = 2

    def __init__(self, log, now=None):
        self.log = log
        self.now = now
        self.up = None
        self.up_at = None
        self.pending = []

    @staticmethod
    def script(buttons, default, answer):
        listed = '{' + ', '.join(json.dumps(b) for b in buttons) + '}'
        return ['on run argv',
                'activate',
                'display dialog (item 2 of argv) with title (item 1 of argv)'
                + (' default answer ""' if answer else '')
                + f' buttons {listed} default button {json.dumps(default or buttons[-1])}',
                'end run']

    def args(self, title, text, buttons, default, answer):
        args = [System.command('/usr/bin/osascript')]
        for line in self.script(buttons, default, answer):
            args += ['-e', line]
        return args + [title, text]

    def show(self, title, text, buttons=('OK',), default=None, answer=False, takes_place=False):
        """The window, waited for; with takes_place, the progress window on
        screen closes once this one is drawn; otherwise it asks the owner
        something and opens over the progress window once that one has come
        forward."""
        if not takes_place:
            self.forward_last()
        try:
            shown = subprocess.Popen(self.args(title, text, buttons, default, answer), cwd='/', env=System.env(),
                                     stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except OSError as e:
            self.log(f'window "{title}" could not be shown ({type(e).__name__})')
            return None
        if takes_place:
            time.sleep(self.DRAWN)
            self.settle()
            self.keep_now(text)
            self.close_progress()
        try:
            out, _ = shown.communicate(timeout=self.WITHIN)
        except subprocess.TimeoutExpired:
            shown.kill()
            shown.communicate()
            self.log(f'window "{title}" could not be shown (TimeoutExpired)')
            return None
        if shown.returncode != 0:
            self.log(f'window "{title}": osascript exited {shown.returncode}')
            return None
        out = out.decode('utf-8', 'replace')
        return out[:-1] if out.endswith('\n') else out

    def progress(self, text, address=None):
        """The progress window naming what set-up does now, left up while the
        work goes on, its words kept at once. The work goes on at once too;
        once the window is counted drawn, the one up before it closes."""
        try:
            shown = subprocess.Popen(self.args(TITLES['progress'], text, ('Hide',), 'Hide', False), cwd='/',
                                     env=System.env(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL)
        except OSError as e:
            self.log(f'window "{TITLES["progress"]}" could not be shown ({type(e).__name__})')
            return
        before, self.up, self.up_at = self.up, shown, time.monotonic()
        self.keep_now(text, address)
        once = threading.Lock()

        def drawn():
            # Run once only: by the timer, or by settle, whichever comes first.
            if not once.acquire(blocking=False):
                return
            if before is not None:
                self.close(before)

        later = threading.Timer(self.DRAWN, drawn)
        later.daemon = True
        self.pending.append((later, drawn))
        later.start()

    def forward_last(self):
        """Before a window that asks the owner something: the progress window
        left up counted come forward, asked for START and FORWARD ago, then
        every hand-over done (FORWARD is past DRAWN, so each has had its own
        time), so nothing comes forward after the asking window while it
        waits and no moment passes with no window."""
        if self.up is not None and self.up_at is not None and self.up.poll() is None:
            left = self.up_at + self.START + self.FORWARD - time.monotonic()
            if left > 0:
                time.sleep(left)
        self.settle()

    def settle(self):
        """Every hand-over still waiting for its window to be counted drawn
        is done now: the window before it closed."""
        while self.pending:
            later, drawn = self.pending.pop(0)
            later.cancel()
            later.join()
            drawn()

    def keep_now(self, text, address=None):
        """The words on screen now, and the address set-up opened where there
        is one, written whole to the now file; never a pause."""
        if not self.now:
            return
        lines = [' '.join(str(text).split())] + ([address] if address else [])
        try:
            fd, tmp = tempfile.mkstemp(prefix='.set-up-now-', dir=os.path.dirname(self.now))
        except OSError:
            return
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                f.write('\n'.join(lines) + '\n')
            os.replace(tmp, self.now)
        except OSError:
            try:
                os.unlink(tmp)
            except OSError:
                pass

    def close_progress(self):
        self.settle()
        before, self.up, self.up_at = self.up, None, None
        if before is not None:
            self.close(before)

    def close(self, shown):
        if shown.poll() is not None:
            return
        shown.terminate()
        try:
            shown.wait(self.CLOSE_WITHIN)
        except subprocess.TimeoutExpired:
            shown.kill()
            shown.wait()

    def button(self, title, text, buttons, default=None):
        out = self.show(title, text, buttons, default)
        match = re.match(r'^button returned:(.*)$', out or '', re.S)
        return match.group(1) if match and match.group(1) in buttons else None

    def typed(self, title, text):
        """The text the owner typed, untrimmed; None when it cannot be read."""
        out = self.show(title, text, ('OK',), answer=True)
        match = re.match(r'^button returned:[^,]*, text returned:(.*)$', out or '', re.S)
        return match.group(1) if match else None


class SetUpRecord:
    """set-up.json in the Squire home, written whole through the file beside
    it (set-up.json.new) and a rename, 0600."""

    def __init__(self, home):
        self.path = os.path.join(home, 'set-up.json')
        self.data = {}

    def load(self):
        with open(self.path, encoding='utf-8') as f:
            data = json.load(f)
        if not isinstance(data, dict) or not isinstance(data.get('done'), list) \
                or list(data['done']) != list(STEPS[:len(data['done'])]):
            raise ValueError('set-up.json is not a record set-up can read')
        self.data = data

    @property
    def done(self):
        return list(self.data.get('done') or [])

    def save(self, **changes):
        data = dict(self.data)
        for key, value in changes.items():
            if value is None:
                data.pop(key, None)
            else:
                data[key] = value
        new = self.path + '.new'
        try:
            fd = os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
                f.write('\n')
            os.chmod(new, 0o600)
            os.replace(new, self.path)
        except OSError as e:
            raise Paused(f'Squire could not write its own record of set-up ({e.strerror or type(e).__name__}). '
                         'Open Squire again.')
        self.data = data


class SetUp:
    """The steps from naming on, each with its end state."""

    LAY_DOWN_WITHIN = 300
    HEALTH_WITHIN = 120
    RUNNER_GRACE = 30
    SESSION_WITHIN = 120
    ADDRESS = 'https://claude.ai/code'
    DEFAULT_BACKUP = os.path.join('Library', 'Mobile Documents', 'com~apple~CloudDocs', 'Squire Backup')
    VOICE_NOTES = 'Voice notes'
    ASKED_AWAY = ('Desktop', 'Documents', 'Downloads', os.path.join('Library', 'Mobile Documents'))
    SET_UP_FAULTS = ('runner:', 'floor:', 'sign-in:', 'no session:', 'fixed:', 'still:', 'could not try:')

    def __init__(self, app_core):
        self.app_core = os.path.realpath(app_core)
        self.home = Config.default_home()
        self.user_home = os.path.expanduser('~')
        self.owner = os.path.join(self.user_home, 'Squire')
        self.release = os.path.join(self.home, 'release', 'core')
        self.record = SetUpRecord(self.home)
        self.windows = Windows(self.log, os.path.join(self.home, 'set-up-now.txt'))
        self.python = System.command('/usr/bin/python3')
        self.ready_lines = []

    def log(self, line):
        try:
            os.makedirs(os.path.join(self.home, 'logs'), mode=0o700, exist_ok=True)
            with open(os.path.join(self.home, 'logs', 'set-up.log'), 'a', encoding='utf-8') as f:
                f.write(f'{time.strftime("%Y-%m-%dT%H:%M:%S")} set-up: {line}\n')
        except OSError:
            pass

    @staticmethod
    def main(argv):
        if len(argv) != 1 or not os.path.isdir(argv[0]):
            sys.stderr.write('give the app\'s core folder: set-up.py <core>\n')
            return 2
        setup = SetUp(argv[0])
        try:
            return setup.main_steps()
        finally:
            # A progress window never outlives set-up.
            setup.windows.close_progress()

    def main_steps(self):
        try:
            self.record.load()
        except (OSError, ValueError):
            self.pause('Squire could not read its own record of set-up. Open Squire again to start set-up afresh.')
            return 1
        try:
            self.run()
        except Paused as e:
            self.pause(str(e))
            return 1
        if self.older():
            self.pause(f'This copy of Squire is release {self.app_version()}, and the Squire already installed on this '
                       f'Mac is newer (release {self.installed_version()}), so set-up did not lay its parts down. The '
                       'installed Squire keeps running; the rest of set-up ran as usual.')
            return 1
        self.ready()
        return 0

    def run(self):
        for index, step in enumerate(STEPS):
            if index < STEPS.index('naming'):
                continue
            done = step in self.record.done
            if done and step in ('phone', 'firstConversation'):
                continue
            if done and step != 'health' and self.holds(step) and not (step == 'layDown' and self.update_app_missing()):
                continue
            self.windows.progress(self.step_words(step))
            try:
                getattr(self, 'step_' + step[0].lower() + re.sub(r'([A-Z])', lambda m: '_' + m.group(1).lower(), step[1:]))()
                if not self.holds(step):
                    raise Paused(f'Squire could not confirm the {self.plain(step)} step finished. Open Squire again.')
            except Paused:
                if done:
                    self.record.save(done=list(STEPS[:index]))
                raise
            if not done:
                self.record.save(done=list(STEPS[:index + 1]))
            self.log(f'{step} done')

    # What the progress window says for each of these steps: every step that
    # can run longer than about 10 seconds says how long it usually takes.
    DOING = {
        'naming': 'naming your Squire. Give it a name and a personality in the windows in front.',
        'ownerFolder': 'making your Squire folder, ~/Squire, and Squire\'s settings.',
        'layDown': 'installing Squire\'s own parts and its five background jobs. This usually takes under a minute.',
        'backup': 'setting up the nightly backup of ~/Squire. This usually takes under a minute.',
        'health': 'checking that everything set-up laid down works. This usually takes under a minute.',
        'phone': 'your phone.',
        'firstConversation': 'starting your Squire\'s session. Squire waits for its session server to start working; '
                             'this usually takes under a minute.',
    }

    @classmethod
    def step_words(cls, step, doing=None):
        """Step N of M, counted over every step of set-up, both halves, and
        what it does now."""
        return f'{cls.step_of(step)}: {doing or cls.DOING[step]}'

    @staticmethod
    def step_of(step):
        return f'Step {STEPS.index(step) + 1} of {len(STEPS)}'

    @staticmethod
    def plain(step):
        return {'naming': 'naming', 'ownerFolder': 'Squire folder', 'layDown': 'Squire install', 'backup': 'backup',
                'health': 'health check', 'phone': 'phone', 'firstConversation': 'first conversation'}[step]

    # ----------------------------------------------------------- end states

    def holds(self, step):
        if step == 'naming':
            pending = all(Persona.problem(k, self.record.data.get(k)) is None for k in Persona.LIMITS)
            kept = Persona.of(self.owner) or {}
            return pending or all(k in kept for k in Persona.LIMITS)
        if step == 'ownerFolder':
            return self.owner_folder_holds()
        if step == 'layDown':
            return self.lay_down_holds()
        if step == 'backup':
            return self.backup_holds()
        return True

    def owner_folder_holds(self):
        if not os.path.isdir(self.owner):
            return False
        config = self.read_json(os.path.join(self.home, 'squire.json'))
        if not isinstance(config, dict) or not isinstance(config.get('ownerFolder'), str) \
                or os.path.realpath(config['ownerFolder']) != os.path.realpath(self.owner):
            return False
        kept = Persona.of(self.owner) or {}
        if not all(k in kept for k in Persona.LIMITS):
            return False
        plan = self.declared()
        if plan is None:
            return True
        owner = self.read_json(os.path.join(self.owner, 'squire.json'))
        return isinstance(owner, dict) and owner.get('claudePlan') == plan

    def declared(self):
        """The plan the owner declared at the one yes, in the words chosen
        (the app records it in set-up.json as declared); None when there is
        none."""
        plan = self.record.data.get('declared')
        return plan if isinstance(plan, str) and plan else None

    def app_version(self):
        """The app's version: its core's release.json."""
        data = self.read_json(os.path.join(self.app_core, 'release.json'))
        version = data.get('version') if isinstance(data, dict) else None
        return version if Version.of(version) else None

    def installed_version(self):
        """The installed version: current-release.json first, then the
        installed core's release.json."""
        for path, key in ((os.path.join(self.home, 'current-release.json'), 'current'),
                          (os.path.join(self.home, 'core', 'release.json'), 'version')):
            data = self.read_json(path)
            version = data.get(key) if isinstance(data, dict) else None
            if Version.of(version):
                return version
        return None

    def older(self):
        """True when the app is older than the installed release: its core is
        never laid down over it."""
        app, installed = self.app_version(), self.installed_version()
        return bool(app and installed and Version.of(app) < Version.of(installed))

    def lay_down_holds(self):
        if not self.older():
            if not os.path.isdir(self.release):
                return False
            if os.path.isdir(self.app_core) and Release.unkeyed(self.app_core) != Release.unkeyed(self.release):
                return False
        recorded = self.read_json(os.path.join(self.home, 'core-digests.json'))
        if not isinstance(recorded, dict) or not recorded:
            return False
        for rel, digest in recorded.items():
            if Release.digest(os.path.join(self.home, 'core', rel)) != digest:
                return False
        return all(self.agent(label) is not None for label in AGENTS)

    def update_app_missing(self):
        """True when a lay-down could not put Squire Update in the Applications
        folder of the owner's home (update-app.json in the Squire home says
        so), or it is not there, and the app is not older than the installed
        release: set-up run again lays down again, which puts it there. It
        never decides whether the layDown step holds."""
        if self.older():
            return False
        return os.path.lexists(os.path.join(self.home, 'update-app.json')) \
            or not os.path.isdir(os.path.join(self.user_home, 'Applications', 'Squire Update.app'))

    def backup_holds(self):
        if self.agent('com.stravica.squire.backup') is None:
            return False
        if not System.own_home():
            return True
        try:
            return subprocess.run([System.command('/bin/launchctl'), 'print',
                                   f'gui/{os.getuid()}/com.stravica.squire.backup'], cwd='/', env=System.env(),
                                  stdin=subprocess.DEVNULL, capture_output=True, timeout=30).returncode == 0
        except (OSError, subprocess.SubprocessError):
            return False

    def agent(self, label):
        try:
            with open(os.path.join(self.user_home, 'Library', 'LaunchAgents', label + '.plist'), 'rb') as f:
                return plistlib.load(f)
        except Exception:
            return None

    @staticmethod
    def read_json(path):
        try:
            with open(path, encoding='utf-8') as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    # ---------------------------------------------------------------- steps

    def step_naming(self):
        values = {}
        for key, title, ask in (('squireName', TITLES['name'],
                                 'What would you like to call your Squire? A name of up to 40 characters.'),
                                ('personality', TITLES['personality'],
                                 'Describe the personality you would like your Squire to have, in up to 400 characters.')):
            text = ask
            while True:
                answer = self.windows.typed(title, f'{self.step_of("naming")}: {text}')
                if answer is None:
                    raise Paused('Set-up stopped at naming your Squire: the window closed without an answer. '
                                 'Open Squire again to carry on from there.')
                value = answer.strip()
                why = Persona.problem(key, value)
                if why is None:
                    values[key] = value
                    break
                self.log(f'{key} asked again: {why}')
                text = f'Squire cannot keep that: {why}. {ask}'
        self.record.save(**values)

    def owner_problem(self):
        """Why ~/Squire cannot be used as it is; None when it can."""
        shown = '~/Squire'
        if os.path.lexists(self.owner):
            if not os.path.isdir(self.owner):
                return f'{shown} is already a file, not a folder. Move or rename it, then open Squire again.'
            real = os.path.realpath(self.owner)
            for away in self.ASKED_AWAY:
                place = os.path.realpath(os.path.join(self.user_home, away))
                if Paths.within(real, place):
                    return (f'{shown} leads into {away.split(os.sep)[-1]}, where the Mac asks before an app may read it. '
                            f'Make {shown} a folder of its own, then open Squire again.')
            if not os.access(self.owner, os.W_OK | os.X_OK):
                return f'Squire cannot write in {shown}. Let your account write there, then open Squire again.'
            config = os.path.join(self.owner, 'squire.json')
            if os.path.lexists(config) and not isinstance(self.read_json(config), dict):
                return (f'{shown}/squire.json does not parse as Squire\'s settings. Fix or move that file, then open '
                        'Squire again.')
        return None

    def step_owner_folder(self):
        problem = self.owner_problem()
        if problem:
            raise Paused(problem)
        names = {k: self.record.data[k] for k in Persona.LIMITS if Persona.problem(k, self.record.data.get(k)) is None}
        # The plan the owner declared, kept beside the name as claudePlan in the words chosen; Squire never changes it.
        if self.declared() is not None:
            names['claudePlan'] = self.declared()
        try:
            os.makedirs(self.owner, mode=0o700, exist_ok=True)
            # The folder the owner puts recordings in; the voice-notes job watches it.
            os.makedirs(os.path.join(self.owner, self.VOICE_NOTES), mode=0o700, exist_ok=True)
            owner_file = os.path.join(self.owner, 'squire.json')
            owner = self.read_json(owner_file) if os.path.lexists(owner_file) else {}
            if not isinstance(owner, dict):
                raise Paused(self.owner_problem() or 'Squire could not read ~/Squire/squire.json. Open Squire again.')
            if any(owner.get(k) != v for k, v in names.items()):
                owner.update(names)
                self.write_json(owner_file, owner)
            config_file = os.path.join(self.home, 'squire.json')
            config = self.read_json(config_file) if os.path.lexists(config_file) else {}
            config = config if isinstance(config, dict) else {}
            config['ownerFolder'] = self.owner
            config.setdefault('backupFolder', os.path.join(self.user_home, self.DEFAULT_BACKUP))
            # The owner's login Keychain, named for Squire's own items; nothing
            # is stored in it until a feature needs a key and the owner gives it.
            config.setdefault('keychain', os.path.join(self.user_home, 'Library', 'Keychains', 'login.keychain-db'))
            self.write_json(config_file, config)
        except OSError as e:
            raise Paused(f'Squire could not write its folder ~/Squire or its settings ({e.strerror or type(e).__name__}). '
                         'Open Squire again.')
        if self.owner_folder_holds():
            self.record.save(squireName=None, personality=None)

    @staticmethod
    def write_json(path, data):
        fd, tmp = tempfile.mkstemp(prefix='.squire-', dir=os.path.dirname(path))
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
                f.write('\n')
            os.chmod(tmp, 0o600)
            os.replace(tmp, path)
        except OSError:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise

    def step_lay_down(self):
        if not os.path.isdir(self.app_core):
            raise Paused('Squire\'s download is damaged. Fetch Squire again, then open it.')
        if self.older():
            return
        app, installed = self.app_version(), self.installed_version()
        # The installed release key stays: a key changes only through a release the installed key signed.
        key = None
        installed_key = os.path.join(self.home, 'core', 'release-key.pub')
        if app and installed and os.path.isfile(installed_key):
            with open(installed_key, 'rb') as f:
                key = f.read()
        try:
            Release.keep(self.app_core, self.release, key)
        except (OSError, ValueError) as e:
            self.log(f'release copy failed: {e}')
            raise Paused('Squire could not copy itself into its own folder. Open Squire again.')
        self.record.save(release=self.release)
        self.lay_down()
        if app:
            current = self.read_json(os.path.join(self.home, 'current-release.json'))
            previous = installed if installed != app else (current or {}).get('previous') if isinstance(current, dict) \
                else None
            Records.write(os.path.join(self.home, 'current-release.json'),
                          {'current': app, 'previous': previous, 'verified': False})
        self.speech_helper()

    def speech_helper(self):
        """Squire's speech helper built from the core just laid down, into the
        Squire home's state, so the first voice note needs no build. Never a
        pause: a Mac that cannot build it (below macOS 26, or without the
        command line tools) is told so when a recording is first turned into
        text, and nothing is sent anywhere."""
        from speech import SpeechHelper

        try:
            # A Mac that can build it gets the window naming the build first.
            if not SpeechHelper.ready(self.home) and SpeechHelper.why_not()[2] is None:
                self.windows.progress(self.step_words('layDown', 'building Squire\'s speech helper, which turns your '
                                                                 'voice notes into text on this Mac. This usually takes '
                                                                 'a minute or two.'))
            built, why = SpeechHelper.find(self.home)
        except OSError as e:
            built, why = None, e.strerror or type(e).__name__
        if not built:
            self.log(f'speech helper not built: {why}')

    def lay_down(self):
        script = os.path.join(self.release, 'tools', 'lay-down.py')
        try:
            r = subprocess.run([self.python, '-B', script, self.release], cwd='/', env=System.env(self.home),
                               stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=self.LAY_DOWN_WITHIN)
        except (OSError, subprocess.SubprocessError) as e:
            self.log(f'lay-down did not finish ({type(e).__name__})')
            raise Paused('Squire could not install its own parts: it did not finish in time. Open Squire again.')
        if r.returncode != 0:
            self.log(f'lay-down exited {r.returncode}: {r.stderr.strip()}')
            raise Paused('Squire could not install its own parts. Open Squire again.')

    def step_backup(self):
        if not self.backup_holds():
            self.lay_down()

    def step_health(self):
        stopped = self.server_stopped()
        end = time.monotonic() + self.RUNNER_GRACE
        while not stopped and not self.runner_running() and time.monotonic() < end:
            time.sleep(0.2)
            stopped = self.server_stopped()
        lines = self.health()
        faults = [line for line in lines if line.startswith('floor:')
                  or (line.startswith('sign-in:') and 'has ended' in line)
                  or (line.startswith('runner:') and not stopped)]
        if faults:
            raise Paused('Squire\'s health check found what set-up laid down is not right:\n' + '\n'.join(faults)
                         + '\nOpen Squire again to repair it.')
        self.ready_lines = [line for line in lines if not line.startswith(self.SET_UP_FAULTS)]

    def health(self):
        script = os.path.join(self.home, 'core', 'tools', 'health.py')
        try:
            r = subprocess.run([self.python, '-B', script], cwd='/', env=System.env(self.home),
                               stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=self.HEALTH_WITHIN)
        except (OSError, subprocess.SubprocessError) as e:
            raise Paused(f'Squire\'s health check did not finish ({type(e).__name__}). Open Squire again.')
        if r.returncode not in (0, 1):
            self.log(f'health check exited {r.returncode}: {r.stderr.strip()}')
            raise Paused('Squire\'s health check could not run. Open Squire again.')
        return [line for line in r.stdout.splitlines() if line.strip()]

    def runner_running(self):
        import fcntl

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

    def server_stopped(self):
        """The runner's reasons for no session, once the runner has stopped."""
        if self.runner_running():
            return []
        problems = (self.read_json(os.path.join(self.home, 'runner.json')) or {})
        problems = problems.get('problems') if isinstance(problems, dict) else None
        return [p for p in problems or [] if isinstance(p, str) and p.startswith('no session:')]

    def step_phone(self):
        self.windows.button(TITLES['phone'],
                            f'{self.step_of("phone")}: talk to your Squire from your phone too: install the Claude app from the App Store, and sign '
                            'in with the same Claude account you used for Squire. Your Squire then shows in the app. '
                            'You can do this later.', ('Later', 'Done'), 'Done')

    def step_first_conversation(self):
        """Once Squire's session server is live by the runner's evidence
        (within 2 minutes), the address where the owner's first message
        starts the session is opened, the server's own environment address
        where it names one, and a window says what to do there; then set-up
        waits up to 30 minutes for the session's record. A server never live
        pauses set-up naming its own last line; no first message pauses it
        naming the address."""
        sys.path.insert(0, os.path.join(CORE, 'tools'))
        from runner import Evidence

        evidence = Evidence(self.home)
        identity = self.identity()
        end = time.monotonic() + self.SESSION_WITHIN
        while True:
            live = evidence.live()
            if live is not None:
                break
            stopped = self.server_stopped()
            if stopped:
                raise Paused('Squire\'s session did not start, so the first conversation could not begin:\n'
                             + '\n'.join(stopped) + '\nOpen Squire again once this is put right.')
            if time.monotonic() >= end:
                last = evidence.last_line() or 'it printed nothing'
                raise Paused('Squire\'s session server did not start working within 2 minutes, so the first conversation '
                             f'could not begin. Its own last line was:\n{last}\nOpen Squire again once this is put right.')
            time.sleep(0.5)
        environment = evidence.environment(live)
        self.address = f'{self.ADDRESS}?environment={environment}' if environment else self.ADDRESS
        session = identity is not None and identity.check(None)[0] == 'ok'
        within = self.first_message_within()
        if not session:
            self.windows.progress(self.waiting_text(within), self.address)
        self.open_address()
        if session:
            return
        end = time.monotonic() + within
        while identity is None or identity.check(None)[0] != 'ok':
            stopped = self.server_stopped()
            if stopped:
                raise Paused('Squire\'s session stopped before your first message reached it:\n' + '\n'.join(stopped)
                             + '\nOpen Squire again once this is put right.')
            if time.monotonic() >= end:
                raise Paused(f'Squire waited {self.wait_words(within)} for your first message, and none came. Open '
                             f'{self.address} in your browser and send your Squire a first message there (Claude may ask '
                             'you to sign in again to check this Mac), then open Squire again.')
            time.sleep(0.5)

    FIRST_MESSAGE_WITHIN = 1800

    def first_message_within(self):
        """Set-up's wait for the owner's first message: 30 minutes, or less
        where the test setting SQUIRE_FIRST_MESSAGE_WAIT_SECONDS asks for
        fewer seconds."""
        asked = os.environ.get('SQUIRE_FIRST_MESSAGE_WAIT_SECONDS', '')
        if re.fullmatch(r'[0-9]{1,5}', asked) and 0 < int(asked) < self.FIRST_MESSAGE_WITHIN:
            return int(asked)
        return self.FIRST_MESSAGE_WITHIN

    @staticmethod
    def wait_words(seconds):
        if seconds >= 60:
            minutes = seconds // 60
            return f'{minutes} minute' + ('' if minutes == 1 else 's')
        return f'{seconds} second' + ('' if seconds == 1 else 's')

    def waiting_text(self, within):
        step = STEPS.index('firstConversation') + 1
        return (f'Step {step} of {len(STEPS)}: your first conversation. Squire has opened {self.address} in your '
                'browser. Send your Squire a first message there to start your session; Claude may ask you to sign in '
                f'again to check this Mac. Set-up waits up to {self.wait_words(within)} for your first message.')

    def open_address(self):
        try:
            r = subprocess.run([System.command('/usr/bin/open'), self.address], cwd='/', env=System.env(),
                               stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
            opened = r.returncode == 0
        except (OSError, subprocess.SubprocessError):
            opened = False
        if not opened:
            raise Paused(f'Squire could not open your browser at {self.address}. Open that address in your browser, '
                         'then open Squire again.')

    def identity(self):
        """The router's identity check, from the installed core."""
        path = os.path.join(self.home, 'core', 'tools', 'wake-up.py')
        try:
            spec = importlib.util.spec_from_file_location('squire_wake_up', path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            return module.Identity(self.home)
        except Exception as e:
            self.log(f'the identity check could not be loaded ({type(e).__name__})')
            return None

    # ------------------------------------------------------------- windows

    def pause(self, text):
        self.log(f'paused: {text}')
        self.windows.show(TITLES['paused'], text, ('OK',), takes_place=True)
        self.windows.close_progress()

    def ready(self):
        name = (Persona.of(self.owner) or {}).get('squireName', 'Your Squire')
        address = getattr(self, 'address', None)
        where = f'at {address} in your browser' if address and address != self.ADDRESS else 'in the Claude app on your Mac'
        text = (f'{name} is ready. Talk to {name} {where}, or in the Claude app on your phone. '
                f'{name} keeps running on this Mac.')
        if self.ready_lines:
            text += '\n\nThe health check also says:\n' + '\n'.join(self.ready_lines)
        self.log('ready')
        # The last window waits for the owner's OK as an asking window does:
        # it opens once the progress window under it has come forward, which
        # stays up under it until the owner answers.
        self.windows.show(TITLES['ready'], text, ('OK',))
        self.windows.close_progress()


class Release:
    """The Squire home's release folder: a copy of the app's core, checked
    file by file by digest, which every later lay-down reads."""

    SKIP = ('__pycache__',)

    @staticmethod
    def digest(path):
        try:
            with open(path, 'rb') as f:
                return hashlib.sha256(f.read()).hexdigest()
        except OSError:
            return None

    @classmethod
    def digests(cls, root):
        found = {}
        for folder, dirs, files in os.walk(root):
            dirs[:] = sorted(d for d in dirs if d not in cls.SKIP)
            for name in sorted(files):
                if name.endswith('.pyc'):
                    continue
                path = os.path.join(folder, name)
                found[os.path.relpath(path, root)] = cls.digest(path)
        return found

    @classmethod
    def unkeyed(cls, root):
        """The digests, the release key left out: an installed key stays."""
        found = cls.digests(root)
        found.pop('release-key.pub', None)
        return found

    @classmethod
    def keep(cls, source, release, key=None):
        """The app's core copied into the release folder, with the installed
        release key in place of its own when key is given."""
        wanted = cls.digests(source)
        if key is not None and 'release-key.pub' in wanted:
            wanted['release-key.pub'] = hashlib.sha256(key).hexdigest()
        if os.path.isdir(release) and cls.digests(release) == wanted:
            return
        parent = os.path.dirname(release)
        os.makedirs(parent, mode=0o700, exist_ok=True)
        staging = tempfile.mkdtemp(prefix='.release-', dir=parent)
        try:
            incoming = os.path.join(staging, 'core')
            shutil.copytree(source, incoming, ignore=shutil.ignore_patterns(*cls.SKIP, '*.pyc'))
            if key is not None and os.path.isfile(os.path.join(incoming, 'release-key.pub')):
                with open(os.path.join(incoming, 'release-key.pub'), 'wb') as f:
                    f.write(key)
            if cls.digests(incoming) != wanted:
                raise ValueError('the copy does not match the app\'s core')
            if os.path.lexists(release):
                os.rename(release, os.path.join(staging, 'previous'))
            os.rename(incoming, release)
        finally:
            shutil.rmtree(staging, ignore_errors=True)


if __name__ == '__main__':
    try:
        code = SetUp.main(sys.argv[1:])
    except Exception as e:
        sys.stderr.write(f'set-up failed ({type(e).__name__}).\n')
        code = 1
    sys.exit(code)
