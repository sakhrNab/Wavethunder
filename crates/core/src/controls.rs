//! The switches Claude Code really honours for one project, and how to read and write each.
//!
//! Checked against the official docs on 2026-12-24:
//! - skills: `skillOverrides`; plugins: `enabledPlugins`; subagents and tools: `permissions.deny`. A rule that is only
//!   a tool's name takes its description out of the start, tried with Claude Code 2.1.358
//! - instruction files: `claudeMdExcludes`; memory: `autoMemoryEnabled`; hooks: `disableAllHooks`
//! - servers from `.mcp.json`: `disabledMcpjsonServers`
//! - connectors and all other MCP servers: the project's `disabledMcpServers` in `~/.claude.json`,
//!   the list `/mcp` writes. A project-level `deniedMcpServers` is not enforced, so it is not used.
//! - limits: see `limits`; the usage guard: one hook of our own and the status line, see `guard`
//!   Tried with Claude Code 2.1.358: that part is filed under the repository's main folder, and it
//!   counts in every subfolder and worktree of the repository.

use crate::{guard::{self, Which}, limits, rival};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Control {
    Skill,
    Plugin,
    Server,
    McpJson,
    Instructions,
    Memory,
    Hooks,
    Agent,
    /// A tool of Claude Code by its name, or all tools of a server as `mcp__name`.
    Tool,
    Limit,
    /// Ours: `calls` is the hook before every tool call, `status` the line in the terminal.
    Guard,
    /// One hook that is not ours, by its command. It can be taken out, and Undo puts it back.
    Hook,
    /// A job this person's Mac runs in the background.
    Job,
}

/// `Inherit` means this project has no entry of its own and follows the global setup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Inherit,
    On,
    /// Skills only: listed by name, without the description.
    Name,
    /// Skills only: hidden from Claude, still there when typed as a command.
    Manual,
    Off,
    /// Limits only: a number, or the name of a model. Written as `=3` and `=haiku`.
    Number(u32),
    Model(&'static str),
    /// Limits only: something Claude Code may know and Wavethunder does not offer, such as one exact model.
    Other,
}

impl State {
    pub fn text(self) -> String {
        match self {
            Self::Inherit => "inherit",
            Self::On => "on",
            Self::Name => "name",
            Self::Manual => "manual",
            Self::Off => "off",
            Self::Other => "other",
            Self::Number(n) => return format!("={n}"),
            Self::Model(m) => return format!("={m}"),
        }
        .into()
    }

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "inherit" => Self::Inherit,
            "on" => Self::On,
            "name" => Self::Name,
            "manual" => Self::Manual,
            "off" => Self::Off,
            "other" => Self::Other,
            _ => {
                let v = s.strip_prefix('=')?;
                v.parse().map(Self::Number).ok().or_else(|| limits::MODELS.iter().find(|m| **m == v).map(|m| Self::Model(m)))?
            }
        })
    }
}

impl Serialize for State {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.text())
    }
}

impl<'de> Deserialize<'de> for State {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Self::parse(&s).ok_or_else(|| serde::de::Error::custom("not a state"))
    }
}

macro_rules! words {
    ($t:ty, $($v:path => $s:literal),+ $(,)?) => {
        impl $t {
            pub fn as_str(self) -> &'static str { match self { $($v => $s),+ } }
            pub fn parse(s: &str) -> Option<Self> { match s { $($s => Some($v),)+ _ => None } }
        }
    };
}
pub(crate) use words;
words!(Control, Control::Skill => "skill", Control::Plugin => "plugin", Control::Server => "server", Control::McpJson => "mcpjson",
    Control::Instructions => "instructions", Control::Memory => "memory", Control::Hooks => "hooks", Control::Agent => "agent", Control::Tool => "tool", Control::Limit => "limit",
    Control::Guard => "guard", Control::Hook => "hook", Control::Job => "job");

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Ref {
    pub control: Control,
    pub key: String,
}

