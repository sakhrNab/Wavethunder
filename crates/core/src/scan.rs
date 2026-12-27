//! Finds projects from Claude Code's own history and measures each one.

use crate::{
    catalog::{control_of, mcp_json, own_servers, plugins, switch},
    controls::{Control, Layers},
    kept::{Kept, Log, side_by_side},
    startup::{Builder, Item, OWN_TOOL, Scope, When, hook_when, script_name, server_of},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

/// Sessions read per project when counting use. More is slower, not more correct.
const USE_SESSIONS: usize = 40;
const START_SESSIONS: usize = 12;
/// Resumed sessions start with an old conversation, so their first turn is not a startup.
pub(crate) const RESUMED_ABOVE: u64 = 200_000;
/// The hook timeline is folded into this many equal steps, so its total is always complete.
const TIMELINE_STEPS: usize = 160;

#[derive(Debug, Serialize)]
pub struct Report {
    pub generated: u64,
    /// The names of connectors that sessions only know by an id.
    pub names: BTreeMap<String, String>,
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
    /// `start_tokens` minus every estimated item: the first message and what Claude Code puts around it.
    pub unexplained_tokens: i64,
    /// The log notes which tools were sent. Older versions of Claude Code did not, so there they are in the line above.
    pub tools_known: bool,
    pub use_sessions: usize,
    pub items: Vec<Item>,
    pub timeline: Vec<Pulse>,
    /// Messages and replies in the session the timeline was taken from.
    pub timeline_messages: usize,
    /// Steps at which Claude Code compacted the session, so earlier hook text left the context.
    pub compactions: Vec<usize>,
}

/// Hook text added during one step (0 to 159) of the sampled session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pulse {
    pub at: usize,
    pub when: When,
    pub chars: usize,
}

/// What was read from each log. Every Apply or undo needs a fresh report, and the logs are large.
#[derive(Default, Serialize, Deserialize)]
pub struct Logs {
    /// Holds texts, so it is never written down. Only the first lines of a log are read for it.
    #[serde(skip)]
    starts: Kept<Option<Start>>,
    uses: Kept<BTreeMap<String, usize>>,
    hooks: Kept<Hooks>,
}
impl Logs {
    pub(crate) fn grew(&self) -> bool {
        self.uses.grew() | self.hooks.grew()
    }
}

pub(crate) struct Start {
    attachments: Vec<Value>,
    tools: Vec<Value>,
    /// Begun by a program, such as `claude -p`.
    scripted: bool,
    pub tokens: u64,
    pub version: Option<String>,
    pub started: Option<i64>,
    cwd: Option<String>,
}

impl Start {
    /// Whether this start lists what it loaded. A resumed session does not.
    pub(crate) fn complete(&self) -> bool {
        self.tokens < RESUMED_ABOVE && self.attachments.iter().any(|a| a["type"] == "skill_listing" || a["type"] == "instructions")
    }

    pub(crate) fn build(&self, home: &Path, path: &Path, servers: &[String]) -> Builder {
        let mut b = Builder::default();
        for a in &self.attachments {
            // Repeating hooks are averaged over a longer session, not taken from one message.
            let repeating = a["hookEvent"].as_str().is_some_and(|e| hook_when(e) != When::Startup);
            if !repeating {
                b.attachment(a, home, path, servers);
            }
        }
        b.tools(&self.tools, servers);
        b
    }
}

pub(crate) fn secs(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

pub(crate) fn lines(path: &Path) -> impl Iterator<Item = String> {
    fs::File::open(path)
        .ok()
        .into_iter()
        .flat_map(|f| BufReader::with_capacity(1 << 18, f).split(b'\n').map_while(Result::ok))
        .map(|b| String::from_utf8(b).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))
}

/// Seconds since 1970 of a time like `2026-12-24T16:40:00.123Z`.
pub(crate) fn epoch(t: &str) -> Option<i64> {
    let n = |a: usize, b: usize| t.get(a..b)?.parse::<i64>().ok();
    let (y, m, d) = (n(0, 4)?, n(5, 7)?, n(8, 10)?);
    // Days since 1970, with the year starting in March so that leap days come last.
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d - 1 - 719_468;
    Some(days * 86_400 + n(11, 13)? * 3600 + n(14, 16)? * 60 + n(17, 19)?)
}

