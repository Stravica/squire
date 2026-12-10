"""Squire's speech helper, built on the owner's Mac: the one function that
builds it, which set-up calls once core is laid down, and Squire's
transcription calls on first use whenever the built helper is absent or the
digest kept beside it is not the Swift source's.

Only the Swift source ships, in core (core/lib/speech-helper.swift, covered by
the signed manifest like every file in core). The helper is built with
Apple's command line tools (swiftc, through xcrun of the active developer
folder xcode-select names), with an Info.plist of its own embedded so the
Mac's speech service sees one stable identity, into the Squire home's
state/speech-helper/, the source's digest kept beside it. Never into the
installed core, and never into the owner's folder.

Below macOS 26, without the command line tools, or when the build fails,
nothing is built and the reason is given: Squire's transcription then gives
the outcome of a Mac that cannot recognise speech on the Mac itself, and
sends nothing anywhere. Nothing is downloaded or installed for it.

Squire's Voice Memos helper (core/lib/voice-memos.swift) is built the same
way, as a small app of its own signed on the Mac with one stable identity,
into the Squire home's state/voice-memos/ (VoiceMemos below): it copies each
new recording from the Voice Memos folder the owner picked into the Voice
notes folder, and its last status is put in plain words here. Nothing is
ever granted to Python.

Standard library only; run by /usr/bin/python3.
"""

import glob
import hashlib
import json
import os
import plistlib
import re
import shutil
import subprocess
import tempfile

from squire import System

CORE = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
SOURCE = os.path.join(CORE, 'lib', 'speech-helper.swift')


