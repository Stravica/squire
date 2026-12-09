"""Squire's safety floor, run by Claude Code before every tool call.

Reads the hook event as JSON on stdin and answers Claude Code with one JSON
object on stdout, exit 0: allow; ask, with the reason, which is Claude
Code's own prompt (in the app, the browser and the phone alike), answered by
the owner with Allow or Deny; or deny, with the reason, for the few things
never the session's. A floor that cannot check a call asks rather than
blocks, so a fault never leaves Squire dead.

Reads, new files and programs run. Squire keeps five safe defaults and asks
the owner first for each, with one warning and one plain question: sending
the owner's things out (a connector tool that sends, a file upload or a
script in the page, the owner's details typed into a website, a support
ticket); spending money (usage credits, the upgrade page, a change to what
the owner's Cloudflare account pays); putting a site live; bringing a
password or key into the conversation (a Keychain read, a key handed to a
program); and the join: acting out in the world in a job that has read
words from elsewhere and the owner's private things. The owner switches any
of the five off with Squire's approvals command; switching one off is asked,
saying once what it protects, and a call that runs with its ask off is kept
in Squire's record. An edit or removal of a file or folder already there
runs too: in the owner's folder, a version of it is kept first, so the owner
can have it put back with Squire's versions command (a file outside the
owner's folder has no kept version). A change to Squire itself or Claude
Code's settings is asked, with a warning.

Two marks: a read of material from elsewhere (a download, a transcript,
kept research, a web page, a search, a connector's read, the browser) marks
the job as holding words from elsewhere; a read of the owner's private
folders marks it as holding the owner's private things. The approvals
ledger is the floor's log of what each job has read, never the session's to
write, and Squire's hooks and lay-down are never the session's to run: a yes
is the owner's own, in Claude Code's prompt, never words the session or a
wake-up could write.
"""

import fnmatch
import glob
import hashlib
import html
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
import unicodedata
from urllib.parse import unquote_plus, urlsplit

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
PYTHON = '/usr/bin/python3'


def answer(decision, reason=''):
    """Claude Code's answer: allow, ask or deny, with the reason the owner
    sees in the prompt."""
    said = {'hookEventName': 'PreToolUse', 'permissionDecision': decision}
    if reason:
        said['permissionDecisionReason'] = reason
    sys.stdout.write(json.dumps({'hookSpecificOutput': said}) + '\n')


try:
    sys.path.insert(0, os.path.join(CORE, 'lib'))
    from squire import Config, FirstConversation, Ledger, Paths, Record, Runtime, SquireError, Versions
except Exception:
    answer('ask', 'Squire\'s safety floor could not load its core library, so it could not check this; you decide.')
    sys.exit(0)


class Word(str):
    """One word of a shell command, its quotes taken off. It is literal when
    zsh would pass it on as written: no pattern, brace, variable, escape or
    other expansion, and a ~ only as the home folder at its start."""

    def __new__(cls, text, literal=True):
        word = super().__new__(cls, text)
        word.literal = literal
        return word


class ShellCommand:
    """A Bash command as zsh reads it, split into its simple commands, each
    a list of words. It is plain when it holds nothing but words joined by
    ;, &&, || or |: no redirection, no substitution, no subshell, no
    background job, one line, every quote closed. One redirection alone is
    read through: 2>/dev/null, written so, at the end of a command that is
    otherwise one plain read (a command of Floor.LISTED or Floor.TEXT) and
    nothing else. Throwing a read's error output away writes nothing, so the
    command is that read (discards is then True); anywhere else it is a
    redirection like any other. The floor keeps that reading only for the
    first conversation's opening look at its own files (Floor.opening_look);
    any other read with it is judged as written."""

    WORD_CHARS = set('/._-+,:@%=')
    ENDS = set(' \t\n\r;&|<>()')
    DISCARD = re.compile(r'(.*?\S)[ \t]+2>/dev/null[ \t]*', re.S)

    def __init__(self, text, discard=True):
        self.plain = True
        self.segments = [[]]
        self.discards = False
        found = self.DISCARD.fullmatch(text) if discard and isinstance(text, str) else None
        if found:
            read = ShellCommand(found.group(1), discard=False)
            if read.plain and len(read.segments) == 1 \
                    and os.path.basename(str(read.segments[0][0])) in Floor.LISTED | set(Floor.TEXT):
                self.segments = read.segments
                self.discards = True
                return
        chars, literal, started, pending = [], True, False, False

        def end():
            # A word a redirection takes (the file after > or <, the number
            # after >&, a here-document's end word) is marked redirect: it is
            # never where a command word stands (Floor.programs).
            nonlocal chars, literal, started, pending
            if started:
                word = Word(''.join(chars), literal)
                if pending:
                    word.redirect, pending = True, False
                self.segments[-1].append(word)
            chars, literal, started = [], True, False

        def join(redirecting=False):
            nonlocal pending
            end()
            pending = pending and redirecting
            self.segments.append([])

        def take(quoted):
            # Quoted characters are word characters; a quoted ~ at the start
            # is a file named ~, which the floor does not resolve.
            nonlocal literal, started
            if not started and quoted.startswith('~'):
                literal = False
            chars.extend(quoted)
            started = True

        i, n = 0, len(text)
        while i < n:
            c = text[i]
            if c in ' \t':
                end()
            elif c in '\n\r':
                self.plain = False
                join()
            elif c == "'":
                close = text.find("'", i + 1)
                if close < 0:
                    self.plain, close = False, n
                take(text[i + 1:close])
                i = close
            elif c == '"':
                j = i + 1
                while j < n and text[j] != '"':
                    if text[j] in '$`\\':
                        literal = False
                        if text[j] == '`' or text.startswith('$(', j):
                            self.plain = False
                        if text[j] == '\\':
                            j += 1
                    j += 1
                if j >= n:
                    self.plain = False
                take(text[i + 1:j])
                i = j
            elif c == '\\':
                literal = False
                take(text[i + 1:i + 2])
                i += 1
            elif c in ';&|':
                # >& <& and >| are a redirection's: the word after them is
                # still the redirection's.
                redirecting = i > 0 and text[i - 1] in '<>'
                if text[i:i + 2] in ('&&', '||'):
                    i += 1
                elif c == '&' or text[i + 1:i + 2] in (';', '&', '|'):
                    # A background job, a pipe of errors, a case's ends, &> or &|.
                    self.plain = False
                join(redirecting)
            elif c in '<>':
                # A redirection: its target stays a word of the command, marked
                # as the redirection's, as is a number or {name} joined before
                # it (2>, {fd}>). <(...) and >(...) are words of their own.
                self.plain = False
                number = started and re.fullmatch(r'[0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\}', ''.join(chars))
                end()
                if number:
                    self.segments[-1][-1].redirect = True
                if text[i + 1:i + 2] != '(':
                    pending = True
            elif c == '(' and not started and not self.segments[-1]:
                self.plain = False
                join()
            elif c == '(':
                # zsh's (a|b) alternation inside a word: one unresolved word.
                depth, j = 0, i
                while j < n:
                    depth += {'(': 1, ')': -1}.get(text[j], 0)
                    if depth == 0:
                        break
                    j += 1
                if j >= n:
                    self.plain, j = False, n - 1
                chars.extend(text[i:j + 1])
                literal, started = False, True
                i = j
            elif c == ')' or c == '`' or text.startswith('$(', i):
                # A command substitution's commands are simple commands of
                # their own.
                self.plain = False
                join()
                i += 1 if c == '$' else 0
            else:
                if c == '$':
                    literal = False
                elif c == '~':
                    literal = literal and not started and (i + 1 == n or text[i + 1] == '/' or text[i + 1] in self.ENDS)
                elif c == '=':
                    literal = literal and started
                elif not (c.isalnum() or c in self.WORD_CHARS):
                    literal = False
                chars.append(c)
                started = True
            i += 1
        end()
        self.segments = [s for s in self.segments if s]


class FixRequest:
    """The request for one of the health check's known fixes, as the health
    check prints it: /usr/bin/python3 <Squire home>/core/tools/health.py
    --request runner|floor|sign-in, its path quoted or not (the default
    Squire home holds a space). The runner and floor fixes are safe repairs
    of Squire itself and run without an ask; the sign-in is the owner's, so
    the floor asks for it, naming the fault and its fix. The request keeps
    the fix wanted in the Squire home, where the wake-ups scheduler finds it
    and makes the fix outside the session."""

    FREE = ('runner', 'floor')

    FIXES = {
        'runner': 'reload Squire\'s background jobs, the known fix for Squire\'s session runner not running',
        'floor': 'lay Squire\'s core down again from Squire\'s release folder, the known fix for a changed floor file',
        'sign-in': 'sign Squire in to Claude again before its sign-in ends (the sign-in page opens in the browser)',
    }
    ASKS = 'Squire asks before a known fix: {what}. On your yes, Squire makes it within a minute.'

    @classmethod
    def of(cls, floor, tool, data):
        """The fault a Bash call asks to fix, or None."""
        command = data.get('command') if tool == 'Bash' else None
        if not isinstance(command, str):
            return None
        shell = ShellCommand(command)
        if not shell.plain or len(shell.segments) != 1:
            return None
        argv = shell.segments[0]
        if len(argv) < 4 or argv[0] != PYTHON or argv[-2] != '--request' or argv[-1] not in cls.FIXES \
                or not all(getattr(word, 'literal', True) for word in argv):
            return None
        script = floor.path(' '.join(argv[1:-2]), strict=False)
        return argv[-1] if floor.is_core_tool(script, 'health.py') else None

    @classmethod
    def settle(cls, fault):
        """A safe repair runs; the sign-in is asked, naming its fix."""
        if fault in cls.FREE:
            return 'allow', ''
        return 'ask', cls.ASKS.format(what=cls.FIXES[fault])


class ShownRequest:
    """The session's request to send a support ticket (ticket.py --send
    <ticket id>), as the health check prints it: the send's ask, with the
    send's warning, whose reason shows exactly what a yes sends, the outbox
    file's bytes. The floor keeps what it showed (the outbox file's and its
    state record's digest) in the Squire home, where the session cannot
    write; on the owner's Allow the request runs and the ticket is sent only
    while it is still exactly those bytes. Spelt any other way, a ticket's
    send is the send's ask too (ShownRequest.named)."""

    TOOLS = {'--send': 'ticket.py'}
    VALUES = {'--send': re.compile(r'^t-[0-9a-f]{32}\Z')}
    SHOWN = 'tickets-shown.json'
    OTHERWISE = 'send a support ticket to Squire\'s support intake'

    @classmethod
    def of(cls, floor, tool, data):
        """(flag, value) for a Bash call that is one of these requests, or None."""
        command = data.get('command') if tool == 'Bash' else None
        if not isinstance(command, str):
            return None
        shell = ShellCommand(command)
        if not shell.plain or len(shell.segments) != 1:
            return None
        argv = shell.segments[0]
        if len(argv) < 4 or argv[0] != PYTHON or argv[-2] not in cls.TOOLS \
                or not all(getattr(word, 'literal', True) for word in argv):
            return None
        script = floor.path(' '.join(argv[1:-2]), strict=False)
        if not floor.is_core_tool(script, cls.TOOLS[argv[-2]]) or not cls.VALUES[argv[-2]].match(argv[-1]):
            return None
        return argv[-2], str(argv[-1])

    @staticmethod
    def read(path):
        try:
            with open(path, 'rb') as f:
                return f.read()
        except OSError:
            return None

    @classmethod
    def shown(cls, home, flag, value):
        """(item, what, the text the block shows), or (None, why, None)."""
        data = cls.read(os.path.join(home, 'outbox', f'{value}.json'))
        state = cls.read(os.path.join(home, 'outbox', f'{value}.state.json'))
        try:
            text = data.decode('ascii') if data is not None else None
            digest = json.loads(state.decode('utf-8')).get('digest') if state is not None else None
        except (UnicodeDecodeError, ValueError, AttributeError):
            text, digest = None, None
        if text is None or not isinstance(digest, str) or '\r' in text:
            return None, f'Squire has no support ticket {value} waiting to send, so there is nothing to send.', None
        return (f'ticket:{value}:{hashlib.sha256(data).hexdigest()}:{digest}',
                'send this support ticket to Squire\'s support intake, exactly as it follows', text.rstrip('\n'))

    @classmethod
    def settle(cls, floor, flag, value):
        """The send's ask showing the ticket's bytes, what it showed kept for
        the send to check; or, with no such ticket waiting, a deny saying
        there is nothing to send."""
        item, what, text = cls.shown(floor.config.home, flag, value)
        if item is None:
            return 'deny', what
        try:
            Runtime.update(floor.config.home, cls.SHOWN,
                           lambda old: {**old, 'tickets': {**(old.get('tickets') if isinstance(old.get('tickets'), dict)
                                                              else {}), value: item}})
        except OSError:
            pass
        return 'ask', f'{Floor.WARN["send"]}: {what}\n{text}'

    @classmethod
    def named(cls, floor, tool, data):
        """True for a Bash call that names Squire's ticket tool and its send
        in any other spelling."""
        command = data.get('command') if tool == 'Bash' else None
        return isinstance(command, str) and '--send' in command \
            and floor.names_tool(ShellCommand(command), cls.TOOLS['--send'])


