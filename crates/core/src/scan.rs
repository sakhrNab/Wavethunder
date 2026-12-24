//! Finds projects from Claude Code's own history and measures each one.

use crate::{
    catalog::{control_of, mcp_json, own_servers, plugins, switch},
    controls::Layers,
    startup::{Builder, Item, Scope, When, hook_when, server_of},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    thread,
    time::{SystemTime, UNIX_EPOCH},
};

/// Sessions read per project when counting use. More is slower, not more correct.
const USE_SESSIONS: usize = 40;
const START_SESSIONS: usize = 12;
/// Resumed sessions start with an old conversation, so their first turn is not a startup.
const RESUMED_ABOVE: u64 = 200_000;
/// The hook timeline is folded into this many equal steps, so its total is always complete.
const TIMELINE_STEPS: usize = 160;

#[derive(Debug, Serialize)]
pub struct Report {
    pub generated: u64,
    pub projects: Vec<Project>,
    pub features: &'static [crate::editions::Feature],
}

#[derive(Debug, Serialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(skip)]
    pub cwd: PathBuf,
    pub exists: bool,
    pub worktree: bool,
    pub temporary: bool,
    pub sessions: usize,
    pub last_used: u64,
    pub version: Option<String>,
    /// Real number from the session's first reply.
    pub start_tokens: u64,
    /// `start_tokens` minus every estimated item: tool definitions and the first message.
    pub unexplained_tokens: i64,
    pub use_sessions: usize,
    pub items: Vec<Item>,
    pub timeline: Vec<Pulse>,
    /// Messages and replies in the session the timeline was taken from.
    pub timeline_messages: usize,
    /// Steps at which Claude Code compacted the session, so earlier hook text left the context.
    pub compactions: Vec<usize>,
}

/// Hook text added during one step (0 to 159) of the sampled session.
#[derive(Debug, Serialize)]
pub struct Pulse {
    pub at: usize,
    pub when: When,
    pub chars: usize,
}

pub(crate) struct Start {
    attachments: Vec<Value>,
    pub tokens: u64,
    pub version: Option<String>,
    cwd: Option<String>,
}

pub(crate) fn secs(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn lines(path: &Path) -> impl Iterator<Item = String> {
    fs::File::open(path)
        .ok()
        .into_iter()
        .flat_map(|f| BufReader::with_capacity(1 << 18, f).split(b'\n').map_while(Result::ok))
        .map(|b| String::from_utf8_lossy(&b).into_owned())
}

pub(crate) fn read_start(path: &Path) -> Option<Start> {
    let (mut attachments, mut version, mut cwd) = (Vec::new(), None, None);
    for line in lines(path) {
        let Ok(d) = serde_json::from_str::<Value>(&line) else { continue };
        version = version.or_else(|| d["version"].as_str().map(str::to_string));
        cwd = cwd.or_else(|| d["cwd"].as_str().map(str::to_string));
        match d["type"].as_str() {
            Some("attachment") => attachments.push(d["attachment"].clone()),
            Some("assistant") => {
                let u = &d["message"]["usage"];
                let tokens: u64 = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]
                    .iter()
                    .filter_map(|k| u[*k].as_u64())
                    .sum();
                if tokens > 0 {
                    return Some(Start { attachments, tokens, version, cwd });
                }
            }
            _ => {}
        }
    }
    None
}

/// Counts tool use by server, skill and subagent.
fn count_use(path: &Path, used: &mut BTreeMap<String, usize>) {
    for line in lines(path).filter(|l| l.contains("\"tool_use\"")) {
        let Ok(d) = serde_json::from_str::<Value>(&line) else { continue };
        for c in d["message"]["content"].as_array().into_iter().flatten() {
            if c["type"] != "tool_use" {
                continue;
            }
            let name = c["name"].as_str().unwrap_or_default();
            let key = match name {
                "Skill" => c["input"]["skill"].as_str(),
                "Agent" | "Task" => c["input"]["subagent_type"].as_str(),
                _ => server_of(name),
            };
            if let Some(k) = key {
                *used.entry(k.to_lowercase()).or_default() += 1;
            }
        }
    }
}

/// Hook text over a whole session, plus the hook records for the repeating items.
struct Hooks {
    timeline: Vec<Pulse>,
    messages: usize,
    compactions: Vec<usize>,
    records: Vec<Value>,
}

fn read_hooks(path: &Path) -> Hooks {
    let mut resets = Vec::new();
    let (mut raw, mut records) = (Vec::<Pulse>::new(), Vec::<Value>::new());
    // Text and script name are often separate records that share an id.
    let mut scripts: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut at = 0;
    for line in lines(path) {
        if line.contains("\"type\":\"user\"") || line.contains("\"type\":\"assistant\"") {
            at += 1;
        }
        if line.contains("\"compact_boundary\"") && serde_json::from_str::<Value>(&line).is_ok_and(|d| d["subtype"] == "compact_boundary") {
            resets.push(at);
        }
        if !line.contains("\"hookEvent\"") {
            continue;
        }
        let Ok(d) = serde_json::from_str::<Value>(&line) else { continue };
        let a = &d["attachment"];
        if let Some(c) = a["command"].as_str() {
            scripts.entry(hook_key(a)).or_default().insert(c.to_string());
        }
        let chars = match &a["content"] {
            Value::String(s) => s.chars().count(),
            Value::Array(v) => v.iter().filter_map(Value::as_str).map(|s| s.chars().count()).sum(),
            _ => 0,
        };
        if chars == 0 {
            continue;
        }
        let when = hook_when(a["hookEvent"].as_str().unwrap_or_default());
        raw.push(Pulse { at, when, chars });
        if when != When::Startup {
            records.push(a.clone());
        }
    }
    for r in &mut records {
        // Named only when exactly one script ran; otherwise the text stays grouped by event.
        if let Some(s) = scripts.get(&hook_key(r)).filter(|s| s.len() == 1 && r["command"].is_null()) {
            r["command"] = s.iter().next().cloned().into();
        }
    }
    Hooks { timeline: fold(raw, at), messages: at, compactions: resets.into_iter().map(|r| step(r, at)).collect(), records }
}

