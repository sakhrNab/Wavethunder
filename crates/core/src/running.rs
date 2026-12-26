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
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Running {
    pub id: String,
    pub project: Option<String>,
    pub name: String,
    pub busy: bool,
    #[serde(skip)]
    pub pid: i64,
    /// Seconds.
    pub started_at: i64,
}

/// Where Claude Code, and the Node.js it may need, get installed. An app that was not started from a terminal is told
/// of none of these folders.
pub(crate) fn places(home: &Path) -> Vec<PathBuf> {
    let usual = [".local/bin", ".claude/local", ".bun/bin", ".volta/bin", ".npm-global/bin"].map(|d| home.join(d)).into_iter().chain(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    // A version manager keeps one folder for each Node.js, the newest is the one in use most likely.
    let mut nvm: Vec<PathBuf> = std::fs::read_dir(home.join(".nvm/versions/node")).into_iter().flatten().flatten().map(|e| e.path().join("bin")).collect();
    let version = |p: &PathBuf| p.to_string_lossy().split(|c: char| !c.is_ascii_digit()).filter_map(|n| n.parse::<u64>().ok()).collect::<Vec<_>>();
    nvm.sort_by_key(|p| std::cmp::Reverse(version(p)));
    usual.chain(nvm).chain(env::var_os("PATH").iter().flat_map(env::split_paths)).collect()
}

pub(crate) fn program(places: &[PathBuf], name: &str) -> PathBuf {
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.into() };
    places.iter().map(|d| d.join(&file)).find(|p| p.is_file()).unwrap_or_else(|| name.into())
}

fn ask(home: &Path) -> Option<Value> {
    let places = places(home);
    let mut child = Command::new(program(&places, "claude")).args(["agents", "--json"]).env("HOME", home).env("PATH", env::join_paths(&places).ok()?).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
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
        let pid = x["pid"].as_i64()?;
        let cwd = Path::new(x["cwd"].as_str()?);
        Some(Running {
            id: x["sessionId"].as_str()?.into(),
            project: projects.iter().find(|p| p.cwd == cwd).map(|p| p.id.clone()),
            name: x["name"].as_str().unwrap_or_default().into(),
            busy: x["status"].as_str() == Some("busy"),
            pid,
            started_at: x["startedAt"].as_i64()? / 1000,
        })
    };
    let mut out: Vec<Running> = list.as_array().into_iter().flatten().filter_map(one).collect();
    out.sort_by_key(|r| -r.started_at);
    out
}

/// Newest first. Nothing when Claude Code did not answer, which on a busy computer happens.
pub fn running(home: &Path, projects: &[Project]) -> Option<Vec<Running>> {
    // Claude Code keeps a note here for each open session. Without the folder there is nothing to ask about.
    if !home.join(".claude/sessions").is_dir() {
        return Some(Vec::new());
    }
    ask(home).map(|v| read(&v, projects))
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
        assert_eq!(program(&places(&home), "claude"), file);
        assert_eq!(program(&[home.join("empty")], "claude"), PathBuf::from("claude"));
        for v in ["v9.1.0", "v26.12.1", "v26.2.0"] {
            std::fs::create_dir_all(home.join(".nvm/versions/node").join(v)).unwrap();
        }
        let nodes: Vec<_> = places(&home).into_iter().filter_map(|p| Some(p.strip_prefix(home.join(".nvm/versions/node")).ok()?.to_string_lossy().replace('\\', "/"))).collect();
        assert_eq!(nodes, ["v26.12.1/bin", "v26.2.0/bin", "v9.1.0/bin"]);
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
