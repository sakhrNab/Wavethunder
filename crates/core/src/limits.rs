//! The limits Claude Code itself keeps while a session works, and what past sessions really did.
//!
//! Checked against the official docs on 2026-12-24: every one of these counts in any settings file, also in a
//! project's own and in one given with `--settings`. The first two were tried with Claude Code 2.1.358 as far as
//! that goes without a paid answer: the compact window shows up in `/context`.
//!
//! What a session did is read from its log and those of its helpers: numbers only, never a word of the conversation.

use crate::{
    controls::{Control, Layers, Ref, State},
    guard,
    kept::{Kept, Log, side_by_side},
    scan::{epoch, lines, secs},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase", tag = "kind")]
pub enum Kind {
    Number { least: u32, most: u32 },
    Model,
    Flag,
}

/// `env`: it is a variable in the `env` part of a settings file, where every value is a text.
#[derive(Debug, Clone, Serialize)]
pub struct Limit {
    pub key: &'static str,
    #[serde(skip)]
    pub env: bool,
    #[serde(flatten)]
    pub kind: Kind,
    /// What Claude Code does by itself, or our guard for its own numbers. `None`: there is no such number.
    pub usual: Option<u32>,
    /// It can also be switched off. Only numbers of our own guard can.
    pub off: bool,
}

const fn number(key: &'static str, env: bool, least: u32, most: u32, usual: Option<u32>) -> Limit {
    Limit { key, env, kind: Kind::Number { least, most }, usual, off: false }
}
/// A number of our own guard. It stands in `env` too, where Claude Code leaves it alone.
const fn ours(key: &'static str, least: u32, most: u32, usual: u32) -> Limit {
    Limit { key, env: true, kind: Kind::Number { least, most }, usual: Some(usual), off: true }
}
const fn plain(key: &'static str, kind: Kind) -> Limit {
    Limit { key, env: true, kind, usual: None, off: false }
}

const WINDOW: &str = "autoCompactWindow";

pub const LIMITS: &[Limit] = &[
    // Its own choice for current models. An older one with 200k of room goes up to that.
    number(WINDOW, false, 100_000, 1_000_000, Some(400_000)),
    number("CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS", true, 1, 64, Some(64)),
    plain("CLAUDE_CODE_SUBAGENT_MODEL", Kind::Model),
    // On its own the model above is only a default, which Claude or a helper's own file can pass over.
    plain("CLAUDE_CODE_SUBAGENT_MODEL_FORCE", Kind::Flag),
    number("CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH", true, 1, 3, Some(3)),
    number("bashOutputMaxChars", false, 4_000, 128_000, Some(30_000)),
    number("MAX_MCP_OUTPUT_TOKENS", true, 2_000, 100_000, Some(25_000)),
    // Per cent of the week, tokens, helpers in an hour, seconds.
    ours(guard::NOTE, 1, 100, 60),
    ours(guard::SAVE, 1, 100, 70),
    ours(guard::WARN, 1, 100, 85),
    ours(guard::PAUSE, 1, 100, 90),
    ours(guard::CONTEXT_WARN, 20_000, 1_000_000, 200_000),
    ours(guard::CONTEXT_STOP, 50_000, 1_000_000, 400_000),
    ours(guard::PER_HOUR, 1, 200, 8),
    ours(guard::WAIT, 30, 600, 240),
    plain(guard::ASK, Kind::Flag),
    plain(HOURLY, Kind::Flag),
];

/// Once an hour the app says which session wasted most. It is the app that does it, not the guard.
pub const HOURLY: &str = "WAVETHUNDER_HOURLY_NOTE";

/// Names Claude Code takes for the newest model of each family.
pub const MODELS: [&str; 4] = ["haiku", "sonnet", "opus", "fable"];

pub fn find(key: &str) -> Option<&'static Limit> {
    LIMITS.iter().find(|l| l.key == key)
}

pub fn allows(key: &str, s: State) -> bool {
    match (find(key).map(|l| l.kind), s) {
        (Some(Kind::Number { least, most }), State::Number(n)) => (least..=most).contains(&n),
        (Some(Kind::Number { .. }), State::Off) => find(key).is_some_and(|l| l.off),
        (Some(Kind::Model), State::Model(_)) | (Some(Kind::Flag), State::On | State::Off) => true,
        _ => false,
    }
}

