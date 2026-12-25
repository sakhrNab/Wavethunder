# Wavethunder

See what Claude Code loads into every project before you type a word, and what it costs.

Connectors, MCP servers, skills, subagents, `CLAUDE.md`, rules, memory and hooks: how big each one
is, whether it is global or belongs to this project, and whether any use of it was found.

**Status: early.** Every switch belongs to one project or to the global setup. Choices are saved in the app and change
Claude Code's settings only when you press Apply, with a safety copy. Every change is a version you can go back to. See [docs/DATA.md](docs/DATA.md).

One session can have a setup of its own: you copy a command that starts it that way, and the project stays as it is. And
limits per project or for all: when a conversation is compacted, how many subagents run at once, on which model.

While it is open it notices when something new starts loading, and says what, where and how much. You can stand on any day
before and bring a project back to how it was then. And you can ask your own Claude Code or Codex what a project does not
need: it gets a list of names and sizes, you see that list first, and nothing changes until you press Apply.

## The Mac app

```sh
npm --prefix ui install
cargo install tauri-cli --version "^2" --locked
cd crates/desktop && cargo tauri build     # makes target/release/bundle/macos/Wavethunder.app
```

A window of its own: no terminal, no address. Closing the window keeps it watching, with the number of new things on its icon; Quit ends it. The screens ask the engine inside the app, so nothing listens on a port.
An app you build yourself opens on your own Mac. To give it to others it has to be signed with an Apple Developer ID
and checked by Apple, which is not done yet. Windows and Linux use the same code and were not built or tried yet.

## Run it in the browser or the terminal

Needs Rust and Node.js.

```sh
npm --prefix ui install
npm --prefix ui run build
cargo run --release -- web     # opens a private address on this computer
cargo run --release -- scan    # the same numbers in the terminal
python3 scripts/smoke.py        # checks what is built against an invented home folder
```

## What is measured and what is estimated

- The startup total of a session is the real number Claude Code recorded.
- The size of each part is estimated from its length.
- "No use found" is only said where at least 10 of a project's last 40 sessions loaded a thing and none used it.
  Sessions run by helpers are not read.

## Privacy

Everything stays on your computer and the app itself makes no network requests. To show which sessions are open
it asks the Claude Code installed on your computer (`claude agents --json`).

**Advice is the one thing that leaves your computer, and only when you press the button.** The app starts your own `claude`
or `codex` for one question, so the list goes to Anthropic or OpenAI under your own plan. The page shows the exact text
first: names, sizes, how often each thing was used, the first words of what a skill or plugin says about itself, and the
names of your projects. No text of a file, no conversation. The tool runs without tools, skills, hooks, servers or your
settings, and leaves no session behind. Only advice about things from the list is kept.

 Lists show names and sizes only. The text of a skill, instruction, memory or hook is read when you open that item; if you edit it,
the old and new text are kept in the app's database so you can undo. Conversations are never shown.
The browser version answers this computer only and needs a new key each time it starts.

## Free and Team

Everything one person needs is free. Team features are planned and will be paid. The list lives in
[`crates/core/src/editions.rs`](crates/core/src/editions.rs).

## Licence

[FSL-1.1-MIT](LICENSE.md). See [NOTICE.md](NOTICE.md) for names, logos and third-party parts.
