"""Squire's versions command: versions of the owner's files and folders,
kept on this Mac only, and an earlier one put back on request. The session
runs it as one command, the file or folder in quotes:

    /usr/bin/python3 '<Squire home>/core/tools/versions.py' keep '<file or folder>'
    /usr/bin/python3 '<Squire home>/core/tools/versions.py' list '<file or folder>'
    /usr/bin/python3 '<Squire home>/core/tools/versions.py' back '<file or folder>' [<number>]

keep copies the file or folder as it is now into a new version, numbered
from 1. list prints one line for each version kept, oldest first, each led
by its number. back puts it back as that version was (with no number, the
newest version that differs from it now: "put it back"); it first keeps, as
a version of its own, any change made since it was last kept or put back,
so going back never loses work, and every version kept so far stays, so a
later one can be put back too. A file or folder that was removed comes back
the same way.

Squire's safety floor keeps a version by itself before Squire's Claude
changes or removes a file or folder in the owner's folder; a file outside
it has no kept version.

The versions are kept in the Squire home, under versions/, one place for
each path; nothing is sent anywhere. A path with nothing there and nothing
kept, a version that was not kept or a verb it does not take is refused: it
says why, exits 1 and changes nothing.

Standard library only; run by /usr/bin/python3.
"""

import os
import sys
import time

sys.dont_write_bytecode = True
CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
sys.path.insert(0, os.path.join(CORE, 'lib'))

from squire import Config, SquireError, Versions  # noqa: E402

USAGE = ('Squire\'s versions command takes: keep \'<file or folder>\', list \'<file or folder>\', or back '
         '\'<file or folder>\' and, if you want an older one, its number')
Refused = Versions.Refused


def run(config, argv):
    """What the command says, in one or more lines."""
    if len(argv) == 2 and argv[0] in ('keep', 'list', 'back'):
        verb, path, number = argv[0], argv[1], None
    elif len(argv) == 3 and argv[0] == 'back':
        verb, path, number = argv
    else:
        raise Refused(USAGE)
    if number is not None and (not number.isdigit() or not number.isascii()):
        raise Refused(f'{number} is not a version number')
    versions = Versions(config.home, path)
    if verb == 'keep':
        return f'Kept version {versions.keep("kept")} of {versions.path}, on this Mac.'
    if verb == 'list':
        if not versions.record['versions']:
            return f'No versions of {versions.path} are kept yet.'
        lines = []
        for v in versions.record['versions']:
            when = time.strftime('%Y-%m-%d %H:%M', time.localtime(v.get('at', 0)))
            now = ' (it is as this version)' if v['number'] == versions.record.get('current') \
                and os.path.lexists(versions.path) and not versions.changed() else ''
            lines.append(f'{v["number"]}  {when}  {v.get("why", "kept")}{now}')
        return '\n'.join(lines)
    put, kept = versions.back(None if number is None else int(number))
    first = f'Kept the changes since the last keep as version {kept}, then ' if kept else ''
    return f'{first}{"p" if kept else "P"}ut {versions.path} back as it was at version {put}.'


def main(argv):
    try:
        print(run(Config(), argv))
        return 0
    except Refused as e:
        sys.stderr.write(f'Squire did not change any versions: {e}.\n')
        return 1
    except SquireError as e:
        sys.stderr.write(f'Squire did not change any versions: {e}.\n')
        return 2
    except Exception as e:
        sys.stderr.write(f'Squire did not change any versions: the command failed ({type(e).__name__}).\n')
        return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
