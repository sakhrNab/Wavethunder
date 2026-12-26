//! A setup for one session only. Nothing of Claude Code's is written: the choices go into a small settings file in
//! Wavethunder's own folder, and the session is started, or continued, with `--settings` and that file.
//!
//! Tried with Claude Code 2.1.358: skills, plugins, instructions, memory, hooks, connectors and the compact window
//! all follow such a file, for a new session and for one continued with `--resume`. For connectors that needs
//! `deniedMcpServers`, which counts here although it does not in a project's own settings.

use crate::{
    apply::layers,
    controls::{Control, Ref, State, write},
    store::Store,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Pick {
    #[serde(flatten)]
    pub what: Ref,
    pub state: State,
    /// Seconds. Later than the start of the session: it does not count there yet.
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Own {
    pub session: String,
    pub setup: String,
    pub made_at: i64,
    pub picks: Vec<Pick>,
}

/// The id becomes a file name and a part of a command, so nothing but an id may pass.
pub fn is_id(s: &str) -> bool {
    s.len() == 36 && s.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { matches!(c, '0'..='9' | 'a'..='f') })
}

pub fn file(data: &Path, session: &str) -> PathBuf {
    data.join("sessions").join(format!("{session}.json"))
}

/// The settings file that carries out these choices.
pub fn settings(picks: &[Pick]) -> Result<Value, String> {
    let mut v = json!({});
    for p in picks {
        if p.what.control == Control::Server {
            let list = v.as_object_mut().ok_or("not an object")?.entry("deniedMcpServers").or_insert_with(|| json!([]));
            list.as_array_mut().ok_or("not a list")?.push(json!({"serverName": p.what.key}));
        } else {
            write(&mut v, &p.what, p.state)?;
        }
    }
    Ok(v)
}

/// Saves choices for one session and brings its file up to date. `None` forgets a choice.
pub fn choose(home: &Path, data: &Path, store: &mut Store, setup: &str, session: &str, picks: Vec<(Ref, Option<State>)>) -> Result<(), String> {
    if !is_id(session) {
        return Err("That is not the id of a session.".into());
    }
    if setup.is_empty() {
        return Err("A session belongs to a project.".into());
    }
    let l = layers(home, setup);
    let mut out = Vec::new();
    for (r, s) in picks {
        if r.key.is_empty() || r.key.len() > 1000 || r.key.chars().any(char::is_control) {
            return Err("That name cannot be used.".into());
        }
        // The same as the project already says is no choice.
        let s = s.filter(|s| *s != State::Inherit && *s != l.effective(&r, l.own(&r)));
        if s.is_some_and(|s| !l.allows_in_session(&r, s)) {
            return Err(format!("{} cannot be set that way for one session.", r.key));
        }
        out.push((r, s));
    }
    store.own_choose(setup, session, &out)?;
    let own = store.own(session)?.ok_or("The session's setup could not be read back.")?;
    save(&file(data, session), &settings(&own.picks)?).map_err(|e| format!("The file for this session could not be written: {e}"))
}

/// Forgets a session's setup and its file. A command that names the file stops working.
pub fn forget(data: &Path, store: &Store, session: &str) -> Result<(), String> {
    if !is_id(session) {
        return Err("That is not the id of a session.".into());
    }
    store.own_forget(session)?;
    match fs::remove_file(file(data, session)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("The file for this session could not be removed: {e}")),
        _ => Ok(()),
    }
}

fn save(path: &Path, v: &Value) -> std::io::Result<()> {
    let dir = path.parent().ok_or(std::io::ErrorKind::NotFound)?;
    fs::create_dir_all(dir)?;
    let temp = path.with_extension("new");
    let mut o = fs::OpenOptions::new();
    o.create(true).truncate(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(&temp)?;
    f.write_all(serde_json::to_string_pretty(v)?.as_bytes())?;
    f.sync_all()?;
    fs::rename(&temp, path)
}

/// Where Claude Code keeps the log of this session.
pub fn log(home: &Path, session: &str) -> Option<PathBuf> {
    let name = format!("{session}.jsonl");
    let all = is_id(session).then(|| fs::read_dir(home.join(".claude/projects")).ok()).flatten()?;
    all.flatten().map(|d| d.path().join(&name)).find(|p| p.is_file())
}

/// Whether there is one: then the session is continued, else it is started under this id.
pub fn started(home: &Path, session: &str) -> bool {
    log(home, session).is_some()
}

fn quoted(s: &str) -> String {
    if cfg!(windows) { format!("\"{s}\"") } else { format!("'{}'", s.replace('\'', r"'\''")) }
}

/// What a person types to start or continue the session with its own setup.
pub fn command(data: &Path, own: &Own, started: bool) -> String {
    let how = if started { "--resume" } else { "--session-id" };
    // PowerShell of Windows itself knows no `&&`.
    let and = if cfg!(windows) { ";" } else { " &&" };
    format!("cd {}{and} claude {how} {} --settings {}", quoted(&own.setup), own.session, quoted(&file(data, &own.session).to_string_lossy()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "3f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b";
    fn pick(c: Control, key: &str, state: State) -> Pick {
        Pick { what: Ref::new(c, key), state, at: 0 }
    }

    #[test]
    fn the_file_uses_the_words_claude_code_reads_from_it() {
        let v = settings(&[
            pick(Control::Skill, "paint", State::Off),
            pick(Control::Plugin, "kit@market", State::Off),
            pick(Control::Server, "claude.ai Mail MCP", State::Off),
            pick(Control::Agent, "Explore", State::Off),
            pick(Control::Limit, "autoCompactWindow", State::Number(150_000)),
            pick(Control::Limit, "CLAUDE_CODE_SUBAGENT_MODEL", State::Model("haiku")),
        ])
        .unwrap();
        assert_eq!(v, json!({
            "skillOverrides": {"paint": "off"},
            "enabledPlugins": {"kit@market": false},
            "deniedMcpServers": [{"serverName": "claude.ai Mail MCP"}],
            "permissions": {"deny": ["Agent(Explore)"]},
            "autoCompactWindow": 150_000,
            "env": {"CLAUDE_CODE_SUBAGENT_MODEL": "haiku"},
        }));
    }

    #[test]
    fn only_an_id_can_name_a_file() {
        assert!(is_id(ID));
        for bad in ["", "../../etc/passwd", "3f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b/..", "3F2B8A10-0c4d-4e6f-8a9b-1c2d3e4f5a6b", "3f2b8a10 0c4d-4e6f-8a9b-1c2d3e4f5a6b"] {
            assert!(!is_id(bad), "{bad}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_with_a_quote_cannot_end_the_command() {
        let own = Own { session: ID.into(), setup: "/a/it's; rm x".into(), made_at: 0, picks: vec![] };
        assert_eq!(command(Path::new("/d"), &own, false), format!("cd '/a/it'\\''s; rm x' && claude --session-id {ID} --settings '/d/sessions/{ID}.json'"));
        assert!(command(Path::new("/d"), &own, true).contains("--resume"));
    }
}
