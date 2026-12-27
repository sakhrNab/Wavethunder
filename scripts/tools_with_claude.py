#!/usr/bin/env python3
"""Does a tool that is switched off really stay out of the start? Asked of the real Claude Code, with an invented home folder
and key, and a small server on this computer in place of the model: it costs nothing and touches no session or setting here.

  python3 scripts/tools_with_claude.py
"""
import http.server
import io
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading

import guard_with_claude as real
from smoke import ROOT, App, put

OFF = ('Workflow', 'ScheduleWakeup')


class Model(real.Model):
    """Says that it is done, and keeps the size of every tool it was given."""
    given = {}

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        tools = json.loads(body or b'{}').get('tools')
        if tools:
            Model.given.setdefault(self.path.split('/')[1], {t.get('name'): len(json.dumps(t)) for t in tools})
        self.rfile = io.BytesIO(body)
        super().do_POST()


def main():
    if not real.CLAUDE:
        print('Claude Code is not here, so there is nothing to check.')
        return 0
    failed = 0

    def step(name, ok, more=''):
        nonlocal failed
        failed += not ok
        print('OK  ' if ok else 'FAIL', name, '' if ok else more, flush=True)

    top = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix='tools-claude-', dir=ROOT / 'target')))
    os.environ.pop('WAVETHUNDER_DATA', None)
    real.STORIES.update(before=(20_000, []), after=(20_000, []))
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Model)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    code = top / 'code'
    # A repository of its own: settings are kept at the root of the repository, and without this one that would be ours.
    code.mkdir()
    subprocess.run(['git', 'init', '-q', str(code)], check=True)
    ours = [r / '.claude/settings.local.json' for r in {ROOT, pathlib.Path(os.path.realpath(ROOT / 'target')).parent}]
    was = [f.exists() and f.read_bytes() for f in ours]
    put(code / 'README.md', 'Test')
    put(code / 'CLAUDE.md', 'Be kind.')
    put(top / '.claude.json', {'hasCompletedOnboarding': True, 'customApiKeyResponses': {'approved': [real.KEY[-20:]], 'rejected': []}, 'projects': {str(code): {'hasTrustDialogAccepted': True, 'hasCompletedProjectOnboarding': True}}})

    def start(story):
        env = {
            'HOME': str(top), 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'en_US.UTF-8', 'TMPDIR': str(top),
            'ANTHROPIC_BASE_URL': f'http://127.0.0.1:{server.server_port}/{story}', 'ANTHROPIC_API_KEY': real.KEY,
            'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC': '1', 'DISABLE_AUTOUPDATER': '1', 'DISABLE_TELEMETRY': '1',
        }
        subprocess.run([real.CLAUDE, '--model', real.MODEL, '--strict-mcp-config', '-p', 'Go'], cwd=code, env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
        return Model.given.get(story, {})

    try:
        before = start('before')
        step('Claude Code starts with its own tools', {*OFF, 'Bash'} <= before.keys(), sorted(before))
        app = App(top)
        try:
            p = next(p for p in app.call('/api/report')['projects'] if p['name'] == 'code')
            seen = {i['name']: i for i in p['items'] if i['kind'] == 'tool'}
            step('the app names each one it was given', seen.keys() == {n for n in before if n not in ('advisor', 'DeferredToolPlaceholder')}, (sorted(seen), sorted(before)))
            step('and has a switch for those that are not needed', [bool(seen[n]['switch']) for n in (*OFF, 'Bash')] == [True, True, False])
            app.call('/api/draft', {'setup': p['id'], 'picks': [{'control': 'tool', 'key': n, 'state': 'off'} for n in OFF]})
            out = app.call('/api/apply', {'setups': [p['id']]})
            step('the app switches two of them off', len(out['done']) == 2 and not out['problems'], out)
            step('in the invented project, and nowhere else', (code / '.claude/settings.local.json').exists() and was == [f.exists() and f.read_bytes() for f in ours])
        finally:
            app.stop()
        after = start('after')
        step('Claude Code starts without these two', before.keys() - after.keys() == {*OFF}, sorted(before.keys() ^ after.keys()))
        step('and no other tool grew because of it', all(after[n] <= before[n] * 1.05 for n in after if n in before), {n: (before.get(n), after[n]) for n in after})
        print(f'     {sum(before.values())} characters of tools before, {sum(after.values())} after')
    finally:
        server.shutdown()
        shutil.rmtree(top, ignore_errors=True)
    print('Something failed.' if failed else 'All good.')
    return failed


if __name__ == '__main__':
    sys.exit(main())