impl Ref {
    pub fn new(control: Control, key: impl Into<String>) -> Self {
        Self { control, key: key.into() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum File {
    Settings,
    ClaudeJson,
    /// Not a file: the system itself knows which jobs run.
    Jobs,
}

/// The files that are written. Jobs are not among them.
pub const FILES: [File; 2] = [File::Settings, File::ClaudeJson];

pub fn file_of(c: Control) -> File {
    match c {
        Control::Server => File::ClaudeJson,
        Control::Job => File::Jobs,
        _ => File::Settings,
    }
}

/// Everything that decides one project's setup. For the global setup, `local` is the user file.
pub struct Layers {
    pub global: bool,
    pub cwd: PathBuf,
    pub root: PathBuf,
    /// The folder `~/.claude.json` files this project under.
    pub key: PathBuf,
    pub user: Value,
    pub shared: Value,
    pub local: Value,
    pub entry: Value,
}

pub fn read_json(p: &Path) -> Value {
    fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
}

/// The main folder of the repository `cwd` is in: for a worktree, the main checkout. Outside a
/// repository it is the folder itself.
pub fn main_folder(cwd: &Path) -> PathBuf {
    for dir in cwd.ancestors() {
        let git = dir.join(".git");
        if git.is_dir() {
            return dir.into();
        }
        if git.is_file() {
            let text = fs::read_to_string(&git).unwrap_or_default();
            let target = text.trim().strip_prefix("gitdir:").map(str::trim).unwrap_or_default();
            // Git can write this path relative to the worktree.
            let full = if Path::new(target).is_absolute() { target.into() } else { fs::canonicalize(dir.join(target)).unwrap_or_default() };
            return match full.to_string_lossy().replace('\\', "/").split_once("/.git/worktrees/") {
                Some((main, _)) if Path::new(main).is_dir() => main.into(),
                _ => dir.into(),
            };
        }
    }
    cwd.into()
}

/// The folder whose `.claude/settings.local.json` a session in `cwd` uses: the repository's main
/// folder, except that a repository in the home folder does not count.
pub fn settings_root(cwd: &Path, home: &Path) -> PathBuf {
    let root = main_folder(cwd);
    if root == home { cwd.into() } else { root }
}

impl Layers {
    pub fn project(home: &Path, cwd: &Path, claude: &Value) -> Self {
        let root = settings_root(cwd, home);
        let key = main_folder(cwd);
        Self {
            global: false,
            user: read_json(&home.join(".claude/settings.json")),
            // In the home folder the "project" file is the user file, already read above.
            shared: if cwd == home { Value::Null } else { read_json(&cwd.join(".claude/settings.json")) },
            local: read_json(&root.join(".claude/settings.local.json")),
            entry: claude["projects"][&*key.to_string_lossy()].clone(),
            cwd: cwd.into(),
            root,
            key,
        }
    }

    pub fn global(home: &Path) -> Self {
        let user = read_json(&home.join(".claude/settings.json"));
        Self { global: true, cwd: home.into(), root: home.into(), key: home.into(), local: user.clone(), user, shared: Value::Null, entry: Value::Null }
    }

    pub fn settings_file(&self) -> PathBuf {
        self.root.join(if self.global { ".claude/settings.json" } else { ".claude/settings.local.json" })
    }

    pub fn path(&self, home: &Path, f: File) -> PathBuf {
        match f {
            File::Settings => self.settings_file(),
            File::ClaudeJson => home.join(".claude.json"),
            // Never there, so whoever looks finds nothing to read or to clear up.
            File::Jobs => home.join(".claude/no-such-file"),
        }
    }

    /// The part of a file that belongs to this setup: all of a settings file, one project of the other.
    pub fn part<'a>(&self, v: &'a Value, f: File) -> &'a Value {
        if f == File::ClaudeJson { &v["projects"][&*self.key.to_string_lossy()] } else { v }
    }

    pub fn part_mut<'a>(&self, v: &'a mut Value, f: File) -> Result<&'a mut Value, String> {
        if f != File::ClaudeJson {
            return Ok(v);
        }
        v.get_mut("projects")
            .and_then(|p| p.get_mut(&*self.key.to_string_lossy()))
            .filter(|p| p.is_object())
            .ok_or_else(|| "Claude Code has no record of this project. Open it once with Claude Code, then try again.".into())
    }

    /// What this setup itself says.
    pub fn own(&self, r: &Ref) -> State {
        if r.control == Control::Job {
            // Jobs belong to the person, not to a project. For the global setup this folder is the home folder.
            return if self.global { rival::job(&self.root, &r.key) } else { State::Inherit };
        }
        read(if file_of(r.control) == File::ClaudeJson { &self.entry } else { &self.local }, r)
    }

    /// Every switch this setup sets itself: what a reset would clear.
    pub fn set(&self) -> Vec<(Ref, State)> {
        let keys = |v: &Value| v.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
        let texts = |v: &Value| v.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect::<Vec<_>>();
        let l = &self.local;
        let mut all: Vec<Ref> = keys(&l["skillOverrides"]).into_iter().map(|k| Ref::new(Control::Skill, k)).collect();
        all.extend([Ref::new(Control::Memory, "auto"), Ref::new(Control::Hooks, "all")]);
        all.extend(limits::LIMITS.iter().map(|x| Ref::new(Control::Limit, x.key)));
        // In the global setup a plugin that is not set is off, so clearing those would not be a default.
        if !self.global {
            all.extend(keys(&l["enabledPlugins"]).into_iter().map(|k| Ref::new(Control::Plugin, k)));
            all.extend(texts(&l["disabledMcpjsonServers"]).into_iter().map(|k| Ref::new(Control::McpJson, k)));
            all.extend(texts(&l["claudeMdExcludes"]).into_iter().map(|k| Ref::new(Control::Instructions, k)));
            all.extend(texts(&l["permissions"]["deny"]).iter().filter_map(|r| match r.strip_prefix("Agent(") {
                Some(a) => a.strip_suffix(')').map(|k| Ref::new(Control::Agent, k)),
                None => (!r.contains(['(', '*'])).then(|| Ref::new(Control::Tool, r)),
            }));
            all.extend(texts(&self.entry["disabledMcpServers"]).into_iter().map(|k| Ref::new(Control::Server, k)));
        }
        all.into_iter().map(|r| (self.own(&r), r)).filter(|(s, _)| *s != State::Inherit).map(|(s, r)| (r, s)).collect()
    }

    /// What applies when this setup says nothing.
    pub fn inherited(&self, r: &Ref) -> State {
        if r.control == Control::Server {
            let denied = self.user["deniedMcpServers"].as_array().is_some_and(|a| a.iter().any(|x| x["serverName"] == r.key.as_str()));
            return if denied { State::Off } else { State::On };
        }
        let layers: &[&Value] = if self.global { &[] } else { &[&self.shared, &self.user] };
        layers.iter().map(|l| read(l, r)).find(|s| *s != State::Inherit).unwrap_or(match r.control {
            Control::Plugin | Control::Guard | Control::Hook | Control::Job => State::Off,
            // Nothing says so, thus Claude Code decides.
            Control::Limit => State::Inherit,
            _ => State::On,
        })
    }

    /// Whether the settings file shared with the project's team decides, before the global one.
    pub fn shared_decides(&self, r: &Ref) -> bool {
        !self.global && read(&self.shared, r) != State::Inherit
    }

    pub fn effective(&self, r: &Ref, own: State) -> State {
        let above = self.inherited(r);
        match own {
            State::Inherit => above,
            // These lists only ever add up, so a project cannot undo what a layer above blocks.
            _ if additive(r.control) && above == State::Off => State::Off,
            s => s,
        }
    }

    /// Whether a person may set this here.
    pub fn allows(&self, r: &Ref, s: State) -> bool {
        if r.control == Control::Limit { s == State::Inherit || limits::allows(&r.key, s) } else { self.choices(r).contains(&s) }
    }

    /// The same for one session. What the files block it cannot bring back, for those lists only add up.
    pub fn allows_in_session(&self, r: &Ref, s: State) -> bool {
        match r.control {
            Control::Limit => limits::allows(&r.key, s),
            Control::Skill => matches!(s, State::On | State::Name | State::Manual | State::Off),
            Control::Guard | Control::Hook | Control::Job => false,
            c if additive(c) => s == State::Off && self.effective(r, self.own(r)) != State::Off,
            _ => matches!(s, State::On | State::Off),
        }
    }

    /// The states a person may choose here. Empty when Claude Code offers no switch at this level.
    pub fn choices(&self, r: &Ref) -> Vec<State> {
        if self.global {
            // A global default is offered only where a project can still decide otherwise.
            return match r.control {
                Control::Skill => vec![State::On, State::Name, State::Manual, State::Off],
                Control::Plugin | Control::Memory | Control::Hooks | Control::Job => vec![State::On, State::Off],
                Control::Guard => vec![State::On],
                // How it stood there is only known to the version that took it out.
                Control::Hook => vec![State::Off],
                // A limit has no fixed states: see `allows`.
                _ => vec![],
            };
        }
        if additive(r.control) {
            return if self.inherited(r) == State::Off { vec![] } else { vec![State::Inherit, State::Off] };
        }
        match r.control {
            Control::Skill => vec![State::Inherit, State::On, State::Name, State::Manual, State::Off],
            Control::Limit | Control::Guard | Control::Hook | Control::Job => vec![],
            _ => vec![State::Inherit, State::On, State::Off],
        }
    }
}

