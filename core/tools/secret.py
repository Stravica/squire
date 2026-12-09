"""Squire's secret helper: the owner's passwords and keys live in the Mac's
Keychain, are fetched at the moment a tool needs them, and are never shown.

    secret.py run <name> --as <VAR> -- <command> [args...]
    secret.py set <name>        (the secret on stdin, one line)
    secret.py ask <name> <what it is for>

run fetches the secret <name> from the Keychain that squire.json names and
runs the command with the secret in the environment variable <VAR>, passing
the command's output on with every trace of the secret hidden, down to any
four of its characters in a row. When the
Keychain is not set up, locked, missing or lacks the secret, it stops,
says what to do and runs nothing. A secret is a generic password item with
service "squire" and the secret's name as its account.

ask is how a key reaches Squire when a feature needs one: a Squire window on
the owner's Mac, with a hidden field, says what the key is for; what the
owner types or pastes there goes straight into the Keychain and is never
shown, printed or put in the chat. Nothing is stored until the owner gives
a key there.

Squire finds its own items by name: each name it stores is kept in
runtime/secret-names.json in the Squire home (names only), and Squire never
lists the Keychain.
"""

import base64
import ctypes
import os
import re
import subprocess
import sys
from urllib.parse import quote_from_bytes

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
SECURITY = '/usr/bin/security'


