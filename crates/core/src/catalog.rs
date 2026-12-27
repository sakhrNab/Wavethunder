//! Everything one setup can load, kind by kind, with the switch Claude Code offers for each.
//!
//! Reads names and sizes only. A text is shown when a person opens that one item, see `Entry::file`.

use crate::{
    controls::{Control, Layers, Ref, State, main_folder, read_json, settings_root},
    scan::{Project, app_names, read_start, secs},
    estimate_tokens,
    startup::{Item, Kind, Scope, When, hook_when, needed, server_key},
    store::{Session, Store, Thing, Weighed},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

const SESSIONS_SHOWN: usize = 40;
/// Every session this far back is in the timeline.
const TIMELINE_DAYS: i64 = 90;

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
    /// The text behind it, and whether it may be edited here. A plugin's files are replaced by its updates.
    pub file: Option<String>,
    pub editable: bool,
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
pub const NOT_FROM_HERE: &str = "No file or plugin on this computer brings it, so there is no switch for it here.";
pub const HOOKS_TOGETHER: &str = "Claude Code can only switch all hooks at once.";
pub const MEMORY_TOGETHER: &str = "Claude Code can only switch a project's whole memory.";
pub const BUILT_IN: &str = "Part of Claude Code. It cannot be switched off.";

/// Finds the setting that controls something seen in a session.
pub fn control_of(i: &Item, home: &Path, config: &Value, mcp_json: &[String], own: &[String], plugins: &[String]) -> Result<Ref, &'static str> {
    match i.kind {
        Kind::Skill | Kind::Agent if i.key.contains(':') => {
            let name = i.key.split(':').next().unwrap_or_default();
            plugins.iter().find(|p| p.split('@').next() == Some(name)).map(|p| Ref::new(Control::Plugin, p)).ok_or(NOT_FROM_HERE)
        }
        Kind::Skill => Ok(Ref::new(Control::Skill, &i.key)),
        Kind::Agent => Ok(Ref::new(Control::Agent, &i.key)),
        Kind::Tool => needed(&i.key).map_or_else(|| Ok(Ref::new(Control::Tool, &i.key)), Err),
        Kind::Instructions => Ok(Ref::new(Control::Instructions, long(&i.key, home))),
        Kind::Memory => Ok(Ref::new(Control::Memory, "auto")),
        Kind::Hook => Ok(Ref::new(Control::Hooks, "all")),
        Kind::Connector => {
            let k = server_key(&i.key);
            Ok(connectors(config).into_iter().find(|n| server_key(n).eq_ignore_ascii_case(&k)).map_or_else(|| of_server(&k), |n| Ref::new(Control::Server, n)))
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
                Ok(of_server(&k))
            }
        }
        Kind::System | Kind::Plugin => Err(BUILT_IN),
    }
}

/// The Claude app and others bring servers that no list of Claude Code names. A rule blocks their tools all the same.
fn of_server(key: &str) -> Ref {
    Ref::new(Control::Tool, format!("mcp__{key}"))
}

fn keys(v: &Value) -> Vec<String> {
    v.as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default()
}

/// Every plugin named in the settings that apply here.
pub fn plugins(l: &Layers) -> Vec<String> {
    [&l.local, &l.shared, &l.user].iter().flat_map(|v| keys(&v["enabledPlugins"])).collect()
}

