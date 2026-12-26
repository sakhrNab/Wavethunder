//! Another guard that already refuses calls because of tokens. Two of them would talk past each other, so ours takes its
//! place: its hook, its status line and the jobs that belong to it. It is known by what its script does, not by a name.

use crate::{
    controls::{Control, State, read_json},
    guard::{name_of, status_is_ours},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeSet,
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const TEXT_LIMIT: u64 = 1 << 20;

#[derive(Debug, Serialize)]
pub struct Part {
    pub control: Control,
    pub key: String,
    /// What a person knows it by: the name of its script, or of the job.
    pub name: String,
    pub own: State,
    /// It works at this moment. A job may also be waiting for the next sign-in.
    pub runs: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Rival {
    pub hooks: Vec<Part>,
    pub jobs: Vec<Part>,
    /// The status line belongs to it.
    pub status: bool,
    /// Its own off switch is on, so it refuses nothing at the moment.
    pub off: Option<String>,
}

/// The files a command names, with the short forms of the home folder written out.
fn files(command: &str, home: &Path) -> Vec<PathBuf> {
    let home = home.to_string_lossy();
    let long = command.replace("${HOME}", &home).replace("$HOME", &home);
    let word = |w: &str| {
        let w = w.trim_matches(['"', '\'']);
        w.strip_prefix("~/").map_or_else(|| PathBuf::from(w), |r| Path::new(&*home).join(r))
    };
    long.split_whitespace().map(word).filter(|p| p.is_absolute() && p.is_file()).collect()
}

/// The words of a command as a shell would take them apart, as far as quotes go.
fn words(command: &str) -> Vec<String> {
    let (mut out, mut word, mut open) = (Vec::new(), String::new(), None);
    for c in command.chars() {
        match (open, c) {
            (Some(q), _) if q == c => open = None,
            (None, '"' | '\'') => open = Some(c),
            (None, _) if c.is_whitespace() => out.push(std::mem::take(&mut word)),
            _ => word.push(c),
        }
    }
    out.push(word);
    out.retain(|w| !w.is_empty());
    out
}

const RUNNERS: [&str; 10] = ["python", "node", "bash", "zsh", "sh", "ruby", "perl", "deno", "bun", "env"];

/// The script a hook runs, if it is not there any more. Claude Code takes the error of such a hook as a no to every call.
pub fn gone(hook: &Value, home: &Path) -> Option<PathBuf> {
    let h = home.to_string_lossy();
    let command = hook["command"].as_str()?;
    // With arguments of its own the command is one program, spaces and all.
    let all = match hook["args"].as_array() {
        Some(args) => std::iter::once(command).chain(args.iter().filter_map(Value::as_str)).map(str::to_string).collect(),
        None => words(command),
    };
    for w in all {
        let long = w.replace("${HOME}", &h).replace("$HOME", &h);
        let p = long.strip_prefix("~/").map_or_else(|| PathBuf::from(&long), |r| home.join(r));
        if !p.is_absolute() {
            continue;
        }
        if !p.exists() {
            return Some(p);
        }
        // What comes after the script is its own business.
        if !p.file_name().is_some_and(|n| RUNNERS.iter().any(|r| n.to_string_lossy().starts_with(r))) || p.extension().is_some() {
            return None;
        }
    }
    None
}

fn text(p: &Path) -> String {
    let small = fs::metadata(p).is_ok_and(|m| m.len() < TEXT_LIMIT);
    small.then(|| fs::read_to_string(p).ok()).flatten().unwrap_or_default()
}

/// It can refuse a call, and it looks at how many tokens were used.
fn guards(script: &str) -> bool {
    script.contains("permissionDecision") && script.contains("deny") && ["cache_read_input_tokens", "seven_day", "used_percentage"].iter().any(|w| script.contains(w))
}

/// Everything beside its script belongs to it, unless that folder is one many hooks share.
fn belongs(script: &Path) -> PathBuf {
    match script.parent() {
        Some(d) if !d.ends_with(".claude/hooks") && !d.ends_with("bin") && !d.ends_with(".claude") => d.into(),
        _ => script.into(),
    }
}

/// A file that switches it off by being there, as its script names it.
fn off_switch(script: &str, home: &Path) -> Option<PathBuf> {
    let mut quoted = script.split(['"', '\'']).filter(|w| w.ends_with(".off") && w.len() < 200 && !w.contains(char::is_whitespace));
    quoted.find_map(|w| Some(home.join(w.trim_start_matches("~/"))).filter(|p| p.exists()))
}

pub fn find(home: &Path) -> Rival {
    let user = read_json(&home.join(".claude/settings.json"));
    let mut out = Rival::default();
    let mut places = BTreeSet::new();
    let mut seen = BTreeSet::new();
    let entries = user["hooks"]["PreToolUse"].as_array().into_iter().flatten().flat_map(|g| g["hooks"].as_array().into_iter().flatten());
    for h in entries.filter(|h| h["type"] == "command") {
        let name = name_of(h);
        let Some(script) = files(&name, home).into_iter().find(|f| guards(&text(f))) else { continue };
        if !seen.insert(name.clone()) {
            continue;
        }
        out.off = out.off.or_else(|| off_switch(&text(&script), home).map(|p| p.strip_prefix(home).map_or_else(|_| p.clone(), |r| Path::new("~").join(r)).to_string_lossy().into_owned()));
        places.insert(belongs(&script));
        out.hooks.push(Part { control: Control::Hook, key: name, name: script.file_name().unwrap_or_default().to_string_lossy().into_owned(), own: State::On, runs: true });
    }
    let mine = |c: &str| files(c, home).iter().any(|f| places.iter().any(|p| f.starts_with(p)));
    out.status = !status_is_ours(&user) && user["statusLine"]["command"].as_str().is_some_and(mine);
    if places.is_empty() {
        return out;
    }
    for (label, file) in agents(home) {
        let what = text(&file);
        if places.iter().any(|p| what.contains(&*p.to_string_lossy())) {
            out.jobs.push(Part { control: Control::Job, name: label.clone(), own: job(home, &label), runs: runs(home, &label), key: label });
        }
    }
    out
}

// ---- jobs that run in the background of a Mac

/// The jobs of this person, by the name the system knows them by.
fn agents(home: &Path) -> Vec<(String, PathBuf)> {
    if !cfg!(target_os = "macos") {
        return Vec::new();
    }
    let all = fs::read_dir(home.join("Library/LaunchAgents")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "plist"));
    let label = |p: &Path| {
        let t = text(p);
        let rest = t.split_once("<key>Label</key>")?.1.split_once("<string>")?.1;
        Some(rest.split_once("</string>")?.0.trim().to_string())
    };
    let mut out: Vec<_> = all.filter_map(|p| Some((label(&p)?, p))).collect();
    out.sort();
    out
}

/// What it said, if all went well.
fn launchctl(args: &[&str]) -> Option<String> {
    // For tests, which may never touch the jobs of the real system.
    let program = env::var_os("WAVETHUNDER_LAUNCHCTL").unwrap_or_else(|| "/bin/launchctl".into());
    let out = Command::new(program).args(args).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

fn domain(home: &Path) -> String {
    #[cfg(unix)]
    let id = fs::metadata(home).map_or(0, |m| std::os::unix::fs::MetadataExt::uid(&m));
    #[cfg(not(unix))]
    let id = { let _ = home; 0 };
    format!("gui/{id}")
}

/// Whether the system has this job at work now.
fn runs(home: &Path, label: &str) -> bool {
    cfg!(target_os = "macos") && launchctl(&["print", &format!("{}/{label}", domain(home))]).is_some()
}

/// One that does not run comes back with the next sign-in, unless it is switched off for good.
pub fn job(home: &Path, label: &str) -> State {
    if !cfg!(target_os = "macos") {
        return State::Off;
    }
    let off = || launchctl(&["print-disabled", &domain(home)]).is_some_and(|t| t.lines().any(|l| l.contains(&format!("\"{label}\"")) && (l.contains("disabled") || l.contains("true"))));
    if runs(home, label) || !off() { State::On } else { State::Off }
}

/// Stops a job for good, or starts it again. Its file stays where it is.
pub fn set_job(home: &Path, label: &str, on: bool) -> Result<(), String> {
    let (_, file) = agents(home).into_iter().find(|(l, _)| l == label).ok_or_else(|| format!("The job {label} is not there any more."))?;
    let (all, one) = (domain(home), format!("{}/{label}", domain(home)));
    if on {
        launchctl(&["enable", &one]);
        launchctl(&["bootstrap", &all, &file.to_string_lossy()]);
    } else {
        launchctl(&["bootout", &one]);
        // Or it would be back after the next sign-in.
        launchctl(&["disable", &one]);
    }
    if (job(home, label) == State::On) == on { Ok(()) } else { Err(format!("The job {label} could not be {}.", if on { "started" } else { "stopped" })) }
}

// ---- runs that another program stopped

/// Of these processes, the ones that stand still because a program stopped them.
pub fn stopped(pids: &[i64]) -> BTreeSet<i64> {
    if cfg!(windows) || pids.is_empty() {
        return BTreeSet::new();
    }
    let list = pids.iter().map(ToString::to_string).collect::<Vec<_>>().join(",");
    let out = Command::new("/bin/ps").args(["-o", "pid=,stat=", "-p", &list]).stdin(Stdio::null()).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    let one = |l: &str| {
        let mut w = l.split_whitespace();
        let pid = w.next()?.parse().ok()?;
        w.next()?.starts_with('T').then_some(pid)
    };
    out.lines().filter_map(one).collect()
}

/// Lets such a run go on. Nothing else is ever sent to a process.
pub fn go_on(pid: i64) -> Result<(), String> {
    let gone = || "That run does not stand still any more.".to_string();
    if !stopped(&[pid]).contains(&pid) {
        return Err(gone());
    }
    Command::new("/bin/kill").args(["-CONT", &pid.to_string()]).status().ok().filter(std::process::ExitStatus::success).map(|_| ()).ok_or_else(gone)
}

/// What Claude Code notes about an open session by itself. A run without a person says so here.
pub fn is_run(home: &Path, pid: i64) -> bool {
    let v: Value = read_json(&home.join(".claude/sessions").join(format!("{pid}.json")));
    v["entrypoint"].as_str().is_some_and(|e| e.starts_with("sdk"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_hook_without_its_script_is_noticed() {
        let home = env::temp_dir().join(format!("wavethunder gone-{}", std::process::id()));
        fs::create_dir_all(home.join("my tools")).unwrap();
        fs::write(home.join("my tools/there.py"), "").unwrap();
        let of = |c: &str| gone(&json!({"command": c}), &home).map(|p| p.strip_prefix(&home).unwrap().to_string_lossy().into_owned());
        for fine in ["python3 \"$HOME/my tools/there.py\"", "/bin/sh '~/my tools/there.py' --log ~/not-yet.log", "\"$HOME/my tools/there.py\" ~/not-yet.log", "echo hello", "$CLAUDE_PROJECT_DIR/x.sh", ""] {
            assert_eq!(of(fine), None, "{fine}");
        }
        for (c, p) in [("python3 $HOME/old.py", "old.py"), ("/bin/sh -e ~/old.sh", "old.sh"), ("\"${HOME}/my tools/old\" guard", "my tools/old")] {
            assert_eq!(of(c).as_deref(), Some(p), "{c}");
        }
        let split = json!({"command": home.join("my tools/there.py"), "args": ["/not/there"]});
        assert_eq!(gone(&split, &home), None);
        assert!(gone(&json!({"command": home.join("my tools/old"), "args": ["guard"]}), &home).is_some());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_guard_is_known_by_what_it_does() {
        let home = env::temp_dir().join(format!("wavethunder-rival-{}", std::process::id()));
        let put = |p: &str, t: &str| {
            let f = home.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, t).unwrap();
        };
        put("tools/watch/any.py", "K = \"~/watch/it.off\"\nprint({'permissionDecision': 'deny'}) # cache_read_input_tokens");
        put("tools/watch/line.py", "print(1)");
        put(".claude/hooks/other.sh", "echo permissionDecision deny rm");
        let hooks = json!({"PreToolUse": [{"matcher": "*", "hooks": [{"type": "command", "command": "python3 $HOME/tools/watch/any.py"}]}, {"matcher": "Bash", "hooks": [{"type": "command", "command": "~/.claude/hooks/other.sh"}]}]});
        put(".claude/settings.json", &json!({"hooks": hooks, "statusLine": {"type": "command", "command": "python3 \"$HOME/tools/watch/line.py\""}}).to_string());
        let r = find(&home);
        assert_eq!(r.hooks.iter().map(|h| (h.name.as_str(), h.key.as_str())).collect::<Vec<_>>(), [("any.py", "python3 $HOME/tools/watch/any.py")]);
        assert!(r.status && r.off.is_none());
        put("watch/it.off", "");
        assert_eq!(find(&home).off.as_deref(), Some("~/watch/it.off"));
        fs::remove_dir_all(home).unwrap();
    }
}
