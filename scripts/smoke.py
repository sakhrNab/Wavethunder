#!/usr/bin/env python3
"""Smoke path: the built app against an invented home folder. No model, no browser, no real settings.

  python3 scripts/smoke.py            runs every step and removes the folder
  python3 scripts/smoke.py --keep DIR only makes the invented home folder, for trying the screens
"""
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
# Another build can be tried without making a release first.
BIN = os.environ.get('WAVETHUNDER_BIN', str(ROOT / 'target/release/wavethunder'))


def put(p, v):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(v if isinstance(v, str) else json.dumps(v, indent=2))


# Stands in for Claude Code: keeps what it was asked, and answers with one good and one impossible tip.
CLAUDE = """#!/bin/sh
here=$(dirname "$0")
printf '%s\\n' "$@" > "$here/args"
cat > "$here/asked"
[ -f "$here/slow" ] && exec sleep 60
n=$(grep '| paint' "$here/asked" | cut -d' ' -f1)
printf '{"is_error":false,"structured_output":{"summary":"Less paint.","advice":[{"n":%s,"do":"name","keep":[],"why":"Rarely needed."},{"n":999,"do":"off","keep":[],"why":"Not there."}]},"usage":{"input_tokens":50,"output_tokens":9},"modelUsage":{"claude-test":{}}}' "$n"
"""


def session(p, names, tokens):
    """One log as Claude Code writes it."""
    rows = [{'type': 'attachment', 'cwd': str(p), 'version': '2.1.0', 'attachment': {'type': 'skill_listing', 'names': names, 'content': '\n'.join(f'- {x}: ' + 'words ' * 40 for x in names)}}]
    return '\n'.join(map(json.dumps, [*rows, {'type': 'assistant', 'message': {'usage': {'input_tokens': tokens}, 'content': []}}]))


def make(home):
    c = home / '.claude'
    put(c / 'settings.json', {'env': {'TOKEN': 'keep'}, 'enabledPlugins': {'kit@market': True},
                              'hooks': {'SessionStart': [{'hooks': [{'type': 'command', 'command': '/x/hello.sh'}]}]}})
    put(c / 'CLAUDE.md', 'Be kind. ' * 200)
    for n in ('paint', 'write', 'count'):
        put(c / f'skills/{n}/SKILL.md', f'---\nname: {n}\ndescription: Use this to {n} things well, every time.\n---\n')
    put(c / 'agents/helper.md', '---\nname: helper\ndescription: Helps.\n---\n')
    put(c / 'plugins/installed_plugins.json', {'version': 2, 'plugins': {'kit@market': [{'scope': 'user', 'installPath': str(c / 'plugins/kit')}]}})
    put(c / 'plugins/kit/skills/saw/SKILL.md', '---\nname: saw\n---\n')
    projects = {}
    for i, n in enumerate(('alpha', 'beta')):
        p = home / 'code' / n
        (p / '.git/info').mkdir(parents=True)
        put(p / 'CLAUDE.md', f'About {n}. ' * 80)
        put(p / f'.claude/skills/only-{n}/SKILL.md', f'---\nname: only-{n}\ndescription: Only for {n}.\n---\n')
        projects[str(p)] = {}
        names = ['paint', 'write', 'count', f'only-{n}', 'loop', 'kit:saw']
        files = [{'path': str(c / 'CLAUDE.md'), 'type': 'User', 'content': 'x' * 1800}, {'path': str(p / 'CLAUDE.md'), 'type': 'Project', 'content': 'x' * 900}]
        attachments = [
            {'type': 'deferred_tools_delta', 'addedNames': ['mcp__claude_ai_Mail_MCP__send_it', 'Monitor'], 'addedLines': ['mcp__claude_ai_Mail_MCP__send_it' * 30, 'Monitor']},
            {'type': 'skill_listing', 'names': names, 'content': '\n'.join(f'- {x}: ' + 'words ' * 40 for x in names)},
            {'type': 'agent_listing_delta', 'addedTypes': ['helper', 'Explore'], 'addedLines': ['- helper: Helps.', '- Explore: Looks.'], 'builtInTypes': ['Explore']},
            {'type': 'instructions', 'files': files},
        ]
        folder = c / 'projects' / re.sub(r'[^A-Za-z0-9]', '-', str(p))
        for s in range(3):
            rows = [{'type': 'attachment', 'cwd': str(p), 'version': '2.1.0', 'attachment': a} for a in attachments]
            rows.append({'type': 'api-request-shape', 'shape': {'tools': [{'name': n, 'description': 'does ' * 300, 'input_schema': {}} for n in ('Workflow', 'Bash')]}})
            rows.append({'type': 'assistant', 'message': {'usage': {'input_tokens': 9000 + 700 * s + 100 * i}, 'content': []}})
            put(folder / f'{n}-{s}.jsonl', '\n'.join(map(json.dumps, rows)))
        put(folder / 'memory/MEMORY.md', 'remember ' * 50)
    put(home / '.claude.json', {'numStartups': 7, 'claudeAiMcpEverConnected': ['claude.ai Mail MCP'], 'projects': projects})


