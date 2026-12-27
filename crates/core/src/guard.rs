//! The usage guard: a hook Claude Code calls before every tool call. It refuses what wastes tokens, and holds or refuses
//! everything when the week is nearly used up.
//!
//! It runs as a process of its own for every call, so it works with the app closed. Whatever goes wrong in here, the call
//! goes through. Nothing is ever sent to another process: a `claude -p` run is held by letting its hook wait.
//! Hooks, their input and their timeouts: https://code.claude.com/docs/en/hooks (read on 2026-12-26).

use crate::{
    apply::{keep_new, write_private},
    controls::{Layers, main_folder, read_json},
    limits::{self, MODELS},
    own,
    week::{self, Week},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    hash::{DefaultHasher, Hasher},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, SystemTime},
};

pub const NOTE: &str = "WAVETHUNDER_WEEK_NOTE";
pub const SAVE: &str = "WAVETHUNDER_WEEK_SAVE";
pub const WARN: &str = "WAVETHUNDER_WEEK_WARN";
pub const PAUSE: &str = "WAVETHUNDER_WEEK_PAUSE";
pub const CONTEXT_WARN: &str = "WAVETHUNDER_CONTEXT_WARN";
pub const CONTEXT_STOP: &str = "WAVETHUNDER_CONTEXT_STOP";
pub const PER_HOUR: &str = "WAVETHUNDER_HELPERS_PER_HOUR";
pub const WAIT: &str = "WAVETHUNDER_SHORTEST_WAIT";
/// Has Claude Code look the weekly number up when no terminal told it for a while.
pub const ASK: &str = "WAVETHUNDER_ASK_FOR_WEEK";
/// The names of all of them begin like this, and nothing else does.
pub const OURS: &str = "WAVETHUNDER_";

const AT_ONCE: &str = "CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS";
const MODEL: &str = "CLAUDE_CODE_SUBAGENT_MODEL";
const FORCE: &str = "CLAUDE_CODE_SUBAGENT_MODEL_FORCE";

/// While the week runs low: helpers at once and in an hour.
pub const SAVING: (usize, usize) = (2, 4);
/// The same from the last warning on.
pub const LAST: (usize, usize) = (1, 2);
/// Below this a short wait costs little.
const WAIT_CONTEXT: u64 = 80_000;
const WARN_EVERY: u64 = 10;
const CHECKS: u64 = 4;
/// A helper that did not write for so long has ended or hangs.
const ALIVE: Duration = Duration::from_secs(900);
const HOUR: Duration = Duration::from_secs(3600);
const SMALL: [&str; 2] = ["haiku", "sonnet"];
const EDITS: [&str; 4] = ["Write", "Edit", "MultiEdit", "NotebookEdit"];
/// The guard decides within this, or lets the call through.
const PATIENCE: Duration = Duration::from_secs(5);
/// How often a held run looks whether it may go on.
const LOOK: Duration = Duration::from_secs(20);
/// Claude Code lets a call through when its hook takes longer. A week and a day, so a held run never gets there.
const HOLD: u32 = 8 * 86_400;
/// A new program has to start and end within this. The system looks it over the first time, which takes a moment.
const FIRST: Duration = Duration::from_secs(10);

// ---- its place in the settings

/// The program Claude Code calls: a copy in Wavethunder's own folder. Set once, when the engine starts.
static PROGRAM: OnceLock<PathBuf> = OnceLock::new();

pub fn at(data: &Path) -> PathBuf {
    data.join("bin").join(if cfg!(windows) { "wavethunder.exe" } else { "wavethunder" })
}
pub fn know(data: &Path) {
    let _ = PROGRAM.set(at(data));
}
fn program() -> String {
    PROGRAM.get().map_or_else(|| "wavethunder".into(), |p| p.to_string_lossy().into_owned())
}

/// The program that is copied: the small one beside the app, or this one.
fn source() -> std::io::Result<PathBuf> {
    let me = env::current_exe()?;
    let small = me.with_file_name(if cfg!(windows) { "wavethunder.exe" } else { "wavethunder" });
    Ok(if small.is_file() { small } else { me })
}

/// Puts the program where Claude Code calls it.
pub fn install(data: &Path) -> Result<(), String> {
    put(&source().map_err(not_put)?, &at(data))
}
fn not_put(e: std::io::Error) -> String {
    format!("The guard could not be put in place: {e}")
}

/// Not written over in place: a program that runs may not change.
/// macOS kills the app's own program outside its bundle, because its signature names files that are only there. So there
/// the copy gets a signature of its own, and has to start once before it takes the place of the one before.
fn put(from: &Path, to: &Path) -> Result<(), String> {
    if from == to {
        return Ok(());
    }
    let mac = cfg!(target_os = "macos");
    let (new, there) = (fs::read(from).map_err(not_put)?, fs::read(to).unwrap_or_default());
    // Signed, the copy is no longer the same as what it was made from. So the sums of both are kept beside it.
    let made = to.with_file_name("made-from");
    let sums = |copy: &[u8]| format!("{:016x} {:016x}", sum(&new), sum(copy));
    let same = if mac { fs::read_to_string(&made).is_ok_and(|s| s == sums(&there)) } else { new == there };
    if same {
        return Ok(());
    }
    fs::create_dir_all(to.with_file_name("")).map_err(not_put)?;
    let temp = to.with_file_name(format!(".new-{}", std::process::id()));
    let ready = || {
        fs::copy(from, &temp).map_err(not_put)?;
        if mac {
            sign(&temp)?;
            starts(&temp)?;
        }
        fs::rename(&temp, to).map_err(not_put)
    };
    if let Err(e) = ready() {
        let _ = fs::remove_file(&temp);
        return Err(e);
    }
    if mac {
        // Where this cannot be written, the copy is only made once more at the next start.
        let _ = fs::read(to).and_then(|copy| fs::write(&made, sums(&copy)));
    }
    Ok(())
}

fn sum(b: &[u8]) -> u64 {
    let mut h = DefaultHasher::new();
    h.write(b);
    h.finish()
}

/// A signature that names nobody and needs no bundle around it.
fn sign(program: &Path) -> Result<(), String> {
    let out = Command::new("/usr/bin/codesign").args(["--force", "--sign", "-", "--identifier", "com.wavethunder.guard"]).arg(program).stdin(Stdio::null()).output().map_err(not_put)?;
    if out.status.success() { Ok(()) } else { Err(format!("The guard could not be signed, so nothing was changed: {}", String::from_utf8_lossy(&out.stderr).trim())) }
}

