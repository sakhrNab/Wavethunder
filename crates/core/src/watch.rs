//! Notices that something changed, without reading it: a session began, or a file that decides what loads is another one.
//! It is asked every quarter minute, so it only looks at names, times and sizes.

use crate::{
    controls::read_json,
    scan::{Project, read_start, secs},
};
use std::{
    collections::HashMap,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    time::SystemTime,
};

/// A log this old without a start will not get one any more.
const OPENING: u64 = 600;

#[derive(Default)]
pub struct Eye {
    files: Option<u64>,
    /// Logs without a start yet, by the time they last changed. `None` once they have one.
    logs: HashMap<PathBuf, Option<u64>>,
    /// Goes up by one with every change that was noticed.
    pub stamp: u64,
}

/// Time and size of a file, or of a folder, which has a new time when something in it was added or removed.
fn trace(p: &Path, h: &mut DefaultHasher) {
    if let Ok(m) = fs::metadata(p) {
        (p, m.modified().ok(), if m.is_dir() { 0 } else { m.len() }).hash(h);
    }
}

fn inside(p: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path())
}

/// A folder with settings, skills, commands, subagents and rules.
fn folder(base: &Path, h: &mut DefaultHasher) {
    for f in ["settings.json", "settings.local.json", "CLAUDE.md"] {
        trace(&base.join(f), h);
    }
    for d in ["skills", "commands", "agents", "rules"] {
        let d = base.join(d);
        trace(&d, h);
        for f in inside(&d) {
            trace(&if f.is_dir() { f.join("SKILL.md") } else { f }, h);
        }
    }
}

fn files(home: &Path, projects: &[Project]) -> u64 {
    let mut h = DefaultHasher::new();
    folder(&home.join(".claude"), &mut h);
    trace(&home.join(".claude/plugins/installed_plugins.json"), &mut h);
    // Claude Code writes this file all the time. Only the parts about servers decide what loads.
    let config = read_json(&home.join(".claude.json"));
    for part in ["mcpServers", "claudeAiMcpEverConnected"] {
        config[part].to_string().hash(&mut h);
    }
    for p in projects.iter().filter(|p| p.exists && !p.temporary && p.cwd != home) {
        folder(&p.cwd.join(".claude"), &mut h);
        for f in ["CLAUDE.md", "CLAUDE.local.md", ".mcp.json"] {
            trace(&p.cwd.join(f), &mut h);
        }
        let own = &config["projects"][&*p.cwd.to_string_lossy()];
        for part in ["mcpServers", "disabledMcpServers"] {
            own[part].to_string().hash(&mut h);
        }
    }
    h.finish()
}

impl Eye {
    /// Whether something changed since the last look. The first look only learns how things are.
    pub fn look(&mut self, home: &Path, projects: &[Project]) -> bool {
        let first = self.files.is_none();
        let now = files(home, projects);
        let mut changed = self.files.replace(now) != Some(now);
        for log in inside(&home.join(".claude/projects")).flat_map(|d| inside(&d).collect::<Vec<_>>()).filter(|f| f.extension().is_some_and(|e| e == "jsonl")) {
            let known = self.logs.get(&log);
            if known == Some(&None) {
                continue;
            }
            let at = fs::metadata(&log).and_then(|m| m.modified()).map_or(0, secs);
            if known == Some(&Some(at)) {
                continue;
            }
            // A session has its start once the first answer is there. One that is old was read long ago, or never had one.
            let begun = first && at + OPENING < secs(SystemTime::now()) || read_start(&log).is_some();
            changed |= begun;
            self.logs.insert(log, if begun { None } else { Some(at) });
        }
        if changed && !first {
            self.stamp += 1;
        }
        changed && !first
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notices_a_new_skill_and_a_session_once_it_has_its_first_answer() {
        let home = std::env::temp_dir().join(format!("wavethunder-watch-{}", std::process::id()));
        let logs = home.join(".claude/projects/-x");
        fs::create_dir_all(home.join(".claude/skills/a")).unwrap();
        fs::create_dir_all(&logs).unwrap();
        fs::write(home.join(".claude/skills/a/SKILL.md"), "one").unwrap();
        let mut eye = Eye::default();
        let mut seen = vec![eye.look(&home, &[]), eye.look(&home, &[])];
        fs::write(home.join(".claude/skills/a/SKILL.md"), "longer").unwrap();
        seen.extend([eye.look(&home, &[]), eye.look(&home, &[])]);
        fs::write(logs.join("s.jsonl"), "{\"type\":\"user\"}\n").unwrap();
        seen.push(eye.look(&home, &[]));
        fs::write(logs.join("s.jsonl"), "{\"type\":\"user\"}\n{\"type\":\"assistant\",\"message\":{\"usage\":{\"input_tokens\":5}}}\n").unwrap();
        // Written within the same second, so the time alone would not show it.
        eye.logs.insert(logs.join("s.jsonl"), Some(0));
        seen.extend([eye.look(&home, &[]), eye.look(&home, &[])]);
        fs::write(home.join(".claude.json"), "{\"numStartups\":8}").unwrap();
        seen.push(eye.look(&home, &[]));
        fs::write(home.join(".claude.json"), "{\"numStartups\":9,\"mcpServers\":{\"new\":{}}}").unwrap();
        seen.push(eye.look(&home, &[]));
        fs::remove_dir_all(&home).unwrap();
        assert_eq!(seen, [false, false, true, false, false, true, false, false, true]);
        assert_eq!(eye.stamp, 3);
    }
}
