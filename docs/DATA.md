# What Wavethunder remembers, and where

**Claude Code's own files are the truth** for what is switched on. They are read every time and never copied into the
database, so the two cannot disagree. The database holds only what those files cannot: choices not applied yet, the
history, and measurements that are slow to repeat.

One SQLite file on this computer, readable by its owner only:
`~/Library/Application Support/Wavethunder/wavethunder.db` (Mac), `~/.local/share/wavethunder/` (Linux),
`AppData\Roaming\Wavethunder\` (Windows). Copies of every changed file are in `backups/` beside it (the last 40).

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
| `session_things` | this session loaded this thing: what the Timeline draws | session, thing |

A choice belongs to exactly one setup, so a project's choices cannot reach another project. Each name and folder is stored
once. Version steps are in `crates/core/src/store.rs`; a shipped step is never edited, the next one is added.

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
| Instruction files | `claudeMdExcludes` | yes | no: a project could not undo it |
| Memory | `autoMemoryEnabled` | yes, all of it | yes |
| Hooks | `disableAllHooks` | yes, all at once | yes |
| Servers in `.mcp.json` | `disabledMcpjsonServers` | yes | no |
| Connectors and other servers | the project's `disabledMcpServers` in `~/.claude.json` | yes | no |

Project settings go to `.claude/settings.local.json`, the personal file that stays out of git. Claude Code keeps one such
file, and one entry in `~/.claude.json`, per repository. So worktrees and subfolders of one repository share a setup; the
screen names them.

Not switchable from here: servers the Claude app adds itself, single hooks, single memory files, Claude Code's own tools.