fn additive(c: Control) -> bool {
    matches!(c, Control::Server | Control::McpJson | Control::Instructions | Control::Agent | Control::Tool)
}

fn listed(list: &Value, key: &str) -> State {
    if list.as_array().is_some_and(|a| a.iter().any(|x| x == key)) { State::Off } else { State::Inherit }
}

/// How a rule names a subagent or a tool.
fn rule(r: &Ref) -> String {
    if r.control == Control::Agent { format!("Agent({})", r.key) } else { r.key.clone() }
}

pub fn read(v: &Value, r: &Ref) -> State {
    let flag = |b: Option<bool>| b.map_or(State::Inherit, |on| if on { State::On } else { State::Off });
    match r.control {
        Control::Skill => match v["skillOverrides"][&r.key].as_str() {
            Some("on") => State::On,
            Some("name-only") => State::Name,
            Some("user-invocable-only") => State::Manual,
            Some("off") => State::Off,
            _ => State::Inherit,
        },
        Control::Plugin => match &v["enabledPlugins"][&r.key] {
            // A list pins the versions of a plugin that is on.
            Value::Array(_) => State::On,
            x => flag(x.as_bool()),
        },
        Control::Memory => flag(v["autoMemoryEnabled"].as_bool()),
        Control::Hooks => flag(v["disableAllHooks"].as_bool().map(|off| !off)),
        Control::McpJson => listed(&v["disabledMcpjsonServers"], &r.key),
        Control::Instructions => listed(&v["claudeMdExcludes"], &r.key),
        Control::Agent | Control::Tool => listed(&v["permissions"]["deny"], &rule(r)),
        Control::Server => listed(&v["disabledMcpServers"], &r.key),
        Control::Limit => limits::read(v, &r.key),
        Control::Guard if r.key == STATUS => if guard::status_is_ours(v) { State::On } else { State::Inherit },
        Control::Guard => if guard::find(v, Which::Ours).is_empty() { State::Inherit } else { State::On },
        Control::Hook => if guard::find(v, Which::Named(&r.key)).is_empty() { State::Off } else { State::On },
        Control::Job => State::Inherit,
    }
}

