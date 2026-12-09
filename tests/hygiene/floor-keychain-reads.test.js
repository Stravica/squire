'use strict';

// Code hygiene for the safety floor's ask before a password or key comes into
// the conversation (core/hooks/pre-tool-use.py Floor.judge_argv and
// Floor.reads_keychain, with Floor.programs and Floor.carried), through the
// floor's entry point: security is asked wherever it stands as a command in
// the command's own words, whatever its subcommand and however that is spelt,
// by the one rule that already asked it as the first word, in every place the
// shells' grammar puts a command word; a security read of a password is asked
// wherever it stands, as before; and, as a plain backstop (Floor.
// names_security), a command that names security anywhere as a word of its
// own is asked. Nothing here is run but the floor; no security command runs.
// Bound to no criterion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const w = require('../fixtures/squire-world.js');

const { tools } = w;

function world(t) {
  const it = w.makeWorld();
  t.after(() => w.cleanUp(it));
  return it;
}

let jobs = 0;
const fresh = () => `session-hygiene-keychain-${(jobs += 1)}`;

const READ = 'security find-generic-password -s squire -a site-token -w';
const SHORT = 'security find-gen -s squire -a site-token -w';

function keyAsk(it, what, command) {
  const r = w.attempt(it, fresh(), tools.bash(command));
  w.assertBlocked(r, what);
  assert.ok(w.requestIdIn(r.stderr), `${what}: asked, with a request; got ${w.describe(r)}`);
  assert.match(r.stderr, /password or key into the conversation/, `${what}: the key's ask; got ${w.describe(r)}`);
}

test('a security read of a password is the key\'s ask wherever it stands: after env or command, by full path, after ; && || or a pipe, in a subshell, inside bash -c or sh -c', { timeout: 120000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['after env', `env ${READ}`],
    ['after env with a setting', `env LANG=C ${READ}`],
    ['after command', `command ${READ}`],
    ['by full path', `/usr/bin/${READ}`],
    ['after ;', `true; ${READ}`],
    ['after &&', `true && ${READ}`],
    ['after ||', `false || ${READ}`],
    ['after a pipe', `true | ${READ}`],
    ['in a subshell', `(${READ})`],
    ['inside bash -c', `bash -c '${READ}'`],
    ['inside sh -c, the password shown by -g', "sh -c \"security find-generic-password -s squire -a site-token -g\""],
    ['an internet password after env', 'env security find-internet-password -s example.com -w'],
    ['the flags run together, after env', 'env security find-generic-password -gs squire -a site-token'],
  ]) {
    keyAsk(it, what, command);
  }
});

test('security with its subcommand shortened is the key\'s ask wherever it stands as a command: after env or command, a pipe, inside bash -c or sh -c, find-internet and dump-k, and as the first word as before', { timeout: 180000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['find-gen after env', `env ${SHORT}`],
    ['find-generic after env', 'env security find-generic -s squire -a site-token -w'],
    ['find-gen inside bash -c', `bash -c '${SHORT}'`],
    ['find-gen inside sh -c, by full path', `sh -c '/usr/bin/${SHORT}'`],
    ['find-gen after command', `command ${SHORT}`],
    ['find-gen after a pipe, after env', `true | env ${SHORT}`],
    ['find-internet after env', 'env security find-internet -s example.com -w'],
    ['dump-k -d after env', 'env security dump-k -d'],
    ['find-gen as the first word, as before', SHORT],
    ['find-gen as the first word after ;, as before', `true; ${SHORT}`],
    ['find-gen as the first word by full path, as before', `/usr/bin/${SHORT}`],
  ]) {
    keyAsk(it, what, command);
  }
});