/// Calls it as Claude Code does, but with nothing to judge: then it reads and writes nothing, and ends well.
fn starts(program: &Path) -> Result<(), String> {
    let mut child = Command::new(program).arg("guard").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(not_put)?;
    let begun = SystemTime::now();
    let how = loop {
        match child.try_wait().map_err(not_put)? {
            Some(s) if s.success() => return Ok(()),
            Some(s) => break s.to_string(),
            None if begun.elapsed().is_ok_and(|e| e > FIRST) => {
                let _ = child.kill();
                let _ = child.wait();
                break format!("no answer in {} seconds", FIRST.as_secs());
            }
            None => thread::sleep(Duration::from_millis(20)),
        }
    };
    Err(format!("The new guard does not start on this computer ({how}), so nothing was changed."))
}

/// Whether Claude Code calls our guard at all.
pub fn in_place(home: &Path) -> bool {
    let v = read_json(&home.join(".claude/settings.json"));
    v["disableAllHooks"] != true && !find(&v, Which::Ours).is_empty()
}

fn is_ours(h: &Value, word: &str) -> bool {
    let named = |c: &str| Path::new(c.trim_matches('"')).file_stem().is_some_and(|n| n == "wavethunder");
    h["command"].as_str().is_some_and(named) && h["args"].as_array().is_some_and(|a| a.first().is_some_and(|x| x == word))
}

pub fn entry() -> Value {
    json!({"type": "command", "command": program(), "args": ["guard"], "timeout": HOLD})
}

/// The status line is one command for a shell, so its path is quoted.
pub fn status_entry() -> Value {
    json!({"type": "command", "command": format!("\"{}\" status", program()), "refreshInterval": 60})
}
pub fn status_is_ours(v: &Value) -> bool {
    v["statusLine"]["command"].as_str().and_then(|c| c.strip_suffix(" status")).is_some_and(|c| Path::new(c.trim_matches('"')).file_stem().is_some_and(|n| n == "wavethunder"))
}

/// How a hook is named: its command as Claude Code runs it.
pub fn name_of(h: &Value) -> String {
    let args = h["args"].as_array().into_iter().flatten().filter_map(Value::as_str);
    std::iter::once(h["command"].as_str().unwrap_or_default()).chain(args).collect::<Vec<_>>().join(" ")
}

/// Which hook is meant: ours, or one with this command.
#[derive(Clone, Copy)]
pub enum Which<'a> {
    Ours,
    Named(&'a str),
}
impl Which<'_> {
    fn is(self, h: &Value) -> bool {
        match self {
            Which::Ours => is_ours(h, "guard"),
            Which::Named(n) => name_of(h) == n,
        }
    }
}

/// Every place such a hook stands in, with all that is needed to put it back there.
pub fn find(v: &Value, which: Which) -> Vec<Value> {
    let mut out = Vec::new();
    for (event, groups) in v["hooks"].as_object().into_iter().flatten() {
        for (g, group) in groups.as_array().into_iter().flatten().enumerate() {
            let hooks = group["hooks"].as_array().map_or(&[][..], |a| a);
            for (h, hook) in hooks.iter().enumerate().filter(|(_, h)| which.is(h)) {
                let mut frame = group.as_object().cloned().unwrap_or_default();
                frame.shift_remove("hooks");
                out.push(json!({"event": event, "frame": frame, "hook": hook, "at": [g, h, usize::from(hooks.len() == 1)]}));
            }
        }
    }
    out
}

/// Takes such a hook out, and the groups that are empty without it. Groups that were empty before stay.
pub fn take_out(v: &mut Value, which: Which) {
    let Some(events) = v.get_mut("hooks").and_then(Value::as_object_mut) else { return };
    let mut emptied = Vec::new();
    for (event, groups) in events.iter_mut() {
        let Some(groups) = groups.as_array_mut() else { continue };
        let before = groups.len();
        groups.retain_mut(|group| {
            let Some(hooks) = group.get_mut("hooks").and_then(Value::as_array_mut) else { return true };
            let all = hooks.len();
            hooks.retain(|h| !which.is(h));
            all == hooks.len() || !hooks.is_empty()
        });
        if groups.is_empty() && before > 0 {
            emptied.push(event.clone());
        }
    }
    for e in &emptied {
        events.shift_remove(e);
    }
    if !emptied.is_empty() && events.is_empty() {
        v.as_object_mut().map(|m| m.shift_remove("hooks"));
    }
}

const SHAPE: &str = "The hooks in the settings are not in the form Claude Code uses, so they were left alone.";

/// Puts hooks back exactly where `find` saw them.
pub fn put_back(v: &mut Value, places: &[Value]) -> Result<(), String> {
    for p in places {
        let at = |i: usize| p["at"][i].as_u64().unwrap_or(0) as usize;
        let event = p["event"].as_str().ok_or(SHAPE)?;
        let hooks = v.as_object_mut().ok_or(SHAPE)?.entry("hooks").or_insert_with(|| json!({}));
        let groups = hooks.as_object_mut().ok_or(SHAPE)?.entry(event).or_insert_with(|| json!([])).as_array_mut().ok_or(SHAPE)?;
        let same = |g: &Value| {
            let mut frame = g.as_object().cloned().unwrap_or_default();
            frame.shift_remove("hooks");
            Value::Object(frame) == p["frame"]
        };
        let spot = if at(2) == 1 { None } else { Some(at(0)).filter(|g| groups.get(*g).is_some_and(same)).or_else(|| groups.iter().position(same)) };
        if let Some(list) = spot.and_then(|g| groups[g]["hooks"].as_array_mut()) {
            list.insert(at(1).min(list.len()), p["hook"].clone());
        } else {
            let mut group = p["frame"].clone();
            group["hooks"] = json!([p["hook"]]);
            groups.insert(at(0).min(groups.len()), group);
        }
    }
    Ok(())
}

/// Adds ours at the end, for every tool.
pub fn put_in(v: &mut Value) -> Result<(), String> {
    take_out(v, Which::Ours);
    let end = v["hooks"]["PreToolUse"].as_array().map_or(0, Vec::len);
    put_back(v, &[json!({"event": "PreToolUse", "frame": {"matcher": "*"}, "hook": entry(), "at": [end, 0, 1]})])
}

// ---- its numbers

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Rules {
    /// Per cent of the week. `None`: switched off.
    pub note: Option<u32>,
    pub save: Option<u32>,
    pub warn: Option<u32>,
    pub pause: Option<u32>,
    pub context_warn: Option<u32>,
    pub context_stop: Option<u32>,
    pub per_hour: Option<u32>,
    /// Seconds.
    pub wait: Option<u32>,
    pub ask: bool,
    /// From the limits Claude Code keeps itself.
    pub at_once: Option<u32>,
    /// Every helper runs on a small model anyway.
    pub small: bool,
}

