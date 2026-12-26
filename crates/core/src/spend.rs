//! Where the tokens go: what every session read and wrote, ten minutes at a time, and how much of it bought nothing.
//!
//! Only numbers, times, the kind of a call and the session's title are taken from the logs, never a word of what was
//! said. A log only ever grows, so each is read on from where the last look ended.

use crate::{
    apply::keep_new,
    guard::{is_look, waits},
    kept::side_by_side,
    scan::{epoch, secs},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    thread,
};

/// Seconds in one step of time.
pub const STEP: i64 = 600;
/// A week, and a day so that the reset can lie anywhere.
const REACH: i64 = 8 * 86_400;
/// What an answer reads beyond this is counted as wasted: a fresh session would not carry it.
pub const LEAN: u64 = 200_000;
/// A wait shorter than this wakes Claude up for nothing.
const SHORT: i64 = 240;
/// Raise this when something else is read out of a log.
const LOOK: u32 = 1;

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct Slot {
    /// Seconds divided by `STEP`.
    pub at: i64,
    /// Tokens by what they cost against each other. Only good for the shape of a curve.
    pub weight: f64,
    pub tokens: u64,
    /// Read beyond `LEAN`, or by answers that only waited or looked.
    pub wasted: u64,
    /// The second part of that.
    pub idle: u64,
    pub answers: u64,
    pub context: u64,
    pub waits: u64,
    pub short: u64,
    pub looks: u64,
    /// Answers that carried more than `LEAN`.
    pub full: u64,
    pub helpers: u64,
    /// Tokens on the large models.
    pub heavy: u64,
}

impl Slot {
    fn add(&mut self, o: &Slot) {
        self.weight += o.weight;
        for (a, b) in [
            (&mut self.tokens, o.tokens), (&mut self.wasted, o.wasted), (&mut self.idle, o.idle), (&mut self.answers, o.answers), (&mut self.context, o.context), (&mut self.waits, o.waits),
            (&mut self.short, o.short), (&mut self.looks, o.looks), (&mut self.full, o.full), (&mut self.helpers, o.helpers), (&mut self.heavy, o.heavy),
        ] {
            *a += b;
        }
    }
}

/// One log, as far as it was read.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct Read {
    upto: u64,
    /// The last answers: one is written in several lines that all repeat its numbers. With it: its context, and
    /// whether all of it counts as wasted already.
    last: Vec<(String, u64, bool)>,
    /// Waits that did not come back yet.
    open: Vec<(String, i64)>,
    /// What the session is called, and whether a person said so.
    title: Option<(bool, String)>,
    slots: Vec<Slot>,
}

impl Read {
    fn slot(&mut self, t: i64) -> &mut Slot {
        let at = t.div_euclid(STEP);
        let i = match self.slots.iter().rposition(|s| s.at == at) {
            Some(i) => i,
            None => {
                self.slots.push(Slot { at, ..Slot::default() });
                self.slots.len() - 1
            }
        };
        &mut self.slots[i]
    }

