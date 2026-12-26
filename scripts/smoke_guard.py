#!/usr/bin/env python3
"""Smoke path of the usage guard, against an invented home folder with an older guard in it. Nothing of this computer is
touched: the program that starts and stops jobs, the messages and Claude Code itself are stand-ins.

  python3 scripts/smoke_guard.py
"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

from smoke import ROOT, App, make, put

S = '3f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b'
RUN = '4f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b'
OLD = 'python3 $HOME/tools/watch/guard.py'
JOB = 'com.example.watch-week'

LAUNCHCTL = """#!/bin/sh
d=$(dirname "$0")/jobs
echo "$@" >> "$d/asked"
case "$1" in
  print) [ -f "$d/on" ] ;;
  print-disabled) [ -f "$d/off" ] && echo '  "com.example.watch-week" => disabled'; true ;;
  disable) touch "$d/off" ;;
  enable) rm -f "$d/off" ;;
  bootout) rm "$d/on" ;;
  bootstrap) touch "$d/on" ;;
esac
"""

# Stands in for Claude Code: lists the open sessions, and looks the week up when it is asked for /usage.
CLAUDE = """#!/bin/sh
case "$*" in
  "agents --json") cat "$HOME/open.json" ;;
  *"/usage"*) echo "$@" > "$HOME/usage-asked"; cp "$HOME/later.json" "$HOME/.claude.json" ;;
