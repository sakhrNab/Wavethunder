//! The only code that changes a Claude Code file.
//!
//! For each file: read it, change the chosen switches and nothing else, keep a copy of the old
//! file, write a new one beside it, note the old values in the history, make sure nobody changed the
//! original meanwhile, swap, and read it back. `~/.claude.json` is changed under Claude Code's own lock. Anything unexpected stops that file and leaves it as it was.

use crate::{
    controls::{self, Control, FILES, File, Layers, Old, Ref, State, file_of, read_json},
    guard, rival,
    store::{ChangeItem, FileChange, Store, Version},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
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
    /// Texts written, by path.
    pub files: Vec<String>,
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
        let fixed = matches!(r.control, Control::Hook | Control::Job);
        if s.is_some_and(|s| (fixed || s != State::Inherit) && !l.allows(&r, s)) {
            return Err(format!("{} cannot be set that way here.", r.key));
        }
        out.push((r, s));
    }
    store.draft(setup, &out)
}

/// One writer at a time, also across two running copies. The system frees it if the app dies.
struct Writing(#[allow(dead_code)] fs::File);

/// Takes the writer's place and first sorts out whatever a crash cut short.
fn begin(home: &Path, data: &Path, store: &mut Store) -> Result<Writing, String> {
    let say = |e: std::io::Error| format!("Wavethunder's own folder could not be used: {e}");
    fs::create_dir_all(data).map_err(say)?;
    let f = fs::OpenOptions::new().create(true).truncate(false).write(true).open(data.join("writing.lock")).map_err(say)?;
    let mut tries = 60;
    while f.try_lock().is_err() {
        tries -= 1;
        if tries == 0 {
            return Err("Another Wavethunder is writing right now. Try again in a moment.".into());
        }
        thread::sleep(Duration::from_millis(50));
    }
    let w = Writing(f);
    for v in store.open_versions()? {
        finish(home, store, v, true)?;
    }
    if let Some((to, line)) = store.place()?.going {
        // If it cannot arrive, it goes back to where it was, and that is no reason to refuse the next change.
        let _ = travel(home, data, store, to, line, true);
    }
    Ok(w)
}

/// Run at the start. What cannot be sorted out now is tried again before the next change.
pub fn recover(home: &Path, data: &Path, store: &mut Store) {
    let _ = begin(home, data, store);
}

/// One switch to write.
struct Op {
    what: Ref,
    /// What it must be now. `None` takes whatever is there.
    from: Option<State>,
    /// The exact value it must be now, when that is known.
    was: Option<Old>,
    to: State,
    /// Exactly what to put there, when that is known.
    raw: Option<Old>,
}

/// `hard` stops a move between versions; `soft` was left alone on purpose.
#[derive(Default)]
struct Wrote {
    done: Vec<ChangeItem>,
    texts: Vec<String>,
    hard: Vec<String>,
    soft: Vec<String>,
}
impl Wrote {
    fn outcome(self) -> Outcome {
        Outcome { done: self.done, files: self.texts, problems: [self.hard, self.soft].concat() }
    }
}

/// The folder whose settings hold a switch: folders of one repository share theirs, so a switch is
/// one switch however many folders it is reached from. It can be used as a setup itself.
fn root_of(l: &Layers, r: &Ref) -> String {
    let folder = if file_of(r.control) == File::ClaudeJson { &l.key } else { &l.root };
    if l.global { String::new() } else { folder.to_string_lossy().into_owned() }
}
fn root(home: &Path, setup: &str, i: &ChangeItem) -> String {
    i.root.clone().unwrap_or_else(|| root_of(&layers(home, setup), &i.what))
}

/// Writes switches of one setup. `record` gets the items before their file changes.
fn write_ops(home: &Path, data: &Path, setup: &str, ops: &[Op], out: &mut Wrote, mut record: impl FnMut(&[ChangeItem]) -> Result<(), String>) {
    if !setup.is_empty() && !Path::new(setup).is_dir() {
        out.soft.push(format!("{setup} is gone, so nothing was changed there."));
        return;
    }
    // The program first: settings that name one that is not there would be of no use.
    if ops.iter().any(|o| o.what.control == Control::Guard && o.to == State::On)
        && let Err(e) = guard::install(data)
    {
        out.hard.push(e);
        return;
    }
    // The other way round for a hook that would come back: without its script it would stop every session.
    let back = ops.iter().filter(|o| o.what.control == Control::Hook && o.to == State::On).filter_map(|o| o.raw.as_ref());
    if let Some(p) = back.flat_map(Old::hooks).find_map(|h| rival::gone(h, home)) {
        out.hard.push(format!("{} is gone. Its hook was not put back, because Claude Code would then refuse every call.", p.display()));
        return;
    }
    let l = layers(home, setup);
    let mut written = Vec::new();
    let mut items = Vec::new();
    for file in FILES {
        let path = l.path(home, file);
        let mut mine: Vec<&Op> = ops.iter().filter(|o| file_of(o.what.control) == file).collect();
        if mine.is_empty() {
            continue;
        }
        let there = match read_file(&path) {
            Ok(v) => v,
            Err(e) => {
                out.hard.push(e);
                continue;
            }
        };
        mine.retain(|o| {
            let now = l.own(&o.what);
            let exact = controls::old(l.part(&there, file), &o.what);
            let ready = now == o.to && o.raw.as_ref().is_none_or(|r| r.same(&exact));
            let ours = o.from.is_none_or(|f| f == now) && o.was.as_ref().is_none_or(|w| w.same(&exact));
            if !ready && !ours {
                out.soft.push(format!("{} was changed somewhere else since then, so it was left as it is.", o.what.key));
            }
            !ready && ours
        });
        if mine.is_empty() {
            continue;
        }
        // Places in a list come out right when the front ones go in first.
        mine.sort_by_key(|o| o.raw.as_ref().map_or(0, Old::at));
        let is_new = !path.exists();
        let edit = |v: &mut Value| {
            let part = l.part_mut(v, file)?;
            mine.iter().try_for_each(|o| match &o.raw {
                Some(raw) => controls::restore(part, &o.what, raw),
                None => controls::write(part, &o.what, o.to),
            })
        };
        let mut batch = Vec::new();
        let note = |was: &Value, is: &Value| {
            let (was, is) = (l.part(was, file), l.part(is, file));
            batch = mine.iter().map(|o| ChangeItem { what: o.what.clone(), before: controls::read(was, &o.what), after: o.to, old: Some(controls::old(was, &o.what)), new: Some(controls::old(is, &o.what)), root: Some(root_of(&l, &o.what)) }).collect();
            record(&batch)
        };
        match swap(&path, data, file, edit, note) {
            Ok(()) => {
                written.push(file);
                items.extend(batch);
                if is_new && !l.global {
                    keep_private(&l.root);
                }
            }
            Err(e) => out.hard.push(e),
        }
    }
    // Jobs last, so another guard is only stopped once ours stands in its place.
    for o in ops.iter().filter(|o| file_of(o.what.control) == File::Jobs) {
        let now = l.own(&o.what);
        if now == o.to || !out.hard.is_empty() {
            continue;
        }
        if o.from.is_some_and(|f| f != now) {
            out.soft.push(format!("{} was changed somewhere else since then, so it was left as it is.", o.what.key));
            continue;
        }
        let nothing = Some(controls::old(&Value::Null, &o.what));
        let item = ChangeItem { what: o.what.clone(), before: now, after: o.to, old: nothing.clone(), new: nothing, root: Some(root_of(&l, &o.what)) };
        match record(std::slice::from_ref(&item)).and_then(|()| rival::set_job(home, &o.what.key, o.to == State::On)) {
            Ok(()) => items.push(item),
            Err(e) => out.hard.push(e),
        }
    }
    look_again(&written);
    let now = layers(home, setup);
    let (done, lost): (Vec<_>, Vec<_>) = items.into_iter().partition(|i| now.own(&i.what) == i.after);
    out.done.extend(done);
    if !lost.is_empty() {
        out.hard.push(BEATEN.into());
    }
}

/// Writes the choices of one setup.
pub fn apply(home: &Path, data: &Path, store: &mut Store, setup: &str) -> Result<Outcome, String> {
    apply_all(home, data, store, &[setup.to_string()])
}

/// One press of Apply is one version, however many setups it touches. The old values are saved
/// before a file changes, so a crash in between can always be sorted out from the files themselves.
pub fn apply_all(home: &Path, data: &Path, store: &mut Store, setups: &[String]) -> Result<Outcome, String> {
    let _w = begin(home, data, store)?;
    let mut keys = Vec::new();
    for setup in setups {
        let l = layers(home, setup);
        keys.extend(store.drafts()?.remove(setup).unwrap_or_default().into_keys().map(|r| (setup.clone(), Key::Switch(root_of(&l, &r), r))));
    }
    note_outside(home, store, &keys)?;
    let version = store.version(None, false)?;
    let mut out = Wrote::default();
    let mut taken = BTreeSet::new();
    for setup in setups {
        let l = layers(home, setup);
        let choices = store.drafts()?.remove(setup).unwrap_or_default();
        // Someone may have set the same thing by hand meanwhile. Then there is nothing left to do.
        let (same, mut wants): (Vec<_>, Vec<_>) = choices.into_iter().partition(|(r, s)| l.own(r) == *s && read_file(&l.path(home, file_of(r.control))).is_ok());
        store.draft(setup, &same.into_iter().map(|(r, _)| (r, None)).collect::<Vec<_>>())?;
        wants.retain(|(r, _)| {
            let first = taken.insert((root_of(&l, r), r.clone()));
            if !first {
                out.soft.push(format!("{} is one switch for all folders of this repository, and two different choices were waiting. The first was used.", r.key));
            }
            first
        });
        let ops: Vec<Op> = wants.into_iter().map(|(what, to)| Op { what, from: None, was: None, to, raw: None }).collect();
        write_ops(home, data, setup, &ops, &mut out, |items| store.record(version, setup, items).map(|_| ()));
    }
    finish(home, store, version, false)?;
    Ok(out.outcome())
}

/// People and Claude change these files too. Before something is changed here, whatever became of it
/// since the last version is kept as a version of its own. So undo gives back exactly what stood there.
fn note_outside(home: &Path, store: &mut Store, keys: &[(String, Key)]) -> Result<(), String> {
    let all = store.versions()?;
    let known = values(home, &all, &store.path(store.place()?.here)?);
    let mut items: BTreeMap<&str, BTreeMap<&Key, ChangeItem>> = BTreeMap::new();
    let mut texts = Vec::new();
    for (setup, key) in keys {
        let Some(spot) = known.get(key) else { continue };
        match key {
            Key::Text(path) => {
                let was = spot.text(store)?;
                if let Some(is) = fs::read_to_string(path).ok().filter(|t| *t != was) {
                    texts.push((setup, spot.path, path, was, is));
                }
            }
            Key::Switch(root, what) => {
                let (l, file) = (layers(home, root), file_of(what.control));
                let (Some((before, old)), Ok(there)) = (spot.state(), read_file(&l.path(home, file))) else { continue };
                let (after, new) = (l.own(what), controls::old(l.part(&there, file), what));
                if before != after || old.as_ref().is_some_and(|o| !o.same(&new)) {
                    items.entry(setup).or_default().insert(key, ChangeItem { what: what.clone(), before, after, old, new: Some(new), root: Some(root.clone()) });
                }
            }
        }
    }
    if items.is_empty() && texts.is_empty() {
        return Ok(());
    }
    let version = store.version(None, true)?;
    let mut noted = BTreeSet::new();
    for (setup, list) in items {
        let list: Vec<ChangeItem> = list.into_iter().filter(|(k, _)| noted.insert(*k)).map(|(_, i)| i).collect();
        store.record(version, setup, &list)?;
    }
    for (setup, path, real, was, is) in texts {
        store.record_file(version, setup, path, real, &was, &is)?;
    }
    finish(home, store, version, false)
}

/// Compares a version with the files, keeps in the history what is really there, and closes it.
fn finish(home: &Path, store: &mut Store, version: i64, crashed: bool) -> Result<(), String> {
    for c in store.changes(version)? {
        let mut kept = Vec::new();
        for i in &c.items {
            let l = layers(home, &root(home, &c.setup, i));
            let path = l.path(home, file_of(i.what.control));
            let there = read_file(&path);
            if crashed {
                clear_temps(&path);
            } else if let Err(e) = there {
                return Err(e);
            }
            // After a crash a third value means: written, and then changed by someone. That stays known, and so
            // does a change in a file nobody can read now: its old value must not get lost.
            if there.is_err() || l.own(&i.what) == i.after || (crashed && l.own(&i.what) != i.before) {
                kept.push(i.clone());
            }
        }
        store.settle(c.id, &kept)?;
        for f in c.files.iter().filter(|_| crashed) {
            let real = real_of(f);
            clear_temps(Path::new(&real));
            if fs::read_to_string(&real).is_ok_and(|t| store.text(c.id, &f.path).is_ok_and(|(before, _)| t == before)) {
                store.forget_file(c.id, &f.path)?;
            }
        }
    }
    store.close(version)
}

/// Removes our own half-written files beside one file.
fn clear_temps(path: &Path) {
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.into());
    let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else { return };
    let start = format!(".{}.wavethunder-", name.to_string_lossy());
    for e in fs::read_dir(folder).into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(&start)) {
        let _ = fs::remove_file(e.path());
    }
}

