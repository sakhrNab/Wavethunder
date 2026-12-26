#!/usr/bin/env python3
"""The guard with the real Claude Code. What the model would say comes from a small server on this computer, the key is
invented and so is the home folder: it costs nothing, and no session or setting of this computer is touched.

  python3 scripts/guard_with_claude.py
"""
import concurrent.futures
import http.server
import json
import os
import pathlib
import pty
import shutil
import subprocess
import sys
import tempfile
import threading
import time

from smoke import ROOT, App, put
from smoke_guard import week

CLAUDE = os.environ.get('WAVETHUNDER_CLAUDE') or shutil.which('claude')
KEY = 'an-invented-key-for-a-server-on-this-computer'
MODEL = 'claude-opus-5-6[1m]'
# Begins the task of a subagent, so that the server knows who is asking.
HELPER = 'You are the invented subagent'


def bash(command):
    return 'Bash', {'command': command, 'description': 'Test'}


def helper(**more):
    return 'Agent', {'description': 'Test', 'prompt': f'{HELPER}: say done.', 'subagent_type': 'general-purpose', **more}


# What the model does in each story, one tool call after the other, and how full its context is said to be.
STORIES = {
    'free': (20_000, [bash('echo done > free.txt')]),
    'full': (450_000, [bash('echo done > full-1.txt'), bash('echo done > full-2.txt'), ('Write', {'file_path': '{here}/HANDOVER-test.md', 'content': 'Next: go on.'})]),
    'waits': (120_000, [bash('echo done > waits.txt'), bash('sleep 20')]),
    'held': (20_000, [bash('echo done > held.txt')]),
    'person': (20_000, [bash('echo done > person.txt')]),
    'broken': (20_000, [bash('echo done > broken.txt')]),
    'helpers': (20_000, [helper(), helper(model='haiku'), helper(model='haiku')]),
}


class Model(http.server.BaseHTTPRequestHandler):
    """Answers like the real one, from STORIES. Keeps only what the tools gave back, never a header."""
    protocol_version = 'HTTP/1.1'
    here = {}
    results = {}
    begun = []

    def log_message(self, *a):
        pass

    def do_HEAD(self):
        self.send(b'', 'text/plain')

    def do_GET(self):
        self.send(b'{}', 'application/json')

    def send(self, body, kind):
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        asked = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
        story = self.path.split('/')[1]
        if story not in STORIES or 'count_tokens' in self.path or '/messages' not in self.path:
            return self.send(b'{"input_tokens": 10}', 'application/json')
        context, calls = STORIES[story]
        got = [c for m in asked.get('messages', []) if isinstance(m.get('content'), list) for c in m['content'] if c.get('type') == 'tool_result']
        for c in got:
            text = c.get('content')
            text = text if isinstance(text, str) else ' '.join(x.get('text', '') for x in text or [])
            Model.results.setdefault(story, {})[c['tool_use_id']] = (bool(c.get('is_error')), text)
        # Without tools it is a side question, such as a title for the session. A subagent only says that it is done.
        first = json.dumps(next((m['content'] for m in asked.get('messages', []) if m.get('role') == 'user'), ''))
        if HELPER in first:
            Model.begun.append(asked.get('model', ''))
        n = len(got) if asked.get('tools') and HELPER not in first else len(calls)
        if n < len(calls):
            name, given = calls[n]
            text = json.dumps(given).replace('{here}', str(Model.here[story]))
            block, delta, why = {'type': 'tool_use', 'id': f'toolu_{story}_{n}', 'name': name, 'input': {}}, {'type': 'input_json_delta', 'partial_json': text}, 'tool_use'
        else:
            block, delta, why = {'type': 'text', 'text': ''}, {'type': 'text_delta', 'text': 'Done.'}, 'end_turn'
        usage = {'input_tokens': 5, 'cache_creation_input_tokens': 0, 'cache_read_input_tokens': context, 'output_tokens': 9}
        head = {'id': f'msg_{story}_{n}_{time.time_ns()}', 'type': 'message', 'role': 'assistant', 'model': asked.get('model', MODEL), 'content': [], 'stop_reason': None, 'stop_sequence': None, 'usage': usage}
        if not asked.get('stream'):
            return self.send(json.dumps({**head, 'content': [{'type': 'text', 'text': 'Done.'}], 'stop_reason': 'end_turn'}).encode(), 'application/json')
        events = [
            {'type': 'message_start', 'message': head},
            {'type': 'content_block_start', 'index': 0, 'content_block': block},
            {'type': 'content_block_delta', 'index': 0, 'delta': delta},
            {'type': 'content_block_stop', 'index': 0},
            {'type': 'message_delta', 'delta': {'stop_reason': why, 'stop_sequence': None}, 'usage': usage},
            {'type': 'message_stop'},
        ]
        self.send(''.join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode(), 'text/event-stream')