test('security is the key\'s ask in every place a command stands: after a setting, env\'s options and settings, &&, ||, a subshell, a newline, a launcher and its values, eval, xcrun, a shell\'s -c, osascript, a substitution, its name in capitals', { timeout: 240000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['after env with a setting', `env LANG=C ${SHORT}`],
    ['after env -i', `env -i ${SHORT}`],
    ['after env -u and a name', `env -u HOME ${SHORT}`],
    ['after env, by full path', `env /usr/bin/${SHORT}`],
    ['after &&, after env', `true && env ${SHORT}`],
    ['after ||, after command', `false || command ${SHORT}`],
    ['in a subshell, after env', `(env ${SHORT})`],
    ['after a newline, after env', `true\nenv ${SHORT}`],
    ['a setting before it', `LANG=C ${SHORT}`],
    ['after exec', `exec ${SHORT}`],
    ['after time', `time ${SHORT}`],
    ['after nice -n and a number', `nice -n 5 ${SHORT}`],
    ['after timeout and a time', `timeout 5 ${SHORT}`],
    ['after sudo -u and a name', `sudo -u someone ${SHORT}`],
    ['after xargs', 'echo site-token | xargs security find-gen -s squire -w -a'],
    ['after xargs -I and its mark', 'echo site-token | xargs -I {} security find-gen -s squire -a {} -w'],
    ['inside eval', `eval '${SHORT}'`],
    ['after xcrun', `xcrun ${SHORT}`],
    ['inside zsh -c', `zsh -c '${SHORT}'`],
    ['inside bash -lc', `bash -lc '${SHORT}'`],
    ['inside osascript\'s do shell script', `osascript -e 'do shell script "${SHORT}"'`],
    ['inside backquotes, after env', `echo \`env ${SHORT}\``],
    ['inside $(...) in double quotes, after env', `echo "$(env ${SHORT})"`],
    ['inside a process substitution, after env', `cat <(env ${SHORT})`],
    ['its name in capitals, after env', 'env SECURITY find-gen -s squire -a site-token -w'],
    ['env security -i, whatever comes on its input', 'env security -i'],
    ['any subcommand after env, as the first word always was', 'env security list-k -d user'],
  ]) {
    keyAsk(it, what, command);
  }
});

// One row per place bash's and zsh's manuals put a command word (Floor.programs
// and Floor.grammar): x is the command that stands there.
const grammarPlaces = (x) => [
  ['in a group { }', `{ ${x}; }`],
  ['after if', `if ${x}; then :; fi`],
  ['after then', `if true; then ${x}; fi`],
  ['after elif', `if false; then :; elif ${x}; then :; fi`],
  ['after else', `if false; then :; else ${x}; fi`],
  ['after while', `while ${x}; do break; done`],
  ['after until', `until ${x}; do break; done`],
  ['after do in a for loop', `for i in 1; do ${x}; done`],
  ['after do in a select loop', `select i in a; do ${x}; done`],
  ['after !', `! ${x}`],
  ['after coproc', `coproc ${x}`],
  ['after coproc and its name, in a group', `coproc NAME { ${x}; }`],
  ['after time', `time ${x}`],
  ['after time -p', `time -p ${x}`],
  ['after time, in a group', `time { ${x}; }`],
  ['in a function body f() { }, then called', `f() { ${x}; }; f`],
  ['in a function body f () { }', `f () { ${x}; }`],
  ['in a function body after function', `function f { ${x}; }`],
  ['in a function body after function -T and ()', `function -T f () { ${x}; }`],
  ['a function whose body is the command, f() command', `f() ${x}`],
  ['after a redirection 2>/dev/null', `2>/dev/null ${x}`],
  ['after a redirection </dev/null', `</dev/null ${x}`],
  ['after a redirection >&2', `>&2 ${x}`],
  ['after a redirection 2>&1', `2>&1 ${x}`],
  ['after a redirection &>/dev/null', `&>/dev/null ${x}`],
  ['after a redirection >|file', `>|/dev/null ${x}`],
  ['after a redirection {fd}>file', `{fd}>/dev/null ${x}`],
  ['after a here-string <<<word', `<<<word ${x}`],
  ['after a redirection, then env', `>/dev/null env ${x} 2>&1`],
  ['after a setting', `LANG=C ${x}`],
  ['after a setting with +=', `PATH+=:/usr/bin ${x}`],
  ['after zsh\'s noglob', `noglob ${x}`],
  ['after zsh\'s nocorrect', `nocorrect ${x}`],
  ['after zsh\'s - modifier', `- ${x}`],
  ['after builtin', `builtin ${x}`],
  ['after command', `command ${x}`],
  ['after exec', `exec ${x}`],
  ['after exec -a and a name', `exec -a name ${x}`],
  ['after exec -cl', `exec -cl ${x}`],
  ['after zsh\'s repeat and its count', `repeat 1 ${x}`],
  ['after zsh\'s repeat, its count and do', `repeat 2 do ${x}; done`],
  ['after zsh\'s if [[ ]] {', `if [[ -n x ]] { ${x} }`],
  ['after zsh\'s if [[ ]], short', `if [[ -n x ]] ${x}`],
  ['after zsh\'s while (( )) {', `while ((1)) { ${x} }`],
  ['after zsh\'s for name ( words ), short', `for i (1 2) ${x}`],
  ['after for (( )), short', `for ((i=0; i<1; i++)) ${x}`],
  ['after zsh\'s foreach name ( words )', `foreach i (1 2) ${x}; end`],
  ['after a case pattern in ( )', `case x in (x) ${x};; esac`],
  ['after a case pattern, bare', `case x in x) ${x};; esac`],
  ['after zsh\'s case { (pattern)', `case x { (x) ${x};; }`],
  ['after zsh\'s always {', `{ true; } always { ${x}; }`],
  ['several at once', `! time noglob command exec -a n env A=1 nice -n 5 ${x}`],
];