class SecretHelper:
    SERVICE = 'squire'
    HIDDEN = b'[secret hidden]'
    PIECE = 4
    NO_SUCH_KEYCHAIN = -25294
    ITEM_NOT_FOUND = 44
    USAGE = ('use: secret.py run <name> --as <VAR> -- <command> [args...], secret.py set <name> with the secret on '
             'stdin, or secret.py ask <name> <what it is for>')
    # The names Squire keeps items under (never their values), so Squire finds
    # its own items by name; the two of website set-up are always among them.
    NAMES = 'secret-names.json'
    KNOWN = ('cloudflare-set-up', 'cloudflare-deploy')
    NAME = re.compile(r'[a-z0-9][a-z0-9-]{0,63}')
    # security reads a command a line at a time: a control character would
    # end or bend the line, and a line is kept well inside what it reads whole.
    UNSAYABLE = re.compile(r'[\x00-\x1f\x7f]')
    LINE = 4000
    WINDOW_WITHIN = 900
    # How to make a key Squire knows by name, shown in its window.
    HOW = {
        'cloudflare-set-up': (
            'To make it: sign in at dash.cloudflare.com, choose Manage account, then Account API Tokens, then Create '
            'Token, and make a custom token on your account with two permissions, Account API Tokens Write and '
            'Billing Read, and a short life (a day is plenty). Squire removes it from your account once set-up is '
            'done. Your account id, which set-up also needs, is the 32 letters and digits just after '
            'dash.cloudflare.com/ in your browser\'s address bar once you are signed in.'),
    }

    def __init__(self, config):
        from squire import SquireError

        if not config.keychain:
            raise SquireError(f'Squire\'s Keychain is not set up: {config.path} names no keychain. '
                              'Open Squire\'s installer once so it names your login Keychain, then try again')
        self.keychain = config.keychain
        self.home = getattr(config, 'home', None)

    @classmethod
    def main(cls, argv, stdin):
        sys.path.insert(0, os.path.join(CORE, 'lib'))
        from squire import Config, SquireError

        try:
            if argv[:1] == ['set']:
                if len(argv) != 2 or not argv[1]:
                    raise SquireError('set takes only the secret\'s name: the secret itself goes on stdin, '
                                      'never on the command line. Nothing was stored')
                return cls(Config()).set(argv[1], stdin)
            if argv[:1] == ['ask']:
                if len(argv) != 3 or not cls.NAME.fullmatch(argv[1]) or not argv[2].strip():
                    raise SquireError('ask takes the key\'s name and what it is for: secret.py ask <name> <what it is '
                                      'for>. The key itself is typed in Squire\'s window, never on the command line')
                return cls(Config()).ask(argv[1], argv[2])
            if argv[:1] == ['run'] and len(argv) >= 6 and argv[1] and argv[2] == '--as' \
                    and argv[3].isidentifier() and argv[4] == '--':
                return cls(Config()).run(argv[1], argv[3], argv[5:])
            raise SquireError(cls.USAGE)
        except SquireError as e:
            sys.stderr.write(f'secret helper: {e}.\n')
            return 1

    def run(self, name, variable, command):
        from squire import SquireError

        self.check('Nothing was run')
        secret = self.fetch(name)
        env = dict(os.environb)
        env[variable.encode()] = secret
        try:
            done = subprocess.run(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except OSError as e:
            raise SquireError(f'{command[0]} could not be run ({e.strerror or type(e).__name__})')
        sys.stdout.buffer.write(self.hide(done.stdout, secret))
        sys.stdout.flush()
        sys.stderr.buffer.write(self.hide(done.stderr, secret))
        sys.stderr.flush()
        return done.returncode if done.returncode >= 0 else 128 - done.returncode

    def set(self, name, stdin):
        from squire import SquireError

        line = stdin.readline()
        value = line[:-1] if line.endswith(b'\n') else line
        if not value:
            raise SquireError('no secret was given on stdin, and an empty line is not a secret. Nothing was stored')
        self.check('Nothing was stored')
        self.store(name, value)
        print(f'Stored the secret {name} in the Keychain.')
        return 0

    def store(self, name, value):
        """The secret into the Keychain without ever being a word of a
        command or in an environment, where a process list could show it:
        security reads the one command from its standard input (its
        interactive mode, with no prompt), the secret written as hexadecimal.
        security itself still makes the item, so it alone reads it back."""
        from squire import SquireError

        words = ['add-generic-password', '-U', '-s', self.SERVICE, '-a', name, '-X', value.hex(), self.keychain]
        if any(self.UNSAYABLE.search(word) for word in words):
            raise SquireError(f'the secret\'s name {name!r} or the Keychain\'s path holds a control character, which '
                              'security cannot be given. Nothing was stored')
        line = (' '.join(self.said(word) for word in words) + '\n').encode('utf-8')
        if len(line) > self.LINE:
            raise SquireError(f'the secret {name} is too long for the Keychain store Squire uses. Nothing was stored')
        done = subprocess.run([SECURITY, '-i', '-p', ''], input=line, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              timeout=10)
        if done.returncode != 0 or done.stderr.strip():
            raise SquireError(f'the Keychain {self.keychain} did not store the secret {name} '
                              f'(security exited {done.returncode}). Nothing was stored')
        self.remember(name)

    @staticmethod
    def said(word):
        """One word of the command security reads: as it is when it holds only
        plain characters, else in double quotes, with \\ and " escaped."""
        if re.fullmatch(r'[A-Za-z0-9_@%+=:,./-]+', word):
            return word
        return '"' + word.replace('\\', '\\\\').replace('"', '\\"') + '"'

    def ask(self, name, purpose):
        """The key taken in a Squire window with a hidden field and stored;
        its value is never printed. Exit 0 stored, 1 not given."""
        from squire import SquireError

        self.check('No window was shown and nothing was stored')
        value = self.window(name, purpose)
        if not value:
            print('No key was given in Squire\'s window, so nothing was stored. Ask again when you have it.')
            return 1
        self.store(name, value)
        print(f'Your key for {purpose} is in your Mac\'s Keychain as {name}; it was never shown here.')
        return 0

    @classmethod
    def window_args(cls, name, purpose):
        """osascript's words for the key window: the key is typed into the
        window's hidden field and comes back on osascript's output, never on
        any command line."""
        from squire import System

        how = f'{cls.HOW[name]}\n\n' if name in cls.HOW else ''
        text = (f'Squire needs {purpose}.\n\n{how}Type or paste it here. It goes straight into your Mac\'s Keychain as '
                f'"{name}": Claude never sees it and it never goes in the chat.')
        lines = ['on run argv', 'activate',
                 'set r to display dialog (item 2 of argv) with title (item 1 of argv) default answer "" '
                 'with hidden answer buttons {"Cancel", "Keep it"} default button "Keep it" cancel button "Cancel"',
                 'return text returned of r', 'end run']
        args = [System.command('/usr/bin/osascript')]
        for line in lines:
            args += ['-e', line]
        return args + ['Squire: a key', text]

    def window(self, name, purpose):
        """The key typed in the window, as bytes; None when the window was
        cancelled, could not be shown or came back empty."""
        from squire import System

        try:
            shown = subprocess.run(self.window_args(name, purpose), cwd='/', env=System.env(), stdin=subprocess.DEVNULL,
                                   capture_output=True, timeout=self.WINDOW_WITHIN)
        except (OSError, subprocess.SubprocessError):
            return None
        value = shown.stdout[:-1] if shown.stdout.endswith(b'\n') else shown.stdout
        return value if shown.returncode == 0 and value else None

    def remember(self, name):
        """The name kept among Squire's own items (never its value)."""
        if not self.home:
            return
        try:
            from squire import Runtime
            Runtime.update(self.home, self.NAMES, lambda old: None if name in self.listed(old) else
                           {'names': self.listed(old) + [name]})
        except Exception:  # noqa: BLE001 - the name list helps the record hide values; a miss never stops a store
            pass

    @staticmethod
    def listed(record):
        names = record.get('names') if isinstance(record, dict) else None
        return [n for n in names if isinstance(n, str)] if isinstance(names, list) else []

    @classmethod
    def names(cls, home):
        """Squire's own item names: those it kept, and the known ones."""
        from squire import Runtime

        kept = cls.listed(Runtime.read(home, cls.NAMES)) if home else []
        return list(dict.fromkeys(list(cls.KNOWN) + kept))

    def check(self, outcome):
        """Stops, with directions, unless the Keychain is there and unlocked.
        Asked of the Security framework, so a locked Keychain never prompts."""
        from squire import SquireError

        security = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/Security.framework/Security')
        foundation = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
        ref, status = ctypes.c_void_p(), ctypes.c_uint32()
        error = security.SecKeychainOpen(self.keychain.encode('utf-8'), ctypes.byref(ref))
        if not error:
            error = security.SecKeychainGetStatus(ref, ctypes.byref(status))
        if ref.value:
            foundation.CFRelease(ref)
        if error == self.NO_SUCH_KEYCHAIN:
            raise SquireError(f'the Keychain {self.keychain} that squire.json names is not there. '
                              f'Restore it, or set Squire up again with the owner\'s Keychain. {outcome}')
        if error:
            raise SquireError(f'the Keychain {self.keychain} cannot be opened (error {error}). {outcome}')
        if not status.value & 1:
            raise SquireError(f'the Keychain {self.keychain} is locked. Unlock it (log in to the Mac again, or unlock it '
                              f'in Keychain Access), then try again. {outcome}')

    def fetch(self, name):
        from squire import SquireError

        done = subprocess.run([SECURITY, 'find-generic-password', '-s', self.SERVICE, '-a', name, '-w', self.keychain],
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
        if done.returncode == self.ITEM_NOT_FOUND:
            raise SquireError(f'the Keychain has no secret called {name}. Squire takes it in its own window: '
                              f'secret.py ask {name} <what it is for>. Nothing was run')
        secret = done.stdout[:-1] if done.stdout.endswith(b'\n') else done.stdout
        if done.returncode != 0 or not secret:
            raise SquireError(f'the Keychain {self.keychain} could not give the secret {name} '
                              f'(security exited {done.returncode}). Nothing was run')
        return secret

    @classmethod
    def hide(cls, data, secret):
        """The output with the secret hidden as text, base64, lower and upper
        hex and percent-encoded, and with every run of PIECE or more of its
        characters in a row hidden, as a tool shows part of a key it uses.
        Every place a form or a piece starts is found in the output as given,
        so a hidden mark never meets a second pass."""
        forms = {secret, base64.b64encode(secret), secret.hex().encode(), secret.hex().upper().encode(),
                 quote_from_bytes(secret, safe="-_.!~*'()").encode()}
        forms.update(secret[i:i + cls.PIECE] for i in range(len(secret) - cls.PIECE + 1))
        found = re.compile(b'(?=(' + b'|'.join(re.escape(f) for f in sorted(forms, key=len, reverse=True)) + b'))')
        spans = []
        for match in found.finditer(data):
            if spans and match.start() <= spans[-1][1]:
                spans[-1][1] = max(spans[-1][1], match.end(1))
            else:
                spans.append([match.start(), match.end(1)])
        out, at = [], 0
        for start, stop in spans:
            out += [data[at:start], cls.HIDDEN]
            at = stop
        return b''.join(out + [data[at:]])


if __name__ == '__main__':
    try:
        code = SecretHelper.main(sys.argv[1:], sys.stdin.buffer)
    except Exception as e:
        sys.stderr.write(f'secret helper failed ({type(e).__name__}).\n')
        code = 1
    sys.exit(code)