/// How far the week is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Step {
    #[default]
    Free,
    Note,
    Save,
    Warn,
    Pause,
}

impl Rules {
    /// What holds for a session: its own setup first, then the project, its team, and the global setup.
    pub fn of(l: &Layers, own: &Value) -> Self {
        let files: &[&Value] = if l.global { &[&l.user] } else { &[own, &l.local, &l.shared, &l.user] };
        let state = |key: &str| files.iter().map(|v| limits::read(v, key)).find(|s| *s != crate::controls::State::Inherit);
        use crate::controls::State::{Model, Number, Off, On};
        let number = |key: &str| match state(key) {
            Some(Number(n)) => Some(n),
            Some(Off) => None,
            _ => limits::find(key).and_then(|l| l.usual),
        };
        let on = |key: &str| state(key) == Some(On);
        Rules {
            note: number(NOTE),
            save: number(SAVE),
            warn: number(WARN),
            pause: number(PAUSE),
            context_warn: number(CONTEXT_WARN),
            context_stop: number(CONTEXT_STOP),
            per_hour: number(PER_HOUR),
            wait: number(WAIT),
            ask: on(ASK),
            at_once: match state(AT_ONCE) { Some(Number(n)) => Some(n), _ => None },
            small: on(FORCE) && matches!(state(MODEL), Some(Model(m)) if SMALL.contains(&m)),
        }
    }

    pub fn for_session(home: &Path, data: &Path, cwd: &Path, session: &str) -> Self {
        let own = if own::is_id(session) { read_json(&own::file(data, session)) } else { Value::Null };
        // What Claude Code keeps about the project holds none of these numbers, so that large file is not read.
        Self::of(&Layers::project(home, cwd, &Value::Null), &own)
    }

    pub fn global(home: &Path) -> Self {
        Self::of(&Layers::global(home), &Value::Null)
    }

    pub fn step(&self, percent: f64) -> Step {
        let past = |n: Option<u32>| n.is_some_and(|n| percent >= f64::from(n));
        [(self.pause, Step::Pause), (self.warn, Step::Warn), (self.save, Step::Save), (self.note, Step::Note)].into_iter().find(|(n, _)| past(*n)).map_or(Step::Free, |(_, s)| s)
    }
}

// ---- what only a person can do

/// Kept in Wavethunder's own folder, and counts at once.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Person {
    /// Nothing is refused until then. `0`: until it is switched on again.
    pub off: Option<i64>,
    /// This session keeps the usual number of helpers while the week runs low.
    pub first: Option<String>,
    pub passes: BTreeMap<String, Pass>,
}
#[derive(Debug, Default, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Pass {
    pub calls: u32,
    pub until: i64,
}

impl Person {
    pub fn is_off(&self, now: i64) -> bool {
        self.off.is_some_and(|t| t == 0 || t > now)
    }
    fn pass(&self, session: &str, now: i64) -> Option<Pass> {
        self.passes.get(session).copied().filter(|p| p.calls > 0 && p.until > now)
    }
}

