//! How much of the week's usage is gone. Wavethunder asks nobody for it: Claude Code gives the number to the status line
//! after each answer, and keeps a copy of its own when `/usage` was looked at. If the person wants it, Wavethunder has
//! Claude Code look it up again. Claude Code does that with its own sign-in, which is never read here.
//! The status line and `rate_limits`: https://code.claude.com/docs/en/statusline (read on 2026-12-26).

use crate::{
    apply::keep_new,
    controls::read_json,
    guard::{self, Rules, Step, span},
    running::{places, program},
    scan::epoch,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

/// Older than this, Claude Code is asked again, if that is switched on.
const OLD: i64 = 600;
/// Starting Claude Code and its answer take a quarter minute on a busy computer.
const PATIENCE: Duration = Duration::from_secs(75);
/// One point of the curve for so many seconds.
const POINT: i64 = 600;
const POINTS: usize = 1100;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Week {
    pub percent: f64,
    /// Seconds, like all times here.
    pub resets_at: i64,
    pub read_at: i64,
    /// The first part of the account's id, so that another account's number is not taken for this one.
    #[serde(default)]
    pub account: Option<String>,
}

/// What was read so far, in Wavethunder's own folder.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Kept {
    week: Option<Week>,
    /// The last answer of each session: how much it had used, and the number that came with it.
    sessions: BTreeMap<String, (f64, i64)>,
    /// The last step that was told.
    told: Step,
    points: Vec<(i64, f64)>,
}

fn file(data: &Path) -> PathBuf {
    data.join("week.json")
}
fn kept(data: &Path) -> Kept {
    serde_json::from_value(read_json(&file(data))).unwrap_or_default()
}

fn account(claude: &Value) -> Option<String> {
    claude["oauthAccount"]["accountUuid"].as_str().map(|a| a.chars().take(8).collect())
}

/// The copy Claude Code keeps in `~/.claude.json`.
fn of_claude(claude: &Value) -> Option<Week> {
    let c = &claude["cachedUsageUtilization"];
    let w = &c["utilization"]["seven_day"];
    Some(Week {
        percent: w["utilization_precise"].as_f64().or_else(|| w["utilization"].as_f64())?,
        resets_at: w["resets_at"].as_str().and_then(epoch)?,
        read_at: c["fetchedAtMs"].as_i64()? / 1000,
        account: c["accountUuid"].as_str().map(|a| a.chars().take(8).collect()),
    })
}

/// The newest number that still counts. Until the reset the week only fills up, so an old one is a lower bound and
/// counts as well. After the reset, or for another account, it says nothing.
pub fn now(home: &Path, data: &Path, now: i64) -> Option<Week> {
    let mine = kept(data).week;
    // That file is large. While a terminal keeps telling, there is no need to read it.
    if let Some(w) = mine.as_ref().filter(|w| now - w.read_at < 60 && w.resets_at > now) {
        return Some(w.clone());
    }
    let claude = read_json(&home.join(".claude.json"));
    let who = account(&claude);
    let same = |w: &Week| w.account.is_none() || who.is_none() || w.account == who;
    [mine, of_claude(&claude)].into_iter().flatten().filter(|w| w.resets_at > now && same(w)).max_by_key(|w| w.read_at)
}

pub fn points(data: &Path) -> Vec<(i64, f64)> {
    kept(data).points
}

/// Keeps a new number, and tells the person once when it passed another step.
fn save(home: &Path, data: &Path, w: Week, session: Option<(&str, f64, i64)>) {
    let mut k = kept(data);
    if let Some((id, percent, used)) = session {
        // A session that is only drawn again repeats an old number. Only an answer brings a new one.
        if k.sessions.get(id) == Some(&(percent, used)) {
            return;
        }
        k.sessions.insert(id.into(), (percent, used));
        if k.sessions.len() > 200 {
            k.sessions.clear();
        }
    }
    let begins = w.resets_at - 7 * 86_400;
    k.points.retain(|p| p.0 >= begins);
    if k.points.last().is_none_or(|p| w.read_at - p.0 >= POINT) && k.points.len() < POINTS {
        k.points.push((w.read_at, w.percent));
    }
    let step = Rules::global(home).step(w.percent);
    let news = (step > k.told && !guard::person(data).is_off(w.read_at) && guard::in_place(home)).then(|| words(step, &w));
    k.told = step;
    k.week = Some(w);
    let _ = fs::create_dir_all(data);
    let _ = serde_json::to_vec(&k).map(|b| keep_new(&file(data), &b));
    if let Some(text) = news {
        tell("Wavethunder", &text);
    }
}

fn words(step: Step, w: &Week) -> String {
    let used = format!("{:.0}% of the week is used", w.percent);
    match step {
        Step::Pause => format!("{used}. Every session is paused until the reset in {}. Nothing was closed.", span(w.resets_at - w.read_at)),
        Step::Warn => format!("{used}. The next step pauses every session."),
        Step::Save => format!("{used}. Helpers now need a small model, and there are fewer of them."),
        _ => format!("{used}. The reset is in {}.", span(w.resets_at - w.read_at)),
    }
}