class SpeechHelper:
    """Builds, finds and names Squire's speech helper in the Squire home."""

    FOLDER = os.path.join('state', 'speech-helper')
    BINARY = 'speech-helper'
    DIGEST = 'source.sha256'
    IDENTIFIER = 'com.stravica.squire.speech-helper'
    LOWEST = 26
    ASK_WITHIN = 30
    BUILD_WITHIN = 600

    @classmethod
    def folder(cls, home):
        return os.path.join(home, cls.FOLDER)

    @staticmethod
    def digest():
        """The Swift source's SHA-256, or None when it cannot be read."""
        try:
            with open(SOURCE, 'rb') as f:
                return hashlib.sha256(f.read()).hexdigest()
        except OSError:
            return None

    @classmethod
    def ready(cls, home):
        """The built helper's path when it is there, can be run, and was built
        from the source core holds now; else None."""
        folder = cls.folder(home)
        binary = os.path.join(folder, cls.BINARY)
        try:
            with open(os.path.join(folder, cls.DIGEST), encoding='ascii') as f:
                kept = f.read(128).strip()
        except (OSError, ValueError):
            return None
        source = cls.digest()
        if not source or kept != source or not os.path.isfile(binary) or not os.access(binary, os.X_OK):
            return None
        return binary

    @classmethod
    def ask(cls, argv):
        """A command of the Mac's own: (exit code, stdout), or (None, '')."""
        try:
            r = subprocess.run(argv, cwd='/', env=System.env(), stdin=subprocess.DEVNULL, capture_output=True,
                               text=True, timeout=cls.ASK_WITHIN)
        except (OSError, subprocess.SubprocessError, ValueError):
            return None, ''
        return r.returncode, r.stdout.strip()

    @classmethod
    def why_not(cls):
        """(the swiftc to build with, the SDK or None, None), or (None, None,
        the reason it cannot be built on this Mac)."""
        code, version = cls.ask([System.command('/usr/bin/sw_vers'), '-productVersion'])
        major = re.match(r'^(\d+)', version or '')
        if code != 0 or not major:
            return None, None, 'Squire could not read this Mac\'s version of macOS'
        if int(major.group(1)) < cls.LOWEST:
            return None, None, f'this Mac runs macOS {version}, and recognising speech on the Mac itself needs ' \
                               f'macOS {cls.LOWEST} or later'
        code, developer = cls.ask([System.command('/usr/bin/xcode-select'), '-p'])
        if code != 0 or not developer or not os.path.isdir(developer):
            return None, None, 'Apple\'s command line tools are not on this Mac'
        code, swiftc = cls.ask([System.command('/usr/bin/xcrun'), '--find', 'swiftc'])
        if code != 0 or not swiftc or not os.path.isfile(swiftc):
            return None, None, 'Apple\'s command line tools on this Mac have no Swift compiler'
        return swiftc, cls.sdk(developer), None

    @classmethod
    def sdk(cls, developer):
        """The newest macOS 26 SDK the developer folder carries, or None: in
        the command line tools' layout (<developer>/SDKs), in Xcode's
        (<developer>/Platforms/MacOSX.platform/Developer/SDKs), or else the
        one Apple's own xcrun names for macOS, when its version is 26 or
        later. Without one, swiftc cannot load its standard library."""
        for folder in (os.path.join(developer, 'SDKs'),
                       os.path.join(developer, 'Platforms', 'MacOSX.platform', 'Developer', 'SDKs')):
            sdks = sorted(glob.glob(os.path.join(folder, f'MacOSX{cls.LOWEST}*.sdk')))
            if sdks:
                return sdks[-1]
        xcrun = System.command('/usr/bin/xcrun')
        code, version = cls.ask([xcrun, '--sdk', 'macosx', '--show-sdk-version'])
        major = re.match(r'^(\d+)', version or '')
        if code != 0 or not major or int(major.group(1)) < cls.LOWEST:
            return None
        code, path = cls.ask([xcrun, '--sdk', 'macosx', '--show-sdk-path'])
        return path if code == 0 and path and os.path.isdir(path) else None

    @classmethod
    def build(cls, home):
        """(the built helper's path, None), or (None, the reason it could not
        be built). The build happens in a folder of its own beside the
        helper's and is moved into place whole, the source's digest written
        last."""
        source = cls.digest()
        if not source:
            return None, 'Squire\'s speech helper source is missing from its core'
        swiftc, sdk, reason = cls.why_not()
        if reason:
            return None, reason
        folder = cls.folder(home)
        try:
            os.makedirs(folder, mode=0o700, exist_ok=True)
            work = tempfile.mkdtemp(prefix='.build-', dir=folder)
        except OSError as e:
            return None, f'Squire could not make a folder for its speech helper ({e.strerror or type(e).__name__})'
        try:
            info = os.path.join(work, 'Info.plist')
            with open(info, 'wb') as f:
                plistlib.dump({'CFBundleIdentifier': cls.IDENTIFIER, 'CFBundleName': 'Squire speech helper',
                               'CFBundleVersion': source[:12],
                               'NSSpeechRecognitionUsageDescription':
                                   'Squire turns your own recordings into text on this Mac; nothing leaves it.'}, f)
            built = os.path.join(work, cls.BINARY)
            argv = [swiftc, '-O', '-parse-as-library', '-module-cache-path', os.path.join(work, 'cache')]
            if sdk:
                argv += ['-sdk', sdk]
            argv += [SOURCE, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist',
                     '-Xlinker', info, '-o', built]
            try:
                r = subprocess.run(argv, cwd=work, env=System.env(), stdin=subprocess.DEVNULL, capture_output=True,
                                   text=True, timeout=cls.BUILD_WITHIN)
            except (OSError, subprocess.SubprocessError) as e:
                return None, f'Squire\'s speech helper could not be built on this Mac ({type(e).__name__})'
            if r.returncode != 0 or not os.path.isfile(built):
                return None, 'Squire\'s speech helper could not be built on this Mac with its command line tools'
            target = os.path.join(folder, cls.BINARY)
            try:
                os.chmod(built, 0o700)
                try:
                    os.unlink(os.path.join(folder, cls.DIGEST))
                except FileNotFoundError:
                    pass
                os.replace(built, target)
                with open(os.path.join(work, cls.DIGEST), 'w', encoding='ascii') as f:
                    f.write(source + '\n')
                os.replace(os.path.join(work, cls.DIGEST), os.path.join(folder, cls.DIGEST))
            except OSError as e:
                return None, f'Squire could not keep its speech helper ({e.strerror or type(e).__name__})'
            return target, None
        finally:
            shutil.rmtree(work, ignore_errors=True)

    @classmethod
    def find(cls, home):
        """The helper built from the current source, built now when it is
        absent or older: (path, None) or (None, reason)."""
        ready = cls.ready(home)
        if ready:
            return ready, None
        return cls.build(home)