fn person_file(data: &Path) -> PathBuf {
    data.join("guard.json")
}
pub fn person(data: &Path) -> Person {
    fs::read(person_file(data)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Changes that file, one after the other, also when several hooks run at once.
pub fn change(data: &Path, now: i64, how: impl FnOnce(&mut Person)) -> Result<Person, String> {
    let say = |e: std::io::Error| format!("The guard's own file could not be changed: {e}");
    fs::create_dir_all(data).map_err(say)?;
    let lock = fs::OpenOptions::new().create(true).truncate(false).write(true).open(data.join("guard.lock")).map_err(say)?;
    lock.lock().map_err(say)?;
    let mut p = person(data);
    how(&mut p);
    p.passes.retain(|_, x| x.calls > 0 && x.until > now);
    p.off = p.off.filter(|t| *t == 0 || *t > now);
    let temp = data.join(format!(".guard.wavethunder-{}", std::process::id()));
    write_private(&temp, &serde_json::to_vec_pretty(&p).map_err(|e| e.to_string())?, Path::new("")).and_then(|()| fs::rename(&temp, person_file(data))).map_err(say)?;
    Ok(p)
}

/// Uses up one call. How many are left after it, or nothing without a pass.
fn use_pass(data: &Path, session: &str, now: i64) -> Option<u32> {
    person(data).pass(session, now)?;
    let mut left = None;
    change(data, now, |p| {
        if let Some(x) = p.passes.get_mut(session).filter(|x| x.calls > 0 && x.until > now) {
            x.calls -= 1;
            left = Some(x.calls);
        }
    })
    .ok()?;
    left
}

// ---- what is known about a session

fn tail(path: &Path, bytes: u64) -> String {
    let read = || {
        let mut f = fs::File::open(path)?;
        let size = f.metadata()?.len();
        f.seek(SeekFrom::Start(size.saturating_sub(bytes)))?;
        let mut b = Vec::new();
        f.read_to_end(&mut b)?;
        std::io::Result::Ok(b)
    };
    String::from_utf8_lossy(&read().unwrap_or_default()).into_owned()
}

/// What the latest answer was made from, in tokens, and the model that gave it. 0 when not known.
pub fn context(log: &Path) -> (u64, String) {
    let end = tail(log, 400_000);
    for line in end.lines().rev().filter(|l| l.contains("\"usage\"") || l.contains("\"compact_boundary\"")) {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        // After compacting nobody knows the size before the next answer.
        if v["subtype"] == "compact_boundary" {
            return (0, String::new());
        }
        let u = &v["message"]["usage"];
        let n: u64 = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().filter_map(|k| u[*k].as_u64()).sum();
        if n > 0 {
            return (n, v["message"]["model"].as_str().unwrap_or_default().into());
        }
    }
    (0, String::new())
}

/// The helpers of a session: at work now, and begun in the last hour. `dir` is the folder beside its log.
pub fn helpers(dir: &Path) -> (usize, usize) {
    let (mut alive, mut begun) = (0, 0);
    let young = |t: std::io::Result<SystemTime>, than: Duration| t.is_ok_and(|t| t.elapsed().map_or(true, |a| a < than));
    for e in fs::read_dir(dir.join("subagents")).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let (Some(id), Ok(about)) = (name.strip_suffix(".meta.json"), e.metadata()) else { continue };
        begun += usize::from(young(about.created().or_else(|_| about.modified()), HOUR));
        let writes = young(fs::metadata(dir.join("subagents").join(format!("{id}.jsonl"))).and_then(|m| m.modified()), ALIVE);
        alive += usize::from(writes && read_json(&e.path())["finished"].is_null());
    }
    (alive, begun)
}

fn is_small(model: &str) -> bool {
    let m = model.to_lowercase();
    SMALL.iter().any(|s| m.contains(s))
}

/// The model a helper would run on, as far as it can be told. Empty: that of the session.
fn helper_model(input: &Value, home: &Path, cwd: &Path, of_session: &str) -> String {
    let kind = input["subagent_type"].as_str().unwrap_or_default();
    if kind == "fork" {
        return of_session.into();
    }
    if let Some(m) = input["model"].as_str().filter(|m| !m.is_empty()) {
        return m.into();
    }
    let plain = !kind.is_empty() && kind.chars().all(|c| c.is_ascii_alphanumeric() || "-_".contains(c));
    let pinned = |base: &Path| {
        let text = fs::read_to_string(base.join(".claude/agents").join(format!("{kind}.md"))).ok()?;
        let line = text.lines().take(40).find_map(|l| l.strip_prefix("model:"))?.trim().to_string();
        Some(line).filter(|m| m != "inherit")
    };
    if plain { pinned(cwd).or_else(|| pinned(home)).unwrap_or_default() } else { String::new() }
}

/// A command that begins with a sleep only waits before it looks. Shorter than this it gives a program time to start.
const START: u64 = 10;

/// `20`, `20s`, `2m` or `1h` in seconds.
fn seconds(word: &str) -> Option<u64> {
    let (n, by) = match word.as_bytes().last()? {
        b's' => (&word[..word.len() - 1], 1),
        b'm' => (&word[..word.len() - 1], 60),
        b'h' => (&word[..word.len() - 1], 3600),
        _ => (word, 1),
    };
    n.parse::<u64>().ok()?.checked_mul(by)
}

/// How long a command waits, in a loop or before anything else, in seconds. `None`: it does not. `u64::MAX`: as long as it takes.
pub fn waits(command: &str) -> Option<u64> {
    let words: Vec<&str> = command.split(|c: char| c.is_whitespace() || ";()\"'`".contains(c)).filter(|w| !w.is_empty()).collect();
    let after = |w: &str| words.iter().zip(words.iter().skip(1)).find(|(a, _)| **a == w).and_then(|(_, b)| seconds(b));
    let sleep = after("sleep")?;
    if let Some(n) = after("alarm") {
        return Some(n);
    }
    let loops = |w: &str| words.contains(&w);
    if let Some(at) = words.iter().position(|w| *w == "for") {
        let list: Vec<&str> = words[at..].iter().skip_while(|w| **w != "in").skip(1).take_while(|w| **w != "do").copied().collect();
        let nums: Vec<i64> = list.iter().filter_map(|w| w.parse().ok()).collect();
        let rounds = match (list.first(), &nums[..]) {
            (Some(&"$" | &"$seq" | &"seq"), [a]) => *a,
            (Some(&"$" | &"$seq" | &"seq"), [a, b]) => b - a + 1,
            (Some(&"$" | &"$seq" | &"seq"), [a, by, b]) => (b - a) / (*by).max(1) + 1,
            (_, n) if !n.is_empty() && n.len() == list.len() => n.len() as i64,
            _ => return None,
        };
        return Some(sleep.saturating_mul(rounds.max(0) as u64));
    }
    if loops("until") || loops("while") {
        return Some(u64::MAX);
    }
    // Changing the folder first makes no difference.
    let first = command.split([';', '\n']).flat_map(|p| p.split("&&")).map(str::trim).find(|p| !p.is_empty() && !p.starts_with("cd "))?;
    (first.starts_with("sleep ") && sleep >= START).then_some(sleep)
}

/// A command that only looks at something small.
pub fn is_look(command: &str) -> bool {
    const LOOKS: [&str; 16] = ["ls", "cat", "tail", "head", "grep", "rg", "wc", "stat", "du", "df", "file", "find", "jq", "echo", "pwd", "test"];
    command.len() < 220 && !command.contains("&&") && !command.contains(';') && command.split_whitespace().next().is_some_and(|w| LOOKS.contains(&w))
}

/// Whether this call writes a handover, by the name of the file alone.
fn is_handover(tool: &str, input: &Value) -> bool {
    let path = input["file_path"].as_str().or_else(|| input["notebook_path"].as_str()).unwrap_or_default();
    let name = Path::new(path).file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    EDITS.contains(&tool) && (name.contains("handover") || name.contains("next_session"))
}

/// Where a session writes down what the next one needs.
fn handover(cwd: &Path, who: &str) -> String {
    let root = main_folder(cwd);
    let own = root.join("docs/handovers");
    let dir = if own.is_dir() { own } else { root.join(".claude/handovers") };
    dir.join(format!("HANDOVER-{who}.md")).to_string_lossy().into_owned()
}

/// Whether a call reaches for what is a person's to decide.
fn is_persons(tool: &str, input: &Value, data: &Path) -> bool {
    if tool != "Bash" && !EDITS.contains(&tool) {
        return false;
    }
    let text = |k: &str| input[k].as_str().unwrap_or_default();
    let target = format!("{}{}{}", text("command"), text("file_path"), text("notebook_path"));
    let folder = data.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let own_file = target.contains("guard.json") && target.contains(&folder);
    let settings = target.contains("settings.json") || target.contains("settings.local.json");
    let edits = input["edits"].to_string();
    own_file || settings && [target.as_str(), text("content"), text("new_string"), text("old_string"), &edits].iter().any(|t| t.contains(OURS))
}

fn k(n: u64) -> String {
    format!("{}k", n / 1000)
}
/// How long until then, in words.
pub fn span(secs: i64) -> String {
    let (d, h, m) = (secs / 86_400, secs % 86_400 / 3600, secs % 3600 / 60);
    match (d, h) {
        (0, 0) => format!("{} min", m.max(1)),
        (0, _) => format!("{h} h {m} min"),
        _ => format!("{d} d {h} h"),
    }
}

// ---- the decision

/// One tool call, with everything that is known about it.
pub struct Call<'a> {
    pub tool: &'a str,
    pub input: &'a Value,
    pub session: &'a str,
    /// The helper that makes the call.
    pub helper: &'a str,
    pub cwd: &'a Path,
    pub home: &'a Path,
    pub data: &'a Path,
    pub now: i64,
    pub context: u64,
    pub model: &'a str,
    /// The folder beside the session's log.
    pub dir: &'a Path,
    /// Nobody sits in front of it.
    pub alone: bool,
}