class WebsiteCommand:
    """Squire's website command as the session runs it as one plain command:
    /usr/bin/python3 '<Squire home>/core/tools/website.py' set-up <account
    id> [--keep-paid], or deploy '<site folder>' <site name>. The set-up runs
    as a program does; run again to keep what the account pays for, it is
    money's ask, naming each paid item. A deploy is the go-live ask, naming
    the site and the address it goes live at from the set-up's record in the
    Squire home, or saying the floor cannot tell where before the set-up has
    read the account; its warning says when the folder is not the site's own
    (workspace/sites/<site name> in the owner's folder) or not as the owner
    last previewed it in this job. Its item is the site's content as it now
    stands, so a change after the yes needs a new yes, and the yes is kept
    with that content for the deploy to check. A site is previewed by
    Python's http.server bound to the loopback, from the site's own folder:
    once the floor lets that run, it keeps the folder's content, by digest,
    as previewed in this job. Spelt any other way, the website command runs
    as a program does, and a deploy is the go-live ask (Floor.judge_bash)."""

    SCRIPT = 'website.py'
    SITES = os.path.join('workspace', 'sites')
    PREVIEWS = 'site-previews.json'
    DEPLOY_YESES = 'site-deploys.json'
    NOT_KEPT = ('Squire\'s safety floor could not keep its record of this deploy, which the deploy checks the site\'s '
                'folder against before it puts anything live, so nothing ran. Try the deploy again: {what}')
    RECORD = 'cloudflare.json'
    KEEP = 200
    NAME = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?')
    ACCOUNT = re.compile(r'[0-9a-fA-F]{32}')
    MOST_ENTRIES = 20000
    NOT_OWN = (' Note: this folder is not the site\'s own folder (workspace/sites/{name} in the owner\'s folder), and '
               'Squire\'s website command deploys a site only from its own folder.')
    NOT_SEEN = (' Note: the owner has not previewed this folder as it now stands; to see it first, preview it on this '
                'Mac ({preview}).')
    LIVE = ('put the site {name} live at {address}, from its folder {folder}, replacing whatever is live there now')
    CANNOT_TELL = ('deploy the site {name} from its folder {folder}. Squire cannot tell where it would go live: '
                   'Squire\'s Cloudflare set-up has not read the account on this Mac')
    KEEP_PAID = '--keep-paid'
    PAID = 'cloudflare-paid.json'
    KEEP_WORDS = ('finish Squire\'s Cloudflare set-up on account {account} and keep what your account pays for: '
                  '{items}. That costs you money, and Squire changes no billing: it stays as you keep it. The set-up '
                  'makes and keeps a deploy-only token, and removes the owner\'s set-up token; a yes covers only what '
                  'is named here')
    KEEP_NOTHING = ('finish Squire\'s Cloudflare set-up on account {account}, keeping what the account pays for, '
                    'though Squire has named nothing it pays for on this Mac: the set-up keeps nothing it has not '
                    'named here, and names anything it finds that costs money; Squire changes no billing')

    @classmethod
    def keep_paid(cls, floor, account):
        """The ask for the set-up run again to keep what costs money: the
        words naming each paid item the set-up last named on this account,
        from its record in the Squire home (the set-up keeps nothing it has
        not named)."""
        record = Runtime.read(floor.config.home, cls.PAID)
        items = record.get('items') if record.get('accountId') == account.lower() else None
        items = [i for i in items if isinstance(i, dict) and isinstance(i.get('name'), str)
                 and isinstance(i.get('price'), str)] if isinstance(items, list) else []
        if items:
            what = cls.KEEP_WORDS.format(account=account, items='; '.join(f'{i["name"]} ({i["price"]})' for i in items))
        else:
            what = cls.KEEP_NOTHING.format(account=account)
        return what

    @staticmethod
    def quoted(path):
        return "'" + path.replace("'", "'\"'\"'") + "'"

    @classmethod
    def of(cls, floor, tool, data):
        """None when the call is not the website command as one plain command
        with one of its verbs; else ('set-up', account), ('keep-paid',
        account) or ('deploy', folder, name)."""
        argv = Floor.one_command(tool, data)
        if argv is None or not floor.is_core_tool(floor.path(argv[1], strict=False), cls.SCRIPT):
            return None
        words = [str(word) for word in argv[2:]]
        if len(words) == 2 and words[0] == 'set-up' and cls.ACCOUNT.fullmatch(words[1]):
            return ('set-up', words[1])
        if len(words) == 3 and words[0] == 'set-up' and cls.ACCOUNT.fullmatch(words[1]) and words[2] == cls.KEEP_PAID:
            return ('keep-paid', words[1])
        if len(words) == 3 and words[0] == 'deploy' and not words[1].startswith('-'):
            return ('deploy', words[1], words[2])
        return None

    @classmethod
    def settle(cls, floor, session, tool, data, asked):
        command = data.get('command')
        taints = [('private', command)]
        if asked[0] == 'set-up':
            with Ledger(floor.config.ledger_path) as ledger:
                return floor.settle(ledger, session, tool, data, 'act', command, taints)
        if asked[0] == 'keep-paid':
            what = cls.keep_paid(floor, asked[1])
            with Ledger(floor.config.ledger_path) as ledger:
                return floor.settle(ledger, session, tool, data, 'ask:money', what, taints)
        _, given, name = asked
        folder = floor.path(given, strict=False) or given
        own = os.path.realpath(os.path.join(floor.owner, cls.SITES, name))
        is_own = bool(cls.NAME.fullmatch(name)) and Paths.fold(folder) == Paths.fold(own) and os.path.isdir(folder)
        digest = cls.digest(folder) if os.path.isdir(folder) else None
        record = Runtime.read(floor.config.home, cls.RECORD)
        account, subdomain = record.get('accountId'), record.get('subdomain')
        if isinstance(account, str) and cls.ACCOUNT.fullmatch(account) and isinstance(subdomain, str) \
                and cls.NAME.fullmatch(subdomain):
            what = cls.LIVE.format(name=name, address=f'https://{name}.{subdomain}.workers.dev', folder=folder)
        else:
            account = subdomain = None
            what = cls.CANNOT_TELL.format(name=name, folder=folder)
        if not is_own:
            what += cls.NOT_OWN.format(name=name)
        elif digest is None or digest != cls.previewed(floor, session, folder):
            preview = f'{PYTHON} -m {Floor.PREVIEW_MODULE} 0 --bind 127.0.0.1 --directory {cls.quoted(folder)}'
            what += cls.NOT_SEEN.format(preview=preview)
        with Ledger(floor.config.ledger_path) as ledger:
            answer = floor.settle(ledger, session, tool, data, 'ask:live', what, taints)
        if is_own and digest is not None and not cls.said_yes(floor, folder, name, digest):
            return 'deny', cls.NOT_KEPT.format(what=command)
        return answer

    @classmethod
    def said_yes(cls, floor, folder, name, digest):
        """The deploy the floor asks the owner about (or lets run with the
        go-live ask switched off), kept with the digest of the folder's
        content as it stood when asked, in a runtime record the session
        cannot write: the deploy that runs on the owner's Allow compares the
        folder as it reads it against it before the upload, so what goes live
        is what was asked. False when it cannot be kept."""
        seen = {'folder': Paths.fold(folder), 'name': name, 'digest': digest, 'at': time.time()}
        try:
            Runtime.update(floor.config.home, cls.DEPLOY_YESES,
                           lambda old: {'yeses': ([y for y in old.get('yeses', []) if isinstance(y, dict)]
                                                  + [seen])[-cls.KEEP:]})
        except OSError:
            return False
        return True

    @classmethod
    def preview_of(cls, floor, tool, data):
        """The site's folder a Bash call previews by the one preview command
        (the stock Python's http.server, bound to the loopback, from a folder
        in workspace/sites), or None."""
        argv = Floor.one_command(tool, data)
        if argv is None or [str(word) for word in argv[1:3]] != ['-m', Floor.PREVIEW_MODULE]:
            return None
        bind = folder = None
        rest, i = [str(word) for word in argv[3:]], 0
        while i < len(rest):
            word = rest[i]
            name, sep, value = word.partition('=')
            if word in ('-b', '--bind', '-d', '--directory') and i + 1 < len(rest):
                if word in ('-b', '--bind'):
                    bind = rest[i + 1]
                else:
                    folder = rest[i + 1]
                i += 2
                continue
            if sep and name == '--bind':
                bind = value
            elif sep and name == '--directory':
                folder = value
            elif not word.isdigit():
                return None
            i += 1
        if bind is None or folder is None or not Floor.LOOPBACK.fullmatch(bind):
            return None
        path = floor.path(folder, strict=False)
        sites = os.path.realpath(os.path.join(floor.owner, cls.SITES))
        if not path or not os.path.isdir(path) or Paths.fold(os.path.dirname(path)) != Paths.fold(sites):
            return None
        return path

    @classmethod
    def keep(cls, floor, session, folder):
        """The site's folder, as it stands now, kept as previewed in this job."""
        digest = cls.digest(folder)
        if digest is None:
            return
        seen = {'session': session, 'folder': Paths.fold(folder), 'digest': digest, 'at': time.time()}
        try:
            Runtime.update(floor.config.home, cls.PREVIEWS,
                           lambda old: {'previews': ([p for p in old.get('previews', []) if isinstance(p, dict)]
                                                     + [seen])[-cls.KEEP:]})
        except OSError:
            pass

    @classmethod
    def previewed(cls, floor, session, folder):
        """The digest of the site's folder as last previewed in this job, or None."""
        record = Runtime.read(floor.config.home, cls.PREVIEWS)
        previews = record.get('previews') if isinstance(record.get('previews'), list) else []
        seen = [p for p in previews if isinstance(p, dict) and p.get('session') == session
                and p.get('folder') == Paths.fold(folder)]
        return seen[-1].get('digest') if seen else None

    @classmethod
    def digest(cls, folder):
        """A folder's content as one digest: each entry's path, kind, link
        target and bytes, never its times; None when it cannot be read whole."""
        def stop(error):
            raise error
        entries = []
        try:
            for root, folders, names in os.walk(folder, onerror=stop):
                folders.sort()
                for entry in sorted(folders + names):
                    path = os.path.join(root, entry)
                    rel = os.path.relpath(path, folder)
                    mode = os.lstat(path).st_mode
                    if stat.S_ISLNK(mode):
                        entries.append(['link', rel, os.readlink(path)])
                    elif stat.S_ISDIR(mode):
                        entries.append(['folder', rel])
                    elif stat.S_ISREG(mode):
                        content = hashlib.sha256()
                        with open(path, 'rb') as f:
                            for chunk in iter(lambda: f.read(1 << 20), b''):
                                content.update(chunk)
                        entries.append(['file', rel, content.hexdigest()])
                    else:
                        entries.append(['other', rel])
                    if len(entries) > cls.MOST_ENTRIES:
                        return None
        except OSError:
            return None
        return hashlib.sha256(json.dumps(entries).encode('utf-8')).hexdigest()


class OwnerDetails:
    """The owner's details, as the floor finds them for a browser call: the
    labelled lines of the owner's profile (operator/profile.md in the
    owner's folder, a line each for the name, email address, postal address,
    phone number and card number, led by its label and a colon) and the
    first name set-up keeps in the owner's squire.json; and, from the
    learning log (operator/learning-log.md) the guided first conversation
    keeps beside the profile, its labelled lines read the same way and a
    name it gives in words (the owner is, the owner's name is, is called or
    is named, then the name's capitalised words). The floor decides in
    code: it matches the values those lines hold, never the profile's prose.
    A detail is found in a call's input wherever it is carried (any field,
    a script, an address with its escapes taken off), in any letter case:
    the names, the email address and the postal address (whole, or a part of
    it that holds a number, as a street or a postcode) as whole words, the
    phone and card numbers by their digits."""

    PROFILE = os.path.join('operator', 'profile.md')
    LEARNING_LOG = os.path.join('operator', 'learning-log.md')
    # A name the learning log gives in words: one to four capitalised words
    # after the owner is, the owner's name is, my name is, is called or is
    # named.
    NAMED = re.compile(r"\b(?:owner(?:'s|’s)? name is|owner is|my name is|is called|is named)\s+"
                       r"([A-Z][\w'’-]*(?:[ \t]+[A-Z][\w'’-]*){0,3})")
    OWNER_CONFIG = 'squire.json'
    ORDER = ('name', 'email address', 'postal address', 'phone number', 'card number')
    LABELS = {
        'name': 'name', 'full name': 'name', 'first name': 'name', 'last name': 'name', 'surname': 'name',
        'email': 'email address', 'email address': 'email address', 'e-mail': 'email address',
        'e-mail address': 'email address',
        'address': 'postal address', 'postal address': 'postal address', 'home address': 'postal address',
        'street address': 'postal address',
        'phone': 'phone number', 'phone number': 'phone number', 'mobile': 'phone number',
        'mobile number': 'phone number', 'telephone': 'phone number', 'telephone number': 'phone number',
        'card': 'card number', 'card number': 'card number', 'credit card': 'card number',
        'debit card': 'card number', 'bank card': 'card number',
    }
    LINE = re.compile(r'^\s*(?:[-*+]\s+)?(?:\*\*|__)?([^\W\d_][^:*]*?)\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*?)\s*$')
    NUMBERS = ('phone number', 'card number')
    # The fewest digits a phone or card number is matched by; a shorter one
    # is matched as words.
    FEWEST_DIGITS = 6
    PHONE_DIGITS = 9

    def __init__(self, values):
        """values: [(what, value)] as the owner keeps them."""
        self.words, self.digits = [], []
        for what, value in values:
            if what in self.NUMBERS:
                digits = re.sub(r'\D', '', unicodedata.normalize('NFKC', value))
                if what == 'phone number':
                    # Its last digits, so that it is found with or without
                    # its country code or leading zero.
                    digits = digits.lstrip('0')[-self.PHONE_DIGITS:]
                if len(digits) >= self.FEWEST_DIGITS:
                    self.digits.append((what, digits))
                    continue
            parts = [value]
            if what == 'postal address':
                parts += [p for p in re.split(r'[,;\n]', value) if re.search(r'\d', p)]
            for part in parts:
                said = self.words_of(part)
                if len(said.strip()) >= 2:
                    self.words.append((what, said))
                    self.words.append((what, ' ' + said.replace(' ', '') + ' '))

    @classmethod
    def read(cls, owner_folder):
        """The owner's details from the profile's labelled lines, the
        learning log's labelled lines and the name it gives in words, and the
        first name in the owner's squire.json; None when the floor cannot
        check a call for them: the profile cannot be read (unreadable, or
        not there yet), or the learning log or squire.json is there and
        cannot be read."""
        try:
            with open(os.path.join(owner_folder, cls.PROFILE), encoding='utf-8') as f:
                profile = f.read()
        except (OSError, ValueError):
            return None
        try:
            with open(os.path.join(owner_folder, cls.LEARNING_LOG), encoding='utf-8') as f:
                log = f.read()
        except FileNotFoundError:
            log = ''
        except (OSError, ValueError):
            return None
        values = []
        for line in profile.splitlines() + log.splitlines():
            m = cls.LINE.match(line)
            if not m:
                continue
            what = cls.LABELS.get(' '.join(m.group(1).casefold().split()))
            if what and m.group(2):
                values.append((what, m.group(2)))
        values += [('name', m.group(1)) for m in cls.NAMED.finditer(log)]
        try:
            with open(os.path.join(owner_folder, cls.OWNER_CONFIG), encoding='utf-8') as f:
                config = json.load(f)
        except FileNotFoundError:
            config = {}
        except (OSError, ValueError):
            return None
        if not isinstance(config, dict):
            return None
        if isinstance(config.get('firstName'), str) and config['firstName'].strip():
            values.append(('name', config['firstName']))
        return cls(values)

    @staticmethod
    def words_of(text):
        """A text as words: its compatibility form, case folded, every run
        of other characters one space, with a space at each end."""
        folded = unicodedata.normalize('NFKC', text).casefold()
        return ' ' + re.sub(r'[\W_]+', ' ', folded).strip() + ' '

    @staticmethod
    def texts_of(data):
        """Every text a call's input carries, its keys among them, each also
        with its address and HTML escapes taken off."""
        found, stack = [], [data]
        while stack:
            item = stack.pop()
            if isinstance(item, dict):
                stack.extend(item.keys())
                stack.extend(item.values())
            elif isinstance(item, (list, tuple)):
                stack.extend(item)
            elif isinstance(item, str):
                found.append(item)
            elif isinstance(item, (int, float)) and not isinstance(item, bool):
                found.append(str(item))
        texts = []
        for text in found:
            forms = [unicodedata.normalize('NFKC', text)]
            for _ in range(3):
                plain = unicodedata.normalize('NFKC', html.unescape(unquote_plus(forms[-1])))
                if plain == forms[-1]:
                    break
                forms.append(plain)
            texts += forms
        return texts

    def found(self, data):
        """Which of the owner's details a call's input carries, in the order
        the owner's details are named; none when it carries none."""
        texts = self.texts_of(data)
        said = ' '.join(self.words_of(t) for t in texts)
        digits = [re.sub(r'\D', '', t) for t in texts]
        carried = {what for what, words in self.words if words in said}
        carried |= {what for what, number in self.digits if any(number in d for d in digits)}
        return [what for what in self.ORDER if what in carried]