/// Saves an edited text as a version of its own. `was` is what the person started from: if the file
/// says something else by now, nothing is written.
pub fn edit(home: &Path, data: &Path, store: &mut Store, setup: &str, path: &Path, was: &str, text: &str) -> Result<Outcome, String> {
    let _w = begin(home, data, store)?;
    let name = path.display().to_string();
    let disk = fs::read_to_string(path).map_err(|e| format!("{name} could not be read: {e}"))?;
    if disk == text {
        return Ok(Outcome::default());
    }
    if disk != was {
        return Err(elsewhere(path));
    }
    if let Some(why) = closed(path) {
        return Err(why);
    }
    note_outside(home, store, &[(setup.into(), Key::Text(real(&name)))])?;
    let version = store.version(None, false)?;
    let mut out = Wrote::default();
    save_text(data, store, version, setup, (&name, &real(&name)), was, text, &mut out)?;
    finish(home, store, version, false)?;
    out.hard.pop().map_or_else(|| Ok(out.outcome()), Err)
}

#[allow(clippy::too_many_arguments)]
fn save_text(data: &Path, store: &mut Store, version: i64, setup: &str, (path, real): (&str, &str), was: &str, text: &str, out: &mut Wrote) -> Result<(), String> {
    let change = store.record_file(version, setup, path, real, was, text)?;
    match write_text(Path::new(real), data, was, text) {
        Ok(()) => out.texts.push(path.into()),
        Err(e) => {
            store.forget_file(change, path)?;
            out.hard.push(e);
        }
    }
    Ok(())
}