pub fn read(v: &Value, key: &str) -> State {
    let Some(l) = find(key) else { return State::Inherit };
    let x = if l.env { &v["env"][key] } else { &v[key] };
    let text = match x {
        Value::Null => return State::Inherit,
        Value::String(s) => s.trim().to_string(),
        x => x.to_string(),
    };
    match l.kind {
        // Claude Code takes an empty value as not set.
        _ if text.is_empty() => State::Inherit,
        Kind::Number { .. } if l.off && text == "off" => State::Off,
        Kind::Number { .. } => text.parse().map_or(State::Other, State::Number),
        Kind::Model => MODELS.iter().find(|m| **m == text).map_or(State::Other, |m| State::Model(m)),
        Kind::Flag => if matches!(text.to_lowercase().as_str(), "1" | "true" | "yes" | "on") { State::On } else { State::Off },
    }
}

/// The value as it stands in the file.
pub fn value(l: &Limit, s: State) -> Option<Value> {
    let text = match s {
        State::Number(n) if !l.env => return Some(n.into()),
        State::Number(n) => n.to_string(),
        State::Model(m) => m.into(),
        State::On => "1".into(),
        State::Off if l.off => "off".into(),
        State::Off => "0".into(),
        _ => return None,
    };
    Some(text.into())
}

/// One limit as it stands in a setup.
#[derive(Debug, Serialize)]
pub struct Set {
    #[serde(flatten)]
    pub limit: &'static Limit,
    pub control: Control,
    pub own: State,
    pub inherited: State,
    /// The file of the project's team decides, not the global setup.
    pub shared: bool,
}

/// Sizes saved for one model with `/autocompact`. In the file that decides they come before the limit for every model.
pub fn saved(l: &Layers) -> Vec<(String, u32)> {
    let of = |v: &Value| -> Vec<(String, u32)> {
        v["modelSettings"].as_object().into_iter().flatten().filter_map(|(m, x)| Some((m.clone(), u32::try_from(x[WINDOW].as_u64()?).ok()?))).collect()
    };
    let files: &[&Value] = if l.global { &[&l.user] } else { &[&l.local, &l.shared, &l.user] };
    files.iter().find(|v| !v[WINDOW].is_null() || !of(v).is_empty()).map_or_else(Vec::new, |v| of(v))
}

/// Settings found that decide about compacting before the limit does: switched off altogether, or another size.
pub fn first(l: &Layers) -> Vec<&'static str> {
    let files: &[&Value] = if l.global { &[&l.user] } else { &[&l.local, &l.shared, &l.user] };
    let env = |key: &str| files.iter().map(|v| &v["env"][key]).find(|v| !v.is_null()).map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_lowercase)).filter(|s| !s.trim().is_empty());
    let on = |key: &str| env(key).is_some_and(|s| !matches!(s.trim(), "0" | "false" | "no" | "off"));
    let off = files.iter().map(|v| &v["autoCompactEnabled"]).find(|v| !v.is_null()) == Some(&&Value::Bool(false));
    let mut out = Vec::new();
    out.extend(off.then_some("autoCompactEnabled"));
    out.extend(["DISABLE_AUTO_COMPACT", "DISABLE_COMPACT"].into_iter().filter(|k| on(k)));
    out.extend(["CLAUDE_CODE_AUTO_COMPACT_WINDOW", "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"].into_iter().filter(|k| env(k).is_some()));
    out
}

pub fn set(l: &Layers) -> Vec<Set> {
    LIMITS
        .iter()
        .map(|limit| {
            let r = Ref::new(Control::Limit, limit.key);
            Set { limit, control: Control::Limit, own: l.own(&r), inherited: l.inherited(&r), shared: l.shared_decides(&r) }
        })
        .collect()
}

/// What one session did, as far as the limits speak about it.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Did {
    pub id: String,
    /// Seconds.
    pub at: u64,
    /// The largest context one answer was made from.
    pub peak: u64,
    pub compactions: usize,
    pub helpers: usize,
    /// The most helpers that were at work at one moment.
    pub together: usize,
    pub layers: u32,
}

#[derive(Debug, Default, Serialize)]
pub struct Past {
    /// Newest first.
    pub sessions: Vec<Did>,
    /// How many helpers ran on each model.
    pub models: BTreeMap<String, usize>,
}

/// Read once, and again only after a log changed.
#[derive(Default, Serialize, Deserialize)]
pub struct Seen {
    own: Kept<(u64, usize)>,
    helpers: Kept<Option<Helper>>,
}