/// The key of our status line. The other one is the hook.
pub const STATUS: &str = "status";
const STATUS_LINE: &str = "statusLine";

fn object<'a>(v: &'a mut Value, what: &str) -> Result<&'a mut Map<String, Value>, String> {
    if v.is_null() {
        *v = json!({});
    }
    v.as_object_mut().ok_or_else(|| format!("{what} is not in the form Claude Code uses, so it was left alone."))
}

/// Sets `parent[key]`, or removes it for `None`, and drops the parent when that leaves it empty.
fn put(v: &mut Value, parent: &str, key: &str, new: Option<Value>) -> Result<(), String> {
    let top = object(v, "The settings file")?;
    if new.is_none() && !top.contains_key(parent) {
        return Ok(());
    }
    let map = object(top.entry(parent).or_insert(Value::Null), parent)?;
    match new {
        Some(x) => {
            map.insert(key.into(), x);
        }
        None => {
            map.shift_remove(key);
        }
    }
    if map.is_empty() {
        top.shift_remove(parent);
    }
    Ok(())
}

fn list(holder: &mut Map<String, Value>, key: &str, entry: &str, present: bool) -> Result<(), String> {
    if !present && !holder.contains_key(key) {
        return Ok(());
    }
    let slot = holder.entry(key).or_insert_with(|| json!([]));
    let items = slot.as_array_mut().ok_or_else(|| format!("{key} is not a list, so it was left alone."))?;
    items.retain(|x| x != entry);
    if present {
        items.push(entry.into());
    }
    if items.is_empty() {
        holder.shift_remove(key);
    }
    Ok(())
}

