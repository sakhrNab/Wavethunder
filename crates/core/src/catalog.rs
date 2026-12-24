//! Everything one setup can load, kind by kind, with the switch Claude Code offers for each.
//!
//! Reads names, sizes and descriptions' lengths. The text of instructions, memory and hooks never
//! leaves this file.

use crate::{
    controls::{Control, Layers, Ref, State, read_json, settings_root},
    scan::{Project, read_start, secs},
    startup::{Item, Kind, Scope, When, hook_when, server_key},
    store::{Session, Store},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

const SESSIONS_SHOWN: usize = 40;

/// A switch as the screen needs it: what is set here, what applies otherwise, what may be chosen.
#[derive(Debug, Clone, Serialize)]
pub struct Switch {
    #[serde(flatten)]
    pub what: Ref,
    pub own: State,
    pub inherited: State,
    /// True when the project's shared settings file decides, so a global change would not reach it.
    pub shared: bool,
    pub choices: Vec<State>,
}

pub fn switch(l: &Layers, what: Ref) -> Switch {
    let shared = l.shared_decides(&what);
    Switch { own: l.own(&what), inherited: l.inherited(&what), shared, choices: l.choices(&what), what }
}

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub kind: Kind,
    pub scope: Scope,
    pub builtin: bool,
    /// Hooks can add text again on each message or tool; everything else loads once.
    pub when: When,
    pub name: String,
    pub note: String,
    /// Startup tokens, measured from the last session when it was there, otherwise from the file.
    pub tokens: usize,
    pub used: Option<usize>,
    /// When Claude Code last counted a use, in seconds.
    pub last_used: Option<u64>,
    pub switch: Option<Switch>,
    /// Why there is no switch.
    pub why: Option<&'static str>,
}

#[derive(Debug, Serialize)]
pub struct Setup {
    pub id: String,
    pub path: String,
    pub settings_file: String,
    pub entries: Vec<Entry>,
    pub hooks: Switch,
    pub memory: Switch,
    pub sessions: Vec<Session>,
}

pub const NO_NAME: &str = "The Claude app adds this one. Switch it off in the app.";
pub const PLUGIN_PART: &str = "Comes with a plugin. Switch the plugin off instead.";
pub const HOOKS_TOGETHER: &str = "Claude Code can only switch all hooks at once.";
pub const MEMORY_TOGETHER: &str = "Claude Code can only switch a project's whole memory.";
pub const BUILT_IN: &str = "Part of Claude Code. It cannot be switched off.";

/// Finds the setting that controls something seen in a session.
pub fn control_of(i: &Item, home: &Path, config: &Value, mcp_json: &[String], own: &[String], plugins: &[String]) -> Result<Ref, &'static str> {
    match i.kind {
        Kind::Skill | Kind::Agent if i.key.contains(':') => {
            let name = i.key.split(':').next().unwrap_or_default();
            plugins.iter().find(|p| p.split('@').next() == Some(name)).map(|p| Ref::new(Control::Plugin, p)).ok_or(PLUGIN_PART)
        }
        Kind::Skill => Ok(Ref::new(Control::Skill, &i.key)),
        Kind::Agent => Ok(Ref::new(Control::Agent, &i.key)),
        Kind::Instructions => Ok(Ref::new(Control::Instructions, long(&i.key, home))),
        Kind::Memory => Ok(Ref::new(Control::Memory, "auto")),
        Kind::Hook => Ok(Ref::new(Control::Hooks, "all")),
        Kind::Connector => {
            let k = server_key(&i.key);
            connectors(config).into_iter().find(|n| server_key(n) == k).map(|n| Ref::new(Control::Server, n)).ok_or(NO_NAME)
        }
        Kind::Mcp => {
            let k = server_key(&i.key);
            let hit = |names: &[String]| names.iter().find(|n| server_key(n) == k).cloned();
            if let Some(n) = hit(mcp_json) {
                Ok(Ref::new(Control::McpJson, n))
            } else if let Some(n) = hit(own).or_else(|| hit(&keys(&config["mcpServers"]))) {
                Ok(Ref::new(Control::Server, n))
            } else if i.key.starts_with("plugin:") {
                Ok(Ref::new(Control::Server, &i.key))
            } else if i.key.starts_with("plugin_") {
                Err(PLUGIN_PART)
            } else {
                Err(NO_NAME)
            }
        }
        Kind::System | Kind::Plugin => Err(BUILT_IN),
    }
}

