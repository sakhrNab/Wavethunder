# What Wavethunder remembers, and where

**Claude Code's own files are the truth** for what is switched on. They are read every time and never copied into the
database, so the two cannot disagree. The database holds only what those files cannot: choices not applied yet, the
history, and measurements that are slow to repeat.

One SQLite file on this computer, readable by its owner only:
`~/Library/Application Support/Wavethunder/wavethunder.db` (Mac), `~/.local/share/wavethunder/` (Linux),
`AppData\Roaming\Wavethunder\` (Windows). Copies of every changed file are in `backups/` beside it (the last 40).
`WAVETHUNDER_DATA` names another folder, for a second copy that must not touch the first.

`logs.json` beside it holds what was read out of the session logs, because reading gigabytes of them again at every start
is what made the app slow: names of tools and hook scripts, counts and times per log, never a word of a conversation. A
log is read again only after it changed. The file may be deleted at any time; the next start is then slow once.

The usage guard keeps its own few files there, because it runs inside Claude Code's calls, where opening the database would be too slow:

| File | What it holds |
|---|---|
| `week.json` | the last weekly percentages with their time, when the week starts again, and a short mark that tells one account from another |
| `guard.json` | what only you decide: off until when, which session goes first, extra calls for a session |
| `guard/log.jsonl` | when the guard refused, held or noted something, in which session and by which rule. Never what the call was. Cut when it passes 4 MB |
| `guard/state/` | per session, what the guard has said already, so that it says it once. Removed after 14 days |
| `spent.json` | per session and ten minutes: tokens, answers, waits, small looks and subagents as counts, and the session's title |
| `bin/wavethunder` | a copy of the program, which Claude Code calls. So the app can be moved or closed. On a Mac it has a signature of its own, because macOS kills the app's program outside the app, and it takes the place of the one before only after it started once |
| `bin/made-from` | only on a Mac: a sum of the program and one of its copy, so that the copy is made again only when one of them changed |

`week.json`, `spent.json` and `guard/` may be deleted at any time. Without `guard.json` the guard is on, nobody goes first and no extra calls are left.

| Table | One row is | Points to |
|---|---|---|
| `setups` | a project folder, or the global setup (empty path) | |
| `resources` | one thing that can be switched: its kind and Claude Code's exact name | |
| `drafts` | a choice not applied yet, in one setup | setup, resource |
| `versions` | one press of Apply or Save, over one or many setups | the version it was made on; the one it takes back |
| `place` | the one row that says at which version you are, and which line Redo follows | version |
| `changes` | what a version did in one setup | version, setup |
| `change_items` | one switch in that change: its value and exactly what stood in the file, before and after | change, resource |
| `files` | a text file edited here | |
| `change_files` | that text before and after, whole | change, file |
| `sessions` | the measured start of one session | setup |
| `things` | anything a session was seen to load | |
| `session_things` | this session loaded this thing, with its tokens: what the Timeline draws | session, thing |
| `looked` | the one row that says up to when you have seen what is new | |
| `advices` | one answer of Claude Code or Codex; the newest per setup is kept | setup |
| `advice_items` | one piece of it: a thing, what to do and why | advice, resource |
| `advice_keeps` | a project that needs the thing, where the advice was about all of them | advice item, setup |
| `own_sessions` | a session with a setup of its own, new or held before | setup |
| `own_picks` | one switch or limit in which that session differs from its project | own session, resource |

A choice belongs to exactly one setup, so a project's choices cannot reach another project. Each name and folder is stored
once. Version steps are in `crates/core/src/store.rs`; a shipped step is never edited, the next one is added.

Sessions stay in the database after Claude Code deleted their logs, so days further back than its logs can be shown.

## What is new

A thing is new in a project if a session since you last looked loaded it, one of the last three still does, and none of the
sessions of the 14 days before did (at least the last five are asked, because scripted sessions load less on purpose). It
grew if it weighs at least 200 tokens and a tenth more than before. A project that is new itself brings no news. Until you
say "I have seen it" for the first time, the last seven days count.

Whether anything changed at all is asked every 15 seconds by the screens and every 30 by the desktop app. That look reads
names, times and sizes of files, not their text, and only what is new after it is read (`crates/core/src/watch.rs`).

## Versions

Every Apply and every saved text is one version, made on the version you were at. So versions form lines, and what is in
force is the version you are at with all it was made on.

- **Undo, Redo and going to a version** work out the value of every switch and text at that version and write only what
  differs. No version is removed, so going forward again works. "Before Wavethunder" is what stood there before the very
  first change.
- **Changed outside.** People and Claude change these files too. Before something is changed here, whatever became of it
  since the last version is noted as a version of its own. So undo gives back exactly what stood there.
- **All or nothing.** If one file cannot be written on the way to a version, the others are put back and you stay where
  you were. A switch or text that was changed by hand since, or a protected file, is left alone and named.
- **Shared settings.** Folders of one repository share their settings, so a switch belongs to the folder that holds it.
- **Undo only this** takes back one version and leaves the later ones. That is a change too, so it is a new version.
- A switch or text that was changed elsewhere since then is left alone and named.

A reset is not an undo. It clears what a setup sets itself, as choices that wait for Apply. In the global setup plugins
are left out, because a plugin without a setting there is off.

## One session only

A session can differ from its project. Nothing of Claude Code's is written for that: the choices go at once into
`sessions/<session id>.json` in Wavethunder's folder, and the session is started from a terminal with
`claude --session-id <id> --settings <that file>`, or gone on with by `claude --resume <id> --settings <that file>`.
The app shows the command to copy. Forgetting the setup removes the file and the rows.

- Tried with Claude Code 2.1.358 for skills, plugins, instructions, memory, hooks, connectors and the point of compacting.
  Connectors need `deniedMcpServers` here, which has no effect in a project's own settings. A blocked subagent is still
  named by `/context`; whether its description leaves the start is not known.
- Claude Code adds this file's lists to the project's. So a session can switch off more, but it cannot bring back a server, a
  subagent or an instruction file the project blocks. Skills, plugins, memory, hooks and limits can go both ways.
- It counts only for sessions started with the command, so not for those of the Claude app. An open session has to be
  closed first, and what it has read stays in its conversation until `/clear` or `/compact`.

## Limits

| Limit | Setting | Without it |
|---|---|---|
| When the conversation is compacted | `autoCompactWindow` | 400k for current models |
| Subagents at once | `env`: `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` | 64, or 32 with little memory |
| Model for subagents | `env`: `CLAUDE_CODE_SUBAGENT_MODEL`, with `…_FORCE` also where Claude or the subagent's file names another | Claude decides |
| Subagents that start subagents | `env`: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` | 3 |
| Longest command output | `bashOutputMaxChars` | 30k characters |
| Longest connector answer | `env`: `MAX_MCP_OUTPUT_TOKENS` | 25k tokens |

