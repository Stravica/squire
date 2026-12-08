"""Squire's approvals command: the owner's switch for each of the five safe
defaults Squire asks about first, and the session withdrawing a request it
no longer needs. The session runs it as one command:

    /usr/bin/python3 '<Squire home>/core/tools/approvals.py' off|on send|money|live|secret|join
    /usr/bin/python3 '<Squire home>/core/tools/approvals.py' list
    /usr/bin/python3 '<Squire home>/core/tools/approvals.py' withdraw <request>

The five: send (sending the owner's things out), money (spending money),
live (putting a site or app live), secret (a password or key into the
conversation) and join (acting out in the world in a job that has read words
from elsewhere and the owner's private things). off switches that ask off:
the safety floor asks the owner first, saying once what it protects, and
from then on Squire does it without asking, each such run kept in Squire's
record. on switches it back on. Both are kept as asksOff in Squire's config
(squire.json in the Squire home), the rest of the file as it was. list says
which are off.

withdraw: the withdrawal itself is the safety floor's: it lets this one
command run with no yes (a withdrawal answers nothing) and, as it does,
records in the approvals ledger that the request, open in that job, is
withdrawn. This command reads the ledger and says in one line whether the
request is withdrawn: exit 0 when it is, 1 when it is not.

Exit 2 when the words are none of these. Standard library only; run by
/usr/bin/python3.
"""

import os
import re
import sys

sys.dont_write_bytecode = True
CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
sys.path.insert(0, os.path.join(CORE, 'lib'))

from squire import Config, Ledger, Records, SquireError  # noqa: E402

REQUEST = re.compile(r'r-[0-9]{1,9}')
SETTING = 'asksOff'
ASKS = {
    'send': 'sending your things out',
    'money': 'spending money',
    'live': 'putting a site or app live',
    'secret': 'bringing a password or key into the conversation',
    'join': 'acting out in the world after reading words from elsewhere and your private things',
}
USAGE = ('Squire\'s approvals command takes off or on and one of send, money, live, secret or join; or list; or '
         'withdraw and one request, such as r-2.')


def switched_off(config):
    off = config.data.get(SETTING) if isinstance(config.data, dict) else None
    return [name for name in ASKS if isinstance(off, list) and name in off]


def switch(verb, name):
    """Switches one ask off or on in Squire's config; its exit status."""
    try:
        config = Config()
    except SquireError as e:
        print(f'Squire could not read its config, so nothing changed: {e}.', file=sys.stderr)
        return 1
    off = switched_off(config)
    off = sorted(set(off) | {name}) if verb == 'off' else [n for n in off if n != name]
    data = dict(config.data)
    data[SETTING] = off
    try:
        Records.write(config.path, data)
    except OSError as e:
        print(f'Squire could not write its config, so nothing changed ({type(e).__name__}).', file=sys.stderr)
        return 1
    if verb == 'off':
        print(f'Squire no longer asks before {ASKS[name]}. To have it ask again: approvals.py on {name}.')
    else:
        print(f'Squire asks again before {ASKS[name]}.')
    return 0


def listed():
    try:
        off = switched_off(Config())
    except SquireError as e:
        print(f'Squire could not read its config: {e}.', file=sys.stderr)
        return 1
    if not off:
        print('All five of Squire\'s asks are on.')
    else:
        print('Switched off: ' + '; '.join(f'{name} ({ASKS[name]})' for name in off) + '.')
    return 0


def withdraw(request):
    try:
        ledger = Ledger.read_shared(Config().ledger_path)
    except SquireError:
        ledger = None
    if ledger is None:
        print(f'Squire could not read the approvals ledger, so it cannot say whether request {request} is withdrawn.',
              file=sys.stderr)
        return 1
    if ledger.withdrawn(request):
        print(f'Request {request} is withdrawn: it is never listed to the owner nor answered.')
        return 0
    print(f'Request {request} is not withdrawn: the safety floor withdraws only a request still open in the job '
          'that withdraws it.', file=sys.stderr)
    return 1


def main(argv):
    """The command's exit status, its one line printed."""
    if len(argv) == 2 and argv[0] in ('off', 'on') and argv[1] in ASKS:
        return switch(argv[0], argv[1])
    if argv == ['list']:
        return listed()
    if len(argv) == 2 and argv[0] == 'withdraw' and REQUEST.fullmatch(argv[1]):
        return withdraw(argv[1])
    print(USAGE, file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
