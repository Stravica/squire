"""How much of the owner's Claude plan is used, read from Claude Code on this
Mac and said in plain words. The session runs it when the owner asks:

    /usr/bin/python3 '<Squire home>/core/tools/plan-usage.py'
        one small headless call on the owner's plan (squire.PlanUsage), at most
        a few a day; prints the week as /usage shows it, and the last five
        hours when Claude Code gives that figure, or says it did not and
        points at /usage. The reading stays on this Mac.

    /usr/bin/python3 '<Squire home>/core/tools/plan-usage.py' off|on
        the owner's one switch: off, Squire reads nothing and points at /usage.

Never reads the Claude sign-in's secret. Standard library only; run by
/usr/bin/python3.
"""

import os
import sys
import time

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
sys.path.insert(0, os.path.join(CORE, 'lib'))

from squire import Config, PlanUsage, SquireError  # noqa: E402


def main(argv):
    try:
        config = Config()
    except SquireError as e:
        sys.stderr.write(f'Squire cannot read your plan\'s usage right now: {e}.\n')
        return 1
    if argv in (['off'], ['on']):
        PlanUsage.switch(config, argv[0])
        if argv[0] == 'off':
            print('Squire will not read your plan\'s usage from now on. To see it, ' + PlanUsage.USAGE_SCREEN + '.')
        else:
            print('Squire reads your plan\'s usage again when you ask, at most a few times a day.')
        return 0
    if argv:
        sys.stderr.write('Use: plan-usage.py [off|on]\n')
        return 2
    now = time.time()
    snapshot, why = PlanUsage.read(config, now)
    print(PlanUsage.words(snapshot, why, now))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