fn keys(v: &Value) -> Vec<String> {
    v.as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default()
}

/// Every plugin named in the settings that apply here.
pub fn plugins(l: &Layers) -> Vec<String> {
    [&l.local, &l.shared, &l.user].iter().flat_map(|v| keys(&v["enabledPlugins"])).collect()
}

fn connectors(config: &Value) -> Vec<String> {
    config["claudeAiMcpEverConnected"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|n| n.starts_with("claude.ai ")).map(str::to_string).collect()
}

pub fn mcp_json(cwd: &Path) -> Vec<String> {
    keys(&read_json(&cwd.join(".mcp.json"))["mcpServers"])
}

pub fn own_servers(config: &Value, cwd: &Path) -> Vec<String> {
    keys(&config["projects"][&*cwd.to_string_lossy()]["mcpServers"])
}

pub fn short(p: &Path, home: &Path) -> String {
    p.strip_prefix(home).map_or_else(|_| p.display().to_string(), |r| if r.as_os_str().is_empty() { "~".into() } else { format!("~/{}", r.display()) })
}

fn long(s: &str, home: &Path) -> String {
    s.strip_prefix("~/").map_or_else(|| s.to_string(), |r| home.join(r).display().to_string())
}

fn dir(p: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).collect();
    v.sort();
    v
}

/// Markdown files under a folder. Depth is limited so a link that points back cannot loop.
fn markdown(p: &Path, depth: usize) -> Vec<PathBuf> {
    dir(p)
        .into_iter()
        .flat_map(|f| match f.is_dir() {
            true if depth > 0 => markdown(&f, depth - 1),
            false if f.extension().is_some_and(|e| e == "md") => vec![f],
            _ => vec![],
        })
        .collect()
}

fn stem(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// `name` and the length of `description` from a file's header.
fn header(p: &Path) -> (Option<String>, usize) {
    let text = fs::read_to_string(p).unwrap_or_default();
    let Some(head) = text.strip_prefix("---").and_then(|t| t.split("\n---").next()) else { return (None, 0) };
    let (mut name, mut chars, mut inside) = (None, 0, false);
    for line in head.lines() {
        if line.starts_with([' ', '\t']) {
            chars += if inside { line.trim().chars().count() + 1 } else { 0 };
            continue;
        }
        inside = false;
        if let Some(v) = line.strip_prefix("name:") {
            name = Some(v.trim().trim_matches(['"', '\'']).to_string()).filter(|n| !n.is_empty());
        } else if let Some(v) = line.strip_prefix("description:") {
            inside = true;
            chars = v.trim().trim_start_matches(['>', '|', '-']).chars().count();
        }
    }
    (name, chars)
}

fn size(p: &Path) -> usize {
    fs::read_to_string(p).map_or(0, |t| t.chars().count().div_ceil(4))
}

/// When a hook runs, in plain words.
fn moment(event: &str) -> String {
    match event {
        "SessionStart" => "At the start",
        "SessionEnd" => "At the end",
        "UserPromptSubmit" => "On every message you send",
        "PreToolUse" => "Before a tool runs",
        "PostToolUse" => "After a tool ran",
        "PermissionRequest" => "When Claude asks for permission",
        "Stop" => "When Claude finishes",
        "SubagentStop" => "When a subagent finishes",
        "PreCompact" => "Before the session is compacted",
        "Notification" => "On a notification",
        other => return other.to_string(),
    }
    .into()
}

struct List<'a> {
    l: &'a Layers,
    /// What sessions showed: startup tokens and uses.
    seen: BTreeMap<Ref, (usize, usize)>,
    out: Vec<Entry>,
    have: BTreeSet<Ref>,
    /// Hook text seen in sessions, by event and script; taken out once listed.
    hook_sizes: BTreeMap<String, usize>,
}

