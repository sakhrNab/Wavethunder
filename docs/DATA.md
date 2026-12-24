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
| `changes` | one press of Apply, in one setup | setup |
| `change_items` | one switch in that change: value before and after, exactly what stood in the file, and when it was undone | change, resource |
| `sessions` | the measured start of one session | setup |

A choice belongs to exactly one setup, so a project's choices cannot reach another project. Each name and folder is stored
once. Version steps are in `crates/core/src/store.rs`; a shipped step is never edited, the next one is added.

## How a file is changed

1. Read it, and change the chosen switches only. A file that is not valid is left alone.
2. Keep a copy, write the new version beside it, and save the old values in the history.
3. Swap only if nobody changed the file meanwhile. `~/.claude.json` is changed under Claude Code's own lock,
   the folder `~/.claude.json.lock`.
4. Read it back. Only what is really there counts as applied; after a crash this check runs at the next start.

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