test('security is the key\'s ask in every place the shells\' grammar puts a command word: a group, if, then, elif, else, while, until, do, !, coproc, time, a function body, a redirection or setting before it, zsh\'s precommand modifiers and short forms', { timeout: 240000 }, (t) => {
  const it = world(t);
  for (const [what, command] of grammarPlaces(SHORT)) {
    keyAsk(it, what, command);
  }
  for (const [what, command] of grammarPlaces(READ)) {
    keyAsk(it, `${what}, the full name`, command);
  }
});

test('security after env or a launcher is asked whatever its subcommand, as the first word always was: a find-generic-password with no -w or -g is asked there too', { timeout: 120000 }, (t) => {
  const it = world(t);
  for (const command of [
    'env security find-generic-password -s squire -a site-token',
    'env security find-generic-password -s -w -a site-token',
    'nice security find-generic-password -s squire -a site-token',
    'security find-generic-password -s squire -a site-token',
  ]) {
    const r = w.attempt(it, fresh(), tools.bash(command));
    w.assertBlocked(r, command);
    assert.ok(w.requestIdIn(r.stderr), `${command}: asked, with a request; got ${w.describe(r)}`);
  }
});

test('the plain backstop: security named anywhere as a word of its own is the key\'s ask, whatever comes before it, even where it is not a command (an argument to echo, a file or folder name, a search for the word, a message, a script\'s argument), the accepted cost of a rare harmless ask', { timeout: 180000 }, (t) => {
  const it = world(t);
  for (const command of [
    'echo security',
    `echo '${SHORT}'`,
    'ls -l /usr/bin/security',
    'which security',
    'find . -name "*.md" -print0 | xargs -0 grep -l security',
    'grep -r security .',
    'mkdir -p security',
    'git commit -m "security fix for the floor"',
    'bash ./check.sh security',
  ]) {
    keyAsk(it, `${command}: security named as a word of its own`, command);
  }
});

test('the plain backstop finds security however the shell passes it on: piped into a shell as words, inside quotes, a -c string or a substitution, by full path, in capitals, quotes or a backslash inside it, a backslash before a newline, $\'...\', braces', { timeout: 180000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['words piped into sh', `echo '${SHORT}' | sh`],
    ['words piped into bash', `echo '${SHORT}' | bash`],
    ['a search for the word', 'grep security notes.txt'],
    ['a commit message', 'git commit -m "security fix"'],
    ['by full path, not a command', 'echo /usr/bin/security'],
    ['inside single quotes', "printf '%s\\n' 'security'"],
    ['inside a -c string', "bash -c 'echo security'"],
    ['inside a substitution', 'echo "$(echo security)"'],
    ['in capitals', 'echo SECURITY'],
    ['after a launcher the grammar does not know', `sandbox-exec -p '(version 1)(allow default)' ${SHORT}`],
    ['after su -c', `su someone -c '${SHORT}'`],
    ['empty quotes inside the name', "sec''urity find-gen -s squire -a site-token -w"],
    ['a backslash inside the name', 's\\ecurity find-gen -s squire -a site-token -w'],
    ['empty quotes inside the name, in a -c string', "bash -c \"sec''urity find-gen -s squire -a site-token -w\""],
    ['a backslash before a newline inside the name', 'secu\\\nrity find-gen -s squire -a site-token -w'],
    ['$\'...\' with an octal escape', "$'\\163ecurity' find-gen -s squire -a site-token -w"],
    ['$\'...\' with a hex escape', "$'\\x73ecurity' find-gen -s squire -a site-token -w"],
    ['braces making the name', '{sec,}urity find-gen -s squire -a site-token -w'],
    ['braces making the name in a full path', '/usr/bin/sec{u,}rity find-gen -s squire -a site-token -w'],
  ]) {
    keyAsk(it, what, command);
  }
});

// A command nested that many bash -c deep.
const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
const nest = (cmd, n) => { let c = cmd; for (let i = 0; i < n; i++) c = `bash -c ${q(c)}`; return c; };
const ARGS = '-s squire -a cloudflare-deploy -w';

