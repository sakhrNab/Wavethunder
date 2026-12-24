//! The only code that changes a Claude Code file.
//!
//! For each file: read it, change the chosen switches and nothing else, keep a copy of the old
//! file, write a new one beside it, note the old values in the history, make sure nobody changed the
//! original meanwhile, swap, and read it back. `~/.claude.json` is changed under Claude Code's own lock. Anything unexpected stops that file and leaves it as it was.

use crate::{
    controls::{self, FILES, File, Layers, Ref, State, file_of, read_json},
    store::{ChangeItem, Store},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const TRIES: usize = 4;
const COPIES_KEPT: usize = 40;

#[derive(Debug, Default, Serialize)]
pub struct Outcome {
    pub done: Vec<ChangeItem>,
    pub problems: Vec<String>,
}

/// Where Wavethunder keeps its own files.
pub fn data_dir(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Wavethunder")
    } else if cfg!(windows) {
        home.join("AppData/Roaming/Wavethunder")
    } else {
        home.join(".local/share/wavethunder")
    }
}

/// `setup` is a project folder, or '' for the global setup, as in the database.
pub fn layers(home: &Path, setup: &str) -> Layers {
    if setup.is_empty() { Layers::global(home) } else { Layers::project(home, Path::new(setup), &read_json(&home.join(".claude.json"))) }
}

/// Saves a choice after checking that it can be made. A choice equal to what is set is forgotten.
pub fn choose(home: &Path, store: &mut Store, setup: &str, picks: Vec<(Ref, Option<State>)>) -> Result<(), String> {
    let l = layers(home, setup);
    let mut out = Vec::new();
    for (r, s) in picks {
        if r.key.is_empty() || r.key.len() > 1000 || r.key.chars().any(char::is_control) {
            return Err("That name cannot be used.".into());
        }
        let s = s.filter(|s| *s != l.own(&r));
        // In the global setup, "nothing set" is a valid way back even though it is not offered.
        if s.is_some_and(|s| s != State::Inherit && !l.choices(&r).contains(&s)) {
            return Err(format!("{} cannot be set that way here.", r.key));
        }
        out.push((r, s));
    }
    store.draft(setup, &out)
}

/// Writes the choices of one setup. The old values are saved before a file changes, so a crash in
/// between can always be sorted out from the files themselves.
pub fn apply(home: &Path, data: &Path, store: &mut Store, setup: &str) -> Result<Outcome, String> {
    for id in store.unsettled(Some(setup), 0)? {
        finish(home, store, id)?;
    }
    let l = layers(home, setup);
    let choices = store.drafts()?.remove(setup).unwrap_or_default();
    // Someone may have set the same thing by hand meanwhile. Then there is nothing left to do.
    let (same, wants): (Vec<_>, Vec<_>) = choices.into_iter().partition(|(r, s)| l.own(r) == *s && read_file(&l.path(home, file_of(r.control))).is_ok());
    store.draft(setup, &same.into_iter().map(|(r, _)| (r, None)).collect::<Vec<_>>())?;

    let mut out = Outcome::default();
    let mut change = None;
    let mut written = Vec::new();
    for file in FILES {
        let mine: Vec<&(Ref, State)> = wants.iter().filter(|(r, _)| file_of(r.control) == file).collect();
        if mine.is_empty() {
            continue;
        }
        let path = l.path(home, file);
        let is_new = !path.exists();
        let edit = |v: &mut Value| {
            let part = l.part_mut(v, file)?;
            mine.iter().try_for_each(|(r, s)| controls::write(part, r, *s))
        };
        let record = |was: &Value| {
            let part = l.part(was, file);
            let items: Vec<_> = mine.iter().map(|(r, s)| ChangeItem { what: r.clone(), before: controls::read(part, r), after: *s, old: Some(controls::old(part, r)), undone: false }).collect();
            change = Some(store.record(change, setup, &items)?);
            Ok(())
        };
        match swap(&path, data, file, edit, record) {
            Ok(()) => {
                written.push(file);
                if is_new && !l.global {
                    keep_private(&l.root);
                }
            }
            Err(e) => out.problems.push(e),
        }
    }
    let Some(id) = change else { return Ok(out) };
    look_again(&written);
    out.done = finish(home, store, id)?;
    if wants.iter().any(|(r, _)| written.contains(&file_of(r.control)) && !out.done.iter().any(|d| d.what == *r)) {
        out.problems.push(BEATEN.into());
    }
    Ok(out)
}