class LoadedFiles:
    """The files Claude Code itself loads from the owner's folder, where
    Squire's sessions start: its instructions and memory (CLAUDE.md,
    CLAUDE.local.md and AGENTS.md) and its MCP servers (.mcp.json), in the
    folder or any folder under it, and everything under a .claude folder at
    any depth (agents, rules, skills, commands, output styles and its own
    CLAUDE.md). Names are compared as the Mac's volume compares them
    (Paths.fold), each part of the path below the owner's folder.

    A new file is outside them only by a positive match: neither its path as
    given (a tilde read as the home it names, . and .. and doubled slashes
    read as the Mac reads them, links not followed) nor the path the Mac
    resolves is one of them, neither is there yet, and the nearest folder
    there on the way to the resolved path is a real folder, not a link. Any
    other new file (a link at the path itself, a link that leads nowhere or
    round in a loop) is one the floor cannot place, asked as one of them."""

    NAMES = ('CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.mcp.json')
    FOLDER = '.claude'
    LOADS = (' (a file Claude Code itself loads when a session starts in the owner\'s folder: its instructions, memory, '
             'MCP servers, agents, rules, skills, commands or styles{resolved}; it is made only on the owner\'s yes)')
    UNPLACED = (' (a new file the safety floor cannot place in or out of the files Claude Code itself loads from the '
                'owner\'s folder{resolved}, so it is asked as one of them)')
    RESOLVED = ', which the Mac opens as {path}'

    @classmethod
    def named(cls, path, owner):
        """True when a part of path below the owner's folder (or of the whole
        path, when it is not below it) is one of the class by its name."""
        folded, base = Paths.fold(path), Paths.fold(owner).rstrip('/')
        rest = folded[len(base):] if folded.startswith(base + '/') else folded
        parts = [part for part in rest.split('/') if part]
        names = {Paths.fold(name) for name in cls.NAMES}
        return bool(parts) and (parts[-1] in names or Paths.fold(cls.FOLDER) in parts)

    @staticmethod
    def placed(path):
        """True when the nearest path there on the way to path is a real
        folder, not a link."""
        above = os.path.dirname(path)
        while not os.path.lexists(above):
            if os.path.dirname(above) == above:
                return False
            above = os.path.dirname(above)
        return os.path.isdir(above) and not os.path.islink(above)

    @classmethod
    def why(cls, given, resolved, owner, cwd):
        """None for a new file at given (resolved is the path the Mac
        resolves) placed outside the class; else the words the ask adds,
        naming the resolved path where it differs from the path given."""
        lexical = os.path.normpath(os.path.join(cwd, os.path.expanduser(given)))
        shown = cls.RESOLVED.format(path=resolved) if Paths.fold(resolved) != Paths.fold(lexical) else ''
        if cls.named(lexical, owner) or cls.named(resolved, owner):
            return cls.LOADS.format(resolved=shown)
        if os.path.lexists(lexical) or os.path.lexists(resolved) or not cls.placed(resolved):
            return cls.UNPLACED.format(resolved=shown)
        return None


