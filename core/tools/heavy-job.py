"""Squire's one job command, for the start of a big job (deep research,
building an app, building a site, video and audio work):

    /usr/bin/python3 '<Squire home>/core/tools/heavy-job.py' research|app|site|media

It says which big job starts and how much of the owner's plan is used, as
the last usage reading on this Mac gives it (the status line's, or the plan
usage reader's), with the pacing note above 70% of the week or 80% of the
five hours: the session tells the owner what the job will use before it
starts. It reads nothing new from Claude Code and exits 0.
"""

import os
import sys
import time

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
sys.path.insert(0, os.path.join(CORE, 'lib'))

from squire import (HEAVY_JOBS, WINDOWS, Config, PlanUsage, SquireError, paced_windows,  # noqa: E402
                    percent_words, read_usage, reset_words)


def usage_words(home, now):
    """The plan's usage in plain words, from the last reading kept on this Mac."""
    usage = read_usage(home, now) if home else None
    if usage is None:
        return ('Squire has no recent reading of the plan\'s usage. Ask how much of the plan is used to read it, or '
                + PlanUsage.USAGE_SCREEN + '.')
    shown = [f'{name} is at {percent_words(usage[key]["usedPercent"])} and resets {reset_words(usage[key]["resetsAt"], now)}'
             for key, name, _ in WINDOWS if usage.get(key)]
    words = 'Usage of the plan now: ' + ('; '.join(shown) if shown else 'no window can be read right now') + '.'
    for key, name, window in paced_windows(usage):
        line = next(limit for k, _, limit in WINDOWS if k == key)
        words += (f' {name[0].upper() + name[1:]} is above {percent_words(line)}: this job could wait until it resets '
                  f'{reset_words(window["resetsAt"], now)}.')
    return words


def main(argv):
    if len(argv) != 1 or argv[0] not in HEAVY_JOBS:
        sys.stderr.write('give the kind of big job: research, app, site or media\n')
        return 2
    try:
        home = Config().home
    except SquireError:
        home = None
    print(f'Big job: {HEAVY_JOBS[argv[0]]}. {usage_words(home, time.time())}')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