fn elsewhere(path: &Path) -> String {
    format!("{} was changed somewhere else since then, so it was left as it is.", path.file_name().unwrap_or_default().to_string_lossy())
}

/// Why a text must not be written: it is protected, or it is one file under several names, and
/// swapping it would tear those apart.
fn closed(path: &Path) -> Option<String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let about = fs::metadata(path).ok()?;
    if about.permissions().readonly() {
        return Some(format!("{name} is protected against changes, so it was left as it is."));
    }
    #[cfg(unix)]
    if std::os::unix::fs::MetadataExt::nlink(&about) > 1 {
        return Some(format!("{name} is one file in several places at once. Edit it in your own editor, so they stay the same."));
    }
    None
}

fn write_text(path: &Path, data: &Path, was: &str, text: &str) -> Result<(), String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let say = |e: std::io::Error| format!("{name} could not be changed: {e}");
    let path = fs::canonicalize(path).map_err(say)?;
    let folder = path.parent().ok_or("The file has no folder.")?;
    if let Some(why) = closed(&path) {
        return Err(why);
    }
    keep_copy(data, &name, &fs::read(&path).map_err(say)?).map_err(|e| format!("No safety copy could be made, so nothing was changed: {e}"))?;
    let temp = folder.join(format!(".{name}.wavethunder-{}", std::process::id()));
    let done = write_private(&temp, text.as_bytes(), &path).map_err(say).and_then(|()| if fs::read(&path).map_err(say)? == was.as_bytes() { fs::rename(&temp, &path).map_err(say) } else { Err(elsewhere(&path)) });
    if done.is_err() {
        let _ = fs::remove_file(&temp);
    }
    done
}