esac
"""


def answer(context, at, n=1, tool=None):
    content = [{'type': 'tool_use', 'id': f't{n}', 'name': tool[0], 'input': tool[1]}] if tool else []
    stamp = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(at))
    return json.dumps({'type': 'assistant', 'timestamp': stamp, 'message': {'id': f'm{n}', 'model': 'claude-opus-5-6', 'usage': {'input_tokens': 0, 'cache_read_input_tokens': context, 'output_tokens': 5}, 'content': content}}, separators=(',', ':'))


def week(percent, reset, fetched):
    iso = time.strftime('%Y-%m-%dT%H:%M:%S+00:00', time.gmtime(reset))
    return {'oauthAccount': {'accountUuid': 'abcdefgh-1'}, 'cachedUsageUtilization': {'fetchedAtMs': int(fetched * 1000), 'accountUuid': 'abcdefgh-1', 'utilization': {'seven_day': {'utilization': percent, 'resets_at': iso}}}}


def main():
    home = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix='smoke-guard-', dir=ROOT / 'target')))
    tools = home / 'stand-ins'
    failed = 0

    def step(name, ok):
        nonlocal failed
        failed += not ok
        print('OK  ' if ok else 'FAIL', name, flush=True)

    make(home)
    now = int(time.time())
    reset = now + 3 * 86400
    cj = json.loads((home / '.claude.json').read_text())
    put(home / '.claude.json', {**cj, **week(50, reset, now - 3000)})
    put(home / 'later.json', {**cj, **week(64, reset, now + 60)})
    put(home / 'tools/watch/guard.py', "OFF = '~/tools/watch/it.off'\n# cache_read_input_tokens\nprint({'permissionDecision': 'deny'})\n")
    settings = home / '.claude/settings.json'
    s = json.loads(settings.read_text())
    s['hooks']['PreToolUse'] = [{'matcher': '*', 'hooks': [{'type': 'command', 'command': OLD, 'timeout': 10}]}, {'matcher': 'Bash', 'hooks': [{'type': 'command', 'command': '/x/other.sh'}]}]
    s['statusLine'] = {'type': 'command', 'command': 'python3 $HOME/tools/watch/line.py', 'padding': 0}
    put(settings, s)
    put(home / 'tools/watch/line.py', '')
    put(home / f'Library/LaunchAgents/{JOB}.plist', f'<plist><dict><key>Label</key><string>{JOB}</string><key>ProgramArguments</key><array><string>{home}/tools/watch/week.sh</string></array></dict></plist>')
    put(tools / 'jobs/on', '')
    put(tools / 'launchctl', LAUNCHCTL)
    put(home / '.local/bin/claude', CLAUDE)
    for f in (tools / 'launchctl', home / '.local/bin/claude'):
        f.chmod(0o755)
    told = home / 'told'
    os.environ.update(WAVETHUNDER_LAUNCHCTL=str(tools / 'launchctl'), WAVETHUNDER_TOLD=str(told))
    os.environ.pop('WAVETHUNDER_DATA', None)
    alpha = home / 'code/alpha'
    logs = next((home / '.claude/projects').glob('*alpha'))
    wait = ('Bash', {'command': 'for i in 1 2 3; do sleep 9; done'})
    put(logs / f'{S}.jsonl', answer(120_000, now - 300, 1) + '\n' + answer(120_000, now - 200, 2, wait) + '\n' + answer(420_000, now - 100, 3) + '\n')
    put(logs / f'{RUN}.jsonl', answer(30_000, now - 100) + '\n')
    put(home / 'open.json', [{'sessionId': S, 'cwd': str(alpha), 'name': 'Big one', 'pid': os.getpid(), 'status': 'busy', 'startedAt': now * 1000}])
    put(home / f'.claude/sessions/{os.getpid()}.json', {'entrypoint': 'cli'})
    before = settings.read_text()
    app = App(home)
    held = None
    try:
        app.call('/api/report')
        g = app.call('/api/guard?')
        step('knows the week from the copy Claude Code keeps', g['week']['percent'] == 50 and g['week']['resets_at'] == reset and not g['in_place'])
        mac = sys.platform == 'darwin'
        step('finds the older guard by what it does', [x['key'] for x in g['rival']['hooks']] == [OLD] and g['rival']['status'] and [(x['key'], x['own']) for x in g['rival']['jobs']] == ([(JOB, 'on')] if mac else []) and g['rival']['off'] is None)
        picks = [{'control': 'guard', 'key': 'calls', 'state': 'on'}, {'control': 'guard', 'key': 'status', 'state': 'on'}, *({'control': x['control'], 'key': x['key'], 'state': 'off'} for x in g['rival']['hooks'] + g['rival']['jobs'])]
        step('its place is taken only by Apply', app.call('/api/draft', {'setup': '', 'picks': picks}) is None and settings.read_text() == before and (tools / 'jobs/on').exists())
        out = app.call('/api/apply', {'setups': ['']})
        v = json.loads(settings.read_text())
        ours = v['hooks']['PreToolUse'][-1]
        program = pathlib.Path(ours['hooks'][0]['command'])
        step('one version puts ours in and takes all of the other out', len(out['done']) == len(picks) and not out['problems'] and OLD not in json.dumps(v) and len(v['hooks']['PreToolUse']) == 2 and ours['matcher'] == '*' and v['statusLine']['command'].endswith(' status') and (tools / 'jobs/on').exists() != mac)
        step('the program lies in our own folder', program.is_file() and program.parent.parent.joinpath('wavethunder.db').is_file())

        def env(alone=False):
            return {'HOME': str(home), 'USERPROFILE': str(home), 'PATH': '/usr/bin:/bin', 'WAVETHUNDER_TOLD': str(told), 'CLAUDE_CODE_ENTRYPOINT': 'sdk-cli' if alone else 'cli'}

        def begin(tool, given, session=RUN, alone=False):
            p = subprocess.Popen([str(program), 'guard'], env=env(alone), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
            p.stdin.write(json.dumps({'session_id': session, 'transcript_path': str(logs / f'{session}.jsonl'), 'cwd': str(alpha), 'hook_event_name': 'PreToolUse', 'tool_name': tool, 'tool_input': given}))
            p.stdin.close()
            p.stdin = None
            return p

        def ask(*a, **k):
            """The reason it gives, or '' when the call goes through."""
            p = begin(*a, **k)
            text = p.communicate(timeout=30)[0]
            return (json.loads(text)['hookSpecificOutput'].get('permissionDecisionReason') or '') if text and p.returncode == 0 else text + 'x' * p.returncode

        def line(percent, used, session=S):
            told_by = {'session_id': session, 'transcript_path': str(logs / f'{session}.jsonl'), 'cwd': str(alpha), 'cost': {'total_api_duration_ms': used}, 'rate_limits': {'seven_day': {'used_percentage': percent, 'resets_at': reset}}, 'context_window': {'current_usage': {'input_tokens': 5, 'cache_read_input_tokens': 214_000}}}
            return subprocess.run([str(program), 'status'], input=json.dumps(told_by), env={**env(), 'NO_COLOR': '1'}, capture_output=True, text=True).stdout.strip()

        step('an ordinary call goes through', ask('Bash', {'command': 'make'}) == '')
        # The first start of a new program is looked over by the system. It is every other one that counts.
        t = time.time()
        ask('Bash', {'command': 'make'})
        took = time.time() - t
        step(f'and quickly ({took * 1000:.0f} ms)', took < 1)
        step('above its ceiling only a handover may be written', 'handover' in ask('Read', {}, S) and ask('Write', {'file_path': f'{alpha}/HANDOVER-1.md'}, S) == '')
        step('a person can give a few more calls', app.call('/api/guard-own', {'what': 'pass', 'session': S, 'calls': 1})['passes'][S]['calls'] == 1 and [bool(ask('Read', {}, S)) for _ in range(2)] == [False, True])
        step('Claude cannot give them to itself', 'person to change' in ask('Bash', {'command': f"echo x > '{program.parent.parent}/guard.json'"}))
        step('the status line tells the week and the context', line(72, 10) == '\u26a1 Week 72% saving, resets in 2 d 23 h  \u00b7  Context 214k of 400k')
        step('from 70% on helpers need a small model', 'small model' in ask('Agent', {'prompt': 'x'}) and ask('Agent', {'prompt': 'x', 'model': 'haiku'}) == '')
        line(92, 20)
        step('each step is told once', line(92, 30) and told.read_text().count('Wavethunder:') == 2 and 'Every session is paused' in told.read_text())
        step('at 90% a session is refused, not ended', 'PAUSED' in ask('Read', {}))
        held = begin('Read', {}, alone=True)
        time.sleep(1.5)
        step('a run without a person is held, without a signal', held.poll() is None)
        w = app.call('/api/watched')
        step('the page sees every open session', [(x['name'], x['context'], x['alone'], x['stopped']) for x in w] == [('Big one', 420_000, False, False)])
        app.call('/api/guard-own', {'what': 'off', 'minutes': 60})
        step('the off switch counts at once', ask('Read', {}) == '' and app.call('/api/guard?')['off'] > now)
        app.call('/api/guard-own', {'what': 'off', 'minutes': None})
        step('and on again', 'PAUSED' in ask('Read', {}))
        a = next(p['id'] for p in app.call('/api/report')['projects'] if p['name'] == 'alpha')
        app.call('/api/draft', {'setup': a, 'picks': [{'control': 'limit', 'key': 'WAVETHUNDER_WEEK_PAUSE', 'state': '=97'}]})
        app.call('/api/apply', {'setups': [a]})
        step('a project can have a line of its own', ask('Read', {}) == '' and app.call('/api/guard?' + a)['rules']['pause'] == 97 and app.call('/api/guard?')['rules']['pause'] == 90)
        try:
            held.wait(timeout=30)
        except subprocess.TimeoutExpired:
            pass
        step('the held run goes on by itself, with nothing refused', held.returncode == 0 and held.stdout.read() == '')
        step('whatever it cannot read goes through', all(subprocess.run([str(program), 'guard'], input=x, env=env(), capture_output=True, text=True).stdout == '' for x in ('', '{', '[]', '{"tool_name": 5}')))
        app.call('/api/guard-ask', {})
        for _ in range(60):
            g = app.call('/api/guard?')
            if not g['asking']:
                break
            time.sleep(0.2)
        step('Claude Code can be asked to look the week up', g['week']['percent'] == 64 and '--strict-mcp-config' in (home / 'usage-asked').read_text())
        for _ in range(60):
            sp = app.call('/api/spend?1')
            if sp['read_at']:
                break
            time.sleep(0.2)
        top = next(x for x in sp['sessions'] if x['session'] == S)
        step('says what was wasted, and why', top['wasted'] == 340_000 and top['idle'] == 120_000 and top['waits'] == 1 and top['why'] == ['full'] and sp['sessions'][0] is top)
        said = json.dumps(g['said'])
        step('notes when and which rule, never what the call was', '"rule": "week"' in said and 'echo x' not in said and 'HANDOVER' not in said)
        undo = lambda: app.call('/api/undo', {'here': app.call('/api/report')['here']})
        undo()
        # Its script was deleted meanwhile. A hook without one would make Claude Code refuse every call.
        ours, script = settings.read_text(), home / 'tools/watch/guard.py'
        script.rename(script.with_suffix('.away'))
        step('undo does not bring back a hook whose script is gone', undo() == 422 and settings.read_text() == ours and not (tools / 'jobs/on').exists())
        script.with_suffix('.away').rename(script)
        out = undo()
        step('undo brings the older guard back, with its jobs', settings.read_text().strip() == before.strip() and (tools / 'jobs/on').exists() and not out['problems'])
    finally:
        app.stop()
        if held and held.poll() is None:
            held.kill()
        shutil.rmtree(home, ignore_errors=True)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