/// Changes one switch in its part of a file and touches nothing else in it.
pub fn write(v: &mut Value, r: &Ref, s: State) -> Result<(), String> {
    let on = match s {
        State::Inherit => None,
        State::Off => Some(false),
        _ => Some(true),
    };
    let off = s == State::Off;
    match r.control {
        Control::Skill => {
            let word = match s {
                State::Inherit => None,
                State::On => Some("on"),
                State::Name => Some("name-only"),
                State::Manual => Some("user-invocable-only"),
                State::Off => Some("off"),
                _ => return Err("A skill has no such state.".into()),
            };
            put(v, "skillOverrides", &r.key, word.map(Value::from))
        }
        Control::Plugin => put(v, "enabledPlugins", &r.key, on.map(Value::from)),
        Control::Memory | Control::Hooks => {
            let (key, val) = if r.control == Control::Memory { ("autoMemoryEnabled", on) } else { ("disableAllHooks", on.map(|b| !b)) };
            let top = object(v, "The settings file")?;
            match val {
                Some(b) => {
                    top.insert(key.into(), b.into());
                }
                None => {
                    top.shift_remove(key);
                }
            }
            Ok(())
        }
        Control::McpJson => list(object(v, "The settings file")?, "disabledMcpjsonServers", &r.key, off),
        Control::Instructions => list(object(v, "The settings file")?, "claudeMdExcludes", &r.key, off),
        Control::Agent | Control::Tool => {
            let top = object(v, "The settings file")?;
            if !off && !top.contains_key("permissions") {
                return Ok(());
            }
            let p = object(top.entry("permissions").or_insert(Value::Null), "permissions")?;
            list(p, "deny", &rule(r), off)?;
            if p.is_empty() {
                top.shift_remove("permissions");
            }
            Ok(())
        }
        Control::Server => list(object(v, "The project")?, "disabledMcpServers", &r.key, off),
        Control::Limit => {
            let l = limits::find(&r.key).ok_or("That limit is not known.")?;
            let new = limits::value(l, s);
            if l.env {
                return put(v, "env", &r.key, new);
            }
            let top = object(v, "The settings file")?;
            match new {
                Some(x) => top.insert(r.key.clone(), x),
                None => top.shift_remove(&r.key),
            };
            Ok(())
        }
        Control::Guard if r.key == STATUS => {
            if on == Some(true) {
                object(v, "The settings file")?.insert(STATUS_LINE.into(), guard::status_entry());
            } else if guard::status_is_ours(v) {
                object(v, "The settings file")?.shift_remove(STATUS_LINE);
            }
            Ok(())
        }
        Control::Guard if on == Some(true) => guard::put_in(object_of(v)?),
        Control::Guard => {
            guard::take_out(v, Which::Ours);
            Ok(())
        }
        Control::Hook if on == Some(true) => Err("How that hook stood in the settings is not known. Undo brings it back.".into()),
        Control::Hook => {
            guard::take_out(v, Which::Named(&r.key));
            Ok(())
        }
        Control::Job => Err("A job is not in the settings.".into()),
    }
}

fn object_of(v: &mut Value) -> Result<&mut Value, String> {
    object(v, "The settings file")?;
    Ok(v)
}

/// Exactly what stood in the file for one switch, so undo can put that back and not a lookalike.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Old {
    value: Option<Value>,
    /// Its place among its neighbours.
    at: usize,
    /// Whether the list or group around it was there.
    holder: bool,
}

impl Old {
    /// The hooks that would be put back.
    pub fn hooks(&self) -> impl Iterator<Item = &Value> {
        self.value.iter().filter_map(Value::as_array).flatten().map(|p| &p["hook"])
    }
    /// For a hook its place does not count: someone may have added another one before it.
    pub fn same(&self, other: &Old) -> bool {
        let bare = |o: &Old| o.value.as_ref().map(|v| v.as_array().filter(|a| a.iter().all(|x| x["frame"].is_object())).map_or_else(|| v.clone(), |a| a.iter().map(|x| json!([x["event"], x["frame"], x["hook"]])).collect()));
        bare(self) == bare(other)
    }
    pub fn at(&self) -> usize {
        self.at
    }
}