/// A switch, by the folder that really holds it, or a text, by its real path.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Switch(String, Ref),
    Text(String),
}

fn real(path: &str) -> String {
    fs::canonicalize(path).map_or_else(|_| path.into(), |p| p.display().to_string())
}
fn real_of(f: &FileChange) -> String {
    f.real.clone().unwrap_or_else(|| real(&f.path))
}

/// Where the value of a key is written down: in this change, before or after it.
#[derive(Clone, Copy)]
struct Spot<'a> {
    version: i64,
    change: i64,
    item: Option<&'a ChangeItem>,
    /// The path a text was edited under.
    path: &'a str,
    after: bool,
}
impl Spot<'_> {
    fn state(&self) -> Option<(State, Option<Old>)> {
        self.item.map(|i| if self.after { (i.after, i.new.clone()) } else { (i.before, i.old.clone()) })
    }
    fn text(&self, store: &Store) -> Result<String, String> {
        store.text(self.change, self.path).map(|(before, after)| if self.after { after } else { before })
    }
}

type Values<'a> = BTreeMap<Key, Spot<'a>>;

/// The value of everything ever changed here, as it was with these versions in force: what the last
/// of them left, or else what stood there before the very first change.
fn values<'a>(home: &Path, all: &'a [Version], in_force: &BTreeSet<i64>) -> Values<'a> {
    let mut out = BTreeMap::new();
    for v in all {
        for c in &v.changes {
            let switches = c.items.iter().map(|i| (Key::Switch(root(home, &c.setup, i), i.what.clone()), Some(i), ""));
            for (key, item, path) in switches.chain(c.files.iter().map(|f| (Key::Text(real_of(f)), None, f.path.as_str()))) {
                let spot = Spot { version: v.id, change: c.id, item, path, after: true };
                if in_force.contains(&v.id) {
                    out.insert(key, spot);
                } else {
                    out.entry(key).or_insert(Spot { after: false, ..spot });
                }
            }
        }
    }
    out
}

