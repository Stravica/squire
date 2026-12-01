"""Records the owner's yes or no, and adds Squire's own notes (a reply that
did not count, a request that lapsed, a release is waiting; the weekly
allowance; the upgrade advice; the handover note and the /clear prompt), run
by Claude Code on every message the owner sends. Only the owner's own
message answers a request.

The owner answers in plain words (OwnerAnswer): a yes or no as a person
gives it, a request named in any common spelling, or several answers, each
on a line of its own naming its request. A message counts only when Squire
can read every line of it for sure as one answer; while a request of the
job is open, a message it cannot read for sure answers nothing, whatever
its words, and Squire's note in that turn says so and asks again. Any other
message may carry the notes (what this hook prints, Claude Code adds to the
session's context for that turn as Squire's own hook, never as a message
from anyone).
Always exits 0: the owner's message reaches Squire whatever happens here.
"""

import json
import os
import re
import sys
import time

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))


class OwnerAnswer:
    """The owner's answers in plain words, read line by line. A line is one
    answer when Squire can read it for sure: an answer word first (yes, ok,
    okay, yeah, yep or sure; no or nope), then at most one request in any
    common spelling (r-2, R2, r2 or R-2) and only words that agree with the
    answer (please, go ahead, allow it, thanks), with commas or spaces
    between, at most a full stop or an exclamation mark at its end, and no
    question mark. A message counts only when every line of it is such an
    answer. A bare answer, alone in its message, answers the one request
    open in this job, and only while no other request of this job has been
    withdrawn since it was raised or lapsed without the owner being told;
    with several lines, each names its request, and a request given both a
    yes and a no is not answered.

    While a request of this job is open, every message of the owner's that
    does not count, in whole or in part, gets Squire's note in that turn,
    whatever its words: that it did not count and why, and, for each request
    still open, how to answer it. With no request of this job open there is
    nothing to answer, and a message Squire cannot read as an answer gets no
    note. A request that lapsed with no answer is told once, at the owner's
    next message, whatever it says. A wake-up (Squire's own background
    work) and a message that starts with Squire's own note's opening words
    are never the owner's answer and get no note."""

    # A message that is only a bare yes or no, perhaps naming a request: the
    # other notes are not added to it.
    PATTERN = re.compile(r'^(yes|no)(?:\s+([A-Za-z0-9][A-Za-z0-9-]*))?[.!]?$', re.IGNORECASE)
    YES = frozenset({'yes', 'ok', 'okay', 'yeah', 'yep', 'sure'})
    NO = frozenset({'no', 'nope'})
    AGREES = {'yes': frozenset({'please', 'go', 'ahead', 'allow', 'it', 'do', 'thanks', 'thank', 'you'}),
              'no': frozenset({'thanks', 'thank', 'you'})}
    REQUEST = re.compile(r'[Rr]-?([0-9]{1,9})')
    WORD = re.compile(r'[A-Za-z0-9-]+')
    TOKENS = re.compile(r'[ \t]*,[ \t]*|[ \t]+')

    UNCLEAR = 'Squire could not tell for sure that it was a plain yes or no to one request'
    MORE = 'more than one request is open and it named none'
    SINCE = ('another request of this job was withdrawn or has lapsed, so a yes or no that names no request could '
             'mean either')
    NOT_OPEN = '{id} is not an open request in this job'
    BOTH = 'it said both yes and no to {id}'
    NOTE = '{subject} did not count as an answer, because {why}; nothing was allowed by it.'
    REPLY = 'the owner\'s reply'
    REST = 'the owner\'s answer to {ids} counted, but the rest of the reply'
    ASK = 'Tell the owner so plainly and ask again in plain words, one answer to a line.'
    EACH = 'To allow {id}, reply yes {id} on a line of its own; to refuse it, reply no {id}.'
    NONE_OPEN = 'No request is waiting for the owner\'s answer now.'
    LAPSED = ('request {id} lapsed before the owner answered it, so its action was not done and it can no longer be '
              'answered. Tell the owner so plainly; if it is still wanted, ask again by trying the action again, and '
              'the safety floor raises a new request.')

    @classmethod
    def request_of(cls, word):
        """A request as the ledger names it (r-2) from any common spelling."""
        match = cls.REQUEST.fullmatch(word)
        return f'r-{int(match.group(1))}' if match else None

    @classmethod
    def line(cls, text):
        """('yes' or 'no', request or None) for a line read for sure as one
        answer; 'unclear' for a line with an answer word or a request in it
        that is not one; None for a line with neither."""
        words = [w.lower() for w in cls.WORD.findall(text)]
        if not any(w in cls.YES or w in cls.NO or cls.REQUEST.fullmatch(w) for w in words):
            return None
        text = text.strip()
        if text[-1:] in ('.', '!'):
            text = text[:-1]
        tokens = cls.TOKENS.split(text.strip())
        if not tokens or not all(cls.WORD.fullmatch(t) for t in tokens):
            return 'unclear'
        first = tokens[0].lower()
        answer = 'yes' if first in cls.YES else 'no' if first in cls.NO else None
        if answer is None:
            return 'unclear'
        request = None
        for token in tokens[1:]:
            named = cls.request_of(token)
            if named and request is None:
                request = named
            elif named or token.lower() not in cls.AGREES[answer]:
                return 'unclear'
        return answer, request

    @classmethod
    def read(cls, prompt):
        """Each line's (answer, request or None) when every line that is not
        blank is one answer, else None: the message is not read as an
        answer."""
        lines = [cls.line(text) for text in prompt.splitlines() if text.strip()]
        if not lines or any(x is None or x == 'unclear' for x in lines):
            return None
        return lines

    @staticmethod
    def own(prompt):
        """False for a wake-up or a message that starts with Squire's own
        note's opening words: never the owner's answer."""
        start = prompt.lstrip()
        return not (start.startswith(UsageNotes.WAKE_UP) or start.startswith(ReleaseNote.HEAD.rstrip()))

    @classmethod
    def handle(cls, raw):
        sys.path.insert(0, os.path.join(CORE, 'lib'))
        from squire import Config, Ledger, Record

        event = json.loads(raw.decode('utf-8'))
        if not isinstance(event, dict) or event.get('hook_event_name') != 'UserPromptSubmit':
            return
        prompt, session = event.get('prompt'), event.get('session_id')
        if not isinstance(prompt, str) or not isinstance(session, str) or not session or not cls.own(prompt):
            return
        answers = cls.read(prompt)
        config = Config()
        now = time.time()
        with Ledger(config.ledger_path) as ledger:
            lapsed = [r['id'] for r in ledger.lapsed_untold(session, now, config.timeout)]
            for request in lapsed:
                ledger.lapse_told(session, request, now)
            pending = ledger.open_requests(session, now, config.timeout)
            chosen, why = cls.choose(answers, pending, lapsed, ledger, session)
            for answer, request in chosen:
                ledger.append({'type': 'answer', 'request': request, 'session': session, 'answer': answer, 'at': now})
            still = [r['id'] for r in ledger.open_requests(session, now, config.timeout)]
        if chosen:
            # Squire's record holds the owner's answers; a record that cannot
            # be written leaves them standing in the ledger.
            Record.add(config, [(session, f'answered {answer} {request}', '', '', '') for answer, request in chosen], now)
        for request in lapsed:
            print(ReleaseNote.HEAD + cls.LAPSED.format(id=request))
        if why:
            print(ReleaseNote.HEAD + cls.note([r for _, r in chosen], why, still))

    @classmethod
    def choose(cls, answers, pending, lapsed, ledger, session):
        """([(answer, request)] that count, [why each part did not]). A
        message not read as an answer counts for nothing and, while a request
        is open, is told so, whatever its words."""
        if answers is None:
            return [], ([cls.UNCLEAR] if pending else [])
        named = [(a, r) for a, r in answers if r]
        if len(named) != len(answers):
            if len(answers) > 1:
                return [], [cls.UNCLEAR]
            if not pending:
                return [], []
            if len(pending) > 1:
                return [], [cls.MORE]
            only = pending[0]
            if lapsed or ledger.withdrawn_since(session, only.get('at', 0)):
                return [], [cls.SINCE]
            return [(answers[0][0], only['id'])], []
        open_ids = {r['id'] for r in pending}
        given = {}
        for answer, request in named:
            given.setdefault(request, set()).add(answer)
        chosen, why = [], []
        for request, said in given.items():
            if len(said) > 1:
                why.append(cls.BOTH.format(id=request))
            elif request not in open_ids:
                why.append(cls.NOT_OPEN.format(id=request))
            else:
                chosen.append((next(iter(said)), request))
        return chosen, why

    @classmethod
    def note(cls, counted, why, still):
        """Squire's note on a reply that did not count, in whole or in part."""
        subject = cls.REST.format(ids=', '.join(counted)) if counted else cls.REPLY
        text = cls.NOTE.format(subject=subject, why='; and '.join(why))
        if still:
            return ' '.join([text, cls.ASK] + [cls.EACH.format(id=request) for request in still])
        return f'{text} {cls.NONE_OPEN}'