fn place(r: &Ref) -> (&'static [&'static str], String) {
    match r.control {
        Control::Skill => (&["skillOverrides"], r.key.clone()),
        Control::Plugin => (&["enabledPlugins"], r.key.clone()),
        Control::Memory => (&[], "autoMemoryEnabled".into()),
        Control::Hooks => (&[], "disableAllHooks".into()),
        Control::McpJson => (&["disabledMcpjsonServers"], r.key.clone()),
        Control::Instructions => (&["claudeMdExcludes"], r.key.clone()),
        Control::Agent | Control::Tool => (&["permissions", "deny"], rule(r)),
        Control::Server => (&["disabledMcpServers"], r.key.clone()),
        Control::Limit => (if limits::find(&r.key).is_some_and(|l| l.env) { &["env"] } else { &[] }, r.key.clone()),
        Control::Guard | Control::Hook | Control::Job => (&[], STATUS_LINE.into()),
    }
}

/// A hook may stand in several places, so all of them are kept.
fn which(r: &Ref) -> Option<Which<'_>> {
    match r.control {
        Control::Guard if r.key != STATUS => Some(Which::Ours),
        Control::Hook => Some(Which::Named(&r.key)),
        _ => None,
    }
}

pub fn old(v: &Value, r: &Ref) -> Old {
    if r.control == Control::Job {
        return Old { value: None, at: 0, holder: false };
    }
    if let Some(w) = which(r) {
        let places = guard::find(v, w);
        return Old { at: 0, holder: false, value: (!places.is_empty()).then_some(Value::Array(places)) };
    }
    let (path, key) = place(r);
    let holder = path.iter().fold(v, |h, p| &h[*p]);
    let found = match holder {
        Value::Object(m) => m.iter().position(|(k, _)| *k == key).map(|i| (i, m[&key].clone())),
        Value::Array(a) => a.iter().position(|x| *x == key).map(|i| (i, a[i].clone())),
        _ => None,
    };
    let (at, value) = found.map_or((0, None), |(i, x)| (i, Some(x)));
    Old { value, at, holder: !holder.is_null() }
}

