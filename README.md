# Wavethunder

See what Claude Code loads into every project before you type a word, and what it costs.

Connectors, MCP servers, skills, subagents, `CLAUDE.md`, rules, memory and hooks: how big each one
is, whether it is global or belongs to this project, and whether any use of it was found.

**Status: early.** Every switch belongs to one project or to the global setup. Choices are saved in the app and change
Claude Code's settings only when you press Apply, with a safety copy. Every change is a version you can go back to. See [docs/DATA.md](docs/DATA.md).

One session can have a setup of its own: you copy a command that starts it that way, and the project stays as it is. And
limits per project or for all: when a conversation is compacted, how many subagents run at once, on which model.

## Run it

Needs Rust and Node.js.

```sh
npm --prefix ui install
npm --prefix ui run build
cargo run --release -- web     # opens a private address on this computer
cargo run --release -- scan    # the same numbers in the terminal
python3 scripts/smoke.py        # checks the built app against an invented home folder
```

## What is measured and what is estimated

- The startup total of a session is the real number Claude Code recorded.
- The size of each part is estimated from its length.
- "No use found" is only said where at least 10 of a project's last 40 sessions loaded a thing and none used it.
  Sessions run by helpers are not read.

## Privacy

Everything stays on your computer and the app itself makes no network requests. To show which sessions are open
it asks the Claude Code installed on your computer (`claude agents --json`). Lists show names and sizes only. The text of a skill, instruction, memory or hook is read when you open that item; if you edit it,
the old and new text are kept in the app's database so you can undo. Conversations are never shown.
The browser version answers this computer only and needs a new key each time it starts.

## Free and Team

Everything one person needs is free. Team features are planned and will be paid. The list lives in
[`crates/core/src/editions.rs`](crates/core/src/editions.rs).

## Licence

[FSL-1.1-MIT](LICENSE.md). See [NOTICE.md](NOTICE.md) for names, logos and third-party parts.