impl List<'_> {
    fn add(&mut self, kind: Kind, scope: Scope, what: Ref, name: String, note: String, guess: usize) {
        // The project's own copy comes first and wins, as in Claude Code.
        if !self.have.insert(what.clone()) {
            return;
        }
        let seen = self.seen.get(&what);
        let used = matches!(kind, Kind::Skill | Kind::Agent | Kind::Connector | Kind::Mcp).then(|| seen.map_or(0, |s| s.1));
        let switch = switch(self.l, what);
        let why = switch.choices.is_empty().then_some(if self.l.global { "Decided per project. Open a project to switch it." } else { "Blocked for every project in your global settings." });
        self.out.push(Entry {
            kind, scope, builtin: false, when: When::Startup, name, note, tokens: seen.map_or(guess, |s| s.0), used, last_used: None,
            switch: Some(switch).filter(|s| !s.choices.is_empty()), why,
        });
    }

    fn fixed(&mut self, kind: Kind, scope: Scope, name: String, note: String, tokens: usize, why: &'static str) {
        self.out.push(Entry { kind, scope, builtin: false, when: When::Startup, name, note, tokens, used: None, last_used: None, switch: None, why: Some(why) });
    }

    fn skills(&mut self, base: &Path, scope: Scope) {
        for d in dir(&base.join("skills")) {
            let file = d.join("SKILL.md");
            if file.is_file() {
                let name = d.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let guess = (header(&file).1 + name.len() + 4).div_ceil(4);
                self.add(Kind::Skill, scope, Ref::new(Control::Skill, &name), name, String::new(), guess);
            }
        }
        for f in markdown(&base.join("commands"), 0) {
            let name = stem(&f);
            let guess = (header(&f).1 + name.len() + 4).div_ceil(4);
            self.add(Kind::Skill, scope, Ref::new(Control::Skill, &name), name, "Command".into(), guess);
        }
        for f in markdown(&base.join("agents"), 3) {
            let (name, chars) = header(&f);
            let name = name.unwrap_or_else(|| stem(&f));
            let guess = (chars + name.len() + 4).div_ceil(4);
            self.add(Kind::Agent, scope, Ref::new(Control::Agent, &name), name, String::new(), guess);
        }
    }

    fn instructions(&mut self, files: Vec<PathBuf>, scope: Scope, home: &Path, parent: bool) {
        for f in files.into_iter().filter(|f| f.is_file()) {
            let key = f.display().to_string();
            let on_demand = fs::read_to_string(&f).is_ok_and(|t| t.starts_with("---") && t.split("\n---").next().is_some_and(|h| h.contains("\npaths:")));
            let name = f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let note = format!(
                "{}{}{}",
                short(&f, home),
                if parent { ", a parent folder that other projects may share" } else { "" },
                if on_demand { ", loads only with matching files" } else { "" }
            );
            let guess = if on_demand { 0 } else { size(&f) };
            if key.contains(['*', '?', '[', ']', '{', '}', '!']) {
                self.fixed(Kind::Instructions, scope, name, note, guess, "Its folder name has a sign that Claude Code reads as a pattern.");
            } else {
                self.add(Kind::Instructions, scope, Ref::new(Control::Instructions, key), name, note, guess);
            }
        }
    }

    fn hooks(&mut self, settings: &Value, scope: Scope, from: &str) {
        for (event, groups) in settings["hooks"].as_object().into_iter().flatten() {
            for g in groups.as_array().into_iter().flatten() {
                for h in g["hooks"].as_array().into_iter().flatten() {
                    let name = h["command"].as_str().and_then(crate::startup::script_name).unwrap_or_else(|| format!("{} hook", h["type"].as_str().unwrap_or("Inline")));
                    let only = g["matcher"].as_str().filter(|m| !m.is_empty() && *m != "*").map(|m| format!(" ({})", m.replace('|', ", "))).unwrap_or_default();
                    let tokens = self.hook_sizes.remove(&format!("{event}:{name}")).unwrap_or(0);
                    self.fixed(Kind::Hook, scope, name, format!("{}{only}, from {from}", moment(event)), tokens, HOOKS_TOGETHER);
                    if let Some(e) = self.out.last_mut() {
                        e.when = hook_when(event);
                    }
                }
            }
        }
    }

    fn plugins(&mut self, home: &Path, projects: &[&Project]) {
        let installed = read_json(&home.join(".claude/plugins/installed_plugins.json"));
        let records = |key: &str| installed["plugins"][key].as_array().cloned().unwrap_or_default();
        let here = |r: &Value| r["projectPath"].as_str().is_some_and(|p| Path::new(p) == self.l.cwd || Path::new(p) == self.l.root);
        let mut all: BTreeMap<String, Scope> = BTreeMap::new();
        for key in keys(&installed["plugins"]) {
            let rs = records(&key);
            if !self.l.global && rs.iter().any(here) && self.l.user["enabledPlugins"][&key].is_null() {
                all.insert(key, Scope::Project);
            } else if rs.iter().any(|r| r["scope"] == "user") {
                all.insert(key, Scope::Global);
            }
        }
        for key in keys(&self.l.user["enabledPlugins"]) {
            all.entry(key).or_insert(Scope::Global);
        }
        if !self.l.global {
            for key in keys(&self.l.shared["enabledPlugins"]).into_iter().chain(keys(&self.l.local["enabledPlugins"])) {
                all.entry(key).or_insert(Scope::Project);
            }
        }
        for (key, scope) in all {
            let what = Ref::new(Control::Plugin, &key);
            let (name, market) = key.split_once('@').unwrap_or((&key, ""));
            let rs = records(&key);
            let root = rs.iter().find(|r| here(r)).or(rs.first()).and_then(|r| r["installPath"].as_str()).map(PathBuf::from);
            let mut parts = Vec::new();
            if let Some(root) = &root {
                let n = dir(&root.join("skills")).iter().filter(|d| d.join("SKILL.md").is_file()).count();
                let count = |n: usize, one: &str| (n > 0).then(|| format!("{n} {one}{}", if n == 1 { "" } else { "s" }));
                parts.extend(count(n, "skill"));
                parts.extend(count(markdown(&root.join("commands"), 0).len(), "command"));
                parts.extend(count(markdown(&root.join("agents"), 1).len(), "subagent"));
                if root.join(".mcp.json").is_file() {
                    parts.push("MCP server".into());
                }
            }
            let hooks = root.as_ref().map(|r| read_json(&r.join("hooks/hooks.json"))).unwrap_or_default();
            if hooks["hooks"].is_object() {
                parts.push("hooks".into());
            }
            let brings = if parts.is_empty() { String::new() } else { format!("Brings {}. ", parts.join(", ")) };
            let prefix = format!("{name}:");
            let tokens = projects
                .iter()
                .map(|p| p.items.iter().filter(|i| i.key.starts_with(&prefix) || i.key.strip_prefix("plugin:").is_some_and(|k| k.starts_with(&prefix))).map(|i| i.tokens).sum::<usize>())
                .max()
                .unwrap_or(0);
            let on = self.l.effective(&what, self.l.own(&what)) == State::On;
            self.add(Kind::Plugin, scope, what, name.to_string(), format!("{brings}From {market}"), tokens);
            if on {
                self.hooks(&hooks, scope, &format!("the {name} plugin"));
            }
        }
    }
}