/// Takes every switch and text to its value at one version. The versions themselves stay. It is all
/// or nothing: if one file cannot be written, the others are put back.
fn travel(home: &Path, data: &Path, store: &mut Store, to: i64, line: i64, crashed: bool) -> Result<Outcome, String> {
    let all = store.versions()?;
    if to != 0 && !all.iter().any(|v| v.id == to) {
        store.going(None)?;
        return Err("That version is not in the history.".into());
    }
    let here = store.place()?.here;
    let (now, then) = (values(home, &all, &store.path(here)?), values(home, &all, &store.path(to)?));
    // Noted first, so a crash on the way is finished at the next start.
    store.going(Some((to, line)))?;
    let out = carry(home, data, store, &now, &then, crashed, |_| true)?;
    if out.hard.is_empty() {
        store.move_to(to, line)?;
        return Ok(out.outcome());
    }
    // After a crash nobody knows what was already written, so then all that stands at the target goes back.
    let wrote: BTreeSet<Key> = out.done.iter().filter_map(|i| Some(Key::Switch(i.root.clone()?, i.what.clone()))).chain(out.texts.iter().cloned().map(Key::Text)).collect();
    let back = carry(home, data, store, &then, &now, false, |k| crashed || wrote.contains(k))?;
    store.going(None)?;
    // What could not be written on the way there cannot fail on the way back: it was never changed.
    let stuck = back.hard.iter().any(|e| e == BEATEN || !out.hard.contains(e));
    let end = if stuck { "Some of the rest could not be put back. Try again." } else { "Nothing else was changed either." };
    Err(format!("{} {end}", out.hard.join(" ")))
}

