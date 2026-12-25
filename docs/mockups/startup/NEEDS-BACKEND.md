# What version D shows that is not finished

- **Advice** was tried with Claude Code and Codex on a Mac. Where it is said that a thing stays on in a project because it was
  used there, this counts the last 40 sessions of each project.
- **Team features** are a list, with no licence check.
- **Watching** works while the app is open. It does not start with the computer, and Windows shows no number on the icon.
- **Desktop app**: built for the Mac (`crates/desktop`). Windows and Linux were not built yet. No update by itself, and no
  signature that lets other people open it.
- **Hook names** are missing where the session record does not say which script ran. Those hooks are grouped by event.
- **Helper sessions** are read for the page Limits only. What they used is still not counted as use.
- **One session's own setup** works for sessions started in a terminal. The Claude app has no way to start one with it.
- **Limits for subagents and outputs** are written as Claude Code's docs say; that it holds to them was not tried.
- **Something switched on that the last session did not have** is not in the start total until the next session.
- **Hooks written inside a skill or subagent** are not listed.

- **The Timeline** shows sessions of the last 90 days whose record lists what they loaded. Resumed sessions have no list.

Versions, text editing, resets, switches, saved choices, Apply, safety copies, history and undo are built: see `docs/DATA.md`.