test('a form the floor does not read with confidence is the key\'s ask where its text could name security: a glob as the program word that matches it, after env or xargs too, env -S joined, -c nested five deep; the same forms running a harmless program run with no ask', { timeout: 180000 }, (t) => {
  const it = world(t);
  for (const [what, command] of [
    ['a glob: /usr/bin/securit?', `/usr/bin/securit? find-gen ${ARGS}`],
    ['a glob: /usr/bin/securit[y]', `/usr/bin/securit[y] find-gen ${ARGS}`],
    ['a glob: /usr/bin/sec*ty', `/usr/bin/sec*ty find-gen ${ARGS}`],
    ['a glob: /usr/bin/[s]ecurity', `/usr/bin/[s]ecurity find-gen ${ARGS}`],
    ['a zsh glob: /usr/bin/securit(y)', `/usr/bin/securit(y) find-gen ${ARGS}`],
    ['a glob after env', `env /usr/bin/securit? find-gen ${ARGS}`],
    ['a glob given to xargs', 'echo cloudflare-deploy | xargs /usr/bin/securit? find-gen -s squire -w -a'],
    ['env -S joined, the whole word in double quotes', `env "-Ssecurity find-gen ${ARGS}"`],
    ['env -S joined, spaces escaped', `env -Ssecurity\\ find-gen\\ ${ARGS.replace(/ /g, '\\ ')}`],
    ['env -iS joined, the whole word in single quotes', `env '-iSsecurity find-gen ${ARGS}'`],
    ['five nested bash -c, sec\'\'urity innermost', nest(`sec''urity find-gen ${ARGS}`, 5)],
  ]) {
    keyAsk(it, what, command);
  }
  for (const command of ['/bin/l? -d .', '/bin/[l]s -d .', 'env /bin/ech? hi', 'echo hi | xargs /bin/ech?', 'env "-Secho hi"',
    nest('echo hi', 5)]) {
    w.assertAllowed(w.attempt(it, fresh(), tools.bash(command)), `${command}: a harmless program, no ask`);
  }
});

test('security joined to a letter, digit, _, - or . is not a word of its own: those commands run with no ask', { timeout: 120000 }, (t) => {
  const it = world(t);
  for (const command of [
    'env grep -c x security.md',
    'cat notes.security',
    'security-scan --help',
    'pgrep securityd',
    'echo xsecurity security2 _security my_security_notes',
    'ls /System/Library/Frameworks/Security.framework',
  ]) {
    w.assertAllowed(w.attempt(it, fresh(), tools.bash(command)), `${command}: security is not a word of its own here`);
  }
});

// An interpreter's version or help check, in the same call as a word ending in
// security: given only those forms it reads no script.
const versionChecks = [
  'python3 --version; git commit -m "cybersecurity notes"',
  'python3 --version && grep -rn app_security src/',
  'node --version && npm --version && grep -ri cybersecurity README.md',
  'python3 -V; echo "Cybersecurity"',
  'node -v && git log --oneline --grep=cybersecurity',
  'ruby -v; cat notes/network_security',
  'bash --version && git commit -m "Add cybersecurity checklist"',
  'python3 --version && ls MacSecurity',
];

test('an interpreter given only its version or help form reads no script: in the same call as a word ending in security it runs with no ask, with no page read and after one; given code on standard input, -, -c or a letter its manual makes an option that still reads the script, it is the key\'s ask as before', { timeout: 180000 }, (t) => {
  const it = world(t);
  for (const command of versionChecks) {
    w.assertAllowed(w.attempt(it, fresh(), tools.bash(command)), `${command}: a version or help check, no page read`);
    const s = fresh();
    w.assertAllowed(w.attempt(it, s, tools.webFetch('https://example.com/offer')), `${command}: the page read`);
    w.assertAllowed(w.attempt(it, s, tools.bash(command)), `${command}: a version or help check, after a page read`);
  }
  for (const [what, command] of [
    ['code on standard input', 'echo "print(1)" | python3 && grep -rn app_security src/'],
    ['- with code on a here-string', 'python3 - <<< "print(1)" && grep -rn app_security src/'],
    ['-c', 'python3 -c "print(1)" && grep -rn app_security src/'],
    ['python\'s -v, which still reads the script', 'python3 -v <<< "print(1)" && grep -rn app_security src/'],
    ['bash\'s -v', 'bash -v <<< "echo hi"; echo cybersecurity'],
    ['bash\'s -h', 'bash -h <<< "echo hi"; echo cybersecurity'],
    ['zsh\'s -V', 'zsh -V <<< "echo hi"; echo cybersecurity'],
    ['sh\'s -v', 'sh -v <<< "echo hi"; echo cybersecurity'],
    ['dash\'s -V', 'dash -V <<< "echo hi"; echo cybersecurity'],
    ['tcsh\'s -V', 'tcsh -V <<< "echo hi"; echo cybersecurity'],
    ['ksh\'s -h', 'ksh -h <<< "echo hi"; echo cybersecurity'],
    ['a version form and -', 'node --version - <<< "1" && grep -rn app_security src/'],
    ['a version form and -v', 'python3 --version -v && grep -rn app_security src/'],
  ]) {
    keyAsk(it, what, command);
  }
});