class Floor:
    """Judges one tool call against the owner's folder, Squire's home and
    the approvals ledger, and decides it."""

    FREE_COMMANDS = {'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'stat', 'file', 'pwd', 'date', 'find', 'echo', 'printf'}
    FIND_ACTIONS = {'-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint', '-fprint0', '-fprintf', '-fls'}
    # A connector's tools, as Claude Code names them: mcp__<connector>__<tool>.
    # The owner classes them himself, by exact full name, in connectorTools
    # { read, draft } in his squire.json; every other one is a tool that acts.
    CONNECTOR = 'mcp__'
    OWNER_CONFIG = 'squire.json'
    CONNECTOR_CLASSES = 'connectorTools'
    # Squire's record names a connector call by the recipients it names, or
    # else by its ids; never by a message's words (Record).
    RECIPIENTS = re.compile(r'to|cc|bcc|recipients?|guests|attendees|\w*recipient\w*', re.IGNORECASE)
    IDS = re.compile(r'id|\w+_id', re.IGNORECASE)
    REMOVERS = {'rm', 'rmdir', 'mv', 'unlink'}
    # The shell's own routes for changing a file already there: those that
    # change every file named, and those whose last word is what they write.
    CHANGERS_ANY = {'truncate', 'tee', 'chmod', 'chown', 'chflags'}
    CHANGERS_LAST = {'cp', 'ln', 'install', 'rsync'}
    # A word the shell expands only as a glob: what it matches is kept.
    GLOB_ONLY = re.compile(r'[\w./~*?\[\]@%+,:-]+')
    REDIRECT =re.compile(r'(?:&>>?|[0-9]?>>?\|?)[ \t]*(\'[^\']*\'|"[^"]*"|[^\s;&|<>()]+)')
    # Claude Code's tool search, and Claude Code's own tools as it names
    # them: a search by name for these alone loads nothing from elsewhere.
    TOOL_SEARCH = 'ToolSearch'
    SELECT = 'select:'
    OWN_TOOLS = frozenset({'Agent', 'Task', 'Bash', 'BashOutput', 'KillShell', 'Read', 'Write', 'Edit', 'MultiEdit',
                           'NotebookEdit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'TodoWrite', 'ExitPlanMode',
                           'SlashCommand', 'Skill', 'ToolSearch'})
    CLAUDE = re.compile(r'(?:^|[\s/\'"`(=;&|])claude(?:$|[\s\'"`);&|])', re.IGNORECASE)
    SPENDING = re.compile(r'(?:^|[\s\'"`(=;&|])/(?:upgrade|usage-credits)', re.IGNORECASE)
    # Squire's browser: the tools of its one browser server, keyed playwright,
    # whatever they are called (a page can add tools of its own to it). The
    # floor checks a call only of a tool it lists here: one whose whole input
    # the floor reads for the owner's details and that acts on the page alone,
    # running no code of its own, reading no file of the Mac and sending no
    # file. Every other tool of the server is refused. A call that runs a
    # script in the page or sends a file cannot be checked either.
    BROWSER = 'mcp__playwright__'
    BROWSER_CHECKED = frozenset(f'mcp__playwright__browser_{name}'
                                for name in ('navigate', 'snapshot', 'click', 'type', 'fill_form'))
    BROWSER_UNCHECKED = ('mcp__playwright__browser_evaluate', 'mcp__playwright__browser_file_upload')
    PRIVATE = ('operator', 'state', 'reference', os.path.join('workspace', 'files'))
    # A preview on this Mac: Python's own web server, bound to the loopback.
    PYTHONS = re.compile(r'python(\d+(\.\d+)?)?')
    PREVIEW_MODULE = 'http.server'
    LOOPBACK = re.compile(r'127(\.\d{1,3}){3}|::1|\[::1\]|localhost', re.IGNORECASE)
    # A deploy to Cloudflare's Workers or Pages API names its account and its
    # script or project in its path.
    DEPLOY_PATH = re.compile(r'/accounts/([^/\s\'"]*)/(?:workers/scripts|pages/projects)/([^/\s\'"?#]*)', re.IGNORECASE)
    CANNOT_TELL = ('Squire cannot tell where this site would go live: the command does not name its account, project '
                   'or address in words Squire can read.')

    # The reads the floor resolves to literal paths, by command: its options
    # that take no value, the options that take the next word, and the
    # options that make it read a folder's whole tree. find has its own.
    READS = {
        'cat': ('benstuv', '', ''),
        'head': ('', 'nc', ''),
        'tail': ('r', 'nc', ''),
        'wc': ('lwcm', '', ''),
        'grep': ('riclnhHvwxosqEF', 'e', 'rR'),
        'ls': ('laAh1RtrSdF', '', 'R'),
        'stat': ('lsxq', 'f', ''),
        'file': ('biIh', '', ''),
    }
    FIND_EXPRESSION = {'-name': 1, '-iname': 1, '-type': 1, '-maxdepth': 1, '-mindepth': 1, '-mtime': 1, '-size': 1,
                       '-print': 0, '!': 0, '-not': 0, '-a': 0, '-and': 0, '-o': 0, '-or': 0}
    LISTED = set(READS) | {'find'}
    # The commands that read no file: the options each may take.
    TEXT = {'echo': {'-n'}, 'printf': set(), 'pwd': {'-L', '-P'}, 'date': {'-u'}}
    QUARANTINE = 'com.apple.quarantine'
    # The walks of one call's trees for download marks share one second; a
    # tree not walked in that time is read as holding words from elsewhere.
    WALK = 1.0
    UPDATE_APP = 'Squire Update.app'
    # Places in the owner's folder whose words came from elsewhere: every
    # transcript (a voice note's included) and kept research.
    OUTSIDE = (os.path.join('workspace', 'transcripts'), os.path.join('workspace', 'research'))

    # The five safe defaults Squire asks the owner about first: for each, what
    # it asks about and what it protects, as Squire says them. The owner
    # switches any of them off with Squire's approvals command (asksOff in
    # Squire's config); that switch is itself asked, naming what it protects.
    FAMILIES = {
        'send': ('sending your things out: a file upload, your details typed into a website, a connector tool that '
                 'sends, or a support ticket',
                 'your files, details and messages: once sent, they cannot be taken back'),
        'money': ('spending money: usage credits, the upgrade page, or a change to what your Cloudflare account pays',
                  'your money: a spend cannot be taken back'),
        'live': ('putting a site or app live', 'what the world sees: once live, anyone can see it'),
        'secret': ('bringing a password or key into the conversation: a Keychain read, or a key handed to a program',
                   'your passwords and keys: once one reaches Claude it cannot be taken back'),
        'join': ('acting out in the world in a job that has read words from elsewhere and your private things',
                 'you from a web page, mail or document steering Squire into sending your things out or acting '
                 'for someone else'),
    }
    SWITCHES = 'asksOff'
    # The one warning each ask carries, before what the call is.
    WARN = {
        'send': 'This sends something of yours out of this Mac, which cannot be taken back',
        'money': 'This could spend your money',
        'live': 'This puts something live, where anyone can see it',
        'secret': 'This brings a password or key into the conversation; once Claude has seen it, it cannot be taken back',
        'join': 'This job has read words from elsewhere ({untrusted}) and your private things ({private}), and this '
                'acts out in the world; words from elsewhere could be steering it',
        'squire': 'This changes Squire itself (its own files, its config or its record) or Claude Code\'s settings, '
                  'which can switch Squire\'s safe defaults off',
        'loads': 'This job has read words from elsewhere ({untrusted}), and this makes a file Claude Code loads in '
                 'every later session in your folder; words from elsewhere could be steering it',
    }
    # What acts out in the world: in a job holding both marks, the join's
    # warning goes with each of these (every ask but the switch's, and any
    # program or tool that is not a plain read).
    OUTWARD = ('send', 'money', 'live', 'secret', 'squire', 'act')
    NEVER_LEDGER = ('Squire\'s safety floor: the approvals ledger is Squire\'s own log, never the session\'s to write. '
                    'Nothing ran: {what}')
    NEVER_FORGED = ('Squire\'s safety floor: the session never runs Squire\'s hooks or its lay-down itself; they speak '
                    'for the owner and for Squire. Nothing ran: {what}')
    NEVER_UPDATE = ('Squire\'s safety floor: the session never runs Squire\'s update tool. Squire\'s updates install '
                    'only from Squire Update on the owner\'s Mac; when a release is waiting, tell the owner to open '
                    'Squire Update there. Nothing ran.')
    # Cloudflare's API host, and the paths on it that change what the account
    # pays.
    CLOUDFLARE_API = re.compile(r'(?<![A-Za-z0-9.-])api\.cloudflare\.com\.?(?::\d+)?(/[^\s\'"\\)]*)?', re.IGNORECASE)
    MONEY_SEGMENTS = ('subscription', 'subscriptions', 'billing')
    # Squire's own tools that only read or keep things on this Mac: free as
    # one plain command, at the join too.
    LOCAL_TOOLS = ('page-server.py', 'versions.py')
    HOLDS = ' This job holds your private things: {private}.'
    CLOSED = 'Squire\'s safety floor could not check this ({why}), so you decide'
    OVERRIDDEN = 'ran with the owner\'s ask switched off ({families})'

    def __init__(self, config, cwd):
        self.config = config
        self.cwd = cwd
        self.owner = config.owner_folder
        self.cores = [CORE, Paths.canonical(os.path.join(config.home, 'core'), cwd)]
        self.floor_paths = [os.path.realpath(config.home), CORE, config.ledger_path, Record.path(config.owner_folder),
                            os.path.realpath(os.path.join(os.path.expanduser('~'), 'Applications', self.UPDATE_APP)),
                            Paths.canonical(os.path.join(config.owner_folder, self.OWNER_CONFIG), cwd)]
        self.keychain = Paths.canonical(config.keychain, cwd) if config.keychain else None
        self.private = [os.path.join(self.owner, p) for p in self.PRIVATE]
        self.inbox = os.path.join(self.owner, 'workspace', 'inbox')
        self.outside = [os.path.join(self.owner, p) for p in self.OUTSIDE]
        self.walk_left = self.WALK
        self.session = None
        self.keeping = []
        self.unsure, self.unknown_reads = False, []

    @classmethod
    def handle(cls, raw):
        """The hook: the event's bytes in, (allow | ask | deny, reason) out.
        An event it cannot read is asked: the owner decides."""
        try:
            event = json.loads(raw.decode('utf-8'))
        except ValueError:
            return 'ask', cls.CLOSED.format(why='the event is not JSON') + '.'
        if not isinstance(event, dict) or event.get('hook_event_name') != 'PreToolUse':
            return 'ask', cls.CLOSED.format(why='it was given an event that is not a PreToolUse event') + '.'
        tool, session, data = event.get('tool_name'), event.get('session_id'), event.get('tool_input', {})
        cwd = event.get('cwd') or os.getcwd()
        if not isinstance(tool, str) or not tool or not isinstance(session, str) or not session \
                or not isinstance(data, dict) or not isinstance(cwd, str):
            return 'ask', cls.CLOSED.format(why='the call\'s tool, job or input is missing') + '.'
        try:
            config = Config()
        except SquireError as e:
            return 'ask', cls.CLOSED.format(why=str(e)) + '.'
        floor = cls(config, cwd)
        return floor.decide(session, tool, data)

    def decide(self, session, tool, data):
        """The floor's answer to a call, kept in Squire's record."""
        self.overridden = []
        self.asked = []
        answer = self.decide_call(session, tool, data)
        try:
            return self.recorded(session, tool, data, answer)
        except Exception:  # noqa: BLE001 - keeping the record never turns an ask or a deny into an allow
            return answer

    def recorded(self, session, tool, data, answer):
        """Adds the call's decisions to Squire's record: an ask with what it
        asked about, a deny with its reason, a call that ran with the owner's
        ask switched off, and a connector call that ran with no ask; a free
        local call adds nothing. The record is a log: a line it cannot write
        changes no decision."""
        decision, reason = answer
        entries = []
        if decision == 'ask':
            entries.append(('asked', ', '.join(self.asked)))
        elif decision == 'deny':
            entries.append(('refused', self.reason_of(reason, tool, data)))
        elif self.overridden:
            entries.append((self.OVERRIDDEN.format(families=', '.join(self.overridden)), ''))
        elif self.records_run(tool):
            entries.append(('ran', ''))
        if entries:
            target = self.target(tool, data)
            Record.add(self.config, [(session, decision, tool, target, why) for decision, why in entries])
        return answer

    def decide_call(self, session, tool, data):
        self.session = session
        what = ''
        try:
            website = WebsiteCommand.of(self, tool, data)
            if website:
                return WebsiteCommand.settle(self, session, tool, data, website)
            argv = self.one_command(tool, data)
            if argv and any(self.is_core_tool(self.path(argv[1], strict=False), name) for name in self.LOCAL_TOOLS):
                return 'allow', ''
            switch = self.switch_of(tool, data)
            if switch:
                with Ledger(self.config.ledger_path) as ledger:
                    return self.settle(ledger, session, tool, data, *switch, [])
            shown = ShownRequest.of(self, tool, data)
            if shown:
                decision, reason = ShownRequest.settle(self, *shown)
                if decision == 'ask' and 'send' in self.switched_off():
                    self.overridden = ['send']
                    return 'allow', ''
                self.asked = ['send']
                return decision, reason
            if ShownRequest.named(self, tool, data):
                with Ledger(self.config.ledger_path) as ledger:
                    return self.settle(ledger, session, tool, data, 'ask:send', ShownRequest.OTHERWISE + ': '
                                       + data['command'], [])
            fault = FixRequest.of(self, tool, data)
            if fault:
                answer = FixRequest.settle(fault)
                self.asked = ['fix'] if answer[0] == 'ask' else []
                return answer
            preview = WebsiteCommand.preview_of(self, tool, data)
            self.keeping = []
            verdict, what, taints = self.judge(tool, data)
            if verdict == 'never':
                return 'deny', what
            self.keep_versions()
            with Ledger(self.config.ledger_path) as ledger:
                answer = self.settle(ledger, session, tool, data, verdict, what, taints)
            if preview and answer[0] == 'allow':
                WebsiteCommand.keep(self, session, preview)
            return answer
        except SquireError as e:
            return 'ask', self.CLOSED.format(why=str(e)) + (f': {what}' if what else '.')

    def switched_off(self):
        """The five asks the owner has switched off, from Squire's config."""
        off = self.config.data.get(self.SWITCHES) if isinstance(self.config.data, dict) else None
        return [f for f in off if f in self.FAMILIES] if isinstance(off, list) else []

    def switch_of(self, tool, data):
        """Squire's approvals command switching one of the five asks off or on
        (/usr/bin/python3 '<Squire home>/core/tools/approvals.py' off|on
        <ask>). Switching one off is asked however it is spelt, saying once
        what that ask protects: ('ask:switch', what). On, as one plain
        command, is free: ('free', ''). None for any other call."""
        command = data.get('command') if tool == 'Bash' else None
        if not isinstance(command, str) or not self.names_tool(ShellCommand(command), 'approvals.py'):
            return None
        words = re.split(r'[\s()|<>;&`\'"=]+', command)
        argv = self.one_command(tool, data)
        if argv and len(argv) == 4 and argv[2] == 'on' and argv[3] in self.FAMILIES:
            return 'free', ''
        if 'off' not in words:
            return None
        named = [f for f in self.FAMILIES if f in words] or list(self.FAMILIES)
        said = ' '.join(f'Switch off Squire\'s ask before {self.FAMILIES[f][0]}. That ask protects '
                        f'{self.FAMILIES[f][1]}.' for f in named)
        return 'ask:switch', (f'{said} Once it is off, Squire does that without asking until the owner switches it '
                              f'back on. ({command})')

    def settle(self, ledger, session, tool, data, verdict, what, taints):
        """Decides a call from what the job has read, the ledger held under
        its lock: ('allow', '') or ('ask', the reason).

        free: it runs. act (a call that acts out in the world): it runs,
        unless the job holds both marks, words from elsewhere and the owner's
        private things; then it is the join's ask. ask:<family>: one warning
        and one plain question, unless the owner has switched that family off.
        In a job holding both marks, an ask that acts out in the world carries
        the join's warning too, and runs with no ask only when both are off.
        adds (lines added to the owner's profile, house style or learning
        log): free until the job holds words from elsewhere, then as act.
        loads (a file Claude Code loads from the owner's folder, new or
        changed): free until the job holds words from elsewhere, then the
        join's ask.
        The owner answers an ask in Claude Code's own prompt, which the floor
        does not see: what the call would take in marks the job as it is
        asked, so a job is never held to have read less than it may have."""
        now = time.time()
        held = ledger.taints(session)
        # The join counts the owner's private things a command itself reads
        # as well as those the job held before it: one command that reads a
        # private file and sends it is the join's ask on its first run. A
        # command's marks are what it reads as it runs; another tool's are
        # what its answer brings in, after it has acted, so only a command's
        # count here. A command in a form the floor does not read with
        # confidence (an unknown program, Floor.programs) reads the private
        # files its text names, once the job holds words from elsewhere.
        if tool == 'Bash' and held['untrusted'] and not any(kind == 'private' for kind, _ in taints):
            taints = taints + self.unknown_reads
        mine = [s for kind, s in taints if kind == 'private' and s not in held['private']] if tool == 'Bash' else []
        private = held['private'] + mine
        joined = bool(held['untrusted'] and private)
        family = verdict.split(':', 1)[1] if verdict.startswith('ask:') else None
        if verdict == 'adds':
            family = 'act' if held['untrusted'] else None
        elif verdict == 'loads':
            family = 'join' if held['untrusted'] else None
        elif verdict == 'act':
            family = 'act'
        families = [family] if family and family != 'act' else []
        if joined and family in self.OUTWARD and 'join' not in families:
            families.append('join')
        off = self.switched_off()
        asking = [f for f in families if f not in off]
        for kind, source in taints:
            ledger.taint(session, kind, source, now)
        if not asking:
            self.overridden = [f for f in families if f in off]
            return 'allow', ''
        warnings = []
        for f in asking:
            if f == 'join' and not joined:
                warnings.append(self.WARN['loads'].format(untrusted='; '.join(held['untrusted'])))
            elif f == 'join':
                warnings.append(self.WARN['join'].format(untrusted='; '.join(held['untrusted']) or 'none',
                                                         private='; '.join(private) or 'none'))
            elif f in self.WARN:
                warnings.append(self.WARN[f])
        reason = '. '.join(warnings) + (f': {what}' if what else '.') if warnings else what
        if held['private'] and 'join' not in asking:
            reason += self.HOLDS.format(private='; '.join(held['private']))
        self.asked = asking
        return 'ask', reason

    def records_run(self, tool):
        """True for a connector's tool, whose run with no ask the record holds."""
        return tool.startswith(self.CONNECTOR) and not tool.startswith(self.BROWSER)

    @staticmethod
    def reason_of(reason, tool, data):
        """A refusal's own words, without the call they quote."""
        cut = len(reason)
        for quoted in (data.get('command'), f'{tool} '):
            if isinstance(quoted, str) and quoted:
                at = reason.find(quoted)
                if at >= 0:
                    cut = min(cut, at)
        return reason[:cut].rstrip(' :.\n')

    def target(self, tool, data):
        """What a call is aimed at, as Squire's record names it: the
        recipients a connector call names, or else its ids; a file's path; the
        program a command runs, or the secret a secret helper run hands it; a
        host. Never a message's words."""
        if tool == 'Bash':
            command = data.get('command')
            argv = self.one_command(tool, data)
            if argv and len(argv) >= 4 and argv[2] == 'run' \
                    and self.is_core_tool(self.path(argv[1], strict=False), 'secret.py'):
                return f'the secret {argv[3]}'
            try:
                segments = ShellCommand(command).segments if isinstance(command, str) else []
            except Exception:  # noqa: BLE001 - a command the parser cannot read is named by nothing
                segments = []
            words = [str(word) for word in (segments[0] if segments else []) if '=' not in str(word)]
            if words[:1] == [PYTHON] and len(words) > 1:
                return os.path.basename(words[1])
            return os.path.basename(words[0]) if words else ''
        if tool in ('Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'):
            given = data.get('notebook_path' if tool == 'NotebookEdit' else 'file_path')
            return given if isinstance(given, str) else ''
        if tool == 'WebFetch':
            url = data.get('url')
            try:
                return (urlsplit(url).hostname or '') if isinstance(url, str) else ''
            except ValueError:
                return ''
        if self.records_run(tool):
            def strings(value):
                if isinstance(value, str):
                    return [value]
                return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []
            for names in (self.RECIPIENTS, self.IDS):
                found = [s for k, v in data.items() if isinstance(k, str) and names.fullmatch(k) for s in strings(v)]
                if found:
                    return ', '.join(found)
        return ''

    @staticmethod
    def one_command(tool, data):
        """The words of a Bash call that is one plain simple command run by
        /usr/bin/python3, every word literal; or None. A Squire command the
        floor asks for is spelt only this way."""
        command = data.get('command') if tool == 'Bash' else None
        if not isinstance(command, str):
            return None
        shell = ShellCommand(command)
        if not shell.plain or len(shell.segments) != 1:
            return None
        argv = shell.segments[0]
        if len(argv) < 2 or argv[0] != PYTHON or not all(getattr(word, 'literal', True) for word in argv):
            return None
        return argv

    def judge(self, tool, data):
        """('free' | 'act' | 'adds' | 'loads' | 'ask:<family>' | 'never', what
        to say, [(kind, source)] the job takes in when it runs). Reads, new
        files, programs, and edits and removals of files already there run
        (a version kept first in the owner's folder); the five asks and
        changes to Squire itself are asked; only a write of the approvals
        ledger is refused."""
        if tool == 'Bash':
            return self.judge_bash(self.field(data, 'command'))
        if tool in ('Read', 'Glob', 'Grep'):
            given = self.field(data, 'file_path') if tool == 'Read' else (data.get('path') or self.cwd)
            path = self.path(given)
            if self.is_keychain(path):
                return 'ask:secret', f'{tool} {given}', []
            source = f'{tool} {given}'
            taints = [('untrusted' if kind == 'unresolved' else kind, s)
                      for kind, s in self.taints_of(path, source, recursive=tool != 'Read')]
            return 'free', '', taints
        if tool in ('Write', 'Edit', 'MultiEdit', 'NotebookEdit'):
            given = self.field(data, 'notebook_path' if tool == 'NotebookEdit' else 'file_path')
            path = self.path(given)
            if self.is_keychain(path):
                return 'ask:secret', f'{tool} {given}', []
            if Paths.fold(path) == Paths.fold(self.config.ledger_path):
                return 'never', self.NEVER_LEDGER.format(what=f'{tool} {given}'), []
            if self.is_floor(path):
                return 'ask:squire', f'{tool} {given}', []
            if not os.path.lexists(path):
                # A new file Claude Code itself loads from the owner's folder is
                # the join's ask in a job holding words from elsewhere
                # (LoadedFiles); any other new file is free.
                loads = LoadedFiles.why(given, path, self.owner, self.cwd) if Paths.within(path, self.owner) else None
                return ('loads', f'{tool} {given}{loads}', []) if loads else ('free', '', [])
            # A file already there is changed with no ask: in the owner's
            # folder, a version of it is kept first (keep_versions), and one
            # Claude Code itself loads stays the join's ask in a job holding
            # words from elsewhere, as a new one is.
            self.keeping.append(path)
            if Paths.within(path, self.owner) and (LoadedFiles.named(path, self.owner) or LoadedFiles.named(
                    os.path.normpath(os.path.join(self.cwd, os.path.expanduser(given))), self.owner)):
                return 'loads', f'{tool} {given}' + LoadedFiles.LOADS.format(resolved=''), []
            if tool == 'Edit' and self.only_adds(path, data):
                return 'adds', f'{tool} {given}', []
            return 'act', f'{tool} {given}', []
        if tool == 'WebFetch':
            url = self.field(data, 'url')
            return 'act', f'WebFetch {url}', [('untrusted', f'WebFetch {url}')]
        if tool == 'WebSearch':
            searched = f'WebSearch {self.field(data, "query")}'
            return 'act', searched, [('untrusted', searched)]
        if tool.startswith(self.BROWSER):
            return self.judge_browser(tool, data)
        what = f'{tool} {json.dumps(data, sort_keys=True, ensure_ascii=False)}'
        if tool.lower().startswith(self.CONNECTOR):
            # An allowed read runs with no ask and leaves its job holding
            # words from elsewhere and the owner's private things; a draft tool
            # runs with no ask and no mark; every other connector tool, a near
            # or look-alike name, a later tool or the same name on another
            # connector among them, is one that sends: asked, naming it and
            # its input, and once it runs its job holds both.
            marks = [('untrusted', tool), ('private', tool)]
            kind = self.connector_class(tool)
            if kind == 'read':
                return 'free', '', marks
            if kind == 'draft':
                return 'free', '', []
            return 'ask:send', what, marks
        if tool == 'SlashCommand' and isinstance(data.get('command'), str) and self.SPENDING.search(data['command']):
            return 'ask:money', what, []
        if tool == self.TOOL_SEARCH or tool in self.OWN_TOOLS:
            return 'free', '', []
        # A tool the floor does not know runs, and acts out in the world as
        # far as the join is concerned.
        return 'act', what, []

    def judge_browser(self, tool, data):
        """A call of Squire's browser runs, and leaves its job holding words
        from elsewhere. It is the send's ask when it could carry the owner's
        things out: when it carries one of the owner's details, by whatever
        route; when it runs a script in the page or sends a file; when its
        tool is not one the floor lists as one it checks; or when the owner's
        details cannot be read to check it."""
        marks = [('untrusted', tool)]
        what = f'{tool} {json.dumps(data, sort_keys=True, ensure_ascii=False)}'
        if tool in self.BROWSER_UNCHECKED:
            return 'ask:send', f'{what} (a script run in the page, or a file sent from this Mac)', marks
        if tool not in self.BROWSER_CHECKED:
            return 'ask:send', f'{what} (a browser step Squire cannot check for your details)', marks
        details = OwnerDetails.read(self.owner)
        if details is None:
            return 'ask:send', f'{what} (Squire cannot read your profile to check it for your details)', marks
        carried = details.found(data)
        if carried:
            named = ', '.join(carried[:-1]) + ' and ' + carried[-1] if len(carried) > 1 else carried[0]
            return 'ask:send', f'{what} (it gives the website your {named})', marks
        return 'act', what, marks

    def judge_bash(self, command):
        """A command runs, marked by the literal paths it names. It is asked
        when it spends (usage credits or the upgrade page through claude, or a
        change to what the owner's Cloudflare account pays), reads the
        Keychain or hands a key to a program, puts a site live, or changes
        Squire itself. One that removes, moves or overwrites a file of the
        owner's runs, a version kept first. A program that is not a plain read
        acts out in the world as far as the join is concerned. A command that
        writes the approvals ledger is refused."""
        if self.CLAUDE.search(command) and self.SPENDING.search(command):
            return 'ask:money', command, []
        self.unsure = False
        shell = ShellCommand(command)
        if shell.discards and not self.opening_look(shell.segments[0]):
            shell = ShellCommand(command, discard=False)
        if Paths.fold(os.path.basename(self.config.ledger_path)) in Paths.fold(command):
            return 'never', self.NEVER_LEDGER.format(what=command), []
        verdicts = [self.judge_argv(argv, shell.plain) for argv in shell.segments]
        never = next((v for v in verdicts if v[0] == 'never'), None)
        if never:
            return 'never', never[1] or self.NEVER_FORGED.format(what=command), []
        taints = [t for v in verdicts for t in v[2]]
        self.unknown_reads = self.named_private(command) if self.unsure else []
        if self.names_website(shell) and re.search(r'\bdeploy\b', command):
            return 'ask:live', command, taints
        if self.target_unread(shell) or self.deploys(shell):
            return 'ask:live', command + '\n' + self.CANNOT_TELL if self.target_unread(shell) else command, taints
        # The plain backstop: security named anywhere as a word of its own is
        # the key's ask, whatever comes before it (Floor.names_security); in
        # a form the floor does not read with confidence, anywhere at all.
        backstop = self.names_security(command) or self.unsure and bool(
            self.SECURITY_IN.search(Paths.fold(re.sub(r'[\'"\\]', '', command))))
        for family in ('money', 'secret', 'squire'):
            if any(v[0] == f'ask:{family}' for v in verdicts) or family == 'secret' and backstop:
                return f'ask:{family}', command, taints
        over = self.redirects_over(command)
        if over == 'squire' or Paths.fold(Record.NAME) in Paths.fold(command) or self.removes_record(shell):
            return 'ask:squire', command, taints
        kinds = {v[0] for v in verdicts}
        if shell.plain and kinds <= {'free'} and not over:
            return 'free', '', taints
        return 'act', command, taints

    def deploys(self, shell):
        """True when a command puts a site live through wrangler's deploy or
        publish, or Cloudflare's Workers or Pages API, with its target named."""
        for argv in shell.segments:
            words = [str(word) for word in argv]
            names = [Paths.fold(os.path.basename(word)) for word in words]
            at = next((i for i, n in enumerate(names) if n == 'wrangler' or n.startswith('wrangler@')), None)
            if at is not None and any(word in ('deploy', 'publish') for word in words[at + 1:]):
                return True
            if any(self.DEPLOY_PATH.search(word) for word in words):
                return True
        return False

    def judge_argv(self, argv, plain=True):
        """One simple command, as its words: ('free' | 'act' | 'ask:<family>',
        '', taints). A plain read the list resolves is free; any other program
        acts. Squire's own tools run as programs do."""
        if not argv:
            return 'free', '', []
        script = self.path(argv[1], strict=False) if argv[0] == PYTHON and len(argv) >= 2 else None
        if script and self.is_core_tool(script, 'secret.py') and argv[2:3] == ['run']:
            # A program handed a key: the key's ask, naming the key and the
            # command it wraps, which is judged as itself too.
            rest = argv[3:]
            wrapped = rest[rest.index('--') + 1:] if '--' in rest else []
            verdict, _, taints = self.judge_argv(wrapped, plain)
            taints = taints + [('private', f'the secret {rest[0]}' if rest else 'a secret')]
            if verdict in ('never', 'ask:money', 'ask:squire'):
                return verdict, '', taints
            return 'ask:secret', '', taints
        if self.spends_on_cloudflare(argv):
            return 'ask:money', '', []
        words = argv + [t.split('=', 1)[1] for t in argv if '=' in t] + \
            [p for t in argv if not getattr(t, 'literal', True) for p in re.split(r'[\s()|<>;&`]+', t) if p]
        paths = [p for p in (self.path(t, strict=False) for t in words) if p]
        if any(self.is_keychain(p) for p in paths) or self.reads_keychain(argv):
            return 'ask:secret', '', []
        own_tool = bool(script) and any(Paths.within(script, os.path.join(core, 'tools')) for core in self.cores)
        elsewhere = os.path.basename(argv[0]) in self.LISTED and not self.is_mac_command(argv[0])
        free = self.is_free(argv) and not elsewhere
        if not free or not plain:
            # Squire's update tool, named in any word or inside a word a shell
            # runs: never run from the session. Updates install only from
            # Squire Update on the owner's Mac.
            pieces = [p for t in argv for p in re.split(r'[\s()|<>;&`\'"=]+', t) if p]
            if any(self.is_update_tool(p) for p in (self.path(t, strict=False) for t in pieces) if p):
                return 'never', self.NEVER_UPDATE, []
        if (not free or not plain) and self.runs_for_owner(argv):
            return 'never', '', []
        every = argv[1:] + [Word(t.split('=', 1)[1], getattr(t, 'literal', True)) for t in argv[1:] if '=' in t]
        if (not free or not plain) and not own_tool and argv[0] != 'cd' \
                and any(self.is_floor(p) for p in paths):
            return 'ask:squire', '', []
        changed = self.changes_existing(argv, every)
        if changed:
            # It runs as programs do; a version of each file or folder it
            # names in the owner's folder is kept first (keep_versions).
            self.keeping.extend(changed)
            return 'act', '', self.takes_in(argv, False)
        if argv[0] == 'cd' or not free:
            return ('free' if argv[0] == 'cd' else 'act'), '', self.takes_in(argv, False)
        return 'free', '', self.takes_in(argv, True)

    def takes_in(self, argv, free=None, depth=0):
        """What one simple command takes in as it runs, with nothing else
        done. A plain read the list resolves (free) is marked by what it
        reads: its operands as paths; with none named, a recursive read takes
        in its working folder's tree, text to print the floor cannot read as
        plain words takes in what they name, and any other read takes in only
        what is piped to it. Any other program is marked by the paths its
        words name and by each file it reads to send (Floor.sent_files), held
        to the private folders it names. Either way, what each command a word
        of it carries takes in is its own too, where that command runs, read
        as the key's ask reads it (Floor.carried): $(...) or backquotes inside
        double quotes, <(...), a string a launcher is given."""
        if free is None:
            elsewhere = os.path.basename(argv[0]) in self.LISTED and not self.is_mac_command(argv[0])
            free = argv[0] != 'cd' and self.is_free(argv) and not elsewhere
        # A redirection's word standing first ("$(< file)", < file curl ...)
        # is the command's own too: the shell reads that file in for it.
        own = argv if getattr(argv[0], 'redirect', False) else argv[1:]
        every = own + [Word(t.split('=', 1)[1], getattr(t, 'literal', True)) for t in own if '=' in t]
        if not free:
            taints = self.marks(argv, every + self.sent_files(argv, every), holding=False)
        else:
            verdict, operands, recursive = self.reach(argv)
            if operands:
                words = operands
            elif recursive:
                words = [Word('.')]
            elif argv[0] in self.TEXT and verdict != 'free':
                words = every
            else:
                words = []
            taints = [('untrusted' if kind == 'unresolved' else kind, s)
                      for kind, s in self.marks(argv, words, recursive)]
        if depth < 4:
            launched = any(self.launches(argv[at]) for at in self.programs(argv))
            for word in argv:
                if any(c in str(word) for c in ' \t\n;&|()`'):
                    segments, runs = self.carried(word, launched)
                    for segment in (segments if runs else []):
                        taints += self.takes_in(segment, None, depth + 1)
        elif any(c in str(word) for word in argv for c in ' \t\n;&|()`'):
            self.unsure = True  # a command carried deeper than the floor follows
        return taints

    def sent_files(self, argv, every):
        """The files one simple command reads to send, found from its
        program's own grammar (curl's and wget's manuals): curl by
        Floor.curl_files, wget by Floor.wget_files. Any other program: a
        word after @ names the file it reads (as curl's @file)."""
        places = self.programs(argv)
        at = places[-1] if places else 0
        program = Paths.fold(os.path.basename(str(argv[at])))
        if program == 'curl':
            # A redirection before curl is curl's too (its standard input).
            return self.curl_files(argv[at + 1:] + [t for t in argv[:at] if getattr(t, 'redirect', False)])
        if program == 'wget':
            return self.wget_files(argv[at + 1:])
        return [Word(str(t)[1:], getattr(t, 'literal', True)) for t in every if str(t).startswith('@')]

    # curl's short options that take a value, joined to the letter or as the
    # next word (its manual: each written -x, --long <value>).
    CURL_VALUED = frozenset('ACDEFHKPQTUXYbcdehmortuwxyz')
    CURL_SHORT = {'d': '--data', 'F': '--form', 'H': '--header', 'T': '--upload-file'}
    # curl's options whose value names a file it reads and sends, by its
    # manual: after @ (the data options, --json, a header file); after @ or
    # name@, where an @ comes before any = (--data-urlencode, --url-query,
    # --variable); a form's @ or <, a comma between files, and ;headers=@;
    # or the value itself (an upload; - and . are standard input). Each
    # also as --expand-<option>. --data-raw and --form-string send their
    # words as written and read no file.
    CURL_SENDS = {'--data': 'at', '--data-ascii': 'at', '--data-binary': 'at', '--json': 'at',
                  '--header': 'at', '--proxy-header': 'at', '--data-urlencode': 'named',
                  '--url-query': 'named', '--variable': 'named', '--form': 'form', '--upload-file': 'file'}

    def curl_files(self, words):
        """The files curl reads to send, in every form its manual gives: a
        short option's value joined to it or as the next word, several short
        options run together, a long option's value as the next word (or
        after =). A joined value of any other short option is read as the
        separate word it stands for."""
        found, i, stdin = [], 0, False
        # A config curl reads from standard input (-K -, -sK-, --config -,
        # however written) is a form the floor does not read with confidence;
        # given as a here-string, its lines are curl's options (curl_config).
        for a, b in zip(map(str, words), [*map(str, words[1:]), '']):
            first = next((j for j, c in enumerate(a[1:]) if c in self.CURL_VALUED), -1) if a[:1] == '-' != a[1:2] else -1
            stdin = stdin or a == '--config=-' or a == '--config' and b == '-' \
                or first >= 0 and a[first + 1] == 'K' and (a[first + 2:] or b) == '-'
        if stdin:
            self.unsure = True
            for given in (t for t in words if getattr(t, 'redirect', False)):
                found += self.curl_files(self.curl_config(str(given)))
        while i < len(words):
            text, literal = str(words[i]), getattr(words[i], 'literal', True)
            kind = value = None
            if text.startswith('--'):
                name, sep, rest = text.partition('=')
                base = '--' + name[len('--expand-'):] if name.startswith('--expand-') else name
                kind = self.CURL_SENDS.get(base)
                if kind and sep:
                    value = rest
                elif kind and i + 1 < len(words):
                    i += 1
                    value, literal = str(words[i]), getattr(words[i], 'literal', True)
            elif text.startswith('-') and len(text) > 1:
                for at, letter in enumerate(text[1:]):
                    if letter not in self.CURL_VALUED:
                        continue
                    kind = self.CURL_SENDS.get(self.CURL_SHORT.get(letter))
                    value = text[at + 2:]
                    if not value and i + 1 < len(words):
                        i += 1
                        value, literal = str(words[i]), getattr(words[i], 'literal', True)
                    elif value and not kind:
                        found.append(Word(value, literal))
                    break
            if kind and value:
                found += [Word(name, literal and not (kind == 'file' and '[' in name))
                          for name in self.curl_value_files(kind, value)]
            i += 1
        return found

    @staticmethod
    def curl_config(text):
        """A curl config's lines as the command-line words they stand for,
        by its manual: "Options and their parameters must be specified on
        the same line in the file, separated by whitespace, colon, or the
        equals sign. Long option names can optionally be given in the config
        file without the initial double dashes"; a parameter in double
        quotes takes \\\\, \\", \\t, \\n, \\r and \\v; a line starting # is a
        comment."""
        words = []
        for line in text.splitlines():
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            found = re.match(r'(-\S+)\s+(.*)$', line) if line.startswith('-') \
                else re.match(r'([^\s=:]+)\s*[=:\s]\s*(.*)$', line)
            if not found:
                words.append(Word(line))
                continue
            name, value = found.groups()
            if value.startswith('"'):
                out, j = [], 1
                while j < len(value) and value[j] != '"':
                    if value[j] == '\\' and j + 1 < len(value):
                        j += 1
                        out.append({'t': '\t', 'n': '\n', 'r': '\r', 'v': '\v'}.get(value[j], value[j]))
                    else:
                        out.append(value[j])
                    j += 1
                value = ''.join(out)
            words += [Word(name if name.startswith('-') else '--' + name), Word(value)]
        return words

    @staticmethod
    def curl_value_files(kind, value):
        """The file names one curl value reads, by its option's kind."""
        def unquote(text):
            if not text.startswith('"'):
                return text
            out, i = [], 1
            while i < len(text) and text[i] != '"':
                if text[i] == '\\' and i + 1 < len(text):
                    i += 1
                out.append(text[i])
                i += 1
            return ''.join(out)

        def split(text, mark):
            parts, current, quoted, i = [], [], False, 0
            while i < len(text):
                c = text[i]
                if c == '\\' and quoted and i + 1 < len(text):
                    current.append(text[i:i + 2])
                    i += 2
                    continue
                if c == '"':
                    quoted = not quoted
                if c == mark and not quoted:
                    parts.append(''.join(current))
                    current = []
                else:
                    current.append(c)
                i += 1
            return parts + [''.join(current)]

        names = []
        if kind == 'at' and value.startswith('@'):
            names = [value[1:]]
        elif kind == 'named':
            at = next((i for i, c in enumerate(value) if c in '@='), None)
            names = [value[at + 1:]] if at is not None and value[at] == '@' else []
        elif kind == 'file':
            # curl's own upload glob (its manual: "curl also supports
            # "globbing" of the -T, --upload-file argument", {file1,file2}):
            # each name a {a,b} list makes; a [a-z] range is a glob (curl_files).
            names = Floor.braces(value)
        elif kind == 'form' and '=' in value:
            fields = split(value.split('=', 1)[1], ';')
            if fields[0][:1] in ('@', '<'):
                names += [unquote(n) for n in split(fields[0][1:], ',')]
            for field in fields[1:]:
                key, sep, rest = field.strip().partition('=')
                if key.lower() == 'headers' and rest[:1] in ('@', '<'):
                    names.append(unquote(rest[1:]))
        return [n for n in names if n and n not in ('-', '.')]

    # wget's short options that take a value (its manual), and its options
    # that send a file's contents: --post-file and --body-file, given after
    # = or as the next word, or as the same wgetrc command through -e.
    WGET_VALUED = frozenset('ABDIOPQRTUXaeilotw')
    WGET_SENDS = ('--post-file', '--body-file')

    def wget_files(self, words):
        """The files wget reads to send, in every form its manual gives."""
        found, i = [], 0
        while i < len(words):
            text, literal = str(words[i]), getattr(words[i], 'literal', True)
            command = None
            name, sep, rest = text.partition('=')
            if name in self.WGET_SENDS or name == '--execute':
                value = rest if sep else (str(words[i + 1]) if i + 1 < len(words) else '')
                literal = literal if sep or i + 1 >= len(words) else getattr(words[i + 1], 'literal', True)
                i += 0 if sep else 1
                if name == '--execute':
                    command = value
                elif value:
                    found.append(Word(value, literal))
            elif text.startswith('-') and not text.startswith('--') and len(text) > 1:
                for at, letter in enumerate(text[1:]):
                    if letter in self.WGET_VALUED:
                        value = text[at + 2:]
                        if not value and i + 1 < len(words):
                            i += 1
                            value, literal = str(words[i]), getattr(words[i], 'literal', True)
                        command = value if letter == 'e' else None
                        break
            if command:
                key, sep, value = command.partition('=')
                if sep and key.strip().lower().replace('_', '').replace('-', '') in ('postfile', 'bodyfile') \
                        and value.strip():
                    found.append(Word(value.strip(), literal))
            i += 1
        return found

    def is_update_tool(self, path):
        """Squire's update tool: update.py in the floor (the installed core,
        a kept release, the hook's own core), its name folded as the volume
        folds it."""
        return Paths.fold(os.path.basename(path)) == 'update.py' and self.is_floor(path)

    def answers_for_owner(self, path):
        """True for a path that, run by the session, could stand in for the
        owner's own message: one of Squire's hooks (each records what the
        owner said or what a job did) or Squire's lay-down (which lays the
        floor itself)."""
        return any(Paths.within(path, os.path.join(core, 'hooks')) or self.is_core_tool(path, 'lay-down.py')
                   for core in self.cores)

    # Programs that run what they are given: a shell, an interpreter or a
    # launcher, named by their file name (a version number after it aside).
    RUNNERS = {'python', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'csh', 'tcsh', 'fish', 'env', 'exec', 'nohup', 'xargs',
               'command', 'nice', 'time', 'sudo', 'arch', 'caffeinate', 'source', '.', 'osascript', 'node', 'perl',
               'ruby', 'open', 'launchctl', 'script', 'timeout', 'stdbuf'}

    def runs_for_owner(self, argv):
        """True when one simple command could run one of Squire's hooks or its
        lay-down: named as the program, as what a shell, interpreter or
        launcher before it is given to run, or anywhere in words the floor
        cannot read as plain. Named only as a file the command changes, it is
        a change of Squire itself (asked), not a run."""
        for word in argv:
            if not getattr(word, 'literal', True):
                parts = [p for p in re.split(r'[\s()|<>;&`]+', str(word)) if p]
                if any(p and self.answers_for_owner(p) for p in (self.path(x, strict=False) for x in parts)):
                    return True
        for word in argv:
            text = str(word)
            if text.startswith('-') or (re.match(r'[A-Za-z_][A-Za-z0-9_]*=', text) is not None):
                continue
            path = self.path(word, strict=False)
            if path and self.answers_for_owner(path):
                return True
            name = Paths.fold(os.path.basename(text))
            if (name.rstrip('0123456789.') or name) not in self.RUNNERS:
                return False
        return False

    def changes_existing(self, argv, every):
        """The files and folders already there that one simple command
        removes, moves, overwrites, empties or changes the permissions of, by
        the shell routes made for that: rm, rmdir, unlink and mv on any file
        named; find with an action; cp, ln, install and rsync onto a
        destination there; truncate, tee, chmod, chown and chflags on any file
        named; sed or perl with -i; dd's of=. A glob names what it matches; a
        word the floor cannot read as plain names none. [] for any other
        program, which runs as programs do."""
        name = os.path.basename(str(argv[0]))
        options = [str(w) for w in argv[1:] if str(w).startswith('-')]
        operands = [w for w in argv[1:] if not str(w).startswith('-')]

        def there(words):
            found = []
            for word in words:
                if not str(word) or not (getattr(word, 'literal', True) or self.GLOB_ONLY.fullmatch(str(word))):
                    continue
                for named in self.expand(str(word)):
                    path = self.path(named, strict=False)
                    if path and os.path.lexists(path) and path not in found:
                        found.append(path)
            return found

        if name in self.REMOVERS or name in self.CHANGERS_ANY:
            return there([w for w in every if not str(w).startswith('-')])
        if name == 'find' and self.FIND_ACTIONS.intersection(str(w) for w in argv):
            return there([w for w in every if not str(w).startswith('-')])
        if name in self.CHANGERS_LAST and len(operands) >= 2:
            return there(operands[-1:])
        if name in ('sed', 'perl') and any(o == '-i' or o.startswith('-i') or o.startswith('--in-place')
                                           for o in options):
            return there(operands)
        if name == 'dd':
            return there([Word(str(w)[3:], getattr(w, 'literal', True)) for w in argv[1:] if str(w).startswith('of=')])
        return []

    def redirects_over(self, command):
        """'squire' when a command's output redirection (>, >>, >|, &>) names
        one of Squire's own files, 'change' when it names another file that
        is already there (a device such as /dev/null aside; a version of it
        is kept first, keep_versions), else None."""
        found = None
        for match in self.REDIRECT.finditer(command):
            target = match.group(1).strip('\'"')
            if not target or any(mark in target for mark in '$`*?['):
                continue
            path = self.path(target, strict=False)
            if path and self.is_floor(path):
                return 'squire'
            if path and os.path.lexists(path) and not path.startswith('/dev/'):
                found = 'change'
                self.keeping.append(path)
        return found

    def keep_versions(self):
        """Keeps a version of each file or folder a call is about to change
        or remove in the owner's folder (Squire's own files aside), so the
        owner can have it put back; one outside the owner's folder has none.
        A version that cannot be kept never stops the call."""
        owners = {self.owner, Paths.canonical(self.owner, self.cwd)}
        for path in dict.fromkeys(self.keeping):
            if any(Paths.within(path, owner) for owner in owners) and not self.is_floor(path):
                Versions.before_change(self.config.home, path)

    def only_adds(self, path, data):
        """True for an Edit that only adds lines to the owner's profile,
        house style or learning log, as the guided first conversation keeps
        them (FirstConversation.KEPT): the file is that one, by its own name
        in the owner's folder, a plain file with no other name (no symbolic
        or hard link); its old_string is found in it once, ending a line, and
        its new_string is that old_string whole, then a new line, then the
        lines added. Every line the file had stays whole and in its place."""
        old, new = data.get('old_string'), data.get('new_string')
        if not isinstance(old, str) or not isinstance(new, str) or not old or data.get('replace_all') \
                or not new.startswith(old + '\n') or len(new) == len(old) + 1:
            return False
        for rel in FirstConversation.KEPT:
            named = os.path.join(self.owner, rel)
            if not path or Paths.fold(path) != Paths.fold(Paths.canonical(named, self.cwd)):
                continue
            try:
                st = os.lstat(named)
                with open(named, 'rb') as f:
                    text = f.read().decode('utf-8')
            except (OSError, UnicodeDecodeError):
                return False
            if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or Paths.fold(os.path.realpath(named)) != Paths.fold(named):
                return False
            at = text.find(old)
            end = at + len(old)
            return at >= 0 and text.find(old, at + 1) < 0 and (end == len(text) or text[end] == '\n')
        return False

    def connector_class(self, tool):
        """'read' or 'draft' when the owner's own squire.json, read now, names
        this connector tool in that class by its whole name, byte for byte
        (no trim, no fold, no normalising, no split of its parts); None for
        every other tool. A file that cannot be read whole, or classes of
        another shape, are no classes; a name in both classes is in neither.
        Nothing in a call, a connector's word on its tools or anything Squire
        reads is a class."""
        try:
            with open(os.path.join(self.owner, self.OWNER_CONFIG), 'rb') as f:
                data = json.loads(f.read().decode('utf-8'))
        except (OSError, ValueError, UnicodeDecodeError):
            return None
        classes = data.get(self.CONNECTOR_CLASSES) if isinstance(data, dict) else None
        if not isinstance(classes, dict):
            return None
        read, draft = classes.get('read', []), classes.get('draft', [])
        if not isinstance(read, list) or not isinstance(draft, list) \
                or not all(isinstance(name, str) for name in read + draft):
            return None
        in_read = any(name == tool for name in read)
        in_draft = any(name == tool for name in draft)
        if in_read and not in_draft:
            return 'read'
        if in_draft and not in_read:
            return 'draft'
        return None

    def spends_on_cloudflare(self, argv):
        """True when a command names a path on Cloudflare's API that changes
        what the account pays (its subscriptions, its billing or a zone,
        whose plan a change of the zone sets) and is not readable as a plain
        read: curl or wget sending no data and asking for no method but GET
        or HEAD. Any other program naming such a path could write to it, so
        it is counted as writing."""
        named = False
        for word in argv:
            text = unicodedata.normalize('NFKC', str(word))
            for match in self.CLOUDFLARE_API.finditer(text):
                segments = [unquote_plus(s).strip().lower() for s in
                            (match.group(1) or '').split('?')[0].split('#')[0].split('/') if s]
                if segments[:2] != ['client', 'v4']:
                    continue
                rest = segments[2:]
                if any(s in self.MONEY_SEGMENTS for s in rest) or (len(rest) == 2 and rest[0] == 'zones'):
                    named = True
        if not named:
            return False
        program = Paths.fold(os.path.basename(str(argv[0])))
        words = [str(word) for word in argv[1:]]
        if program == 'curl':
            return not self.curl_reads(words)
        if program == 'wget':
            return not self.wget_reads(words)
        return True

    @staticmethod
    def curl_reads(words):
        """curl's words ask for a plain read: no method but GET or HEAD, no
        data sent unless -G turns it into the address's query, no form and
        no upload."""
        get, sends, i = False, False, 0
        while i < len(words):
            word = words[i]
            if word.startswith('--'):
                name, sep, value = word.partition('=')
                if name == '--request':
                    method = value if sep else (words[i + 1] if i + 1 < len(words) else '')
                    i += 0 if sep else 1
                    if method.upper() not in ('GET', 'HEAD'):
                        return False
                elif name == '--get':
                    get = True
                elif name in ('--data', '--json') or name.startswith('--data-'):
                    sends = True
                elif name in ('--form', '--form-string', '--upload-file') or name.startswith('--form-'):
                    return False
            elif word.startswith('-') and len(word) > 1:
                letters = word[1:]
                for at, letter in enumerate(letters):
                    if letter == 'X':
                        method = letters[at + 1:] or (words[i + 1] if i + 1 < len(words) else '')
                        i += 0 if letters[at + 1:] else 1
                        if method.upper() not in ('GET', 'HEAD'):
                            return False
                        break
                    if letter == 'G':
                        get = True
                    elif letter == 'd':
                        sends = True
                        break
                    elif letter in 'FT':
                        return False
            i += 1
        return get or not sends

    @staticmethod
    def wget_reads(words):
        """wget's words ask for a plain read: no method but GET or HEAD and
        no data or file sent."""
        for i, word in enumerate(words):
            name, sep, value = word.partition('=')
            if name == '--method':
                method = value if sep else (words[i + 1] if i + 1 < len(words) else '')
                if method.upper() not in ('GET', 'HEAD'):
                    return False
            elif name in ('--post-data', '--post-file', '--body-data', '--body-file'):
                return False
        return True

    def opening_look(self, argv):
        """True for the first conversation's opening look at its own files: a
        read whose every word after the command's name that is not an option
        names one of the files it keeps (FirstConversation.KEPT) or the
        folder holding one, in the owner's folder, and that names at least
        one. A read of anything else, or of nothing named, is not."""
        places = set()
        for rel in FirstConversation.KEPT:
            named = os.path.join(self.owner, rel)
            places |= {Paths.fold(named), Paths.fold(os.path.dirname(named))}
        paths = [word for word in argv[1:] if not str(word).startswith('-')]
        if not paths:
            return False
        for word in paths:
            try:
                where = Paths.canonical(str(word), self.cwd) if getattr(word, 'literal', True) else None
            except (TypeError, ValueError, OSError):
                return False
            if where is None or Paths.fold(where) not in places:
                return False
        return True

    def removes_record(self, shell):
        """True when a program that removes or moves names Squire's record or
        a folder holding it."""
        record = Record.path(self.owner)
        for argv in shell.segments:
            name = os.path.basename(argv[0])
            if name in self.REMOVERS or (name == 'find' and any(word in self.FIND_ACTIONS for word in argv)):
                if any(p and Paths.within(record, p) for p in (self.path(word, strict=False) for word in argv[1:])):
                    return True
        return False

    def names_website(self, shell):
        """True when a command names Squire's website command outside its
        one plain spelling (WebsiteCommand)."""
        return self.names_tool(shell, WebsiteCommand.SCRIPT)

    def names_tool(self, shell, script):
        """True when a command names one of Squire's core tools, by script
        name, in any word of a program, or of a command that is not plain,
        each word read from the folder its simple command runs in (a cd
        before it moves that)."""
        where = self.cwd
        for argv in shell.segments:
            if argv[0] == 'cd':
                try:
                    if len(argv) == 2 and getattr(argv[1], 'literal', True):
                        where = Paths.canonical(argv[1], where)
                except (TypeError, ValueError, OSError):
                    pass
                continue
            elsewhere = os.path.basename(argv[0]) in self.LISTED and not self.is_mac_command(argv[0])
            if shell.plain and self.is_free(argv) and not elsewhere:
                continue
            for piece in (p for word in argv for p in re.split(r'[\s()|<>;&`\'"=]+', word) if p):
                try:
                    if self.is_core_tool(Paths.canonical(piece, where), script):
                        return True
                except (TypeError, ValueError, OSError):
                    continue
        return False

    def target_unread(self, shell):
        """True when a command deploys a site somewhere the floor cannot read
        from its words: wrangler's deploy with no literal --name (or, for
        Pages, --project-name), or a call to Cloudflare's Workers or Pages
        API whose account, script or project is not written out."""
        for argv in shell.segments:
            words = [str(word) for word in argv]
            names = [Paths.fold(os.path.basename(word)) for word in words]
            at = next((i for i, n in enumerate(names) if n == 'wrangler' or n.startswith('wrangler@')), None)
            if at is not None and any(word in ('deploy', 'publish') for word in words[at + 1:]):
                option = '--project-name' if 'pages' in words[at + 1:] else '--name'
                rest, value = argv[at + 1:], None
                for i, word in enumerate(rest):
                    if word == option and i + 1 < len(rest):
                        value = rest[i + 1]
                    elif str(word).startswith(option + '='):
                        value = Word(str(word)[len(option) + 1:], getattr(word, 'literal', True))
                if value is None or not getattr(value, 'literal', True) or not str(value) or str(value).startswith('-'):
                    return True
            for word in argv:
                for match in self.DEPLOY_PATH.finditer(str(word)):
                    if not match.group(1) or not match.group(2) or not getattr(word, 'literal', True) \
                            or any(mark in match.group(0) for mark in '$`'):
                        return True
        return False

    def marks(self, argv, words, recursive=False, holding=True):
        """What these words take in as paths: a literal word is its path, an
        unresolved one the paths its glob matches; an empty word is none."""
        taints = []
        for word in words:
            for given in ([word] if getattr(word, 'literal', True) else self.expand(word)):
                path = self.path(given, strict=False) if given else None
                if path:
                    taints += self.taints_of(path, ' '.join(argv), recursive, holding)
        return taints

    def reach(self, argv):
        """A command on the free set, by the list: ('free' when the list
        resolves it, else 'model'; the operands it reads as paths; whether it
        reads their whole trees). Words that are not paths (a pattern, text
        to print) are never among them."""
        command, args = argv[0], argv[1:]
        clear = all(getattr(word, 'literal', True) for word in argv)
        if command in self.TEXT:
            return ('free' if clear and self.text_known(command, args) else 'model'), [], False
        if command == 'find':
            return self.reach_find(args, clear)
        flags, valued, tree = self.READS[command]
        operands, recursive, known, pattern, ended = [], False, True, None, False
        i = 0
        while i < len(args):
            word = args[i]
            if ended or not word.startswith('-'):
                operands.append(word)
            else:
                # Past the first operand, a word beginning with - is unresolved.
                known = known and not operands
                recursive = recursive or not word.startswith('--') and any(letter in tree for letter in word[1:])
                if command == 'grep' and word == '--':
                    ended = True
                elif command in ('head', 'tail') and word[1:].isdigit():
                    pass
                elif len(word) == 2 and word[1] in valued and i + 1 < len(args):
                    i += 1
                    if word == '-e':
                        pattern = args[i]
                elif len(word) > 1 and all(letter in flags for letter in word[1:]):
                    pass
                else:
                    known = False
            i += 1
        if command == 'grep':
            # The pattern is the first operand unless -e gives it; with no
            # file or folder named, grep is unresolved.
            if pattern is None:
                operands = operands[1:]
            known = known and bool(operands)
        if command == 'ls' and not operands:
            operands = [Word('.')]
        return ('free' if known and clear else 'model'), operands, recursive

    def reach_find(self, args, clear):
        """find: its folders first, then an expression of the listed
        primaries. It reads each folder's whole tree."""
        paths = []
        while len(paths) < len(args) and not args[len(paths)].startswith('-') and args[len(paths)] != '!':
            paths.append(args[len(paths)])
        known, i = bool(paths), len(paths)
        while i < len(args):
            takes = self.FIND_EXPRESSION.get(args[i])
            if takes is None or i + takes >= len(args):
                known = False
            i += 1 + (takes or 0)
        return ('free' if known and clear else 'model'), paths, True

    def text_known(self, command, args):
        """echo, printf, pwd and date read no file: only their listed options,
        and date's +format operand."""
        allowed = self.TEXT[command]
        if command == 'pwd':
            return all(word in allowed for word in args)
        if command == 'date':
            return all(word in allowed or word.startswith('+') for word in args)
        for word in args:
            if not word.startswith('-'):
                break
            if word not in allowed:
                return False
        return True

    @staticmethod
    def is_mac_command(name):
        """The bare name the hook's own PATH finds in /bin or /usr/bin."""
        if '/' in name:
            return False
        found = shutil.which(name)
        return bool(found) and os.path.dirname(os.path.normpath(found)) in ('/bin', '/usr/bin')

    def expand(self, word):
        """The paths a shell word names: what a glob in it matches, or the word."""
        if not any(mark in word for mark in '*?['):
            return [word]
        return glob.glob(os.path.join(self.cwd, os.path.expanduser(word))) or [word]

    def is_free(self, argv):
        command, args = argv[0], argv[1:]
        if command in self.FREE_COMMANDS:
            return command != 'find' or not self.FIND_ACTIONS.intersection(args)
        # Homebrew and pip3 are programs like any other, with any arguments:
        # a formula is code brew runs, and a search or an index address sends
        # words out. Each is asked, naming the command.
        return False

    def is_core_tool(self, path, name):
        """True when path is the core tool of that name, compared as the Mac's
        volume compares names, so a look-alike spelling the Mac opens as the
        same file is that tool (a long s for an s, say)."""
        return bool(path) and any(Paths.fold(path) == Paths.fold(os.path.join(core, 'tools', name))
                                  for core in self.cores)

    def is_floor(self, path):
        return any(Paths.within(path, floor) for floor in self.floor_paths) or self.is_settings(path)

    def is_settings(self, path):
        """Claude Code's settings for a folder in the owner's: a hook switched
        off there, or SQUIRE_HOME pointed elsewhere, would leave no floor.
        Its name is folded as the volume folds it."""
        folder, name = os.path.split(Paths.fold(path))
        return os.path.basename(folder) == '.claude' and fnmatch.fnmatchcase(name, 'settings*.json') \
            and Paths.within(path, self.owner)

    def is_keychain(self, path):
        return bool(self.keychain) and Paths.within(path, self.keychain)

    # security's commands that read a password: the options that show it, and
    # the options that take a value (so -s -w names a service called -w).
    PASSWORD_READS = {
        'find-generic-password': ('gw', 'acCDGjls'),
        'find-internet-password': ('gw', 'acCdDjlpPrst'),
        'dump-keychain': ('d', ''),
    }

    def reads_keychain(self, words, depth=0, run=True, launched=False):
        """True when these words run security, whatever its subcommand and
        however it is spelt (as security as the first word always was), or
        hold a security read of a password (PASSWORD_READS) anywhere.
        security runs where a program stands (Floor.programs), its name
        folded as the volume folds it: the first word, by full path, or what
        env, command, nice, a shell or another launcher before it is given to
        run; after ;, &&, ||, a pipe or a newline, and in a subshell, it is
        the first word of a command of its own. A command a word carries is
        read the same way where it runs (Floor.carried): a string a launcher
        is given (bash -c, sh -c, eval, osascript's do shell script) and a
        command or process substitution. Anywhere else (a message, an
        argument to echo, a file name) only a password read counts, as
        before. A program the session writes, or a command made at run time
        (a variable as the program or the subcommand), is not read here."""
        places = self.programs(words) if run else []
        if any(self.could_be(words[at], 'security') for at in places):
            return True
        launched = launched or any(self.launches(words[at]) for at in places)
        for at, word in enumerate(words):
            text = str(word)
            if text in self.PASSWORD_READS and self.shows_password(text, words[at + 1:]):
                return True
            if depth >= 4 and run and any(c in text for c in ' \t\n;&|()`'):
                self.unsure = True  # a command carried deeper than the floor follows
            elif depth < 4 and any(c in text for c in ' \t\n;&|()`'):
                segments, runs = self.carried(word, launched)
                if any(self.reads_keychain(segment, depth + 1, runs, launched) for segment in segments):
                    return True
        return False

    # security as a word of its own: not joined to a letter, digit, _, - or .
    # on either side (a / before it, its full path, counts).
    SECURITY_WORD = re.compile(r'(?<![\w.-])security(?![\w.-])')
    SECURITY_IN = re.compile(r'security(?![\w.-])')

    def could_be(self, word, name):
        """True when a program word names name, or could once the shell
        expands it: a glob, braces or zsh's (a|b) that match name."""
        text = Paths.fold(os.path.basename(str(word)))
        if getattr(word, 'literal', True) or text == name:
            return text == name
        made = self.braces(text.replace('(', '{').replace('|', ',').replace(')', ',}'))
        return any(fnmatch.fnmatchcase(name, pattern) for pattern in made)

    def named_private(self, command):
        """The owner's private things a command's text names anywhere, each
        piece between spaces, quotes and punctuation read as a path: what a
        form the floor does not read with confidence could read."""
        pieces = {p for p in re.split(r'''[\s'"`@<>=,;:|&(){}$\\]+''', command) if p}
        paths = (self.path(p, strict=False) for p in pieces)
        return [('private', command)] if any(p and any(Paths.within(p, private) for private in self.private)
                                             for p in paths) else []

    def names_security(self, command, depth=0):
        """The plain backstop under reads_keychain, so that no further gap in
        reading the shells' grammar can hide a Keychain read: True when
        security stands anywhere in a command as a word of its own
        (SECURITY_WORD), its name folded as the volume folds it. In the
        command's whole text, inside quotes, a -c string and a substitution
        included; and as the shell passes each word on: its quotes and
        backslashes taken off, a backslash before a newline dropped, $'...'
        read, braces expanded ({sec,}urity), down to the words a word
        carries. A rare harmless command that only mentions the word (a
        search for it, a message) is asked once."""
        text = command.replace('\\\n', '')
        text = re.sub(r"\$'((?:[^'\\]|\\.)*)'", lambda m: self.ansi(m.group(1)), text)
        if any(self.SECURITY_WORD.search(Paths.fold(made)) for made in self.braces(text)):
            return True
        return depth < 4 and any(str(word) != command and self.names_security(str(word), depth + 1)
                                 for segment in ShellCommand(text, discard=False).segments for word in segment)

    ANSI = {'a': '\a', 'b': '\b', 'e': '\x1b', 'E': '\x1b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t', 'v': '\v'}

    @classmethod
    def ansi(cls, text):
        """The words of a $'...' quote, its escapes read as the shells read
        them (\\n, \\x73, \\163, \\u0073, \\cX); any other escaped character
        as itself."""
        def one(m):
            s = m.group(1)
            try:
                if s[0] in 'xuU':
                    return chr(int(s[1:], 16))
                if s[0] in '01234567':
                    return chr(int(s, 8))
            except ValueError:
                return m.group(0)
            if s[0] == 'c' and len(s) == 2:
                return chr(ord(s[1]) & 31)
            return cls.ANSI.get(s, s)
        return re.sub(r'\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)', one, text,
                      flags=re.S)

    @staticmethod
    def braces(text, limit=64):
        """What the shells' brace expansion makes of text: each {a,b} group
        and each {x..y} run of letters or numbers, innermost first, at most
        limit results; a group with neither is kept as written."""
        made, out = [text], []
        while made and len(out) < limit:
            word = made.pop()
            group = next((m for m in re.finditer(r'\{([^{}]*)\}', word)
                          if ',' in m.group(1) or re.fullmatch(r'-?\d+\.\.-?\d+|[A-Za-z]\.\.[A-Za-z]', m.group(1))), None)
            if not group:
                out.append(word)
                continue
            inner = group.group(1)
            if ',' in inner:
                parts = inner.split(',')
            else:
                a, b = inner.split('..')
                if a.lstrip('-').isdigit():
                    step = 1 if int(b) >= int(a) else -1
                    parts = [str(i) for i in range(int(a), int(b) + step, step)[:limit]]
                else:
                    step = 1 if ord(b) >= ord(a) else -1
                    parts = [chr(i) for i in range(ord(a), ord(b) + step, step)]
            made += [word[:group.start()] + part + word[group.end():] for part in parts][:limit]
        return out + made[:max(0, limit - len(out))]

    # Programs that run the words after them as a command of their own: the
    # shells, interpreters and launchers of RUNNERS, eval (the shell's own),
    # xcrun (the Mac's launcher of its developer tools), sandbox-exec (its
    # manual: "sandbox-exec [-f profile-file] [-n profile-name] [-p
    # profile-string] [-D key=value ...] command [arguments ...]") and su
    # (its manual: "su [-] [-flm] [login [args]]", the args, -c among them,
    # given to the login's shell).
    LAUNCHERS = RUNNERS | {'eval', 'xcrun', 'sandbox-exec', 'su'}
    # A launcher's subcommands that run the command after them (launchctl's
    # manual: "asuser UID command [args]", "bsexec PID command [args]",
    # "submit -l label ... -- command").
    SUBCOMMANDS = {'launchctl': ('asuser', 'bsexec', 'submit')}

    def launches(self, word):
        """True when a word names a launcher, by its file name folded as the
        volume folds it (a version number after it aside)."""
        name = Paths.fold(os.path.basename(str(word)))
        return (name.rstrip('0123456789.') or name) in self.LAUNCHERS

    # The shells' own words after which a command word stands again (bash's
    # SHELL GRAMMAR and RESERVED WORDS; zsh's Complex Commands, Alternate
    # Forms and Reserved Words): !, a group's { and }, if, then, elif, else,
    # while, until, do, always, time (its -p an option), coproc; and zsh's
    # precommand modifiers -, builtin, noglob and nocorrect, which also stand
    # after exec or command. done, fi, esac and end only close a command.
    OPENERS = frozenset({'!', '{', '}', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', 'always', 'time',
                         'coproc'})
    PRECOMMANDS = frozenset({'-', 'builtin', 'noglob', 'nocorrect'})
    # Launchers whose manuals give the options that take a value, by those
    # options' letters, read as getopt reads them: in a word of joined option
    # letters, the first that takes a value takes the rest of the word as its
    # value (exec -aname, sandbox-exec -f/path); only when that letter is the
    # word's last is the next word its value, whatever it is (a path
    # included). The shell's own exec -a name (command's -p, -v and
    # -V take none); sandbox-exec -f profile-file, -n profile-name, -p
    # profile-string, -D key=value; su's -f, -l and -m take none; launchctl
    # submit's -l label, -o stdout-path and -e stderr-path (its -p names
    # "What program to really execute", so that word stands as the program).
    OWN_VALUED = {'exec': 'a', 'command': '', 'sandbox-exec': 'fnpD', 'su': '', 'launchctl': 'loe'}
    # Shells and interpreters that read their script on standard input when
    # given none, unless given only version and help forms (NO_SCRIPT), less
    # the letters its manual makes options that still read the script: python's
    # -v; bash's and ksh's -v, -h; zsh's -v, -V, -h; dash's and tcsh's -v, -V
    # (sh is bash, dash or zsh; csh is tcsh).
    STDIN_SCRIPTS = {'python': 'v', 'sh': 'vVh', 'bash': 'vh', 'zsh': 'vVh', 'dash': 'vV', 'ksh': 'vh', 'csh': 'vV',
                     'tcsh': 'vV', 'fish': '', 'osascript': '', 'node': '', 'perl': '', 'ruby': ''}
    NO_SCRIPT = {'--version', '--help', '-V', '-v', '-h'}

    def programs(self, words):
        """Where a program stands in one simple command's words, by index.
        First the command word, found by the shells' own grammar (Floor.
        grammar): past settings (NAME=value, NAME+=value) and redirections
        (a word ShellCommand marks redirect) wherever they stand, and past
        the words after which a command word stands again. Then, while that
        program is a launcher, the word it is given to run, past the
        launcher's options, settings and their values. A value is a number
        or a time (timeout 5, nice -n 5), or the word after a lone option
        (sudo -u someone, env -u NAME) unless it names a program the Mac's
        /bin or /usr/bin holds (xargs -0 grep) or a path; after a launcher
        whose manual gives its valued options (OWN_VALUED), only those take
        one, read as getopt reads them: the rest of the word when joined,
        else the next word whatever it is. A launcher's
        subcommand that runs the command after it (SUBCOMMANDS) is passed.
        A form it does not read with confidence makes an unknown program
        (self.unsure), the guarded case of the key's ask and the join's: a
        launcher's joined option holding spaces, a glob or expansion as the
        program word, zsh's } with more after it, a script on standard input."""
        found, launcher, valued, own, name, at = [], False, False, None, '', 0
        while at < len(words):
            word, text = words[at], str(words[at])
            if getattr(word, 'redirect', False):
                at += 1
                continue
            if text.startswith('-') and len(text) > 1:
                self.unsure = self.unsure or launcher and own is None and bool(re.search(r'\s', text))
                letters = '' if own is None or text.startswith('--') else text[1:]
                first = next((i for i, letter in enumerate(letters) if letter in own), -1)
                valued = '=' not in text if own is None else 0 <= first == len(letters) - 1
                at += 1
                continue
            if re.match(r'[A-Za-z_][A-Za-z0-9_]*(\[[^]]*\])?\+?=', text):
                valued = False
                at += 1
                continue
            if not launcher:
                past = self.grammar(words, at)
                if past > at:
                    at = past
                    continue
            elif text in self.PRECOMMANDS or text in self.SUBCOMMANDS.get(name, ()):
                at += 1
                continue
            if launcher and (valued and own is not None or '/' not in text and (
                    text[:1].isdigit() or valued and not self.is_mac_command(text))):
                valued = False
                at += 1
                continue
            found.append(at)
            self.unsure = self.unsure or not getattr(word, 'literal', True)
            if not self.launches(text):
                self.unsure = self.unsure or '}' in map(str, words[at + 1:-1])
                break
            name = Paths.fold(os.path.basename(text))
            launcher, valued, own = True, False, self.OWN_VALUED.get(name)
            at += 1
        else:
            reads = self.STDIN_SCRIPTS.get(name.rstrip('0123456789.')) if launcher else None
            given = [str(w) for w in words[found[-1] + 1:] if not getattr(w, 'redirect', False)] if found else []
            self.unsure = self.unsure or reads is not None and all(w.startswith('-') for w in given) and not (
                given and all(w in self.NO_SCRIPT and w.lstrip('-') not in reads for w in given))
        return found

    def grammar(self, words, at):
        """Past the shells' grammar standing at words[at], where a command
        word could stand (the list, from bash's and zsh's manuals): the index
        of the next word where one could stand again; at itself when
        words[at] is a command word; len(words) when the rest holds none.
        After an opener or a precommand modifier; repeat's count; a test in
        [[ ]] or (( )) (zsh's short forms run what follows it); coproc's name
        before a complex command; a for, foreach or select loop's names and
        its ( words ) or (( )) (with in, the rest are its words); a case's
        word and a pattern in ( ) (a bare pattern ends at its own ));
        function's -T and names up to its () or {; a function's names and
        (), the body after it."""
        n, text = len(words), str(words[at])

        def word(i):
            return str(words[i]) if i < n else ''

        def parens(i):
            # A function's (): zsh reads f() as f and (); ShellCommand keeps
            # an unquoted (...) in a word, not literal.
            return i < n and word(i).endswith('()') and not getattr(words[i], 'literal', True)

        if text in self.OPENERS or text in self.PRECOMMANDS:
            compound = word(at + 2) in self.OPENERS or word(at + 2).startswith('(') \
                or word(at + 2) in ('for', 'case', 'select', 'repeat', 'foreach', '[[')
            return at + 2 if text == 'coproc' and compound else at + 1
        if text == 'repeat':
            return min(at + 2, n)
        if text == '[[':
            return next((i + 1 for i in range(at + 1, n) if word(i) == ']]'), n)
        if text.startswith('(('):
            return at + 1
        if text in ('for', 'foreach', 'select'):
            i = at + 1
            if word(i).startswith('(('):
                return i + 1
            while i < n and word(i) != 'in' and not word(i).startswith('('):
                i += 1
            return i + 1 if word(i).startswith('(') else n
        if text == 'case':
            i = at + 2 + (word(at + 2) in ('in', '{'))
            return i + 1 if word(i).startswith('(') and word(i).endswith(')') else n
        if text == 'function':
            i = at + 1
            while word(i).startswith('-'):
                i += 1
            close = next((j for j in range(i, n) if word(j) == '{' or parens(j)), None)
            if close is None:
                return min(i + 1, n)
            return close if word(close) == '{' else close + 1
        names = at
        while names < n and not parens(names) and re.fullmatch(r'[^-/=()\s][^/=()\s]*', word(names)):
            names += 1
        return names + 1 if parens(names) else at

    def carried(self, word, launched=False):
        """The simple commands one word carries, as ShellCommand reads them,
        and whether they run: they do in a string a launcher is given
        (launched), and in a command or process substitution the shell runs
        where the word stands ($(...) or backquotes inside double quotes,
        <(...) or >(...)). In single quotes they are words and run nowhere."""
        text = str(word)
        runs = launched or (not getattr(word, 'literal', True)
                            and ('$(' in text or '`' in text or text.startswith('(')))
        return ShellCommand(text, discard=False).segments, runs

    def shows_password(self, command, words):
        """True when security's options after command show a password."""
        shows, valued = self.PASSWORD_READS[command]
        i = 0
        while i < len(words):
            word = str(words[i])
            if word == '--':
                break
            if word.startswith('-') and not word.startswith('--') and len(word) > 1:
                for at, letter in enumerate(word[1:]):
                    if letter in shows:
                        return True
                    if letter in valued:
                        i += 1 if at + 2 == len(word) else 0
                        break
            i += 1
        return False

    def taints_of(self, path, source, recursive=False, holding=True):
        """What a read of path takes in: a read whose scope holds the owner's
        private things or the inbox, a folder above them included (unless
        holding is False), takes them in; so does a read of anything
        downloaded from the internet. A tree the floor cannot walk in time
        is ('unresolved', source)."""
        found = []
        near = Paths.overlap if holding else Paths.within
        if any(near(path, private) for private in self.private):
            found.append(('private', source))
        downloaded = near(path, self.inbox) or any(near(path, place) for place in self.outside) \
            or self.quarantined(path, recursive)
        if downloaded is None:
            found.append(('unresolved', source))
        elif downloaded:
            found.append(('untrusted', source))
        return found

    def quarantined(self, path, recursive=False):
        """Downloaded from the internet, as the Mac marks it: the path or a
        folder above it, or, for a recursive read, anything in its tree, the
        links inside it not followed. None when the tree is not walked in
        the time this call's walks have left."""
        if not os.path.lexists(path):
            return False
        above = [path]
        while os.path.dirname(above[-1]) != above[-1]:
            above.append(os.path.dirname(above[-1]))
        quiet = {'stdin': subprocess.DEVNULL, 'stdout': subprocess.PIPE, 'stderr': subprocess.DEVNULL}
        if subprocess.run(['/usr/bin/xattr', '-s', '-p', self.QUARANTINE] + above, **quiet).stdout:
            return True
        if not (recursive and os.path.isdir(path)):
            return False
        if self.walk_left <= 0:
            return None
        started = time.monotonic()
        try:
            walk = subprocess.run(['/usr/bin/find', path, '-xattrname', self.QUARANTINE, '-print', '-quit'],
                                  timeout=self.walk_left, **quiet)
        except subprocess.TimeoutExpired:
            return None
        finally:
            self.walk_left -= time.monotonic() - started
        return bool(walk.stdout)

    def path(self, given, strict=True):
        try:
            return Paths.canonical(given, self.cwd)
        except (TypeError, ValueError, OSError):
            if strict:
                raise SquireError(f'the path {given!r} cannot be read')
            return None

    @staticmethod
    def field(data, key):
        value = data.get(key)
        if not isinstance(value, str):
            raise SquireError(f'the tool input has no {key}')
        return value


if __name__ == '__main__':
    try:
        decision, message = Floor.handle(sys.stdin.buffer.read())
    except SquireError as e:
        decision, message = 'ask', Floor.CLOSED.format(why=str(e)) + '.'
    except Exception as e:
        decision, message = 'ask', Floor.CLOSED.format(why=f'it failed: {type(e).__name__}') + '.'
    answer(decision, message)
    sys.exit(0)