pub(crate) fn read_start(path: &Path) -> Option<Start> {
    let (mut attachments, mut tools, mut version, mut cwd, mut started, mut scripted) = (Vec::new(), Vec::new(), None, None, None, false);
    for line in lines(path) {
        let Ok(d) = serde_json::from_str::<Value>(&line) else { continue };
        version = version.or_else(|| d["version"].as_str().map(str::to_string));
        started = started.or_else(|| d["timestamp"].as_str().and_then(epoch));
        cwd = cwd.or_else(|| d["cwd"].as_str().map(str::to_string));
        scripted |= d["entrypoint"].as_str().is_some_and(|e| e.starts_with("sdk"));
        match d["type"].as_str() {
            Some("attachment") => attachments.push(d["attachment"].clone()),
            // Side questions, such as one for a title, have a request of their own with fewer tools or none.
            Some("api-request-shape") => {
                if let Some(t) = d["shape"]["tools"].as_array().filter(|t| t.len() > tools.len()) {
                    tools.clone_from(t);
                }
            }
            Some("assistant") => {
                let u = &d["message"]["usage"];
                let tokens: u64 = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]
                    .iter()
                    .filter_map(|k| u[*k].as_u64())
                    .sum();
                if tokens > 0 {
                    return Some(Start { attachments, tools, scripted, tokens, version, started, cwd });
                }
            }
            _ => {}
        }
    }
    None
}

/// Counts tool use by server, skill, subagent and own tool.
fn count_use(path: &Path) -> BTreeMap<String, usize> {
    let mut used = BTreeMap::new();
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
            if server_of(name).is_none() {
                *used.entry(format!("{OWN_TOOL}{}", name.to_lowercase())).or_default() += 1;
            }
        }
    }
    used
}

/// Hook text over a whole session, and what each repeating hook added to it.
#[derive(Serialize, Deserialize)]
struct Hooks {
    timeline: Vec<Pulse>,
    messages: usize,
    compactions: Vec<usize>,
    repeating: Vec<Added>,
}

/// The event, the script where it is known, how many characters and how many times.
type Added = (String, Option<String>, usize, usize);

fn read_hooks(path: &Path) -> Hooks {
    let mut resets = Vec::new();
    let (mut raw, mut records) = (Vec::<Pulse>::new(), Vec::new());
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
            let event = a["hookEvent"].as_str().unwrap_or("Hook").to_string();
            records.push((hook_key(a), event, a["command"].as_str().map(str::to_string), chars));
        }
    }
    let mut repeating: BTreeMap<(String, Option<String>), (usize, usize)> = BTreeMap::new();
    for (key, event, command, chars) in records {
        // Named only when exactly one script ran; otherwise the text stays grouped by event.
        let command = command.or_else(|| scripts.get(&key).filter(|s| s.len() == 1).and_then(|s| s.first().cloned()));
        let sum = repeating.entry((event, command.as_deref().and_then(script_name))).or_default();
        sum.0 += chars;
        sum.1 += 1;
    }
    Hooks {
        timeline: fold(raw, at),
        messages: at,
        compactions: resets.into_iter().map(|r| step(r, at)).collect(),
        repeating: repeating.into_iter().map(|((event, script), (chars, count))| (event, script, chars, count)).collect(),
    }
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

/// The logs of one project, the newest first, and a session of it that lists what it loaded.
struct Found<'a> {
    dir: &'a Path,
    files: Vec<Log>,
    start: Arc<Option<Start>>,
}

impl Found<'_> {
    /// The sessions use is counted in.
    fn sample(&self) -> &[Log] {
        &self.files[..self.files.len().min(USE_SESSIONS)]
    }
    /// The one the hook timeline is taken from.
    fn longest(&self) -> Option<&Log> {
        self.sample().iter().max_by_key(|f| f.1)
    }
}

fn find<'a>(dir: &'a Path, logs: &Logs) -> Option<Found<'a>> {
    let mut files: Vec<Log> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| e.metadata().ok().map(|m| (m.modified().map_or(0, secs), m.len(), e.path())))
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    // The next start will be most like the one that began last, whichever log was written to since. One by a script loads
    // less on purpose. A session that was continued in a new log has the same start there, but without its tools.
    let start = files
        .iter()
        .take(START_SESSIONS)
        .map(|f| logs.starts.get(f, read_start))
        .filter(|s| s.as_ref().as_ref().is_some_and(Start::complete))
        .max_by_key(|s| s.as_ref().as_ref().map(|s| (!s.scripted, s.started, !s.tools.is_empty())))?;
    Some(Found { dir, files, start })
}

/// The Claude app keeps the name of each connector it gave to a session beside its id. Nothing else is taken from there.
pub fn app_names(home: &Path) -> BTreeMap<String, String> {
    let app = if cfg!(any(target_os = "macos", windows)) { crate::apply::data_dir(home).with_file_name("Claude") } else { home.join(".config/Claude") };
    let inside = |d: PathBuf| fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path());
    let mut names = BTreeMap::new();
    for f in inside(app.join("claude-code-sessions")).flat_map(inside).flat_map(inside).filter(|f| f.extension().is_some_and(|x| x == "json")) {
        let Some(v) = fs::read_to_string(f).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { continue };
        for c in v["remoteMcpServersConfig"].as_array().into_iter().flatten() {
            if let (Some(id), Some(name)) = (c["uuid"].as_str(), c["name"].as_str().filter(|n| !n.trim().is_empty())) {
                names.insert(id.to_string(), format!("{name} (Claude app)"));
            }
        }
    }
    names
}