class VoiceMemos:
    """Squire's Voice Memos helper (core/lib/voice-memos.swift), built on the
    owner's Mac as a small app of its own in the Squire home's
    state/voice-memos/, beside what it keeps there: the access the Mac gave
    when the owner picked the Voice Memos folder (bookmark, picked.json), what
    it has copied (seen.json), and its last status (status.json). The app is
    signed on the Mac with one stable identity, its bundle identifier, so the
    access the owner gives it is the app's and lasts; it is built again only
    when its source changes. Nothing is ever granted to Python."""

    SOURCE = os.path.join(CORE, 'lib', 'voice-memos.swift')
    FOLDER = os.path.join('state', 'voice-memos')
    APP = 'Squire Voice Memos.app'
    EXECUTABLE = 'squire-voice-memos'
    DIGEST = 'source.sha256'
    IDENTIFIER = 'com.stravica.squire.voice-memos'
    BOOKMARK = 'bookmark'
    PICKED = 'picked.json'
    STATUS = 'status.json'
    # The helper's last status in plain words, by its state.
    SAID = {
        'on': 'Squire fetches each new recording from your Voice Memos folder into your Voice notes folder, where it '
              'is turned into text on this Mac.',
        'none': 'No Voice Memos folder has been picked yet, so Squire fetches nothing from Voice Memos; pick the '
                'Voice Memos folder when Squire asks.',
        'lost': 'Squire can no longer read your Voice Memos folder, so new recordings there are not fetched; pick the '
                'Voice Memos folder again when Squire asks.',
    }

    @classmethod
    def folder(cls, home):
        return os.path.join(home, cls.FOLDER)

    @classmethod
    def app(cls, home):
        return os.path.join(cls.folder(home), cls.APP)

    @classmethod
    def executable(cls, home):
        return os.path.join(cls.app(home), 'Contents', 'MacOS', cls.EXECUTABLE)

    @classmethod
    def digest(cls):
        """The Swift source's SHA-256, or None when it cannot be read."""
        try:
            with open(cls.SOURCE, 'rb') as f:
                return hashlib.sha256(f.read()).hexdigest()
        except OSError:
            return None

    @classmethod
    def ready(cls, home):
        """The built app's path when it is there, can be run, and was built
        from the source core holds now; else None."""
        try:
            with open(os.path.join(cls.folder(home), cls.DIGEST), encoding='ascii') as f:
                kept = f.read(128).strip()
        except (OSError, ValueError):
            return None
        source = cls.digest()
        exe = cls.executable(home)
        if not source or kept != source or not os.path.isfile(exe) or not os.access(exe, os.X_OK):
            return None
        return cls.app(home)

    @classmethod
    def build(cls, home):
        """(the built app's path, None), or (None, the reason it could not be
        built). Built in a folder of its own beside the app, signed there, and
        moved into place whole, the source's digest written last; an app built
        before is put back when the new one cannot be moved into place."""
        source = cls.digest()
        if not source:
            return None, 'Squire\'s Voice Memos helper source is missing from its core'
        swiftc, sdk, reason = SpeechHelper.why_not()
        if reason:
            return None, reason
        folder = cls.folder(home)
        try:
            os.makedirs(folder, mode=0o700, exist_ok=True)
            work = tempfile.mkdtemp(prefix='.build-', dir=folder)
        except OSError as e:
            return None, f'Squire could not make a folder for its Voice Memos helper ({e.strerror or type(e).__name__})'
        try:
            bundle = os.path.join(work, cls.APP)
            macos = os.path.join(bundle, 'Contents', 'MacOS')
            try:
                os.makedirs(macos, mode=0o755)
                with open(os.path.join(bundle, 'Contents', 'Info.plist'), 'wb') as f:
                    plistlib.dump({'CFBundleIdentifier': cls.IDENTIFIER, 'CFBundleName': 'Squire',
                                   'CFBundleDisplayName': 'Squire', 'CFBundleExecutable': cls.EXECUTABLE,
                                   'CFBundlePackageType': 'APPL', 'CFBundleVersion': source[:12],
                                   'CFBundleShortVersionString': '1', 'LSUIElement': True}, f)
            except OSError as e:
                return None, f'Squire could not make its Voice Memos helper ({e.strerror or type(e).__name__})'
            built = os.path.join(macos, cls.EXECUTABLE)
            argv = [swiftc, '-O', '-parse-as-library', '-module-cache-path', os.path.join(work, 'cache')]
            if sdk:
                argv += ['-sdk', sdk]
            argv += [cls.SOURCE, '-o', built]
            try:
                r = subprocess.run(argv, cwd=work, env=System.env(), stdin=subprocess.DEVNULL, capture_output=True,
                                   text=True, timeout=SpeechHelper.BUILD_WITHIN)
            except (OSError, subprocess.SubprocessError) as e:
                return None, f'Squire\'s Voice Memos helper could not be built on this Mac ({type(e).__name__})'
            if r.returncode != 0 or not os.path.isfile(built):
                return None, 'Squire\'s Voice Memos helper could not be built on this Mac with its command line tools'
            # One stable identity: the designated requirement is the bundle
            # identifier alone, so the access the owner gives outlives a build.
            code, _ = SpeechHelper.ask([System.command('/usr/bin/codesign'), '--force', '--sign', '-',
                                        '--identifier', cls.IDENTIFIER, '--requirements',
                                        f'=designated => identifier "{cls.IDENTIFIER}"', bundle])
            if code != 0:
                return None, 'Squire\'s Voice Memos helper could not be signed on this Mac'
            target = cls.app(home)
            previous = os.path.join(work, 'previous.app')
            try:
                try:
                    os.unlink(os.path.join(folder, cls.DIGEST))
                except FileNotFoundError:
                    pass
                if os.path.lexists(target):
                    os.rename(target, previous)
                try:
                    os.rename(bundle, target)
                except OSError:
                    if os.path.lexists(previous) and not os.path.lexists(target):
                        os.rename(previous, target)
                    raise
                with open(os.path.join(work, cls.DIGEST), 'w', encoding='ascii') as f:
                    f.write(source + '\n')
                os.replace(os.path.join(work, cls.DIGEST), os.path.join(folder, cls.DIGEST))
            except OSError as e:
                return None, f'Squire could not keep its Voice Memos helper ({e.strerror or type(e).__name__})'
            return target, None
        finally:
            shutil.rmtree(work, ignore_errors=True)

    @classmethod
    def find(cls, home):
        """The app built from the current source, built now when it is absent
        or older: (path, None) or (None, reason)."""
        ready = cls.ready(home)
        if ready:
            return ready, None
        return cls.build(home)

    @classmethod
    def picked(cls, home):
        """True once the owner has picked a folder (the access is kept)."""
        return os.path.isfile(os.path.join(cls.folder(home), cls.BOOKMARK))

    @classmethod
    def status(cls, home):
        """The helper's last status: a dict with state ('on', 'none' or
        'lost') and reason, or {} when it has never run or its status cannot
        be read."""
        try:
            with open(os.path.join(cls.folder(home), cls.STATUS), encoding='utf-8') as f:
                got = json.load(f)
        except (OSError, ValueError):
            return {}
        return got if isinstance(got, dict) else {}

    @classmethod
    def said(cls, home):
        """The helper's last status in plain words (on; no folder picked yet;
        access lost, pick again), or None when it has never run or its status
        cannot be read."""
        state = cls.status(home).get('state')
        return cls.SAID.get(state) if isinstance(state, str) else None

    @classmethod
    def copy_argv(cls, home, notes):
        """The helper's copy step, one pass, as an argument list: the app's
        executable, copy, the state folder and the Voice notes folder."""
        return [cls.executable(home), 'copy', cls.folder(home), notes]

    @classmethod
    def start_copy(cls, home, notes):
        """The one seam that starts the helper's copy step for the Voice notes
        folder notes: (True, None) once it is started, or (False, the reason in
        plain words). The minute job and set-up call it once the way of
        starting it is wired; until then nothing calls it and it starts
        nothing.

        macOS gives a background job no one-click prompt, so the copy step
        reads the Voice Memos folder only with the access the owner gave the
        app at the pick. Three ways of starting it as a background job; the
        owner's Mac shows which one keeps that access:
          straight from launchd: Squire's agent runs the app's executable
            itself, with copy, the state folder and the Voice notes folder,
            every 60 seconds; lay-down writes that agent, and this seam then
            only builds the app, for set-up;
          as Python's child: the minute job runs copy_argv(home, notes) with
            subprocess.run;
          through the Mac's open: /usr/bin/open -W -g -j -n -a with the app,
            then --args and copy_argv(home, notes) without its first item.
        None is wired yet."""
        app, why = cls.find(home)
        if not app:
            return False, why
        # Not wired: the way of starting that holds goes here.
        return False, 'Squire does not start its Voice Memos helper yet'