class ReleaseNote:
    """Squire's own note that a release is waiting, in the notice's words
    (its version from the staged, signed manifest; Squire Update named; no
    command, path or terminal): printed with an owner's message that is not
    a bare yes or no, when a release is staged and the note has not been
    added for that version in this job in the last 7 days. update.json
    records the last one under note ({version, session, at})."""

    WEEK = 7 * 86400
    HEAD = 'Squire note from Squire\'s own code (not a message from anyone): '

    @classmethod
    def handle(cls, raw):
        sys.path.insert(0, os.path.join(CORE, 'lib'))
        sys.path.insert(0, os.path.join(CORE, 'tools'))
        from squire import Config, Records
        from update import Releases, WeeklyCheck

        event = json.loads(raw.decode('utf-8'))
        if not isinstance(event, dict) or event.get('hook_event_name') != 'UserPromptSubmit':
            return
        prompt, session = event.get('prompt'), event.get('session_id')
        if not isinstance(prompt, str) or not isinstance(session, str) or not session:
            return
        if OwnerAnswer.PATTERN.match(prompt.strip()):
            return
        releases = Releases(Config().home)
        version = releases.staged()
        if not version:
            return
        manifest = Records.read(os.path.join(releases.staging, version, 'manifest.json'))
        if not isinstance(manifest, dict) or manifest.get('version') != version:
            return
        last, now = releases.record().get('note'), time.time()
        if isinstance(last, dict) and last.get('version') == version and last.get('session') == session \
                and isinstance(last.get('at'), (int, float)) and 0 <= now - last['at'] < cls.WEEK:
            return
        releases.note(note={'version': version, 'session': session, 'at': int(now)})
        print(cls.HEAD + WeeklyCheck.NOTICE.format(version=version))