/// Compares a change with the files, and keeps in the history what is really there.
fn finish(home: &Path, store: &mut Store, change: i64) -> Result<Vec<ChangeItem>, String> {
    let setup = store.change_setup(change)?.ok_or("That change is not in the history.")?;
    let items = store.items(change)?;
    let l = layers(home, &setup);
    for file in FILES {
        if items.iter().any(|i| file_of(i.what.control) == file) {
            read_file(&l.path(home, file))?;
        }
    }
    let kept: Vec<ChangeItem> = items.into_iter().filter(|i| l.own(&i.what) == i.after).collect();
    store.settle(change, &kept)?;
    Ok(kept)
}

/// Sorts out changes that were cut short, for example by a crash. The age leaves a second
/// Wavethunder that is writing right now alone.
pub fn recover(home: &Path, store: &mut Store) {
    for id in store.unsettled(None, 60).unwrap_or_default() {
        // A file that cannot be read now is tried again next time.
        let _ = finish(home, store, id);
    }
}

/// Puts back what one change replaced. A switch that was changed again since then is left alone,
/// and what could not be put back now can be tried again.
pub fn undo(home: &Path, data: &Path, store: &Store, change: i64) -> Result<Outcome, String> {
    let setup = store.change_setup(change)?.ok_or("That change is not in the history.")?;
    let left: Vec<ChangeItem> = store.items(change)?.into_iter().filter(|i| !i.undone).collect();
    if left.is_empty() {
        return Err("That change was undone already.".into());
    }
    let l = layers(home, &setup);
    let mut out = Outcome::default();
    let mut written = Vec::new();
    for file in FILES {
        let mine: Vec<&ChangeItem> = left.iter().filter(|i| file_of(i.what.control) == file).collect();
        if mine.is_empty() {
            continue;
        }
        let path = l.path(home, file);
        if let Err(e) = read_file(&path) {
            out.problems.push(e);
            continue;
        }
        let (back, other): (Vec<&ChangeItem>, Vec<_>) = mine.into_iter().partition(|i| l.own(&i.what) == i.after);
        for i in other {
            if l.own(&i.what) == i.before {
                store.undone(change, std::slice::from_ref(&i.what))?;
            } else {
                out.problems.push(format!("{} was changed again later, so it was left as it is.", i.what.key));
            }
        }
        // The last one written goes back first, so places in a list come out right.
        let edit = |v: &mut Value| {
            let part = l.part_mut(v, file)?;
            back.iter().rev().try_for_each(|i| match &i.old {
                Some(old) => controls::restore(part, &i.what, old),
                None => controls::write(part, &i.what, i.before),
            })
        };
        match swap(&path, data, file, edit, |_| Ok(())) {
            Ok(()) => written.push(file),
            Err(e) => out.problems.push(e),
        }
    }
    look_again(&written);
    let now = layers(home, &setup);
    for i in left.iter().filter(|i| written.contains(&file_of(i.what.control)) && l.own(&i.what) == i.after) {
        if now.own(&i.what) == i.before {
            store.undone(change, std::slice::from_ref(&i.what))?;
            out.done.push(ChangeItem { before: i.after, after: i.before, undone: true, ..i.clone() });
        } else if !out.problems.iter().any(|p| p == BEATEN) {
            out.problems.push(BEATEN.into());
        }
    }
    Ok(out)
}

const BEATEN: &str = "Claude Code changed the same file at the same moment. Try again.";

/// A program that does not use the lock may still write an older copy it had in memory.
fn look_again(written: &[File]) {
    if written.contains(&File::ClaudeJson) {
        thread::sleep(Duration::from_millis(400));
    }
}

fn parse(name: &str, b: &[u8]) -> Result<Value, String> {
    if b.iter().all(u8::is_ascii_whitespace) {
        return Ok(json!({}));
    }
    serde_json::from_slice(b).map_err(|_| format!("{name} is not valid, so it was left alone. Fix it first."))
}

/// Unlike `read_json`, this tells a file that is missing from one that cannot be read.
fn read_file(path: &Path) -> Result<Value, String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    match fs::read(path) {
        Ok(b) => parse(&name, &b),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(e) => Err(format!("{name} could not be read: {e}")),
    }
}