/// Lists one setup. `project` is `None` for the global setup, which then learns from `all`.
pub fn setup(home: &Path, project: Option<&Project>, all: &[Project], store: &mut Store) -> Result<Setup, String> {
    let config = read_json(&home.join(".claude.json"));
    let l = project.map_or_else(|| Layers::global(home), |p| Layers::project(home, &p.cwd, &config));
    let from: Vec<&Project> = project.map_or_else(|| all.iter().collect(), |p| vec![p]);
    let (mut seen, mut sizes) = (BTreeMap::<Ref, (usize, usize)>::new(), BTreeMap::<String, usize>::new());
    for i in from.iter().flat_map(|p| &p.items) {
        if i.kind == Kind::Hook {
            let e = sizes.entry(i.key.clone()).or_default();
            *e = (*e).max(i.tokens);
        } else if let Some(s) = i.switch.as_ref().filter(|s| s.what.control != Control::Plugin) {
            let e = seen.entry(s.what.clone()).or_default();
            *e = (e.0.max(i.tokens), e.1 + i.used.unwrap_or(0));
        }
    }
    let mut list = List { l: &l, seen, out: Vec::new(), have: BTreeSet::new(), hook_sizes: sizes };

    if let Some(p) = project.filter(|p| p.cwd != home) {
        let mut bases = vec![p.cwd.join(".claude")];
        if l.root != p.cwd && l.root != home {
            bases.push(l.root.join(".claude"));
        }
        bases.iter().for_each(|b| list.skills(b, Scope::Project));
        for d in p.cwd.ancestors().filter(|d| d.parent().is_some()) {
            let mut files = vec![d.join("CLAUDE.md"), d.join("CLAUDE.local.md")];
            if d != home {
                files.push(d.join(".claude/CLAUDE.md"));
                files.extend(markdown(&d.join(".claude/rules"), 4));
            }
            list.instructions(files, Scope::Project, home, d != p.cwd && d != l.root);
        }
        for n in mcp_json(&p.cwd) {
            list.add(Kind::Mcp, Scope::Project, Ref::new(Control::McpJson, &n), n, "From .mcp.json".into(), 0);
        }
    }
    if project.is_some() {
        for n in own_servers(&config, &l.key) {
            list.add(Kind::Mcp, Scope::Project, Ref::new(Control::Server, &n), n, "Added for this project".into(), 0);
        }
    }
    list.skills(&home.join(".claude"), Scope::Global);
    let mut files = vec![home.join(".claude/CLAUDE.md")];
    files.extend(markdown(&home.join(".claude/rules"), 4));
    list.instructions(files, Scope::Global, home, false);
    for n in connectors(&config) {
        let name = n.trim_start_matches("claude.ai ").trim_end_matches(" MCP").to_string();
        list.add(Kind::Connector, Scope::Global, Ref::new(Control::Server, n), name, "From your claude.ai account".into(), 0);
    }
    for n in keys(&config["mcpServers"]) {
        list.add(Kind::Mcp, Scope::Global, Ref::new(Control::Server, &n), n, "Added for every project".into(), 0);
    }
    if !l.global {
        list.hooks(&l.local, Scope::Project, "your settings for this project");
        list.hooks(&l.shared, Scope::Project, "the project's shared settings");
    }
    list.hooks(&l.user, Scope::Global, "your global settings");
    list.plugins(home, &from);
    for (key, tokens) in std::mem::take(&mut list.hook_sizes) {
        let (event, name) = key.split_once(':').unwrap_or(("", &key));
        list.fixed(Kind::Hook, Scope::Global, name.into(), format!("{}, the session log does not say which hook", moment(event)), tokens, HOOKS_TOGETHER);
        if let Some(e) = list.out.last_mut() {
            e.when = hook_when(event);
        }
    }

    // Whatever a session loaded that no file explains: built-in skills, app servers, plugin servers.
    let mut extra: BTreeMap<&str, &Item> = BTreeMap::new();
    for i in from.iter().flat_map(|p| &p.items).filter(|i| !matches!(i.kind, Kind::Hook | Kind::System | Kind::Memory)) {
        extra.entry(&i.id).or_insert(i);
    }
    for i in extra.into_values() {
        // One project's own things are not part of the global setup.
        if l.global && i.scope == Scope::Project || matches!(i.kind, Kind::Skill | Kind::Agent) && i.key.contains(':') {
            continue;
        }
        let note = if i.builtin { "Built into Claude Code" } else { "Seen in your sessions" };
        match &i.switch {
            Some(s) => list.add(i.kind, i.scope, s.what.clone(), i.name.clone(), note.into(), i.tokens),
            None => list.fixed(i.kind, i.scope, i.name.clone(), note.into(), i.tokens, i.why.unwrap_or(NO_NAME)),
        }
        if let Some(e) = list.out.last_mut().filter(|e| e.name == i.name) {
            e.builtin = i.builtin;
            e.used = i.used;
        }
    }

    if let Some(p) = project {
        let folder = home.join(".claude/projects").join(folder_name(&settings_root(&p.cwd, home))).join("memory");
        for f in markdown(&folder, 2) {
            let index = f.file_name().is_some_and(|n| n == "MEMORY.md");
            let name = if index { "MEMORY.md".to_string() } else { stem(&f) };
            let note = if index { "Loads at every start" } else { "Read only when needed" };
            list.fixed(Kind::Memory, Scope::Project, name, note.into(), if index { size(&f) } else { 0 }, MEMORY_TOGETHER);
        }
    }
    for e in &mut list.out {
        let u = match e.kind {
            Kind::Skill => &config["skillUsage"][&e.name],
            Kind::Plugin => &config["pluginUsage"][e.switch.as_ref().map_or("", |s| &s.what.key)],
            _ => continue,
        };
        e.last_used = u["lastUsedAt"].as_u64().map(|ms| ms / 1000).filter(|t| *t > 0);
    }

    let sessions = match project {
        Some(p) => sessions(home, p, store)?,
        None => vec![],
    };
    let entries = list.out;
    Ok(Setup {
        id: project.map_or_else(String::new, |p| p.id.clone()),
        path: project.map_or_else(|| "~/.claude".into(), |p| p.path.clone()),
        settings_file: short(&l.settings_file(), home),
        hooks: switch(&l, Ref::new(Control::Hooks, "all")),
        memory: switch(&l, Ref::new(Control::Memory, "auto")),
        entries,
        sessions,
    })
}