/// Writes whatever differs between two sets of values.
fn carry(home: &Path, data: &Path, store: &Store, now: &Values, then: &Values, crashed: bool, wanted: impl Fn(&Key) -> bool) -> Result<Wrote, String> {
    let mut out = Wrote::default();
    let mut setups: BTreeMap<&str, Vec<Op>> = BTreeMap::new();
    for (key, a) in now.iter().filter(|(k, _)| wanted(k)) {
        let b = &then[key];
        match key {
            Key::Text(path) => {
                let (was, text) = (a.text(store)?, b.text(store)?);
                if crashed {
                    clear_temps(Path::new(path));
                }
                if was != text && !fs::read_to_string(path).is_ok_and(|t| t == text) {
                    put_text(data, path, &was, &text, &mut out);
                }
            }
            Key::Switch(root, what) => {
                let (Some((from, old)), Some((state, raw))) = (a.state(), b.state()) else { continue };
                if from != state || !old.as_ref().zip(raw.as_ref()).is_none_or(|(x, y)| x.same(y)) {
                    if crashed {
                        clear_temps(&layers(home, root).path(home, file_of(what.control)));
                    }
                    setups.entry(root).or_default().push(Op { what: what.clone(), from: Some(from), was: old, to: state, raw });
                }
            }
        }
    }
    for (root, ops) in setups {
        write_ops(home, data, root, &ops, &mut out, |_| Ok(()));
    }
    Ok(out)
}

fn put_text(data: &Path, path: &str, was: &str, text: &str, out: &mut Wrote) {
    let p = Path::new(path);
    if !fs::read_to_string(p).is_ok_and(|t| t == was) {
        out.soft.push(elsewhere(p));
        return;
    }
    if let Some(why) = closed(p) {
        out.soft.push(why);
        return;
    }
    match write_text(p, data, was, text) {
        Ok(()) => out.texts.push(path.into()),
        Err(e) => out.hard.push(e),
    }
}

/// Makes everything as it was right after `version`; 0 is before the first change.
pub fn go_to(home: &Path, data: &Path, store: &mut Store, version: i64) -> Result<Outcome, String> {
    let _w = begin(home, data, store)?;
    let line = store.place()?.line;
    let line = if version == 0 || store.path(line)?.contains(&version) { line } else { version };
    travel(home, data, store, version, line, false)
}

/// One version back.
pub fn undo(home: &Path, data: &Path, store: &mut Store) -> Result<Outcome, String> {
    let _w = begin(home, data, store)?;
    let p = store.place()?;
    if p.here == 0 {
        return Err("There is nothing to undo.".into());
    }
    let to = store.path(p.here)?.range(..p.here).next_back().copied().unwrap_or(0);
    travel(home, data, store, to, p.line, false)
}