class UsageNotes:
    """Squire's own notes from the plan's usage and the conversation's
    length, each a line of its own starting with the release note's head,
    added to an owner's message that is not a bare yes or no (never to a
    "Squire wake-up:" message, Squire's own background work):

    - the weekly line, when the weekly window is above 70% in a known usage
      snapshot: on the first such message of the local day, once a day;
    - the upgrade advice, once its trigger is met (squire.advice_due), then
      quiet for 30 days from when it was given, whatever the answer; it is
      recorded in runtime/advice.json before it is printed;
    - the handover ask, when this conversation's own context is at or above
      70% or after the session's second compaction, on each message until
      the note is saved
      at state/handover/<session id>.md in the owner's folder; it names what
      the note holds and never mentions /clear;
    - the /clear prompt, once that note is saved and not empty, once per
      start of the session (a restart or a compaction brings it back), until
      a /clear picks the note up.

    Every message is counted in runtime/messages.json, its time and whether
    it is the owner's own, never its text; counts older than 30 days go."""

    WAKE_UP = 'Squire wake-up:'
    SESSION = re.compile(r'^[A-Za-z0-9-]+\Z')
    KEEP = 30 * 86400
    WEEKLY = ('the weekly allowance of the owner\'s Claude plan is at {percent}, and it resets {when}. Tell the owner, '
              'and suggest lighter work for routine jobs until then.')
    ADVICE = ('tell the owner plainly that a bigger Claude plan would help: the plan\'s limits have been reached often '
              'lately, mostly on their own requests. Squire has changed nothing. End with these words: "Your call. '
              'Type /upgrade if you want to look."')
    ASK = ('this conversation is getting long. Save your handover note now with the Write tool, as a new file, at '
           '{path}: the work in progress, what is done, what is next, and where things are, so that nothing is lost.')
    CLEAR = ('the handover note is saved at {path}, so nothing will be lost. At this natural pause, ask the owner to '
             'type /clear when they are ready: the fresh conversation picks the work up from the note.')

    @classmethod
    def handle(cls, raw):
        sys.path.insert(0, os.path.join(CORE, 'lib'))
        from squire import Config, paced_windows, percent_words, read_usage, reset_words

        event = json.loads(raw.decode('utf-8'))
        if not isinstance(event, dict) or event.get('hook_event_name') != 'UserPromptSubmit':
            return
        prompt, session = event.get('prompt'), event.get('session_id')
        if not isinstance(prompt, str) or not isinstance(session, str) or not session:
            return
        config, now = Config(), time.time()
        own = not prompt.lstrip().startswith(cls.WAKE_UP)
        messages = cls.count(config.home, now, own)
        if not own or OwnerAnswer.PATTERN.match(prompt.strip()):
            return
        usage = read_usage(config.home, now)
        notes = []
        weekly = next((window for key, _, window in paced_windows(usage) if key == 'sevenDay'), None)
        if weekly and cls.first_today(config.home, now):
            notes.append(cls.WEEKLY.format(percent=percent_words(weekly['usedPercent']),
                                           when=reset_words(weekly['resetsAt'], now)))
        if cls.advice(config.home, now, messages):
            notes.append(cls.ADVICE)
        handover = cls.handover(config, session, usage)
        if handover:
            notes.append(handover)
        for note in notes:
            print(ReleaseNote.HEAD + note)

    @classmethod
    def count(cls, home, now, own):
        """Counts this message; every message counted in the last 30 days."""
        from squire import Runtime, is_number

        def change(data):
            old = data.get('messages') if isinstance(data.get('messages'), list) else []
            kept = [m for m in old if isinstance(m, dict) and is_number(m.get('at')) and 0 <= now - m['at'] < cls.KEEP]
            return {'messages': kept + [{'at': int(now), 'own': own}]}

        return Runtime.update(home, 'messages.json', change)['messages']

    @staticmethod
    def first_today(home, now):
        """True once a local day: the weekly line's record holds the day."""
        from squire import Runtime

        day = time.strftime('%Y-%m-%d', time.localtime(now))
        return Runtime.update(home, 'weekly-note.json', lambda data: None if data.get('day') == day else {'day': day}) \
            is not None

    @staticmethod
    def advice(home, now, messages):
        """True when the advice is due now; it is then recorded as given. A
        record whose givenAt cannot be read, or lies ahead, reads as given
        now and is written again."""
        from squire import Runtime, advice_due, is_number

        path = Runtime.path(home, 'advice.json')
        limits = Runtime.read(home, 'limits.json').get('limits')
        limits = limits if isinstance(limits, list) else []
        given = []

        def change(data):
            present = os.path.lexists(path)
            at = data.get('givenAt') if present else None
            if present and (not is_number(at) or at > now + 60):
                return {'givenAt': int(now)}
            if not advice_due(limits, messages, at, now):
                return None
            given.append(now)
            return {'givenAt': int(now)}

        Runtime.update(home, 'advice.json', change)
        return bool(given)

    @classmethod
    def handover(cls, config, session, usage):
        """The handover ask or the /clear prompt due for this session, or None.
        The ask reads this conversation's own context reading only
        (squire.context_of); the usage windows stay the account's."""
        from squire import Runtime, context_of, handover_due

        if not cls.SESSION.match(session):
            return None
        note = os.path.join(config.owner_folder, 'state', 'handover', session + '.md')
        state = Runtime.read(config.home, 'handover.json')
        picked = state.get('pickedUp') if isinstance(state.get('pickedUp'), list) else []
        if note in picked:
            return None
        try:
            saved = os.path.isfile(note) and os.path.getsize(note) > 0
        except OSError:
            saved = False
        if not saved:
            sessions = state.get('sessions') if isinstance(state.get('sessions'), dict) else {}
            mine = sessions.get(session) if isinstance(sessions.get(session), dict) else {}
            compactions = mine.get('compactions') if isinstance(mine.get('compactions'), int) else 0
            context = context_of(config.home, session, usage, time.time())
            return cls.ASK.format(path=note) if handover_due(context, compactions) else None

        def change(data):
            sessions = data.get('sessions') if isinstance(data.get('sessions'), dict) else {}
            mine = dict(sessions.get(session)) if isinstance(sessions.get(session), dict) else {}
            if mine.get('clearPeriod') == mine.get('period', 0):
                return None
            mine['clearPeriod'] = mine.get('period', 0)
            sessions[session] = mine
            return {**data, 'sessions': sessions}

        return cls.CLEAR.format(path=note) if Runtime.update(config.home, 'handover.json', change) else None