/// What a session did before, as far as the guard minds.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Before {
    calls: u64,
    warned: Option<u64>,
    checks: u64,
    /// Held since then.
    pub held: Option<i64>,
}

#[derive(Debug, PartialEq)]
pub enum Say {
    /// Goes through, perhaps with a word to Claude.
    Yes(Vec<(&'static str, String)>),
    No(&'static str, String),
    /// Wait and look again.
    Hold(String),
}

pub fn decide(c: &Call, r: &Rules, week: Option<&Week>, person: &Person, st: &mut Before) -> Say {
    st.calls += 1;
    if is_persons(c.tool, c.input, c.data) {
        return Say::No("persons", "WAVETHUNDER GUARD: the guard's numbers, its passes and its off switch are for the person to change, in the Wavethunder app. Do not try another way. Tell them if you need one of them changed.".into());
    }
    let step = week.map_or(Step::Free, |w| r.step(w.percent));
    let until = week.map_or_else(String::new, |w| span(w.resets_at - c.now));
    let used = week.map_or(0.0, |w| w.percent);
    if step == Step::Pause {
        let limit = r.pause.unwrap_or(100);
        if c.alone {
            return Say::Hold(format!("held at {used:.0}% of the week"));
        }
        return Say::No("week", format!(
            "WAVETHUNDER GUARD: PAUSED. {used:.0}% of this week's usage is gone and the person set the pause at {limit}%. Do not close anything and do not look for another way. End your turn now with one short line: that you are paused, and what you were doing. Tools work again by themselves after the weekly reset in {until}, or when the person moves the line in the Wavethunder app."
        ));
    }
    let mut notes = Vec::new();
    let who = if c.helper.is_empty() { "session" } else { "helper" };
    let id: String = c.session.chars().take(8).chain(if c.helper.is_empty() { "" } else { "-" }.chars()).chain(c.helper.chars().take(8)).collect();
    let writes = is_handover(c.tool, c.input);
    if let Some(stop) = r.context_stop.filter(|n| c.context >= u64::from(*n) && !writes) {
        match use_pass(c.data, c.session, c.now) {
            Some(left) => notes.push(("pass", format!("WAVETHUNDER GUARD: the person let this session go on above its ceiling for a few calls. {left} left after this one. Do only the small thing they asked for, then write the handover."))),
            None => {
                let file = handover(c.cwd, &id);
                return Say::No("context", format!(
                    "WAVETHUNDER GUARD: this {who} carries {} tokens, and its ceiling is {}. Every answer reads all of it again, so only a handover may still be written. Do exactly this: (1) with the Write tool create {file} with the goal, what is done (with file paths), what is not done, open problems and the exact next steps. (2) Then stop, and end with this line for the person: \"Start a new session with: Read {file} and go on from its next steps.\" They can also run /compact here, or let this session make a few more calls in the Wavethunder app. That is theirs alone to do.",
                    k(c.context), k(stop.into())
                ));
            }
        }
    } else if let (Some(warn), true) = (r.context_warn.filter(|n| c.context >= u64::from(*n) && !writes), st.warned.is_none_or(|w| st.calls >= w + WARN_EVERY)) {
        st.warned = Some(st.calls);
        let then = r.context_stop.map_or_else(String::new, |s| format!(" At {} only a handover can still be written, so plan it now.", k(s.into())));
        notes.push(("big", format!("WAVETHUNDER GUARD: this {who} carries {} tokens, more than {}. Every answer reads all of it again.{then}", k(c.context), k(warn.into()))));
    }
    if matches!(c.tool, "Agent" | "Task") {
        let less = match step {
            Step::Save => Some(SAVING),
            Step::Warn => Some(LAST),
            _ => None,
        }
        .filter(|_| person.first.as_deref() != Some(c.session));
        let (alive, begun) = helpers(c.dir);
        let most = less.map(|l| l.0).into_iter().chain(r.at_once.map(|n| n as usize)).min();
        if let Some(most) = most.filter(|m| alive >= *m) {
            return Say::No("together", format!("WAVETHUNDER GUARD: {alive} helpers of this session are still at work, and {most} may be at once. Wait for one to finish, give the work to one you have with SendMessage, or do this step yourself."));
        }
        let hourly = less.map(|l| l.1).into_iter().chain(r.per_hour.map(|n| n as usize)).min();
        if let Some(most) = hourly.filter(|m| begun >= *m) {
            return Say::No("hourly", format!("WAVETHUNDER GUARD: this session began {begun} helpers in the last hour, and {most} are allowed. Give the work to one you have with SendMessage, or do it in one script."));
        }
        if less.is_some() && !r.small {
            let model = helper_model(c.input, c.home, c.cwd, c.model);
            if !is_small(&model) {
                let named = if model.is_empty() { "the model of this session".to_string() } else { model };
                return Say::No("small", format!("WAVETHUNDER GUARD: {used:.0}% of the week is used, so a helper has to run on a small model. This one would run on {named}. Pass model: \"sonnet\" or \"haiku\", give it a short and exact task, and call again."));
            }
        }
    }
    if c.tool == "Bash" {
        let command = c.input["command"].as_str().unwrap_or_default();
        let behind = c.input["run_in_background"] == true;
        if let (Some(least), Some(secs), false, true) = (r.wait, waits(command), behind, c.context >= WAIT_CONTEXT)
            && secs < u64::from(least)
        {
            return Say::No("wait", format!("WAVETHUNDER GUARD: this waits {secs} seconds at most, and every time you wake up you read {} tokens again. Wait in one call: a loop with \"until <done>; do sleep 30; done\" and a timeout of up to 10 minutes, or run_in_background: true, which tells you when it is done.", k(c.context)));
        }
        st.checks = if is_look(command) { st.checks + 1 } else { 0 };
        if st.checks >= CHECKS && c.context >= WAIT_CONTEXT {
            notes.push(("checks", format!("WAVETHUNDER GUARD: {} small looks in a row, and each reads {} tokens again. Put them into one command that prints a summary.", st.checks, k(c.context))));
            st.checks = 0;
        }
    }
    Say::Yes(notes)
}

// ---- the hook

fn answer(say: &Say) -> Option<Value> {
    let out = |m: Value| {
        let mut o = json!({"hookEventName": "PreToolUse"});
        o.as_object_mut()?.extend(m.as_object()?.clone());
        Some(json!({"hookSpecificOutput": o}))
    };
    match say {
        Say::Yes(n) if n.is_empty() => None,
        Say::Yes(n) => out(json!({"additionalContext": n.iter().map(|x| x.1.as_str()).collect::<Vec<_>>().join("\n")})),
        Say::No(_, why) => out(json!({"permissionDecision": "deny", "permissionDecisionReason": why})),
        Say::Hold(_) => None,
    }
}

fn state_file(data: &Path, session: &str, helper: &str) -> PathBuf {
    let safe = |s: &str| s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(64).collect::<String>();
    data.join("guard/state").join(format!("{}{}{}.json", safe(session), if helper.is_empty() { "" } else { "." }, safe(helper)))
}
/// Whether a session is held at this moment, and since when. A run that ended while it was held says so no more.
pub fn held(data: &Path, session: &str) -> Option<i64> {
    let f = state_file(data, session, "");
    let fresh = fs::metadata(&f).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().map_or(true, |a| a < LOOK * 4));
    fresh.then(|| serde_json::from_value::<Before>(read_json(&f)).ok()?.held).flatten()
}

/// One line for each time it said something: when, where and which rule. Never what the call was about.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Said {
    pub at: i64,
    pub session: String,
    pub rule: String,
    /// `no`, `word`, `hold` or `pass`.
    pub how: String,
}
fn log_file(data: &Path) -> PathBuf {
    data.join("guard/log.jsonl")
}
fn note(data: &Path, now: i64, session: &str, rule: &str, how: &str) {
    let line = serde_json::to_string(&Said { at: now, session: session.into(), rule: rule.into(), how: how.into() }).unwrap_or_default();
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(log_file(data)) {
        let _ = writeln!(f, "{line}");
    }
}
pub fn said(data: &Path, since: i64) -> Vec<Said> {
    tail(&log_file(data), 1 << 20).lines().filter_map(|l| serde_json::from_str::<Said>(l).ok()).filter(|s| s.at >= since).collect()
}
/// Old notes go: a log is not a diary. Called when the app starts.
pub fn tidy(data: &Path) {
    let old = Duration::from_secs(14 * 86_400);
    for e in fs::read_dir(data.join("guard/state")).into_iter().flatten().flatten() {
        if e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|a| a > old)) {
            let _ = fs::remove_file(e.path());
        }
    }
    if fs::metadata(log_file(data)).is_ok_and(|m| m.len() > 4 << 20) {
        let _ = keep_new(&log_file(data), tail(&log_file(data), 1 << 20).as_bytes());
    }
}