/// The version Redo would go to.
pub fn next(store: &Store) -> Result<Option<i64>, String> {
    let p = store.place()?;
    Ok(store.path(p.line)?.range(p.here + 1..).next().copied())
}

/// One version forward again.
pub fn redo(home: &Path, data: &Path, store: &mut Store) -> Result<Outcome, String> {
    let _w = begin(home, data, store)?;
    let to = next(store)?.ok_or("There is nothing to redo.")?;
    let line = store.place()?.line;
    travel(home, data, store, to, line, false)
}

/// Takes back one version and leaves the later ones. That is a change too, so it is a new version.
pub fn undo_only(home: &Path, data: &Path, store: &mut Store, version: i64) -> Result<Outcome, String> {
    let _w = begin(home, data, store)?;
    let mut in_force = store.path(store.place()?.here)?;
    let all = store.versions()?;
    let now = values(home, &all, &in_force);
    if !in_force.remove(&version) {
        return Err("That version is not in force.".into());
    }
    let then = values(home, &all, &in_force);
    let new = store.version(Some(version), false)?;
    let mut out = Wrote::default();
    let mut seen = BTreeSet::new();
    let later = |name: &str| format!("{name} was changed again in a later version, so it was left as it is.");
    for c in all.iter().filter(|v| v.id == version).flat_map(|v| &v.changes) {
        let mut places: BTreeMap<String, Vec<Op>> = BTreeMap::new();
        for i in &c.items {
            let at = root(home, &c.setup, i);
            let key = Key::Switch(at.clone(), i.what.clone());
            if now[&key].version != version {
                out.soft.push(later(&i.what.key));
            } else if let (Some((from, was)), Some((to, raw))) = (now[&key].state(), then[&key].state())
                && seen.insert(key)
            {
                places.entry(at).or_default().push(Op { what: i.what.clone(), from: Some(from), was, to, raw });
            }
        }
        for (at, ops) in places {
            write_ops(home, data, &at, &ops, &mut out, |items| store.record(new, &c.setup, items).map(|_| ()));
        }
        for f in &c.files {
            let real = real_of(f);
            let key = Key::Text(real.clone());
            let (was, text) = (now[&key].text(store)?, then[&key].text(store)?);
            if now[&key].version != version {
                out.soft.push(later(&f.path));
            } else if !fs::read_to_string(&real).is_ok_and(|t| t == was) {
                out.soft.push(elsewhere(Path::new(&real)));
            } else {
                save_text(data, store, new, &c.setup, (&f.path, &real), &was, &text, &mut out)?;
            }
        }
    }
    finish(home, store, new, false)?;
    Ok(out.outcome())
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
    let name = path.display();
    match fs::read(path) {
        Ok(b) => parse(&name.to_string(), &b),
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

/// `record` gets the old and the new content once everything is ready, right before the swap.
fn swap(path: &Path, data: &Path, file: File, edit: impl Fn(&mut Value) -> Result<(), String>, mut record: impl FnMut(&Value, &Value) -> Result<(), String>) -> Result<(), String> {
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
            Some(b) => parse(&path.display().to_string(), b)?,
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
        let ready = write_private(&temp, text.as_bytes(), &path).map_err(say).and_then(|()| record(&before, &v));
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

/// A file of our own: written beside its place and then moved there, so nobody ever reads half of it.
pub(crate) fn keep_new(p: &Path, b: &[u8]) -> std::io::Result<()> {
    let temp = p.with_extension(format!("new-{}", std::process::id()));
    let done = write_private(&temp, b, Path::new("")).and_then(|()| fs::rename(&temp, p));
    if done.is_err() {
        let _ = fs::remove_file(&temp);
    }
    done
}

/// Writes a new file readable by its owner only, or with the rights of the file it replaces.
pub(crate) fn write_private(p: &Path, b: &[u8], like: &Path) -> std::io::Result<()> {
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