    fn line(&mut self, line: &str) {
        let answers = line.contains("\"type\":\"assistant\"") || line.contains("\"type\": \"assistant\"");
        if !answers {
            if !self.open.is_empty() && self.open.iter().any(|o| line.contains(&o.0)) {
                self.back(line);
            } else if line.len() < 4000 && line.contains("Title\":") {
                self.name(line);
            }
            return;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        let (m, Some(t)) = (&v["message"], v["timestamp"].as_str().and_then(epoch)) else { return };
        let u = &m["usage"];
        let n = |k: &str| u[k].as_u64().unwrap_or(0);
        let (new, cached, stored, out) = (n("input_tokens"), n("cache_read_input_tokens"), n("cache_creation_input_tokens"), n("output_tokens"));
        let context = new + cached + stored;
        let id = m["id"].as_str().unwrap_or_default();
        if context == 0 || id.is_empty() {
            return;
        }
        let model = m["model"].as_str().unwrap_or_default();
        let small = model.contains("haiku") || model.contains("sonnet");
        if !self.last.iter().any(|l| l.0 == id) {
            let price = if model.contains("haiku") { 1.0 } else if small { 3.0 } else { 5.0 };
            let s = self.slot(t);
            s.weight += price * (new as f64 + 0.1 * cached as f64 + 1.25 * stored as f64 + 5.0 * out as f64);
            s.tokens += context + out;
            s.answers += 1;
            s.context += context;
            s.wasted += context.saturating_sub(LEAN);
            s.full += u64::from(context > LEAN);
            s.heavy += if small { 0 } else { context + out };
            self.last.push((id.into(), context, false));
            if self.last.len() > 6 {
                self.last.remove(0);
            }
        }
        for x in m["content"].as_array().into_iter().flatten().filter(|x| x["type"] == "tool_use") {
            let command = x["input"]["command"].as_str().unwrap_or_default();
            let (mut wait, mut look) = (0, 0);
            match x["name"].as_str() {
                Some("Agent" | "Task") => self.slot(t).helpers += 1,
                Some("Bash") if waits(command).is_some() && x["input"]["run_in_background"] != true => {
                    wait = 1;
                    self.open.push((x["id"].as_str().unwrap_or("?").into(), t));
                }
                Some("Bash") if is_look(command) => look = 1,
                _ => {}
            }
            if wait + look == 0 {
                continue;
            }
            // An answer that only waits or looks is wasted as a whole, once.
            let more = self.last.iter_mut().find(|l| l.0 == id && !l.2).map_or(0, |l| {
                l.2 = true;
                l.1.min(LEAN)
            });
            let s = self.slot(t);
            s.wasted += more;
            s.idle += more;
            s.waits += wait;
            s.looks += look;
        }
    }

    fn name(&mut self, line: &str) {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        let own = v["type"] == "custom-title";
        if let Some(t) = v[if own { "customTitle" } else { "aiTitle" }].as_str().filter(|t| !t.is_empty())
            && (own || self.title.as_ref().is_none_or(|x| !x.0))
        {
            self.title = Some((own, t.chars().take(80).collect()));
        }
    }

    fn back(&mut self, line: &str) {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        let Some(t) = v["timestamp"].as_str().and_then(epoch) else { return };
        for x in v["message"]["content"].as_array().into_iter().flatten() {
            if let Some(i) = x["tool_use_id"].as_str().and_then(|id| self.open.iter().position(|o| o.0 == id)) {
                let (_, begun) = self.open.remove(i);
                self.slot(begun).short += u64::from(t - begun < SHORT);
            }
        }
    }

    /// Reads on. A last line that is still being written waits for the next time.
    fn go_on(&mut self, path: &Path, since: i64) {
        let Ok(mut f) = fs::File::open(path) else { return };
        if f.metadata().map_or(0, |m| m.len()) < self.upto {
            *self = Read::default();
        }
        if f.seek(SeekFrom::Start(self.upto)).is_err() {
            return;
        }
        let mut r = BufReader::with_capacity(1 << 18, f);
        let mut b = Vec::new();
        while r.read_until(b'\n', &mut b).is_ok_and(|n| n > 0) && b.last() == Some(&b'\n') {
            self.upto += b.len() as u64;
            match std::str::from_utf8(&b) {
                Ok(s) => self.line(s),
                Err(_) => self.line(&String::from_utf8_lossy(&b)),
            }
            b.clear();
        }
        self.slots.retain(|s| s.at >= since.div_euclid(STEP));
        if self.open.len() > 50 {
            self.open.drain(..25);
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Book {
    look: u32,
    /// By path.
    logs: BTreeMap<PathBuf, Read>,
}

/// One session, with everything its helpers used.
#[derive(Debug, Clone, Serialize)]
pub struct Spender {
    pub session: String,
    /// The folder of its log, which is the id of its project.
    pub project: String,
    pub title: Option<String>,
    /// The last answer.
    pub last: i64,
    #[serde(flatten)]
    pub sum: Slot,
    /// Why so much was wasted, the main reason first.
    pub why: Vec<Why>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Why {
    /// Every answer carried a large context.
    Full,
    /// Woke up again and again to wait.
    Waits,
    /// Many small looks, one at a time.
    Looks,
    Helpers,
    /// Nearly all of it on a large model.
    Heavy,
}

/// The lines are those of an hour, and grow with the time that is looked at, but not as fast.
fn why(s: &Slot, hours: f64) -> Vec<Why> {
    let many = |n: u64, line: f64| n as f64 >= line * hours.max(1.0).sqrt();
    let mut out = Vec::new();
    let (full, idle) = (s.wasted - s.idle.min(s.wasted), s.idle);
    if s.full * 2 > s.answers || full > idle && full > 0 {
        out.push(Why::Full);
    }
    if s.short >= 3 && many(s.short, 3.0) || many(s.waits, 10.0) {
        out.push(Why::Waits);
    }
    if many(s.looks, 15.0) {
        out.push(Why::Looks);
    }
    if idle > full && out.len() > 1 && out[0] == Why::Full {
        out.rotate_left(1);
    }
    // Something was wasted, if not much of any one kind.
    if out.is_empty() && idle > 0 {
        out.push(if s.waits >= s.looks { Why::Waits } else { Why::Looks });
    }
    if many(s.helpers, 10.0) {
        out.push(Why::Helpers);
    }
    if many(s.tokens, 50e6) && s.heavy as f64 > 0.9 * s.tokens as f64 {
        out.push(Why::Heavy);
    }
    out
}

/// Read on the side: the first time there are gigabytes to read, and no page should wait for that.
#[derive(Default)]
pub struct Spending {
    book: Arc<Mutex<Book>>,
    /// When it was read last, and whether it is being read.
    state: Arc<Mutex<(i64, bool)>>,
}

/// A log and the session and project it belongs to.
type Log = (PathBuf, String, String);

fn logs(home: &Path, since: i64) -> Vec<Log> {
    let inside = |p: &Path| fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).collect::<Vec<_>>();
    let name = |p: &Path| p.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let is_log = |p: &PathBuf| p.extension().is_some_and(|x| x == "jsonl");
    let young = |p: &PathBuf| fs::metadata(p).and_then(|m| m.modified()).is_ok_and(|t| secs(t) as i64 >= since);
    let mut out = Vec::new();
    for dir in inside(&home.join(".claude/projects")) {
        let project = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
        for f in inside(&dir) {
            if is_log(&f) {
                if young(&f) {
                    out.push((f.clone(), name(&f), project.clone()));
                }
            } else {
                out.extend(inside(&f.join("subagents")).into_iter().filter(|h| is_log(h) && young(h)).map(|h| (h, name(&f), project.clone())));
            }
        }
    }
    out
}

impl Spending {
    fn file(data: &Path) -> PathBuf {
        data.join("spent.json")
    }

    /// When it was read last. 0: not yet.
    pub fn read_at(&self) -> i64 {
        self.state.lock().unwrap_or_else(PoisonError::into_inner).0
    }

    /// Reads what is new, on the side, unless that was done within `rest` seconds.
    pub fn read_on(&self, home: &Path, data: &Path, rest: i64) {
        {
            let mut s = self.state.lock().unwrap_or_else(PoisonError::into_inner);
            if s.1 || crate::now() - s.0 < rest {
                return;
            }
            s.1 = true;
        }
        let (book, state, home, data) = (self.book.clone(), self.state.clone(), home.to_path_buf(), data.to_path_buf());
        thread::spawn(move || {
            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| read(&book, &home, &data))).is_ok();
            let mut s = state.lock().unwrap_or_else(PoisonError::into_inner);
            *s = (if done { crate::now() } else { s.0 }, false);
        });
    }

    /// The same, for one who waits for it.
    pub fn read_now(&self, home: &Path, data: &Path) {
        read(&self.book, home, data);
        self.state.lock().unwrap_or_else(PoisonError::into_inner).0 = crate::now();
    }

    /// Every session that did something since then, the one that wasted most first.
    pub fn since(&self, from: i64) -> Vec<Spender> {
        let book = self.book.lock().unwrap_or_else(PoisonError::into_inner);
        let mut all: BTreeMap<(String, String), Spender> = BTreeMap::new();
        for (path, r) in &book.logs {
            let Some((session, project)) = whose(path) else { continue };
            for s in r.slots.iter().filter(|s| (s.at + 1) * STEP > from) {
                let x = all.entry((project.clone(), session.clone())).or_insert_with(|| Spender { session: session.clone(), project: project.clone(), title: None, last: 0, sum: Slot::default(), why: Vec::new() });
                if let Some((_, t)) = &r.title {
                    x.title = Some(t.clone());
                }
                x.last = x.last.max((s.at + 1) * STEP);
                x.sum.add(s);
            }
        }
        let hours = (crate::now() - from) as f64 / 3600.0;
        let mut out: Vec<Spender> = all.into_values().map(|x| Spender { why: why(&x.sum, hours), ..x }).collect();
        out.sort_by(|a, b| b.sum.wasted.cmp(&a.sum.wasted).then(b.sum.tokens.cmp(&a.sum.tokens)));
        out
    }

    /// The word of the hour: the session that wasted most, if it was much.
    pub fn word(&self, now: i64) -> Option<String> {
        const MUCH: u64 = 20_000_000;
        let all = self.since(now - 3600);
        let x = all.first().filter(|x| x.sum.wasted >= MUCH)?;
        let because = match x.why.first()? {
            Why::Full => "by reading a very large context again with every answer",
            Why::Waits => "by waking up again and again to wait",
            Why::Looks => "with many small looks, one at a time",
            Why::Helpers => "on many helpers",
            Why::Heavy => "on the largest models",
        };
        let name = x.title.clone().unwrap_or_else(|| format!("Session {}", x.session.chars().take(8).collect::<String>()));
        Some(format!("{name} wasted about {} million tokens in the last hour, {because}.", x.sum.wasted / 1_000_000))
    }

    /// The weight of everything since then, step by step.
    pub fn curve(&self, from: i64) -> Vec<(i64, f64)> {
        let book = self.book.lock().unwrap_or_else(PoisonError::into_inner);
        let mut all: BTreeMap<i64, f64> = BTreeMap::new();
        for s in book.logs.values().flat_map(|r| &r.slots).filter(|s| s.at * STEP >= from) {
            *all.entry(s.at * STEP).or_default() += s.weight;
        }
        all.into_iter().collect()
    }
}

/// The session and the project of a log, by where it lies.
fn whose(path: &Path) -> Option<(String, String)> {
    let name = |p: &Path| p.file_stem().map(|n| n.to_string_lossy().into_owned());
    let dir = path.parent()?;
    if dir.ends_with("subagents") {
        let session = dir.parent()?;
        return Some((name(session)?, name(session.parent()?)?));
    }
    Some((name(path)?, name(dir)?))
}

fn read(book: &Mutex<Book>, home: &Path, data: &Path) {
    let since = crate::now() - REACH;
    let list = logs(home, since);
    let mut old = {
        let mut b = book.lock().unwrap_or_else(PoisonError::into_inner);
        if b.look != LOOK {
            *b = fs::read(Spending::file(data)).ok().and_then(|t| serde_json::from_slice::<Book>(&t).ok()).filter(|b| b.look == LOOK).unwrap_or(Book { look: LOOK, logs: BTreeMap::new() });
        }
        b.logs.clone()
    };
    // The page can go on showing what was known while the logs are read.
    let work: Vec<(PathBuf, Read)> = list.into_iter().map(|(p, _, _)| { let r = old.remove(&p).unwrap_or_default(); (p, r) }).collect();
    let new = side_by_side(&work, |(p, r)| {
        let mut r = r.clone();
        r.go_on(p, since);
        (p.clone(), r)
    });
    let mut b = book.lock().unwrap_or_else(PoisonError::into_inner);
    b.logs = new.into_iter().filter(|(_, r)| r.upto > 0).collect();
    if let Ok(t) = serde_json::to_vec(&*b) {
        let _ = keep_new(&Spending::file(data), &t);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn said(id: &str, time: &str, context: u64, tool: Option<(&str, &str)>) -> String {
        let content = tool.map_or_else(|| json!([]), |(name, command)| json!([{"type": "tool_use", "id": format!("t{id}"), "name": name, "input": {"command": command}}]));
        json!({"type": "assistant", "timestamp": time, "message": {"id": id, "model": "claude-opus-5-6", "usage": {"input_tokens": 0, "cache_read_input_tokens": context, "output_tokens": 10}, "content": content}}).to_string() + "\n"
    }

    #[test]
    fn an_answer_in_several_lines_counts_once_and_a_log_is_read_on() {
        let dir = std::env::temp_dir().join(format!("wavethunder-spend-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("s.jsonl");
        let (a, b) = ("2026-12-26T10:00:00.000Z", "2026-12-26T10:01:00.000Z");
        let first = said("1", a, 300_000, None) + &said("1", a, 300_000, Some(("Bash", "until x; do sleep 5; done")));
        fs::write(&f, format!("{first}{{\"half\":")).unwrap();
        let mut r = Read::default();
        r.go_on(&f, 0);
        assert_eq!(r.upto, first.len() as u64);
        let s = &r.slots[0];
        // 100k above the line, and the rest because it only waited.
        assert_eq!((s.answers, s.tokens, s.wasted, s.waits, s.short), (1, 300_010, 300_000, 1, 0));
        let more = json!({"type": "user", "timestamp": b, "message": {"content": [{"type": "tool_result", "tool_use_id": "t1"}]}}).to_string() + "\n" + &said("2", b, 50_000, Some(("Bash", "ls"))) + &said("3", b, 50_000, Some(("Agent", "")));
        fs::write(&f, first + &more).unwrap();
        r.go_on(&f, 0);
        let s = &r.slots[0];
        assert_eq!((s.answers, s.wasted, s.waits, s.short, s.looks, s.helpers, s.full), (3, 350_000, 1, 1, 1, 1, 1));
        assert_eq!(s.idle, 250_000);
        assert_eq!(why(s, 1.0), [Why::Waits]);
        fs::write(&f, said("9", b, 5, None) + "{\"type\":\"custom-title\",\"customTitle\":\"Mine\"}\n{\"type\":\"ai-title\",\"aiTitle\":\"Its\"}\n").unwrap();
        r.go_on(&f, 0);
        assert_eq!((r.slots[0].answers, r.title.as_ref().map(|t| t.1.as_str())), (1, Some("Mine")));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_helper_belongs_to_its_session() {
        assert_eq!(whose(Path::new("/p/-a/s1.jsonl")), Some(("s1".into(), "-a".into())));
        assert_eq!(whose(Path::new("/p/-a/s1/subagents/agent-7.jsonl")), Some(("s1".into(), "-a".into())));
    }
}