/// The lock Claude Code itself takes before it changes `~/.claude.json`: a folder beside the file.
struct Lock(PathBuf);
impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_dir(&self.0);
    }
}

fn lock(path: &Path) -> Result<Lock, String> {
    let mut name = path.as_os_str().to_owned();
    name.push(".lock");
    let at = PathBuf::from(name);
    for _ in 0..60 {
        match fs::create_dir(&at) {
            Ok(()) => return Ok(Lock(at)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                // A living owner keeps refreshing it. One this old was left behind by a crash.
                let age = fs::metadata(&at).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
                if age.is_some_and(|a| a > Duration::from_secs(60)) {
                    let _ = fs::remove_dir(&at);
                } else {
                    thread::sleep(Duration::from_millis(50));
                }
            }
            Err(e) => return Err(format!("The settings file could not be locked: {e}")),
        }
    }
    Err("Claude Code is writing this file right now. Try again in a moment.".into())
}

/// Claude Code keeps this personal file out of git when it creates it; we do the same, for this
/// repository only and without touching a file that is committed.
fn keep_private(root: &Path) {
    let rule = ".claude/settings.local.json";
    let info = root.join(".git/info");
    if !root.join(".git").is_dir() || Command::new("git").arg("-C").arg(root).args(["check-ignore", "-q", rule]).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success()) {
        return;
    }
    let _ = fs::create_dir_all(&info);
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(info.join("exclude")) {
        let _ = writeln!(f, "\n/{rule}");
    }
}

/// `record` gets the old content once everything is ready, right before the swap.
fn swap(path: &Path, data: &Path, file: File, edit: impl Fn(&mut Value) -> Result<(), String>, mut record: impl FnMut(&Value) -> Result<(), String>) -> Result<(), String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let say = |e: std::io::Error| format!("{name} could not be changed: {e}");
    // Follow a link, so a settings file kept elsewhere stays a link.
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.into());
    let folder = path.parent().ok_or("The settings file has no folder.")?;
    fs::create_dir_all(folder).map_err(say)?;
    let _lock = if file == File::ClaudeJson { Some(lock(&path)?) } else { None };
    for _ in 0..TRIES {
        let old = match fs::read(&path) {
            Ok(b) => Some(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(say(e)),
        };
        let mut v: Value = match &old {
            Some(b) => parse(&name, b)?,
            None => json!({}),
        };
        let before = v.clone();
        edit(&mut v)?;
        if v == before {
            return Ok(());
        }
        if let Some(b) = &old {
            keep_copy(data, &name, b).map_err(|e| format!("No safety copy could be made, so nothing was changed: {e}"))?;
        }
        let temp = folder.join(format!(".{name}.wavethunder-{}", std::process::id()));
        let text = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())? + "\n";
        let ready = write_private(&temp, text.as_bytes(), &path).map_err(say).and_then(|()| record(&before));
        // Swap only if the file is still the one we read.
        let swapped = if ready.is_ok() && fs::read(&path).ok() == old { Some(fs::rename(&temp, &path).map_err(say)) } else { None };
        if !matches!(swapped, Some(Ok(()))) {
            let _ = fs::remove_file(&temp);
        }
        ready?;
        if let Some(result) = swapped {
            return result;
        }
        thread::sleep(Duration::from_millis(60));
    }
    Err(format!("{name} keeps changing. Try again in a moment."))
}

/// Writes a new file readable by its owner only, or with the rights of the file it replaces.
fn write_private(p: &Path, b: &[u8], like: &Path) -> std::io::Result<()> {
    let mut o = fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(p)?;
    f.write_all(b)?;
    if let Ok(m) = fs::metadata(like) {
        fs::set_permissions(p, m.permissions())?;
    }
    f.sync_all()
}

fn keep_copy(data: &Path, name: &str, b: &[u8]) -> std::io::Result<()> {
    let dir = data.join("backups");
    fs::create_dir_all(&dir)?;
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
    write_private(&dir.join(format!("{at}-{}", name.trim_start_matches('.'))), b, Path::new(""))?;
    let mut all: Vec<PathBuf> = fs::read_dir(&dir)?.flatten().map(|e| e.path()).collect();
    all.sort();
    for p in all.iter().take(all.len().saturating_sub(COPIES_KEPT)) {
        let _ = fs::remove_file(p);
    }
    Ok(())
}