/// Claude Code keeps every name a connector ever had, the newest last. One that was only written anew, with other
/// capitals, is still one connector, and only its newest name can be switched.
fn connectors(config: &Value) -> Vec<String> {
    let all: Vec<&str> = config["claudeAiMcpEverConnected"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|n| n.starts_with("claude.ai ")).collect();
    all.iter().enumerate().filter(|(i, n)| !all[i + 1..].iter().any(|later| later.eq_ignore_ascii_case(n))).map(|(_, n)| (*n).to_string()).collect()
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

pub fn long(s: &str, home: &Path) -> String {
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

/// What a skill or subagent says about itself in its header.
pub(crate) fn description(p: &Path) -> String {
    let text = fs::read_to_string(p).unwrap_or_default();
    let Some(head) = text.strip_prefix("---").and_then(|t| t.split("\n---").next()) else { return String::new() };
    let mut lines = head.lines().skip_while(|l| !l.starts_with("description:"));
    let first = lines.next().map(|l| l["description:".len()..].trim().trim_matches(['>', '|', '-', '"', '\''])).unwrap_or_default();
    std::iter::once(first).chain(lines.take_while(|l| l.starts_with([' ', '\t'])).map(str::trim)).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ")
}

fn size(p: &Path) -> usize {
    fs::read_to_string(p).map_or(0, |t| estimate_tokens(t.chars().count(), 0, 0))
}

/// The script a hook command runs, when it is a file.
fn script(command: &str, name: &str, home: &Path, project: &Path, plugin: Option<&Path>) -> Option<PathBuf> {
    let word = command.split_whitespace().map(|w| w.trim_matches(['"', '\''])).find(|w| w.ends_with(name))?;
    let mut w = word.replace(['"', '\''], "");
    let plugin = plugin.map(|p| p.display().to_string()).unwrap_or_default();
    for (from, to) in [("CLAUDE_PLUGIN_ROOT", plugin), ("CLAUDE_PROJECT_DIR", project.display().to_string()), ("HOME", home.display().to_string())] {
        w = w.replace(&format!("${{{from}}}"), &to).replace(&format!("${from}"), &to);
    }
    Some(PathBuf::from(long(&w, home))).filter(|p| p.is_absolute() && p.is_file() && is_script(p))
}

/// A command can also name a settings file or one with secrets. So the real file behind any link must
/// have the name of a script, or say in its first line that it is one.
fn is_script(p: &Path) -> bool {
    let Ok(p) = fs::canonicalize(p) else { return false };
    match p.extension() {
        Some(e) => ["sh", "bash", "zsh", "py", "js", "mjs", "cjs", "ts", "rb", "pl", "php", "ps1", "bat", "cmd"].iter().any(|x| e == *x),
        None => !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) && fs::read(&p).is_ok_and(|b| b.starts_with(b"#!")),
    }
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
    fn add(&mut self, kind: Kind, scope: Scope, what: Ref, name: String, note: String, guess: usize) -> bool {
        // The project's own copy comes first and wins, as in Claude Code.
        if !self.have.insert(what.clone()) {
            return false;
        }
        let seen = self.seen.get(&what);
        let used = matches!(kind, Kind::Skill | Kind::Agent | Kind::Connector | Kind::Mcp | Kind::Tool).then(|| seen.map_or(0, |s| s.1));
        let switch = switch(self.l, what);
        let why = switch.choices.is_empty().then_some(if self.l.global { "Decided per project. Open a project to switch it." } else { "Blocked for every project in your global settings." });
        self.out.push(Entry {
            kind, scope, builtin: false, when: When::Startup, name, note, tokens: seen.map_or(guess, |s| s.0), used, last_used: None,
            switch: Some(switch).filter(|s| !s.choices.is_empty()), why, file: None, editable: false,
        });
        true
    }

    /// Names the text behind the entry added last.
    fn at(&mut self, f: &Path, home: &Path, editable: bool) {
        if let Some(e) = self.out.last_mut() {
            e.file = Some(short(f, home));
            e.editable = editable;
        }
    }

    fn fixed(&mut self, kind: Kind, scope: Scope, name: String, note: String, tokens: usize, why: &'static str) {
        self.out.push(Entry { kind, scope, builtin: false, when: When::Startup, name, note, tokens, used: None, last_used: None, switch: None, why: Some(why), file: None, editable: false });
    }

    fn skills(&mut self, base: &Path, scope: Scope, home: &Path) {
        for d in dir(&base.join("skills")) {
            let file = d.join("SKILL.md");
            if file.is_file() {
                let name = d.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let guess = estimate_tokens(header(&file).1 + name.len() + 4, 0, 0);
                if self.add(Kind::Skill, scope, Ref::new(Control::Skill, &name), name, String::new(), guess) {
                    self.at(&file, home, true);
                }
            }
        }
        for f in markdown(&base.join("commands"), 0) {
            let name = stem(&f);
            let guess = estimate_tokens(header(&f).1 + name.len() + 4, 0, 0);
            if self.add(Kind::Skill, scope, Ref::new(Control::Skill, &name), name, "Command".into(), guess) {
                self.at(&f, home, true);
            }
        }
        for f in markdown(&base.join("agents"), 3) {
            let (name, chars) = header(&f);
            let name = name.unwrap_or_else(|| stem(&f));
            let guess = estimate_tokens(chars + name.len() + 4, 0, 0);
            if self.add(Kind::Agent, scope, Ref::new(Control::Agent, &name), name, String::new(), guess) {
                self.at(&f, home, true);
            }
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
                self.at(&f, home, true);
            } else if self.add(Kind::Instructions, scope, Ref::new(Control::Instructions, key), name, note, guess) {
                self.at(&f, home, true);
            }
        }
    }

    fn hooks(&mut self, settings: &Value, scope: Scope, from: &str, home: &Path, plugin: Option<&Path>) {
        for (event, groups) in settings["hooks"].as_object().into_iter().flatten() {
            for g in groups.as_array().into_iter().flatten() {
                for h in g["hooks"].as_array().into_iter().flatten() {
                    let name = h["command"].as_str().and_then(crate::startup::script_name).unwrap_or_else(|| format!("{} hook", h["type"].as_str().unwrap_or("Inline")));
                    let only = g["matcher"].as_str().filter(|m| !m.is_empty() && *m != "*").map(|m| format!(" ({})", m.replace('|', ", "))).unwrap_or_default();
                    let tokens = self.hook_sizes.remove(&format!("{event}:{name}")).unwrap_or(0);
                    let file = h["command"].as_str().and_then(|c| script(c, &name, home, &self.l.cwd, plugin));
                    self.fixed(Kind::Hook, scope, name, format!("{}{only}, from {from}", moment(event)), tokens, HOOKS_TOGETHER);
                    if let Some(f) = file {
                        self.at(&f, home, plugin.is_none());
                    }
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
                self.hooks(&hooks, scope, &format!("the {name} plugin"), home, root.as_deref());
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
        bases.iter().for_each(|b| list.skills(b, Scope::Project, home));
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
    list.skills(&home.join(".claude"), Scope::Global, home);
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
        list.hooks(&l.local, Scope::Project, "your settings for this project", home, None);
        list.hooks(&l.shared, Scope::Project, "the project's shared settings", home, None);
    }
    list.hooks(&l.user, Scope::Global, "your global settings", home, None);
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
        // One project's own things are not part of the global setup. What a plugin brings is listed with that plugin.
        if l.global && i.scope == Scope::Project || matches!(i.kind, Kind::Skill | Kind::Agent) && i.key.contains(':') && i.switch.is_some() {
            continue;
        }
        let note = if i.builtin { "Built into Claude Code" } else { "Seen in your sessions" };
        match &i.switch {
            Some(s) => {
                list.add(i.kind, i.scope, s.what.clone(), i.name.clone(), note.into(), i.tokens);
            }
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
            list.at(&f, home, true);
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
        Some(p) => sessions(home, p, store, None)?,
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

#[derive(Debug, Serialize)]
pub struct Timeline {
    pub things: Vec<Seen>,
    pub projects: Vec<Lane>,
}
#[derive(Debug, Serialize)]
pub struct Seen {
    pub item: String,
    pub kind: String,
    pub name: String,
}
#[derive(Debug, Serialize)]
pub struct Lane {
    pub id: String,
    /// Oldest first: when it started, start size, and the things it loaded as places in `things`.
    pub sessions: Vec<(i64, i64, Vec<usize>)>,
}

/// What each session of each project really loaded, from the logs.
pub fn timeline(home: &Path, projects: &[Project], store: &mut Store) -> Result<Timeline, String> {
    let mut lists = Vec::new();
    for p in projects.iter().filter(|p| p.exists && !p.temporary) {
        lists.push((p.id.clone(), listed(home, p, store)?));
    }
    let things = named_things(home, store)?;
    let place: BTreeMap<i64, usize> = things.iter().enumerate().map(|(i, (id, _))| (*id, i)).collect();
    let mut lanes = Vec::new();
    for (id, list) in lists {
        let mut out = Vec::new();
        for (s, on) in list.iter().zip(things_of(&list, store)?) {
            out.push((s.begun(), s.start_tokens.unwrap_or(0), on.iter().filter_map(|t| place.get(&t.0).copied()).collect()));
        }
        lanes.push(Lane { id, sessions: out });
    }
    Ok(Timeline { things: things.into_iter().map(|(_, t)| Seen { item: t.item, kind: t.kind, name: t.name }).collect(), projects: lanes })
}

/// All that was ever loaded, with the names known today: an id may have got one since.
pub(crate) fn named_things(home: &Path, store: &Store) -> Result<Vec<(i64, Thing)>, String> {
    let names = app_names(home);
    let mut all = store.things()?;
    for (_, t) in &mut all {
        if let Some(n) = t.item.rsplit(':').next().and_then(|id| names.get(id)) {
            t.name.clone_from(n);
        }
    }
    Ok(all)
}

/// What each of these sessions loaded. Older versions of Claude Code did not note its own tools, and a continued session
/// leaves them out. That is no change, so such a session gets those of the nearest one that has them, a later one first.
pub(crate) fn things_of(list: &[Session], store: &Store) -> Result<Vec<Weighed>, String> {
    let tools: BTreeSet<i64> = store.things()?.into_iter().filter(|(_, t)| t.kind == "tool").map(|(id, _)| id).collect();
    let mut all = list.iter().map(|s| store.session_things(&s.id)).collect::<Result<Vec<_>, _>>()?;
    let noted: Vec<(usize, Weighed)> = all.iter().enumerate().map(|(i, on)| (i, on.iter().filter(|t| tools.contains(&t.0)).copied().collect::<Weighed>())).filter(|n| !n.1.is_empty()).collect();
    for (i, on) in all.iter_mut().enumerate().filter(|(i, _)| noted.iter().all(|n| n.0 != *i)) {
        if let Some((_, more)) = noted.iter().find(|n| n.0 > i).or(noted.last()) {
            on.extend(more);
        }
    }
    Ok(all)
}

/// Every session of a project that lists what it loaded, the oldest first. Claude Code deletes old logs, so what is
/// known of a session stays even when its log is gone.
pub(crate) fn listed(home: &Path, p: &Project, store: &mut Store) -> Result<Vec<Session>, String> {
    let since = secs(std::time::SystemTime::now()) as i64 - TIMELINE_DAYS * 86_400;
    sessions(home, p, store, Some(since))?;
    let mut list = store.listed(&p.cwd.to_string_lossy(), since)?;
    list.sort_by_key(Session::begun);
    Ok(list)
}

fn loaded(start: &crate::scan::Start, home: &Path, p: &Project, servers: &[String]) -> Vec<(Thing, i64)> {
    let kind = |k: Kind| serde_json::to_value(k).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
    let items = start.build(home, &p.cwd, servers).finish(&BTreeMap::new());
    items.into_iter().filter(|i| (i.scope != Scope::Fixed || i.kind == Kind::Tool) && i.when == When::Startup).map(|i| (Thing { kind: kind(i.kind), item: i.id, name: i.name }, i.tokens as i64)).collect()
}

/// The newest sessions with their start size. Each log is read once and then remembered.
fn sessions(home: &Path, p: &Project, store: &mut Store, since: Option<i64>) -> Result<Vec<Session>, String> {
    let mut files: Vec<(i64, i64, PathBuf)> = dir(&home.join(".claude/projects").join(&p.id))
        .into_iter()
        .filter(|f| f.extension().is_some_and(|e| e == "jsonl"))
        .filter_map(|f| f.metadata().ok().map(|m| (m.modified().map_or(0, secs) as i64, m.len() as i64, f)))
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    match since {
        Some(t) => files.retain(|f| f.0 >= t),
        None => files.truncate(SESSIONS_SHOWN),
    }
    let (mut out, mut fresh) = (Vec::new(), Vec::new());
    let mut servers: Option<Vec<String>> = None;
    for (modified, bytes, f) in files {
        let id = stem(&f);
        let known = store.session(&id)?;
        // The start of a log never changes, only its end grows.
        if let Some(k) = known.filter(|k| k.listed > 0 && (k.weighed || k.listed == 2) && (k.start_tokens.is_some() || k.file_bytes == bytes)) {
            if (k.file_bytes, k.file_modified) != (bytes, modified) {
                let s = Session { file_bytes: bytes, file_modified: modified, ..k };
                fresh.push((s.clone(), vec![]));
                out.push(s);
            } else {
                out.push(k);
            }
            continue;
        }
        let start = read_start(&f);
        let names = servers.get_or_insert_with(|| [mcp_json(&p.cwd), own_servers(&read_json(&home.join(".claude.json")), &main_folder(&p.cwd))].concat());
        let full = start.as_ref().filter(|s| s.complete());
        let things = full.map(|s| loaded(s, home, p, names)).unwrap_or_default();
        let s = Session {
            id,
            listed: if full.is_some() { 1 } else { 2 },
            weighed: full.is_some(),
            start_tokens: start.as_ref().map(|s| s.tokens as i64),
            started_at: start.as_ref().and_then(|s| s.started),
            claude_version: start.and_then(|s| s.version),
            file_bytes: bytes,
            file_modified: modified,
        };
        fresh.push((s.clone(), things));
        out.push(s);
    }
    if !fresh.is_empty() {
        store.save_sessions(&p.cwd.to_string_lossy(), &fresh)?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_connector_written_with_other_capitals_is_one_with_its_newest_name() {
        let config = json!({"claudeAiMcpEverConnected": ["claude.ai Mailbox MCP", "claude.ai Notes", "claude.ai MailBox MCP", "other"]});
        assert_eq!(connectors(&config), ["claude.ai Notes", "claude.ai MailBox MCP"]);
    }

    #[test]
    fn a_session_that_does_not_note_its_tools_neither_loses_nor_gains_them() {
        let mut store = Store::in_memory().unwrap();
        let thing = |kind: &str, name: &str| (Thing { kind: kind.into(), item: name.into(), name: name.into() }, 10);
        let run = |id: &str, on| (Session { id: id.into(), start_tokens: Some(1), started_at: None, claude_version: None, file_bytes: 1, file_modified: 1, listed: 1, weighed: true }, on);
        let list = [run("old", vec![thing("skill", "a")]), run("noted", vec![thing("tool", "Bash"), thing("tool", "Workflow")]), run("copy", vec![thing("skill", "a")]), run("less", vec![thing("tool", "Bash")]), run("last", vec![])];
        store.save_sessions("/p", &list).unwrap();
        let names: BTreeMap<i64, String> = store.things().unwrap().into_iter().map(|(id, t)| (id, t.name)).collect();
        let sessions: Vec<Session> = list.into_iter().map(|s| s.0).collect();
        let told: Vec<String> = things_of(&sessions, &store).unwrap().iter().map(|on| { let mut n: Vec<&str> = on.iter().map(|t| names[&t.0].as_str()).collect(); n.sort_unstable(); n.join(" ") }).collect();
        assert_eq!(told, ["Bash Workflow a", "Bash Workflow", "Bash a", "Bash", "Bash"]);
    }

    #[test]
    fn only_real_scripts_can_be_opened_from_a_hook() {
        let d = std::env::temp_dir().join(format!("wavethunder-script-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        for (name, text) in [("a.sh", "echo"), ("run", "#!/bin/sh\n"), ("id_key", "secret"), (".netrc", "#!secret"), ("set.json", "{}")] {
            fs::write(d.join(name), text).unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(d.join("set.json"), d.join("link.sh")).unwrap();
        let open = ["a.sh", "run", "id_key", ".netrc", "set.json", "link.sh"].map(|n| script(&format!("cat {}", d.join(n).display()), n, &d, &d, None).is_some());
        fs::remove_dir_all(&d).unwrap();
        assert_eq!(open, [true, true, false, false, false, false]);
    }
}