pub fn restore(v: &mut Value, r: &Ref, old: &Old) -> Result<(), String> {
    write(v, r, State::Inherit)?;
    if which(r).is_some() {
        return guard::put_back(object_of(v)?, old.value.as_ref().and_then(Value::as_array).map_or(&[], |a| a));
    }
    if old.value.is_none() && !old.holder {
        return Ok(());
    }
    let (path, key) = place(r);
    let mut h = v;
    for (i, p) in path.iter().enumerate() {
        let is_list = i + 1 == path.len() && additive(r.control);
        h = object(h, p)?.entry(*p).or_insert_with(|| if is_list { json!([]) } else { json!({}) });
    }
    match (h, &old.value) {
        (_, None) => {}
        (Value::Object(m), Some(x)) => {
            m.shift_insert(old.at.min(m.len()), key, x.clone());
        }
        (Value::Array(a), Some(x)) => a.insert(old.at.min(a.len()), x.clone()),
        _ => return Err(format!("{key} is not in the form Claude Code uses, so it was left alone.")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_switch_reads_back_what_it_wrote_and_leaves_the_rest_alone() {
        let before = json!({"env":{"SECRET":"x"},"permissions":{"allow":["Bash(ls)"],"deny":["Read(.env)"]},"skillOverrides":{"other":"off"}});
        for (c, states) in [
            (Control::Skill, vec![State::On, State::Name, State::Manual, State::Off]),
            (Control::Plugin, vec![State::On, State::Off]),
            (Control::Memory, vec![State::On, State::Off]),
            (Control::Hooks, vec![State::On, State::Off]),
            (Control::McpJson, vec![State::Off]),
            (Control::Instructions, vec![State::Off]),
            (Control::Agent, vec![State::Off]),
        ] {
            let r = Ref::new(c, "thing");
            for s in states {
                let mut v = before.clone();
                write(&mut v, &r, s).unwrap();
                assert_eq!(read(&v, &r), s, "{c:?}");
                assert_eq!(v["env"], before["env"]);
                assert_eq!(v["permissions"]["deny"][0], "Read(.env)");
                write(&mut v, &r, State::Inherit).unwrap();
                assert_eq!(v, before, "{c:?} {s:?} must leave no trace");
            }
        }
    }

    #[test]
    fn clearing_a_switch_that_was_never_set_adds_nothing() {
        let mut v = json!({"a":1});
        for c in [Control::Skill, Control::Plugin, Control::Memory, Control::Hooks, Control::McpJson, Control::Instructions, Control::Agent] {
            write(&mut v, &Ref::new(c, "x"), State::Inherit).unwrap();
        }
        assert_eq!(v, json!({"a":1}));
    }

    #[test]
    fn our_guard_takes_the_place_of_another_and_undo_brings_all_of_it_back() {
        let before = json!({"statusLine": {"type": "command", "command": "theirs", "padding": 0}, "hooks": {"PreToolUse": [{"matcher": "*", "hooks": [{"type": "command", "command": "python3 old.py"}]}, {"matcher": "Bash", "hooks": [{"type": "command", "command": "x"}]}]}, "model": "opus"});
        let picks = [(Ref::new(Control::Guard, "calls"), State::On), (Ref::new(Control::Guard, STATUS), State::On), (Ref::new(Control::Hook, "python3 old.py"), State::Off)];
        let mut v = before.clone();
        let was: Vec<Old> = picks.iter().map(|(r, _)| old(&v, r)).collect();
        for (r, s) in &picks {
            write(&mut v, r, *s).unwrap();
            assert_eq!(read(&v, r), *s);
        }
        assert_eq!(v["hooks"]["PreToolUse"].as_array().unwrap().len(), 2);
        let now: Vec<Old> = picks.iter().map(|(r, _)| old(&v, r)).collect();
        // Someone adds a hook in front of ours. It is still ours.
        let mut later = v.clone();
        later["hooks"]["PreToolUse"].as_array_mut().unwrap().insert(0, json!({"hooks": [{"type": "command", "command": "y"}]}));
        assert!(old(&later, &picks[0].0).same(&now[0]));
        for ((r, _), w) in picks.iter().zip(&was) {
            restore(&mut v, r, w).unwrap();
        }
        assert_eq!(v, before);
        assert_eq!(v["hooks"].to_string(), before["hooks"].to_string());
    }

    #[test]
    fn an_unexpected_shape_is_refused() {
        assert!(write(&mut json!({"skillOverrides":[1]}), &Ref::new(Control::Skill, "x"), State::Off).is_err());
        assert!(write(&mut json!([]), &Ref::new(Control::Memory, "x"), State::Off).is_err());
    }

    #[test]
    fn undo_puts_back_the_very_same_value_in_the_same_place() {
        let before = json!({"enabledPlugins":{"a@m":true,"p@m":["1.0"],"z@m":false},"claudeMdExcludes":["m","x","z"],"permissions":{"deny":["Agent(q)","Read(.env)"]},"skillOverrides":{}});
        for (r, s) in [
            (Ref::new(Control::Plugin, "p@m"), State::Off),
            (Ref::new(Control::Instructions, "m"), State::Inherit),
            (Ref::new(Control::Instructions, "new"), State::Off),
            (Ref::new(Control::Agent, "q"), State::Inherit),
            (Ref::new(Control::Skill, "s"), State::Off),
            (Ref::new(Control::Memory, "auto"), State::Off),
        ] {
            let mut v = before.clone();
            let was = old(&v, &r);
            write(&mut v, &r, s).unwrap();
            assert_ne!(v, before);
            restore(&mut v, &r, &was).unwrap();
            assert_eq!(v.to_string(), before.to_string(), "{r:?}");
        }
    }

    #[test]
    fn a_project_can_undo_a_global_skill_switch_but_not_a_global_block() {
        let l = Layers {
            global: false, cwd: "/p".into(), root: "/p".into(), key: "/p".into(), shared: Value::Null, local: Value::Null, entry: Value::Null,
            user: json!({"skillOverrides":{"s":"off"},"permissions":{"deny":["Agent(a)"]}}),
        };
        let (skill, agent) = (Ref::new(Control::Skill, "s"), Ref::new(Control::Agent, "a"));
        assert_eq!(l.effective(&skill, State::Inherit), State::Off);
        assert_eq!(l.effective(&skill, State::On), State::On);
        assert!(l.choices(&agent).is_empty());
    }
}