class VoiceNoteNote:
    """Squire's note naming each recording the voice-notes job could not turn
    into text, with the reason it kept, that this conversation has not been
    told of (squire.VoiceNoteReasons): at the owner's message after the job
    kept it, once. A conversation that started after it was kept was told at
    its start (session-start.py). Never on a wake-up or a message that starts
    with Squire's own note's opening words."""

    @classmethod
    def handle(cls, raw):
        sys.path.insert(0, os.path.join(CORE, 'lib'))
        from squire import Config, VoiceNoteReasons

        event = json.loads(raw.decode('utf-8'))
        if not isinstance(event, dict) or event.get('hook_event_name') != 'UserPromptSubmit':
            return
        prompt, session = event.get('prompt'), event.get('session_id')
        if not isinstance(prompt, str) or not isinstance(session, str) or not session or not OwnerAnswer.own(prompt):
            return
        home = Config().home
        found = VoiceNoteReasons.found(home)
        if not found:
            return
        for line in VoiceNoteReasons.lines(VoiceNoteReasons.untold(home, session, found)):
            print(line)


class FirstConversationMark:
    """The guided first conversation's record (squire.FirstConversation),
    marked at each of the owner's own messages, never a "Squire wake-up:"
    message (Squire's own background work). It prints nothing."""

    @classmethod
    def handle(cls, raw):
        sys.path.insert(0, os.path.join(CORE, 'lib'))
        from squire import Config, FirstConversation

        event = json.loads(raw.decode('utf-8'))
        if not isinstance(event, dict) or event.get('hook_event_name') != 'UserPromptSubmit':
            return
        prompt = event.get('prompt')
        if not isinstance(prompt, str) or prompt.lstrip().startswith(UsageNotes.WAKE_UP):
            return
        FirstConversation.seen(Config().owner_folder, time.time())


if __name__ == '__main__':
    try:
        raw = sys.stdin.buffer.read()
    except Exception:
        raw = b''
    for handler in (OwnerAnswer, ReleaseNote, UsageNotes, VoiceNoteNote, FirstConversationMark):
        try:
            handler.handle(raw)
        except Exception:
            pass
    sys.exit(0)