They are choices like any other: per project or global, saved until Apply, with versions and undo. Claude Code keeps 33k of
the window free for the summary, so it compacts at the window less 33k; the app shows and takes the point where it
happens. A size saved for one model with `/autocompact` comes before the limit in the same file, and is named.

Seen to work: the window, and that `env` reaches a session. The others are taken from Claude Code's docs and were not tried,
because that needs paid answers. What past sessions did (how full, how often compacted, how many subagents at once and
on which model) is read from their records and not stored.

## The usage guard

It is a hook in Claude Code's settings (`PreToolUse`, for every tool) that calls the copy of the program, and it is put there and taken
out by Apply like every other switch. Its lines are limits, so they stand in `env` under these names. Not set means the usual number, `off` means
never. A project, or one session, can have its own.

| Line | Name | Usual |
|---|---|---|
| One message to you | `WAVETHUNDER_WEEK_NOTE` | 60% of the week |
| Subagents only on small models, 2 at once, 4 an hour | `WAVETHUNDER_WEEK_SAVE` | 70% |
| The same with 1 at once, 2 an hour | `WAVETHUNDER_WEEK_WARN` | 85% |
| No tool call for any session | `WAVETHUNDER_WEEK_PAUSE` | 90% |
| A note to Claude that its context is large | `WAVETHUNDER_CONTEXT_WARN` | 200k tokens |
| Only a handover can still be written | `WAVETHUNDER_CONTEXT_STOP` | 400k tokens |
| New subagents of one session in an hour | `WAVETHUNDER_HELPERS_PER_HOUR` | 8 |
| Shortest wait, where the context is above 80k | `WAVETHUNDER_SHORTEST_WAIT` | 4 minutes |
| Claude Code looks the week up every ten minutes | `WAVETHUNDER_ASK_FOR_WEEK` | off |
| Once an hour, which session wastes most | `WAVETHUNDER_HOURLY_NOTE` | off |

