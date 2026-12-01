"""Squire's approvals command: the session withdrawing a request for the
owner's yes that it no longer needs. The session runs it as one command:

    /usr/bin/python3 '<Squire home>/core/tools/approvals.py' withdraw <request>

The withdrawal itself is the safety floor's: it lets this one command run
with no yes (a withdrawal answers nothing) and, as it does, records in the
approvals ledger that the request, open in that job, is withdrawn. From then
on the request is never listed to the owner nor answered; the same action
asked again raises a new request. This command reads the ledger and says in
one line whether the request is withdrawn: exit 0 when it is, 1 when it is
not (the floor withdraws only a request open in the job that runs this), 2
when it was not given withdraw and one request.

Standard library only; run by /usr/bin/python3.
"""

import os
import re
import sys

sys.dont_write_bytecode = True
CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
sys.path.insert(0, os.path.join(CORE, 'lib'))

from squire import Config, Ledger, SquireError  # noqa: E402

REQUEST = re.compile(r'r-[0-9]{1,9}')
USAGE = 'Squire\'s approvals command takes the word withdraw and one request, such as r-2.'


def main(argv):
    """The command's exit status, its one line printed."""
    if len(argv) != 2 or argv[0] != 'withdraw' or not REQUEST.fullmatch(argv[1]):
        print(USAGE, file=sys.stderr)
        return 2
    request = argv[1]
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


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