/// Claude Code names a project's folder after its path, with every other sign turned into a dash.
pub fn folder_name(p: &Path) -> String {
    p.to_string_lossy().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// The newest sessions with their start size. Each log is read once and then remembered.
fn sessions(home: &Path, p: &Project, store: &mut Store) -> Result<Vec<Session>, String> {
    let mut files: Vec<(i64, i64, PathBuf)> = dir(&home.join(".claude/projects").join(&p.id))
        .into_iter()
        .filter(|f| f.extension().is_some_and(|e| e == "jsonl"))
        .filter_map(|f| f.metadata().ok().map(|m| (m.modified().map_or(0, secs) as i64, m.len() as i64, f)))
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let (mut out, mut fresh) = (Vec::new(), Vec::new());
    for (modified, bytes, f) in files.into_iter().take(SESSIONS_SHOWN) {
        let id = stem(&f);
        let known = store.session(&id)?.filter(|s| (s.file_bytes, s.file_modified) == (bytes, modified));
        let s = known.unwrap_or_else(|| {
            let start = read_start(&f);
            let s = Session {
                id,
                start_tokens: start.as_ref().map(|s| s.tokens as i64),
                claude_version: start.and_then(|s| s.version),
                file_bytes: bytes,
                file_modified: modified,
            };
            fresh.push(s.clone());
            s
        });
        out.push(s);
    }
    if !fresh.is_empty() {
        store.save_sessions(&p.cwd.to_string_lossy(), &fresh)?;
    }
    Ok(out)
}