- **A pause ends nothing.** Where a person sits in front of the session the call is refused with the reason, and the session stays open. A
  `claude -p` run is held inside its next call and goes on by itself. The guard sends no signal to any process. Only the button "Let it go on" does: it wakes a
  `claude -p` run that another program had stopped.
- **The weekly number** comes from what Claude Code hands to the status line and from the copy it keeps in `~/.claude.json`. Until the week starts
  again it only grows, so an old number still counts; its age is always shown.
- **Another guard** is recognised by what its script does. Putting this one in place takes the other one's hook, status line and
  background jobs out in the same version. Its files stay, and Undo brings it back.
- **If it fails, the call goes through.** That holds for a missing program, an answer it cannot read and a decision that takes longer than five seconds.
- Claude is refused when it reaches for `guard.json` or for these names. That stops slips, not a program that sets out to get around it.

Seen to work with Claude Code 2.1.358 in an invented home (`scripts/guard_with_claude.py`): refusing, holding and going on, the handover past the
ceiling, short waits, subagents only on a small model and only so many in an hour, and that a missing program stops nobody. How many run at once is
checked by the unit tests, without Claude Code.

**Could have been saved** on the page Spending means two things: what an answer read above 200k of context, and answers that only waited or took one
small look. It is an estimate from the logs.

## Texts

A text is read only when you open that item, and only if the listing of that setup names its file: a path from the
browser never decides what is opened. Saving writes at once, unless the file changed since you opened it. Files that
belong to a plugin are shown and cannot be edited.

## How a file is changed

1. Read it, and change the chosen switches only. A file that is not valid is left alone.
2. Keep a copy, write the new version beside it, and save the old values in the history.
3. Swap only if nobody changed the file meanwhile. `~/.claude.json` is changed under Claude Code's own lock,
   the folder `~/.claude.json.lock`.
4. Read it back. Only what is really there counts as applied.

One copy of Wavethunder writes at a time. Work cut short by a crash is checked against the files, and finished, at the next
start. A text file that is protected, or that is one file in several places (a hard link), is not changed.

## Which setting each switch uses

Checked on 24 December 2026 with Claude Code 2.1.358, in the docs and, except for servers, by comparing what it sends
with and without the setting.

| Kind | Setting | Per project | Global default |
|---|---|---|---|
| Skills, also built-in ones | `skillOverrides`: on, name only, typed only, off | yes | yes |
| Plugins | `enabledPlugins` | yes | yes |
| Subagents, also built-in ones | `permissions.deny`: `Agent(name)` | yes | no: a project could not undo it |
| Claude Code's own tools | `permissions.deny`: the bare name, such as `Workflow` | yes | no: a project could not undo it |
| Instruction files | `claudeMdExcludes` | yes | no: a project could not undo it |
| Memory | `autoMemoryEnabled` | yes, all of it | yes |
| Hooks | `disableAllHooks` | yes, all at once | yes |
| Servers in `.mcp.json` | `disabledMcpjsonServers` | yes | no |
| Connectors and other servers | the project's `disabledMcpServers` in `~/.claude.json` | yes | no |
| Servers that an app brings along | `permissions.deny`: `mcp__name`, which takes the tools away but not the server's instructions | yes | no |

**Built-in tools that keep their place:** Bash, Read, Edit and Write (no work on files without them), ToolSearch (it keeps the other tools
small) and Skill (without it another tool grew to four times its size). All others can go. That a blocked tool really is missing from the
next start is checked by `scripts/tools_with_claude.py`. Not tried: blocking a server that the Claude app itself brings along.

Project settings go to `.claude/settings.local.json`, the personal file that stays out of git. Claude Code keeps one such
file, and one entry in `~/.claude.json`, per repository. So worktrees and subfolders of one repository share a setup; the
screen names them.

Not switchable from here: servers the Claude app adds itself, single hooks, single memory files, Claude Code's own tools.