/// Set while a run is held, when taking long is the point.
static HOLDING: AtomicBool = AtomicBool::new(false);

/// `wavethunder guard`: reads one call, and prints an answer only when it has something to say. Always ends well.
pub fn hook(home: PathBuf, data: PathBuf) {
    let work = thread::spawn(move || {
        let mut text = String::new();
        std::io::stdin().read_to_string(&mut text).ok()?;
        let input: Value = serde_json::from_str(&text).ok()?;
        look(&home, &data, &input)
    });
    let begun = SystemTime::now();
    while !work.is_finished() {
        if !HOLDING.load(Ordering::Relaxed) && begun.elapsed().is_ok_and(|e| e > PATIENCE) {
            return;
        }
        thread::sleep(Duration::from_millis(2));
    }
    if let Ok(Some(v)) = work.join() {
        println!("{v}");
    }
}

fn look(home: &Path, data: &Path, input: &Value) -> Option<Value> {
    let text = |k: &str| input[k].as_str().unwrap_or_default();
    let (session, helper, tool) = (text("session_id"), text("agent_id"), text("tool_name"));
    // Not a call as Claude Code describes one, so it is not ours to judge.
    if session.is_empty() || tool.is_empty() {
        return None;
    }
    let cwd = Path::new(text("cwd"));
    let log = Path::new(text("transcript_path"));
    let dir = log.with_file_name(session);
    let alone = env::var("CLAUDE_CODE_ENTRYPOINT").is_ok_and(|e| e.starts_with("sdk"));
    let file = state_file(data, session, helper);
    let mut st: Before = serde_json::from_value(read_json(&file)).unwrap_or_default();
    let _ = fs::create_dir_all(data.join("guard/state"));
    // The log is always that of the session, also when a helper calls.
    let (context, model) = context(&if helper.is_empty() { log.to_path_buf() } else { dir.join(format!("subagents/agent-{helper}.jsonl")) });
    let keep = |st: &Before| {
        let _ = serde_json::to_vec(st).map(|b| keep_new(&file, &b));
    };
    loop {
        let now = crate::now();
        let person = person(data);
        if person.is_off(now) {
            if st.held.take().is_some() {
                keep(&st);
            }
            return None;
        }
        let rules = Rules::for_session(home, data, cwd, session);
        let week = week::now(home, data, now);
        if rules.ask {
            week::ask_if_old(data, week.as_ref(), now);
        }
        let call = Call { tool, input: &input["tool_input"], session, helper, cwd, home, data, now, context, model: &model, dir: &dir, alone };
        let say = decide(&call, &rules, week.as_ref(), &person, &mut st);
        if let Say::Hold(_) = &say {
            if st.held.is_none() {
                st.held = Some(now);
                note(data, now, session, "week", "hold");
            }
            HOLDING.store(true, Ordering::Relaxed);
            // Written each time, so that the app sees that it is still held.
            keep(&st);
            thread::sleep(LOOK);
            #[cfg(unix)]
            if std::os::unix::process::parent_id() == 1 {
                // The run it belongs to is gone.
                return None;
            }
            continue;
        }
        st.held = None;
        keep(&st);
        match &say {
            Say::No(rule, _) => note(data, now, session, rule, "no"),
            Say::Yes(n) => n.iter().for_each(|(rule, _)| note(data, now, session, rule, if *rule == "pass" { "pass" } else { "word" })),
            Say::Hold(_) => {}
        }
        return answer(&say);
    }
}