class App:
    def __init__(self, home):
        self.home = home
        env = {**os.environ, 'HOME': str(home), 'USERPROFILE': str(home), 'WAVETHUNDER_UI': str(ROOT / 'ui/dist')}
        self.run = subprocess.Popen([BIN, 'web', '0'], env=env, stdout=subprocess.PIPE, text=True)
        self.base, self.key = re.search(r'(http://[^/]+)/#(\w+)', self.run.stdout.readline()).groups()

    def call(self, path, body=None, **headers):
        h = {'X-Wavethunder-Key': self.key, **({'Origin': self.base} if body is not None else {}), **headers}
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(self.base + path, headers=h, data=None if body is None else json.dumps(body).encode()), timeout=20))
        except urllib.error.HTTPError as e:
            return e.code

    def stop(self):
        self.run.terminate()
        self.run.wait()


def main():
    home = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix='smoke-', dir=ROOT / 'target')))
    failed = 0

    def step(name, ok):
        nonlocal failed
        failed += not ok
        print('OK  ' if ok else 'FAIL', name)

    make(home)
    app = App(home)
    try:
        read = lambda p: json.loads((home / p).read_text()) if (home / p).exists() else None
        r = app.call('/api/report')
        ids = {p['name']: p['id'] for p in r['projects']}
        a, b = ids['alpha'], ids['beta']
        step('finds both projects', len(ids) == 2)
        s = app.call('/api/setup?' + a)
        have = {(e['kind'], e['scope'], e['name']) for e in s['entries']}
        step('lists every kind, global and own', {('skill', 'global', 'paint'), ('skill', 'project', 'only-alpha'), ('skill', 'global', 'loop'), ('agent', 'global', 'helper'), ('agent', 'global', 'Explore'),
             ('plugin', 'global', 'kit'), ('connector', 'global', 'Mail'), ('tool', 'global', 'Workflow'), ('instructions', 'global', 'CLAUDE.md'), ('instructions', 'project', 'CLAUDE.md'), ('memory', 'project', 'MEMORY.md'), ('hook', 'global', 'hello.sh')} <= have)
        step('nothing of the other project is listed', not any('beta' in e['name'] for e in s['entries']))
        step('sessions are measured', [x['start_tokens'] for x in s['sessions']] and len(s['sessions']) == 3)
        picks = [{'control': 'skill', 'key': 'paint', 'state': 'name'}, {'control': 'server', 'key': 'claude.ai Mail MCP', 'state': 'off'}, {'control': 'agent', 'key': 'Explore', 'state': 'off'}, {'control': 'tool', 'key': 'Workflow', 'state': 'off'}]
        step('says why a needed tool has no switch', [(e['switch'], bool(e['why'])) for e in s['entries'] if e['name'] == 'Bash'] == [(None, True)])
        step('refuses another site', app.call('/api/draft', {'setup': a, 'picks': picks}, Origin='http://evil.example') == 403)
        step('refuses a change without a setup', app.call('/api/draft', {'picks': picks}) == 422)
        step('saves choices', app.call('/api/draft', {'setup': a, 'picks': picks}) is None)
        step('choosing writes nothing', not (home / 'code/alpha/.claude/settings.local.json').exists())
        app.stop()
        app = App(home)
        step('choices survive a restart', len(app.call('/api/report')['drafts']) == 4)
        kept = next(home.rglob('logs.json'))
        step('remembers the logs it read, for its owner only', len(json.loads(kept.read_text())['logs']['uses']) == 6 and (os.name == 'nt' or kept.stat().st_mode & 0o77 == 0))
        before = (home / '.claude/settings.json').read_text()
        out = app.call('/api/apply', {'setups': [a]})
        step('applies all four', len(out['done']) == 4 and not out['problems'])
        step('writes the project file', read('code/alpha/.claude/settings.local.json') == {'skillOverrides': {'paint': 'name-only'}, 'permissions': {'deny': ['Agent(Explore)', 'Workflow']}})
        c = read('.claude.json')
        step('writes the connector for this project only', c['projects'][str(home / 'code/alpha')] == {'disabledMcpServers': ['claude.ai Mail MCP']} and c['projects'][str(home / 'code/beta')] == {} and c['numStartups'] == 7)
        step('the other project and the global file are untouched', read('code/beta/.claude/settings.local.json') is None and (home / '.claude/settings.json').read_text() == before)
        s = app.call('/api/setup?' + a)
        step('the setup reads back what was written', next(e for e in s['entries'] if e['name'] == 'paint')['switch']['own'] == 'name')
        out = app.call('/api/undo', {'here': app.call('/api/report')['here']})
        step('undo puts everything back', len(out['done']) == 4 and read('code/alpha/.claude/settings.local.json') == {} and read('.claude.json')['projects'][str(home / 'code/alpha')] == {})
        note = home / 'code/alpha/CLAUDE.md'
        old = note.read_text()
        f = next(e for e in s['entries'] if e['kind'] == 'instructions' and e['scope'] == 'project')
        ask = {'setup': a, 'file': f['file']}
        step('opens a text it listed', app.call('/api/text', ask) == {'text': old})
        step('refuses any other file', [app.call(p, {'setup': a, 'file': x, 'was': '', 'text': ''}) for p in ('/api/text', '/api/edit') for x in ('~/.claude.json', '~/code/beta/CLAUDE.md', str(note), f['file'] + '/../CLAUDE.md')] == [422] * 8)
        out = app.call('/api/edit', {**ask, 'was': old, 'text': 'Short.'})
        step('saves an edited text', len(out['files']) == 1 and note.read_text() == 'Short.')
        step('refuses to save over a newer text', app.call('/api/edit', {**ask, 'was': old, 'text': 'Other.'}) == 422 and note.read_text() == 'Short.')
        v = app.call('/api/report')['versions']
        step('lists both versions without their text', [(x['number'], x['undone']) for x in v] == [(2, False), (1, True)] and 'Short.' not in json.dumps(v))
        app.call('/api/goto', {'version': v[1]['id']})
        step('goes to a version on another line', read('code/alpha/.claude/settings.local.json')['skillOverrides'] == {'paint': 'name-only'} and note.read_text() == old)
        step('a reset would clear all it set', {x['key'] for x in app.call('/api/report')['set'][a]} == {'paint', 'Explore', 'Workflow', 'claude.ai Mail MCP'})
        app.call('/api/goto', {'version': 0})
        step('goes back to before the first change', note.read_text() == old and read('code/alpha/.claude/settings.local.json') == {})
        app.call('/api/goto', {'version': v[0]['id']})
        step('and forward again, without what was undone when that version was made', note.read_text() == 'Short.' and read('code/alpha/.claude/settings.local.json') == {})
        lim = lambda i='': {x['key']: x for x in app.call('/api/limits?' + i)['limits']}
        step('reads the limits and what sessions did', lim(a)['autoCompactWindow']['own'] == 'inherit' and app.call('/api/limits?' + a)['saved'] == [] == app.call('/api/limits?' + a)['first'] and [x['peak'] for x in app.call('/api/limits?' + a)['past']['sessions']] and len(app.call('/api/limits?')['past']['sessions']) == 6)
        app.call('/api/draft', {'setup': '', 'picks': [{'control': 'limit', 'key': 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS', 'state': '=3'}]})
        app.call('/api/apply', {'setups': ['']})
        step('a global limit reaches the project and spares the other variables', lim(a)['CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS']['inherited'] == '=3' and read('.claude/settings.json')['env'] == {'TOKEN': 'keep', 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS': '3'})
        one, was = '3f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b', (home / '.claude.json').read_text()
        own = app.call('/api/own', {'setup': a, 'session': one, 'picks': [{'control': 'server', 'key': 'claude.ai Mail MCP', 'state': 'off'}, {'control': 'limit', 'key': 'autoCompactWindow', 'state': '=150000'}]})
        path = re.search(r"--settings '(.+)'", own[0]['command']).group(1) if isinstance(own, list) else ''
        step('one session gets its own file and command', path and json.loads(pathlib.Path(path).read_text()) == {'deniedMcpServers': [{'serverName': 'claude.ai Mail MCP'}], 'autoCompactWindow': 150000} and f'--session-id {one}' in own[0]['command'])
        step('and nothing of Claude Code changed for it', (home / '.claude.json').read_text() == was and read('code/alpha/.claude/settings.local.json') == {})
        step('refuses an id that is a path', app.call('/api/own', {'setup': a, 'session': '../../x', 'picks': []}) == 422)
        step('forgets it with its file', app.call('/api/own-forget', {'session': one}) == [] and not pathlib.Path(path).exists())
        t = app.call('/api/timeline')
        names = lambda i: {t['things'][x]['name'] for l in t['projects'] if l['id'] == i for x in l['sessions'][0][2]}
        step('knows what every session weighed', len(past := app.call('/api/past?' + a)) == 3 and all(n for s in past for _, n in s[2]))
        step('nothing is new while no session began since', app.call('/api/news')['items'] == [] and app.call('/api/pulse')['news'] == 0)
        at = int(time.time())
        app.call('/api/looked', {'at': at})
        log = home / '.claude/projects' / a / 'alpha-new.jsonl'
        put(log, session(home / 'code/alpha', ['paint', 'write', 'count', 'fresh'], 9900))
        os.utime(log, (at + 5, at + 5))
        pulse = app.call('/api/pulse')
        came = app.call('/api/news')
        step('notices a new session and tells what is new in it', pulse == {'stamp': 1, 'news': 1, 'ready': True} and [(x['name'], x['was'], len(x['projects'])) for x in came['items']] == [('fresh', None, 1)])
        app.call('/api/looked', {'at': at + 5})
        step('refuses to look into the future', app.call('/api/looked', {'at': at + 9999}) == 422)
        if os.name != 'nt':
            tool = home / '.local/bin/claude'
            put(tool, CLAUDE)
            tool.chmod(0o755)
            ask = {'setup': a, 'tool': 'claude'}
            show = app.call('/api/advice-show', ask)
            step('shows what would be sent: names and sizes, no text of a file', '| paint: Use this to paint' in show['text'] and 'Be kind' not in show['text'] and 'remember' not in show['text'] and not (tool.parent / 'asked').exists())

            def wait():
                for _ in range(50):
                    s = app.call('/api/advice?' + a)
                    if not s['asking']:
                        return s
                    time.sleep(0.1)
                return s
            app.call('/api/advice-ask', ask)
            got = wait()
            args = (tool.parent / 'args').read_text().split('\n')
            step('asks exactly that, with every tool off', (tool.parent / 'asked').read_text() == show['text'] and args[args.index('--tools') + 1] == '' and '--safe-mode' in args and '--no-session-persistence' in args)
            step('keeps only advice that can be followed', [(t['control'], t['key'], t['act']) for t in got['advice']['tips']] == [('skill', 'paint', 'name')] and got['advice']['tokens_in'] == 50)
            step('advice changes nothing by itself', app.call('/api/report')['drafts'] == [] and read('code/alpha/.claude/settings.local.json') == {})
            put(tool.parent / 'slow', '')
            busy = app.call('/api/advice-ask', ask)['asking']
            step('one question at a time, and it can be stopped', busy['setup'] == a and app.call('/api/advice-ask', ask) == 422 and app.call('/api/advice-stop', {'setup': a})['asking'] is None and app.call('/api/advice?' + a)['advice'] is not None)
        desktop = pathlib.Path(BIN).parent / ('wavethunder-desktop.exe' if os.name == 'nt' else 'wavethunder-desktop')
        if desktop.exists():
            app.stop()
            seen = subprocess.run([str(desktop), '--check'], env={**os.environ, 'HOME': str(home), 'USERPROFILE': str(home)}, capture_output=True, text=True, timeout=60)
            step('the desktop app shows its screens and gets its answers', seen.returncode == 0 and seen.stdout.strip() == 'ok, 2 projects')
        step('the timeline knows what each session loaded', all(len(l['sessions']) == 3 for l in t['projects']) and 'only-alpha' in names(a) and 'only-alpha' not in names(b))
    finally:
        app.stop()
        shutil.rmtree(home, ignore_errors=True)
    return 1 if failed else 0


if __name__ == '__main__':
    if sys.argv[1:2] == ['--keep']:
        make(pathlib.Path(sys.argv[2]).resolve())
        print('made', sys.argv[2])
    else:
        sys.exit(main())
