//! The sessions open on this computer right now, as Claude Code itself lists them.
//! `claude agents --json` is the documented way to ask: https://code.claude.com/docs/en/agent-view

use crate::Project;
use serde::Serialize;
use serde_json::Value;
use std::{
    env,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

/// Long enough for a slow disk, short enough that a page never waits for it.
const PATIENCE: Duration = Duration::from_secs(3);

/// One open session. `project` is missing when it runs in a folder the last scan did not list.
#[derive(Serialize, Debug, PartialEq)]
pub struct Running {
    pub id: String,
    pub project: Option<String>,
    pub name: String,
    pub busy: bool,
    /// Seconds.
    pub started_at: i64,
}

/// Where Claude Code, and the Node.js it may need, get installed. An app that was not started from a terminal is told
/// of none of these folders.
fn places(home: &Path) -> Vec<PathBuf> {
    let usual = [home.join(".local/bin"), home.join(".claude/local"), "/opt/homebrew/bin".into(), "/usr/local/bin".into()];
    usual.into_iter().chain(env::var_os("PATH").iter().flat_map(env::split_paths)).collect()
}

fn program(places: &[PathBuf]) -> PathBuf {
    let name = if cfg!(windows) { "claude.exe" } else { "claude" };
    places.iter().map(|d| d.join(name)).find(|p| p.is_file()).unwrap_or_else(|| "claude".into())
}

fn ask(home: &Path) -> Option<Value> {
    let places = places(home);
    let mut child = Command::new(program(&places)).args(["agents", "--json"]).env("HOME", home).env("PATH", env::join_paths(&places).ok()?).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut out = child.stdout.take()?;
    let (send, got) = mpsc::channel();
    thread::spawn(move || {
        let mut text = String::new();
        let _ = out.read_to_string(&mut text);
        let _ = send.send(text);
    });
    let text = got.recv_timeout(PATIENCE).ok();
    if text.is_none() {
        let _ = child.kill();
    }
    let _ = child.wait();
    serde_json::from_str(&text?).ok()
}

/// Only what has a process: a background session that ended or waits for an answer is listed without one.
fn read(list: &Value, projects: &[Project]) -> Vec<Running> {
    let one = |x: &Value| {
        x["pid"].as_i64()?;
        let cwd = Path::new(x["cwd"].as_str()?);
        Some(Running {
            id: x["sessionId"].as_str()?.into(),
            project: projects.iter().find(|p| p.cwd == cwd).map(|p| p.id.clone()),
            name: x["name"].as_str().unwrap_or_default().into(),
            busy: x["status"].as_str() == Some("busy"),
            started_at: x["startedAt"].as_i64()? / 1000,
        })
    };
    let mut out: Vec<Running> = list.as_array().into_iter().flatten().filter_map(one).collect();
    out.sort_by_key(|r| -r.started_at);
    out
}

/// Newest first. Empty as well when Claude Code cannot be asked.
pub fn running(home: &Path, projects: &[Project]) -> Vec<Running> {
    // Claude Code keeps a note here for each open session. Without the folder there is nothing to ask about.
    if !home.join(".claude/sessions").is_dir() {
        return Vec::new();
    }
    ask(home).map_or_else(Vec::new, |v| read(&v, projects))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_claude_code_where_it_was_installed() {
        let home = env::temp_dir().join(format!("wavethunder-places-{}", std::process::id()));
        std::fs::create_dir_all(home.join(".local/bin")).unwrap();
        let file = home.join(".local/bin").join(if cfg!(windows) { "claude.exe" } else { "claude" });
        std::fs::write(&file, "").unwrap();
        assert_eq!(program(&places(&home)), file);
        assert_eq!(program(&[home.join("empty")]), PathBuf::from("claude"));
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn lists_what_has_a_process_newest_first() {
        let list = json!([
            {"sessionId": "a", "cwd": "/x", "name": "One", "pid": 1, "status": "idle", "startedAt": 5000},
            {"sessionId": "b", "cwd": "/x", "name": "Ended", "status": null, "startedAt": 9000},
            {"sessionId": "c", "cwd": "/y", "pid": 3, "status": "busy", "startedAt": 7000},
            {"cwd": "/z", "pid": 4, "startedAt": 1},
        ]);
        let got: Vec<_> = read(&list, &[]).into_iter().map(|r| (r.id, r.name, r.busy, r.started_at, r.project)).collect();
        assert_eq!(got, [("c".into(), String::new(), true, 7, None), ("a".into(), "One".into(), false, 5, None)]);
        assert!(read(&json!({"error": "no"}), &[]).is_empty());
    }
}