def main():
    if not CLAUDE:
        print('Claude Code is not here, so there is nothing to check.')
        return 0
    top = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix='guard-claude-', dir=ROOT / 'target')))
    failed = 0
    begun = []

    def step(name, ok, more=''):
        nonlocal failed
        failed += not ok
        print('OK  ' if ok else 'FAIL', name, '' if ok else more, flush=True)

    put(top / 'launchctl', '#!/bin/sh\nexit 1\n')
    (top / 'launchctl').chmod(0o755)
    put(top / 'told', '')
    os.environ.update(WAVETHUNDER_LAUNCHCTL=str(top / 'launchctl'), WAVETHUNDER_TOLD=str(top / 'told'))
    os.environ.pop('WAVETHUNDER_DATA', None)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Model)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    now = int(time.time())
    reset = now + 3 * 86400

    def home(name, percent, env=None):
        """An invented home where the guard was put in place by the app itself, through Apply."""
        h = top / name
        code = h / 'code'
        put(code / 'README.md', 'Test')
        put(h / '.claude/settings.json', {'permissions': {'allow': ['Bash', 'Write', 'Agent']}, 'env': env or {}})
        put(h / '.claude.json', {'hasCompletedOnboarding': True, 'theme': 'dark', 'customApiKeyResponses': {'approved': [KEY[-20:]], 'rejected': []}, 'projects': {str(code): {'hasTrustDialogAccepted': True, 'hasCompletedProjectOnboarding': True}}, **week(percent, reset, now - 60)})
        app = App(h)
        try:
            app.call('/api/report')
            app.call('/api/draft', {'setup': '', 'picks': [{'control': 'guard', 'key': 'calls', 'state': 'on'}]})
            out = app.call('/api/apply', {'setups': ['']})
        finally:
            app.stop()
        hook = json.loads((h / '.claude/settings.json').read_text())['hooks']['PreToolUse'][0]['hooks'][0]
        return h, pathlib.Path(hook['command']), len(out['done']) == 1 and not out['problems']

    def start(h, story, person=False):
        code = h / 'code'
        Model.here[story] = code
        env = {
            'HOME': str(h), 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'TERM': 'xterm-256color', 'LANG': 'en_US.UTF-8', 'TMPDIR': str(top),
            'ANTHROPIC_BASE_URL': f'http://127.0.0.1:{server.server_port}/{story}', 'ANTHROPIC_API_KEY': KEY,
            'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC': '1', 'DISABLE_AUTOUPDATER': '1', 'DISABLE_TELEMETRY': '1', 'DISABLE_COMPACT': '1',
            'WAVETHUNDER_LAUNCHCTL': str(top / 'launchctl'), 'WAVETHUNDER_TOLD': str(top / 'told'),
        }
        args = [CLAUDE, '--model', MODEL, '--strict-mcp-config']
        if person:
            ours, theirs = pty.openpty()
            p = subprocess.Popen([*args, 'Go'], cwd=code, env=env, stdin=theirs, stdout=theirs, stderr=theirs, start_new_session=True)
            os.close(theirs)

            def drain():
                try:
                    while os.read(ours, 65536):
                        pass
                except OSError:
                    pass
            threading.Thread(target=drain, daemon=True).start()
        else:
            p = subprocess.Popen([*args, '-p', 'Go'], cwd=code, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        begun.append(p)
        return p

    def until(f, seconds):
        end = time.time() + seconds
        while time.time() < end and not f():
            time.sleep(0.25)
        return bool(f())

    def result(story, n):
        return Model.results.get(story, {}).get(f'toolu_{story}_{n}')

    try:
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            (low, _, a), (high, _, b), (broken, program, c), (saving, _, d) = pool.map(home, ('low', 'high', 'broken', 'saving'), (50, 95, 95, 72), ({}, {}, {}, {'WAVETHUNDER_HELPERS_PER_HOUR': '1'}))
        step('the app puts the guard in place in four invented homes', a and b and c and d)
        program.rename(program.with_name('gone'))
        runs = {s: start(h, s) for s, h in (('free', low), ('full', low), ('waits', low), ('held', high), ('broken', broken), ('helpers', saving))}
        seat = start(high, 'person', person=True)
        out = {s: runs[s].communicate(timeout=75)[0].strip() for s in ('free', 'full', 'waits', 'broken', 'helpers')}
        made = lambda h, f: (h / 'code' / f).exists()
        see = lambda s: f'{out.get(s, "")[:300]} {Model.results.get(s)}'
        step('below every line a call goes through', made(low, 'free.txt') and result('free', 0) and not result('free', 0)[0], see('free'))
        step('past the ceiling a call is refused, and Claude reads why', not made(low, 'full-2.txt') and (result('full', 1) or (0, ''))[0] and 'handover' in result('full', 1)[1], see('full'))
        print('     the very first call past the ceiling was', 'let through' if made(low, 'full-1.txt') else 'refused as well')
        step('and the handover can still be written', made(low, 'HANDOVER-test.md') and not result('full', 2)[0], see('full'))
        step('a short wait is refused, with better advice', made(low, 'waits.txt') and (result('waits', 1) or (0, ''))[0] and 'one call' in result('waits', 1)[1], see('waits'))
        step('at 72% a subagent on the large model is refused', (result('helpers', 0) or (0, ''))[0] and 'small model' in result('helpers', 0)[1], see('helpers'))
        step('on a small model it starts', result('helpers', 1) is not None and not result('helpers', 1)[0] and any('haiku' in m for m in Model.begun), f'{Model.begun} {see("helpers")}')
        step('and one more than the hour allows is refused', (result('helpers', 2) or (0, ''))[0] and 'in the last hour' in result('helpers', 2)[1], see('helpers'))
        step('without its program the guard stops nobody, even at 95%', made(broken, 'broken.txt'), see('broken'))
        step('at 95% a session with a person in front is refused, and stays open', until(lambda: result('person', 0), 45) and result('person', 0)[0] and 'PAUSED' in result('person', 0)[1] and not made(high, 'person.txt') and seat.poll() is None, see('person'))
        step('a run without a person waits meanwhile', runs['held'].poll() is None and not made(high, 'held.txt') and not result('held', 0), see('held'))
        line = {'session_id': '9f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b', 'transcript_path': '', 'cwd': str(high), 'cost': {'total_api_duration_ms': 50}, 'rate_limits': {'seven_day': {'used_percentage': 62, 'resets_at': reset}}}
        ours = pathlib.Path(json.loads((high / '.claude/settings.json').read_text())['hooks']['PreToolUse'][0]['hooks'][0]['command'])
        subprocess.run([str(ours), 'status'], input=json.dumps(line), env={'HOME': str(high), 'PATH': '/usr/bin:/bin', 'WAVETHUNDER_TOLD': str(top / 'told')}, capture_output=True, text=True)
        t = time.time()
        went = until(lambda: runs['held'].poll() is not None, 45)
        step(f'and goes on by itself once the week is below the line ({time.time() - t:.0f} s)', went and made(high, 'held.txt') and not result('held', 0)[0], see('held'))
    finally:
        for p in begun:
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(10)
                except subprocess.TimeoutExpired:
                    p.kill()
        server.shutdown()
        shutil.rmtree(top, ignore_errors=True)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