fn hook_key(a: &Value) -> String {
    format!("{}|{}", a["hookEvent"].as_str().unwrap_or_default(), a["toolUseID"].as_str().unwrap_or_default())
}

fn step(at: usize, messages: usize) -> usize {
    at * (TIMELINE_STEPS - 1) / messages.max(1)
}

fn fold(raw: Vec<Pulse>, messages: usize) -> Vec<Pulse> {
    let mut steps: BTreeMap<(usize, When), usize> = BTreeMap::new();
    for p in raw {
        *steps.entry((step(p.at, messages), p.when)).or_default() += p.chars;
    }
    steps.into_iter().map(|((at, when), chars)| Pulse { at, when, chars }).collect()
}

fn measure(dir: &Path, home: &Path, config: &Value) -> Option<Project> {
    let mut files: Vec<(u64, u64, PathBuf)> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| e.metadata().ok().map(|m| (m.modified().map_or(0, secs), m.len(), e.path())))
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let last_used = files.first()?.0;

    let start = files
        .iter()
        .take(START_SESSIONS)
        .filter_map(|f| read_start(&f.2))
        .find(|s| s.tokens < RESUMED_ABOVE && s.attachments.iter().any(|a| a["type"] == "skill_listing" || a["type"] == "instructions"))?;
    let cwd = start.cwd.clone()?;
    let path = Path::new(&cwd);

    let mut used = BTreeMap::new();
    let sample = &files[..files.len().min(USE_SESSIONS)];
    for f in sample {
        count_use(&f.2, &mut used);
    }

    let (shared, own) = (mcp_json(path), own_servers(config, path));
    let servers = [shared.clone(), own.clone()].concat();
    let mut b = Builder::default();
    for a in &start.attachments {
        // Repeating hooks are averaged over a longer session below, not taken from one message.
        let repeating = a["hookEvent"].as_str().is_some_and(|e| hook_when(e) != When::Startup);
        if !repeating {
            b.attachment(a, home, path, &servers);
        }
    }
    let longest = sample.iter().max_by_key(|f| f.1)?;
    let hooks = read_hooks(&longest.2);
    hooks.records.iter().for_each(|r| b.hook(r));
    let mut items = b.finish(&used);
    let layers = Layers::project(home, path, config);
    let named = plugins(&layers);
    for i in &mut items {
        match control_of(i, home, config, &shared, &own, &named) {
            Ok(r) => i.switch = Some(switch(&layers, r)),
            Err(why) => i.why = Some(why),
        }
    }

    let explained: usize = items.iter().filter(|i| i.when == When::Startup).map(|i| i.tokens).sum();
    Some(Project {
        id: dir.file_name()?.to_string_lossy().into_owned(),
        name: if path == home { "Home folder".into() } else { path.file_name().map_or_else(|| cwd.clone(), |n| n.to_string_lossy().into_owned()) },
        exists: path.is_dir(),
        worktree: path.join(".git").is_file(),
        temporary: ["/private/", "/tmp", "/var/"].iter().any(|p| cwd.starts_with(p)),
        cwd: path.into(),
        path: cwd.replace(&*home.to_string_lossy(), "~"),
        sessions: files.len(),
        last_used,
        version: start.version,
        start_tokens: start.tokens,
        unexplained_tokens: start.tokens as i64 - explained as i64,
        use_sessions: sample.len(),
        items,
        timeline: hooks.timeline,
        timeline_messages: hooks.messages,
        compactions: hooks.compactions,
    })
}

/// Measures every project Claude Code has history for. `home` is a parameter so tests never touch
/// the real one.
pub fn scan(home: &Path) -> Report {
    let config: Value = fs::read_to_string(home.join(".claude.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let dirs: Vec<PathBuf> = fs::read_dir(home.join(".claude/projects")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    let workers = thread::available_parallelism().map_or(4, |n| n.get()).clamp(1, 6);
    let mut projects: Vec<Project> = thread::scope(|s| {
        let handles: Vec<_> = (0..workers)
            .map(|w| {
                let (dirs, config) = (&dirs, &config);
                s.spawn(move || dirs.iter().skip(w).step_by(workers).filter_map(|d| measure(d, home, config)).collect::<Vec<_>>())
            })
            .collect();
        handles.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect()
    });
    projects.sort_by(|a, b| b.last_used.cmp(&a.last_used).then(a.id.cmp(&b.id)));
    Report { generated: secs(SystemTime::now()), projects, features: crate::editions::FEATURES }
}

/// Startup tokens by scope, for summaries.
pub fn by_scope(p: &Project, scope: Scope) -> usize {
    p.items.iter().filter(|i| i.scope == scope && i.when == When::Startup).map(|i| i.tokens).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folding_a_long_session_keeps_every_character() {
        let raw = (0..5000).map(|at| Pulse { at, when: When::Message, chars: 3 }).collect();
        let folded = fold(raw, 5000);
        assert!(folded.len() <= TIMELINE_STEPS);
        assert_eq!(folded.iter().map(|p| p.chars).sum::<usize>(), 15_000);
    }
}
