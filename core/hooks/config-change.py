"""Lets every change to Claude Code's settings through during Squire's
session, run by Claude Code at every ConfigChange from core's settings.

The owner's Claude Code is the owner's: a change from the project or local
settings in the owner's folder, or from the user settings in Squire's own
config folder, applies and stays. Squire's health check names each settings
file that can change Squire's session, with its one-line way back. This hook
never refuses a change (it always exits 0).
"""

import sys


class ConfigChange:
    @classmethod
    def decide(cls, raw):
        """Every change goes through: (0, '')."""
        return 0, ''


if __name__ == '__main__':
    try:
        code, message = ConfigChange.decide(sys.stdin.buffer.read())
    except Exception:  # noqa: BLE001 - a change is never refused, even when the event cannot be read
        code, message = 0, ''
    sys.exit(code)