impl Seen {
    pub(crate) fn grew(&self) -> bool {
        self.own.grew() | self.helpers.grew()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Helper {
    from: i64,
    to: i64,
    model: String,
    layer: u32,
}

const SESSIONS: usize = 40;
/// How full it got and how often it was compacted, and its subagents.
type OneLog = (Arc<(u64, usize)>, Vec<Helper>);
const END: u64 = 1 << 16;

/// The number behind the first `"key":` of a line. Logs are large, so they are not taken apart for this.
fn number_after(line: &str, key: &str) -> Option<u64> {
    let rest = &line[line.find(&format!("\"{key}\":"))? + key.len() + 3..];
    let rest = rest.trim_start();
    rest[..rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len())].parse().ok()
}

fn peak(path: &Path) -> (u64, usize) {
    let (mut most, mut compactions) = (0, 0);
    for line in lines(path) {
        if line.contains("\"assistant\"") {
            most = most.max(["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| number_after(&line, k)).sum());
        } else if line.contains("\"compact_boundary\"") {
            compactions += 1;
        }
    }
    (most, compactions)
}

fn helper(path: &Path) -> Option<Helper> {
    let time = |v: &Value| v["timestamp"].as_str().and_then(epoch);
    let from = lines(path).take(5).filter_map(|l| serde_json::from_str::<Value>(&l).ok()).find_map(|v| time(&v))?;
    let mut f = fs::File::open(path).ok()?;
    let size = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(size.saturating_sub(END))).ok()?;
    let mut end = Vec::new();
    f.read_to_end(&mut end).ok()?;
    let end = String::from_utf8_lossy(&end);
    let last: Vec<Value> = end.lines().rev().filter_map(|l| serde_json::from_str(l).ok()).collect();
    let note: Value = fs::read_to_string(path.with_extension("meta.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let model = last.iter().filter_map(|v| v["message"]["model"].as_str()).find(|m| !m.starts_with('<')).or_else(|| note["model"].as_str()).unwrap_or_default();
    Some(Helper {
        from,
        to: last.iter().find_map(time).unwrap_or(from).max(from),
        model: MODELS.iter().find(|m| model.contains(**m)).map_or("other", |m| m).into(),
        layer: note["spawnDepth"].as_u64().unwrap_or(1) as u32,
    })
}

/// The most of these spans that lie over one moment. One that ends as another begins does not count with it.
fn together(list: &[Helper]) -> usize {
    let mut turns: Vec<(i64, i32)> = list.iter().flat_map(|h| [(h.from, 1), (h.to.max(h.from + 1), -1)]).collect();
    turns.sort_unstable();
    let (mut now, mut most) = (0, 0);
    for (_, step) in turns {
        now += step;
        most = most.max(now);
    }
    most as usize
}

fn logs(dir: &Path) -> Vec<Log> {
    let all = fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"));
    all.filter_map(|e| e.metadata().ok().map(|m| (m.modified().map_or(0, secs), m.len(), e.path()))).collect()
}

/// `dirs` are the folders Claude Code keeps the logs of these projects in.
pub fn past(dirs: &[PathBuf], seen: &Seen) -> Past {
    let mut files: Vec<Log> = dirs.iter().flat_map(|d| logs(d)).collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files.truncate(SESSIONS);
    // Logs can be hundreds of megabytes, so a few are read side by side.
    let read: Vec<OneLog> = side_by_side(&files, |f| {
        let helpers = logs(&f.2.with_extension("").join("subagents")).iter().filter_map(|h| (*seen.helpers.get(h, helper)).clone()).collect();
        (seen.own.get(f, peak), helpers)
    });
    let mut out = Past::default();
    for (f, (own, helpers)) in files.iter().zip(read) {
        // Without an answer there was no session to speak of.
        if own.0 == 0 {
            continue;
        }
        for h in &helpers {
            *out.models.entry(h.model.clone()).or_default() += 1;
        }
        out.sessions.push(Did {
            id: f.2.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
            at: f.0,
            peak: own.0,
            compactions: own.1,
            helpers: helpers.len(),
            together: together(&helpers),
            layers: helpers.iter().map(|h| h.layer).max().unwrap_or(0),
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn settings_that_come_before_the_limit_are_named() {
        let l = |global, user: Value, local: Value| Layers { global, cwd: "/a".into(), root: "/a".into(), key: "/a".into(), user, shared: Value::Null, local, entry: Value::Null };
        let off = json!({"autoCompactEnabled": false, "env": {"DISABLE_COMPACT": "1", "DISABLE_AUTO_COMPACT": "0", "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "200k"}});
        assert_eq!(first(&l(true, off.clone(), Value::Null)), ["autoCompactEnabled", "DISABLE_COMPACT", "CLAUDE_CODE_AUTO_COMPACT_WINDOW"]);
        // The nearer file wins.
        let near = json!({"autoCompactEnabled": true, "env": {"DISABLE_COMPACT": "", "CLAUDE_CODE_AUTO_COMPACT_WINDOW": ""}});
        assert!(first(&l(false, off, near)).is_empty());
        assert!(first(&l(false, Value::Null, Value::Null)).is_empty());
    }

    #[test]
    fn a_size_saved_for_one_model_counts_in_the_file_that_decides() {
        let own = json!({"modelSettings": {"claude-opus-5-6": {"autoCompactWindow": 1_000_000}, "x": {"effort": "high"}}});
        let l = |global, local: Value| Layers { global, cwd: "/a".into(), root: "/a".into(), key: "/a".into(), user: own.clone(), shared: Value::Null, local, entry: Value::Null };
        let opus = vec![("claude-opus-5-6".to_string(), 1_000_000)];
        assert_eq!(saved(&l(true, Value::Null)), opus);
        assert_eq!(saved(&l(false, Value::Null)), opus);
        assert!(saved(&l(false, json!({"autoCompactWindow": 183_000}))).is_empty());
    }

    #[test]
    fn a_limit_is_read_as_claude_code_writes_it() {
        let v = json!({"autoCompactWindow": 200_000, "env": {"CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS": "3", "CLAUDE_CODE_SUBAGENT_MODEL": "claude-sonnet-5-5", "CLAUDE_CODE_SUBAGENT_MODEL_FORCE": "1", "MAX_MCP_OUTPUT_TOKENS": ""}});
        assert_eq!(read(&v, "autoCompactWindow"), State::Number(200_000));
        assert_eq!(read(&v, "CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS"), State::Number(3));
        assert_eq!(read(&v, "CLAUDE_CODE_SUBAGENT_MODEL"), State::Other);
        assert_eq!(read(&v, "CLAUDE_CODE_SUBAGENT_MODEL_FORCE"), State::On);
        assert_eq!(read(&v, "MAX_MCP_OUTPUT_TOKENS"), State::Inherit);
        assert_eq!(read(&v, "bashOutputMaxChars"), State::Inherit);
    }

    #[test]
    fn only_values_claude_code_takes_are_allowed() {
        assert!(allows("autoCompactWindow", State::Number(100_000)));
        assert!(!allows("autoCompactWindow", State::Number(99_999)));
        assert!(!allows("autoCompactWindow", State::Off));
        assert!(allows("CLAUDE_CODE_SUBAGENT_MODEL", State::Model("haiku")));
        assert!(!allows("PATH", State::Number(1)));
        assert!(allows(guard::PAUSE, State::Off) && allows(guard::PAUSE, State::Number(97)) && !allows(guard::PAUSE, State::Number(101)));
        let v = json!({"env": {"WAVETHUNDER_WEEK_PAUSE": "off", "WAVETHUNDER_ASK_FOR_WEEK": "1"}});
        assert_eq!((read(&v, guard::PAUSE), read(&v, guard::ASK)), (State::Off, State::On));
        assert_eq!(value(find(guard::PAUSE).unwrap(), State::Off), Some("off".into()));
    }

    #[test]
    fn helpers_together_are_those_that_overlap() {
        let h = |from, to| Helper { from, to, model: "opus".into(), layer: 1 };
        assert_eq!(together(&[h(0, 10), h(5, 20), h(10, 30), h(40, 50)]), 2);
        assert_eq!(together(&[h(7, 7), h(7, 7)]), 2);
        assert_eq!(together(&[]), 0);
    }

    #[test]
    fn a_number_is_found_without_taking_the_line_apart() {
        let line = r#"{"type":"assistant","message":{"usage":{"input_tokens":12,"cache_read_input_tokens": 900}}}"#;
        assert_eq!(number_after(line, "input_tokens"), Some(12));
        assert_eq!(number_after(line, "cache_read_input_tokens"), Some(900));
        assert_eq!(number_after(line, "output_tokens"), None);
    }
}