/// A message of the system. Where there is no way to send one, nothing happens.
pub fn tell(title: &str, text: &str) {
    // For tests: what would be told goes into this file.
    if let Some(f) = env::var_os("WAVETHUNDER_TOLD") {
        let old = fs::read_to_string(&f).unwrap_or_default();
        let _ = fs::write(&f, format!("{old}{title}: {text}\n"));
        return;
    }
    let mut c = if cfg!(target_os = "macos") {
        let mut c = Command::new("/usr/bin/osascript");
        c.args(["-e", "on run a", "-e", "display notification (item 2 of a) with title (item 1 of a)", "-e", "end run", title, text]);
        c
    } else if cfg!(target_os = "linux") {
        let mut c = Command::new("notify-send");
        c.args([title, text]);
        c
    } else {
        return;
    };
    let _ = c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}

// ---- having Claude Code look it up

fn asking(data: &Path) -> PathBuf {
    data.join("guard/asking")
}
pub fn is_asking(data: &Path) -> bool {
    fs::metadata(asking(data)).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().map_or(true, |a| a < PATIENCE + Duration::from_secs(10)))
}

/// Starts it on the side, so that no call and no page waits for it.
pub fn ask(data: &Path) -> Result<(), String> {
    if is_asking(data) {
        return Ok(());
    }
    let say = |e: std::io::Error| format!("Claude Code could not be asked: {e}");
    let me = [guard::at(data)].into_iter().find(|p| p.is_file()).map_or_else(env::current_exe, Ok).map_err(say)?;
    fs::create_dir_all(data.join("guard")).and_then(|()| fs::write(asking(data), "")).map_err(say)?;
    let mut c = Command::new(me);
    c.arg("week").env("WAVETHUNDER_DATA", data).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    // Not in the group of the hook, which Claude Code may end.
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut c, 0);
    c.spawn().map(|_| ()).map_err(say)
}
pub fn ask_if_old(data: &Path, w: Option<&Week>, now: i64) {
    if w.is_none_or(|w| now - w.read_at > OLD) {
        let _ = ask(data);
    }
}