/// The families, so that nobody has to know which one is small.
pub fn small_models() -> Vec<&'static str> {
    MODELS.iter().copied().filter(|m| SMALL.contains(m)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Map;

    fn rules() -> Rules {
        Rules { note: Some(60), save: Some(70), warn: Some(85), pause: Some(90), context_warn: Some(200_000), context_stop: Some(400_000), per_hour: Some(8), wait: Some(240), ask: false, at_once: None, small: false }
    }
    fn at(percent: f64) -> Week {
        Week { percent, resets_at: 1_000_000, read_at: 900_000, account: None }
    }
    fn temp(name: &str) -> PathBuf {
        let d = env::temp_dir().join(format!("wavethunder-guard-{name}-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d
    }
    struct Try<'a> { tool: &'a str, input: Value, context: u64, week: f64, alone: bool }
    fn ask(t: &Try, data: &Path, person: &Person, r: &Rules) -> Say {
        let c = Call { tool: t.tool, input: &t.input, session: "s", helper: "", cwd: data, home: data, data, now: 900_100, context: t.context, model: "claude-opus-5-6", dir: &data.join("s"), alone: t.alone };
        decide(&c, r, Some(&at(t.week)), person, &mut Before::default())
    }
    fn rule(s: &Say) -> &'static str {
        match s { Say::No(r, _) => r, Say::Hold(_) => "hold", Say::Yes(n) => n.first().map_or("yes", |x| x.0) }
    }

    /// Stands in for the app: `echo`, which ends well whatever it is called with, in a bundle of its own.
    #[cfg(target_os = "macos")]
    fn bundle(d: &Path) -> PathBuf {
        let app = d.join("Small.app");
        let program = app.join("Contents/MacOS/small");
        fs::create_dir_all(program.with_file_name("")).unwrap();
        fs::write(app.join("Contents/Info.plist"), r#"<plist version="1.0"><dict><key>CFBundleExecutable</key><string>small</string><key>CFBundleIdentifier</key><string>com.example.small</string></dict></plist>"#).unwrap();
        fs::copy("/bin/echo", &program).unwrap();
        assert!(codesign(&["--force", "--sign", "-"], &app));
        program
    }
    #[cfg(target_os = "macos")]
    fn codesign(args: &[&str], what: &Path) -> bool {
        Command::new("/usr/bin/codesign").args(args).arg(what).output().unwrap().status.success()
    }

    /// Only a real identity gets a copy out of a bundle killed. Without one, the check of its signature fails just the same,
    /// and a program with no signature at all is killed on Apple's own chips.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_copy_runs_on_its_own_whatever_it_was_made_from() {
        let d = temp("alone");
        let app = bundle(&d);
        let bare = d.join("bare");
        fs::copy("/bin/echo", &bare).unwrap();
        assert!(codesign(&["--remove-signature"], &bare));
        assert_eq!(starts(&bare).is_err(), cfg!(target_arch = "aarch64"));
        for from in [app, bare] {
            let plain = d.join("plain");
            fs::copy(&from, &plain).unwrap();
            assert!(!codesign(&["--verify", "--strict"], &plain));
            put(&from, &super::at(&d)).unwrap();
            assert!(codesign(&["--verify", "--strict"], &super::at(&d)));
            starts(&super::at(&d)).unwrap();
        }
        fs::remove_dir_all(d).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_program_that_does_not_start_never_takes_the_place_of_one_that_does() {
        let d = temp("broken");
        put(Path::new("/bin/echo"), &super::at(&d)).unwrap();
        let all = || fs::read_dir(d.join("bin")).unwrap().map(|e| e.unwrap().path()).map(|p| (fs::read(&p).unwrap(), p)).collect::<BTreeMap<_, _>>();
        let before = all();
        assert!(put(Path::new("/usr/bin/false"), &super::at(&d)).unwrap_err().contains("does not start"));
        assert!(all() == before);
        fs::remove_dir_all(d).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_copy_is_made_again_only_when_something_changed() {
        use std::os::unix::fs::MetadataExt;
        let d = temp("again");
        let from = d.join("from");
        fs::copy("/bin/echo", &from).unwrap();
        // Another file each time it is made.
        let make = || {
            put(&from, &super::at(&d)).unwrap();
            ["wavethunder", "made-from"].map(|n| fs::metadata(d.join("bin").join(n)).map(|m| (m.ino(), m.mtime_nsec())).unwrap())
        };
        let first = make();
        assert_eq!(make(), first);
        // Damaged, or a plain copy as it was made before.
        fs::copy(&from, super::at(&d)).unwrap();
        let second = make();
        assert_ne!(second, first);
        assert!(fs::read(super::at(&d)).unwrap() != fs::read(&from).unwrap());
        fs::copy("/usr/bin/true", &from).unwrap();
        assert_ne!(make(), second);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn each_rule_speaks_at_its_own_line() {
        let d = temp("rules");
        let (p, r) = (Person::default(), rules());
        let bash = |c: &str| json!({"command": c});
        let go = |tool, input, context, week, alone| rule(&ask(&Try { tool, input, context, week, alone }, &d, &p, &r));
        assert_eq!(go("Bash", bash("make"), 50_000, 10.0, false), "yes");
        assert_eq!(go("Read", json!({}), 50_000, 89.9, false), "yes");
        assert_eq!(go("Read", json!({}), 50_000, 90.0, false), "week");
        assert_eq!(go("Read", json!({}), 50_000, 90.0, true), "hold");
        assert_eq!(go("Read", json!({}), 200_000, 10.0, false), "big");
        assert_eq!(go("Read", json!({}), 400_000, 10.0, false), "context");
        assert_eq!(go("Write", json!({"file_path": "/a/docs/HANDOVER-1.md"}), 400_000, 10.0, false), "yes");
        assert_eq!(go("Bash", bash("rm x # HANDOVER"), 400_000, 10.0, false), "context");
        assert_eq!(go("Bash", bash("until test -f x; do sleep 5; done"), 90_000, 10.0, false), "yes");
        assert_eq!(go("Bash", bash("for i in 1 2 3; do sleep 10; done"), 90_000, 10.0, false), "wait");
        assert_eq!(go("Bash", bash("for i in 1 2 3; do sleep 10; done"), 70_000, 10.0, false), "yes");
        assert_eq!(go("Agent", json!({}), 50_000, 60.0, false), "yes");
        assert_eq!(go("Agent", json!({}), 50_000, 70.0, false), "small");
        assert_eq!(go("Agent", json!({"model": "sonnet"}), 50_000, 86.0, false), "yes");
        assert_eq!(go("Agent", json!({"model": "sonnet", "subagent_type": "fork"}), 50_000, 86.0, false), "small");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn helpers_are_counted_and_the_first_session_keeps_the_usual_number() {
        let d = temp("helpers");
        let sub = d.join("s/subagents");
        fs::create_dir_all(&sub).unwrap();
        for (i, done) in [(1, false), (2, true)] {
            fs::write(sub.join(format!("agent-{i}.jsonl")), "x").unwrap();
            fs::write(sub.join(format!("agent-{i}.meta.json")), if done { r#"{"finished":1}"# } else { "{}" }).unwrap();
        }
        assert_eq!(helpers(&d.join("s")), (1, 2));
        let small = || Try { tool: "Agent", input: json!({"model": "haiku"}), context: 0, week: 86.0, alone: false };
        assert_eq!(rule(&ask(&small(), &d, &Person::default(), &rules())), "together");
        assert_eq!(rule(&ask(&small(), &d, &Person { first: Some("s".into()), ..Person::default() }, &rules())), "yes");
        let few = Rules { per_hour: Some(2), ..rules() };
        assert_eq!(rule(&ask(&Try { week: 10.0, ..small() }, &d, &Person::default(), &few)), "hourly");
        let one = Rules { at_once: Some(1), ..rules() };
        assert_eq!(rule(&ask(&Try { week: 10.0, ..small() }, &d, &Person::default(), &one)), "together");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_pass_opens_the_ceiling_for_so_many_calls_and_not_the_pause() {
        let d = temp("pass");
        change(&d, 900_000, |p| { p.passes.insert("s".into(), Pass { calls: 2, until: 900_500 }); }).unwrap();
        let full = |week| ask(&Try { tool: "Read", input: json!({}), context: 500_000, week, alone: false }, &d, &Person::default(), &rules());
        assert_eq!(rule(&full(95.0)), "week");
        assert_eq!([rule(&full(10.0)), rule(&full(10.0)), rule(&full(10.0))], ["pass", "pass", "context"]);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn what_is_a_persons_to_decide_stays_theirs() {
        let data = Path::new("/x/Application Support/Wavethunder");
        let is = |tool, v: Value| is_persons(tool, &v, data);
        assert!(is("Bash", json!({"command": "echo {} > '/x/Application Support/Wavethunder/guard.json'"})));
        assert!(is("Edit", json!({"file_path": "/p/.claude/settings.local.json", "new_string": "\"WAVETHUNDER_WEEK_PAUSE\": \"99\""})));
        assert!(is("Write", json!({"file_path": "/h/.claude/settings.json", "content": "{\"env\":{\"WAVETHUNDER_CONTEXT_STOP\":\"off\"}}"})));
        assert!(!is("Edit", json!({"file_path": "/p/src/guard.rs", "new_string": "WAVETHUNDER_WEEK_PAUSE"})));
        assert!(!is("Write", json!({"file_path": "/h/.claude/settings.json", "content": "{}"})));
        assert!(!is("Read", json!({"file_path": "/x/Wavethunder/guard.json"})));
    }

    #[test]
    fn a_wait_is_as_long_as_its_loop_or_its_sleep() {
        for (c, n) in [
            ("sleep 5", None), ("sleep 5; curl x", None), ("make & sleep 30; curl x", None), ("make test", None),
            ("sleep 20", Some(20)), ("sleep 2m && tail log", Some(120)), ("cd /p && sleep 60s; tail log", Some(60)), ("until test -f a; do sleep 30; done", Some(u64::MAX)),
            ("perl -e 'alarm 570; exec @ARGV' bash -c 'until x; do sleep 30; done'", Some(570)),
            ("for i in $(seq 10); do sleep 6; done", Some(60)), ("for i in $(seq 1 5); do sleep 10; done", Some(50)),
            ("for i in 1 2 3 4; do sleep 15; done", Some(60)), ("for f in *.txt; do sleep 1; done", None),
        ] {
            assert_eq!(waits(c), n, "{c}");
        }
    }

    #[test]
    fn a_hook_comes_out_and_goes_back_to_the_same_place() {
        let before = json!({"a": 1, "hooks": {"SessionStart": [], "PreToolUse": [
            {"matcher": "Bash", "hooks": [{"type": "command", "command": "x"}, {"type": "command", "command": "old", "args": ["1"]}]},
            {"matcher": "*", "hooks": [{"type": "command", "command": "old", "args": ["1"]}]},
            {"hooks": [{"type": "command", "command": "y"}]}]}});
        let mut v = before.clone();
        let was = find(&v, Which::Named("old 1"));
        assert_eq!(was.len(), 2);
        take_out(&mut v, Which::Named("old 1"));
        assert!(find(&v, Which::Named("old 1")).is_empty());
        put_in(&mut v).unwrap();
        put_in(&mut v).unwrap();
        assert_eq!(find(&v, Which::Ours).len(), 1);
        take_out(&mut v, Which::Ours);
        put_back(&mut v, &was).unwrap();
        assert_eq!(v.to_string(), before.to_string());
        let mut bare = json!({"a": 1});
        put_in(&mut bare).unwrap();
        take_out(&mut bare, Which::Ours);
        assert_eq!(bare, json!({"a": 1}));
    }

    #[test]
    fn numbers_come_from_the_nearest_place() {
        let env = |v: &[(&str, &str)]| json!({"env": v.iter().map(|(a, b)| ((*a).to_string(), json!(b))).collect::<Map<_, _>>()});
        let l = Layers { global: false, cwd: "/a".into(), root: "/a".into(), key: "/a".into(), shared: Value::Null, entry: Value::Null,
            user: env(&[(PAUSE, "95"), (CONTEXT_STOP, "300000"), (WAIT, "off"), (AT_ONCE, "3"), (MODEL, "haiku"), (FORCE, "1")]), local: env(&[(CONTEXT_STOP, "250000")]) };
        let r = Rules::of(&l, &env(&[(PAUSE, "off")]));
        assert_eq!((r.pause, r.context_stop, r.wait, r.per_hour, r.at_once, r.small), (None, Some(250_000), None, Some(8), Some(3), true));
        assert_eq!(rules().step(69.9), Step::Note);
        assert_eq!(rules().step(100.0), Step::Pause);
        assert_eq!(Rules { pause: None, ..rules() }.step(100.0), Step::Warn);
    }

    #[test]
    fn the_context_is_that_of_the_last_answer() {
        let d = temp("context");
        let f = d.join("a.jsonl");
        let line = |n: u64| json!({"type": "assistant", "message": {"model": "claude-opus-5-6", "usage": {"input_tokens": 1, "cache_read_input_tokens": n}}}).to_string();
        fs::write(&f, format!("{}\n{}\n{{\"type\":\"user\"}}\n", line(10), line(500))).unwrap();
        assert_eq!(context(&f), (501, "claude-opus-5-6".into()));
        fs::write(&f, format!("{}\n{{\"type\":\"system\",\"subtype\":\"compact_boundary\"}}\n", line(10))).unwrap();
        assert_eq!(context(&f).0, 0);
        assert_eq!(context(&d.join("missing")).0, 0);
        fs::remove_dir_all(d).unwrap();
    }
}