fn measure(found: &Found, home: &Path, config: &Value, logs: &Logs, names: &BTreeMap<String, String>) -> Option<Project> {
    let (dir, files, sample) = (found.dir, &found.files, found.sample());
    let last_used = files.first()?.0;
    let start = found.start.as_ref().as_ref()?;
    let cwd = start.cwd.clone()?;
    let path = Path::new(&cwd);

    let mut used: BTreeMap<String, usize> = BTreeMap::new();
    for f in sample {
        for (k, n) in logs.uses.get(f, count_use).iter() {
            *used.entry(k.clone()).or_default() += n;
        }
    }

    let (shared, own) = (mcp_json(path), own_servers(config, path));
    let servers = [shared.clone(), own.clone()].concat();
    let mut b = start.build(home, path, &servers);
    let hooks = logs.hooks.get(found.longest()?, read_hooks);
    hooks.repeating.iter().for_each(|(event, script, chars, count)| b.hook(event, script.clone(), *chars, *count));
    let mut items = b.finish(&used);
    let layers = Layers::project(home, path, config);
    let named = plugins(&layers);
    for i in &mut items {
        if let Some(n) = names.get(&i.key) {
            i.name.clone_from(n);
        }
    }
    let mut stay = Vec::new();
    for i in &mut items {
        match control_of(i, home, config, &shared, &own, &named) {
            Ok(r) => {
                if r.control == Control::Tool {
                    stay.extend(i.split_instructions());
                }
                i.switch = Some(switch(&layers, r));
            }
            Err(why) => i.why = Some(why),
        }
    }
    items.extend(stay);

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
        version: start.version.clone(),
        start_tokens: start.tokens,
        unexplained_tokens: start.tokens as i64 - explained as i64,
        tools_known: !start.tools.is_empty(),
        use_sessions: sample.len(),
        items,
        timeline: hooks.timeline.clone(),
        timeline_messages: hooks.messages,
        compactions: hooks.compactions.clone(),
    })
}

/// Measures every project Claude Code has history for. `home` is a parameter so tests never touch
/// the real one.
pub fn scan(home: &Path) -> Report {
    scan_again(home, &Logs::default())
}

/// The same, reading only logs that changed since `logs` was filled.
pub fn scan_again(home: &Path, logs: &Logs) -> Report {
    let config: Value = fs::read_to_string(home.join(".claude.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let dirs: Vec<PathBuf> = fs::read_dir(home.join(".claude/projects")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    let found: Vec<Found> = side_by_side(&dirs, |d| find(d, logs)).into_iter().flatten().collect();
    // One project can have more to read than all others together, so each log is a piece of work of its own, the largest first.
    let mut work: Vec<(&Log, bool)> = found.iter().flat_map(|f| f.sample().iter().map(|l| (l, false)).chain(f.longest().map(|l| (l, true)))).collect();
    work.sort_by_key(|(l, _)| std::cmp::Reverse(l.1));
    side_by_side(&work, |(log, hooks)| {
        if *hooks {
            logs.hooks.get(log, read_hooks);
        } else {
            logs.uses.get(log, count_use);
        }
    });
    let names = app_names(home);
    let mut projects: Vec<Project> = side_by_side(&found, |f| measure(f, home, &config, logs, &names)).into_iter().flatten().collect();
    projects.sort_by(|a, b| b.last_used.cmp(&a.last_used).then(a.id.cmp(&b.id)));
    Report { generated: secs(SystemTime::now()), names, projects, features: crate::editions::FEATURES }
}

/// Startup tokens by scope, for summaries.
pub fn by_scope(p: &Project, scope: Scope) -> usize {
    p.items.iter().filter(|i| i.scope == scope && i.when == When::Startup).map(|i| i.tokens).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_read_across_leap_days() {
        assert_eq!(epoch("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(epoch("2024-02-29T12:00:00.5Z"), Some(1_709_208_000));
        assert_eq!(epoch("2026-12-24T16:40:05.123Z"), Some(1_798_130_405));
        assert_eq!(epoch("yesterday"), None);
    }

    #[test]
    fn folding_a_long_session_keeps_every_character() {
        let raw = (0..5000).map(|at| Pulse { at, when: When::Message, chars: 3 }).collect();
        let folded = fold(raw, 5000);
        assert!(folded.len() <= TIMELINE_STEPS);
        assert_eq!(folded.iter().map(|p| p.chars).sum::<usize>(), 15_000);
    }
}