/// `wavethunder week`: no model is called and no token used. No settings are read, so none of the person's hooks run.
pub fn look_up(home: &Path, data: &Path) {
    let places = places(home);
    let mut c = Command::new(program(&places, "claude"));
    c.args(["-p", "/usage", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence"]).current_dir(data).env("HOME", home).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Ok(p) = env::join_paths(&places) {
        c.env("PATH", p);
    }
    if let Ok(mut child) = c.spawn() {
        let begun = Instant::now();
        while child.try_wait().is_ok_and(|x| x.is_none()) {
            if begun.elapsed() > PATIENCE {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
            thread::sleep(Duration::from_millis(200));
        }
    }
    if let Some(w) = of_claude(&read_json(&home.join(".claude.json"))) {
        let newer = kept(data).week.is_none_or(|k| w.read_at > k.read_at);
        if newer && w.resets_at > crate::now() {
            save(home, data, w, None);
        }
    }
    let _ = fs::remove_file(asking(data));
}

// ---- the status line

/// A part of the line and how it is meant: `fine`, `mind`, `stop` or `dim`.
pub type Part = (&'static str, String);

/// What the line says. The page shows the same.
pub fn parts(w: Option<&Week>, now: i64, r: &Rules, off: bool, in_place: bool, context: u64, helpers: usize) -> Vec<Part> {
    let short = |n: u64| format!("{}k", n / 1000);
    let mut out = Vec::new();
    match w {
        Some(w) => {
            let step = r.step(w.percent);
            let tone = match step { Step::Pause => "stop", Step::Save | Step::Warn => "mind", _ => "fine" };
            out.push((tone, format!("Week {:.0}%", w.percent)));
            let left = span(w.resets_at - now);
            out.push(("dim", match step {
                _ if off || !in_place => format!("resets in {left}"),
                Step::Pause => format!("paused, resets in {left}"),
                Step::Save | Step::Warn => format!("saving, resets in {left}"),
                _ => format!("resets in {left}"),
            }));
        }
        None => out.push(("dim", "Week not known yet".into())),
    }
    if context > 0 {
        let over = |n: Option<u32>| n.is_some_and(|n| context >= u64::from(n));
        let tone = if over(r.context_stop) { "stop" } else if over(r.context_warn) { "mind" } else { "fine" };
        out.push((tone, format!("Context {}", short(context))));
        if let Some(stop) = r.context_stop {
            out.push(("dim", if over(Some(stop)) { "time for a handover".into() } else { format!("of {}", short(stop.into())) }));
        }
    }
    if helpers > 0 {
        out.push(("fine", format!("{helpers} helper{}", if helpers == 1 { "" } else { "s" })));
    }
    if off {
        out.push(("mind", "guard is off".into()));
    }
    out
}

fn coloured(parts: &[Part]) -> String {
    let plain = env::var_os("NO_COLOR").is_some();
    let mut out = String::new();
    for (i, (tone, text)) in parts.iter().enumerate() {
        out += if i == 0 { "\u{26a1} " } else if *tone == "dim" { " " } else { "  \u{00b7}  " };
        let code = match *tone { "stop" => "1;38;5;203", "mind" => "38;5;221", "dim" => "38;5;245", _ => "38;5;252" };
        out += &if plain { text.clone() } else { format!("\x1b[{code}m{text}\x1b[0m") };
    }
    out
}

/// `wavethunder status`: keeps the number Claude Code gives, and prints one line.
pub fn status(home: &Path, data: &Path) {
    let mut text = String::new();
    let _ = std::io::stdin().read_to_string(&mut text);
    let v: Value = serde_json::from_str(&text).unwrap_or(json!({}));
    let at = crate::now();
    let session = v["session_id"].as_str().unwrap_or_default();
    let w = &v["rate_limits"]["seven_day"];
    if let (Some(percent), Some(resets_at)) = (w["used_percentage"].as_f64(), w["resets_at"].as_i64()) {
        let used = v["cost"]["total_api_duration_ms"].as_i64().unwrap_or(0);
        let who = account(&read_json(&home.join(".claude.json")));
        save(home, data, Week { percent, resets_at, read_at: at, account: who }, Some((session, percent, used)));
    }
    let log = Path::new(v["transcript_path"].as_str().unwrap_or_default());
    let u = &v["context_window"]["current_usage"];
    let context: u64 = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().filter_map(|k| u[*k].as_u64()).sum();
    let cwd = v["workspace"]["current_dir"].as_str().or_else(|| v["cwd"].as_str()).unwrap_or_default();
    let rules = Rules::for_session(home, data, Path::new(cwd), session);
    let helpers = guard::helpers(&log.with_file_name(session)).0;
    println!("{}", coloured(&parts(now(home, data, at).as_ref(), at, &rules, guard::person(data).is_off(at), guard::in_place(home), context, helpers)));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = env::temp_dir().join(format!("wavethunder-week-{name}-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn week(percent: f64, read_at: i64) -> Week {
        Week { percent, resets_at: 1_000_000, read_at, account: None }
    }

    #[test]
    fn the_newest_number_counts_until_the_reset_and_for_its_own_account() {
        let d = temp("newest");
        let claude = |who: &str| json!({"oauthAccount": {"accountUuid": who}, "cachedUsageUtilization": {"fetchedAtMs": 900_000_000_i64, "accountUuid": "aaaaaaaa-1", "utilization": {"seven_day": {"utilization": 40, "utilization_precise": 40.4, "resets_at": "1970-01-12T13:46:40+00:00"}}}}).to_string();
        fs::write(d.join(".claude.json"), claude("aaaaaaaa-1")).unwrap();
        assert_eq!(now(&d, &d, 900_100).unwrap().percent, 40.4);
        save(&d, &d, week(41.0, 900_050), Some(("s", 41.0, 1)));
        assert_eq!(now(&d, &d, 900_100).unwrap().percent, 41.0);
        // Hours later it is still a lower bound, and after the reset it is nothing.
        assert_eq!(now(&d, &d, 999_999).unwrap().percent, 41.0);
        assert!(now(&d, &d, 1_000_000).is_none());
        fs::write(d.join(".claude.json"), claude("bbbbbbbb-2")).unwrap();
        fs::remove_file(file(&d)).unwrap();
        assert!(now(&d, &d, 900_100).is_none());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_session_drawn_again_does_not_bring_its_old_number_back() {
        let d = temp("again");
        save(&d, &d, week(84.0, 10), Some(("idle", 84.0, 5)));
        save(&d, &d, week(96.0, 20), Some(("busy", 96.0, 9)));
        save(&d, &d, week(84.0, 30), Some(("idle", 84.0, 5)));
        assert_eq!(kept(&d).week.unwrap().percent, 96.0);
        // An answer with a lower number is new: the plan may have grown.
        save(&d, &d, week(48.0, 40), Some(("idle", 48.0, 6)));
        assert_eq!(kept(&d).week.unwrap().percent, 48.0);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn the_line_says_what_matters() {
        let r = Rules::global(Path::new("/nowhere"));
        let say = |w: Option<&Week>, off, context, helpers| parts(w, 910_000, &r, off, true, context, helpers).iter().map(|p| p.1.clone()).collect::<Vec<_>>().join(" ");
        assert_eq!(say(Some(&week(96.0, 1)), false, 214_000, 2), "Week 96% paused, resets in 1 d 1 h Context 214k of 400k 2 helpers");
        assert_eq!(say(Some(&week(96.0, 1)), true, 0, 0), "Week 96% resets in 1 d 1 h guard is off");
        assert_eq!(say(None, false, 410_000, 1), "Week not known yet Context 410k time for a handover 1 helper");
    }
}
