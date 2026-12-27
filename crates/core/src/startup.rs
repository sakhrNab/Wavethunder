//! Turns the startup records of one session into sized, sourced items.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::{BTreeMap, BTreeSet}, path::Path};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Connector,
    Mcp,
    Skill,
    Agent,
    Instructions,
    Memory,
    Hook,
    Plugin,
    /// One of Claude Code's own tools whose whole description is sent from the start.
    Tool,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    /// Part of Claude Code; cannot be switched off.
    Fixed,
    Global,
    Project,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum When {
    Startup,
    Message,
    Tool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Item {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    pub scope: Scope,
    pub when: When,
    /// Characters added (at startup, or on average each time for repeating hooks).
    pub chars: usize,
    pub tokens: usize,
    #[serde(skip)]
    name_chars: usize,
    #[serde(skip)]
    tool_chars: usize,
    /// What a connector that is only known by an id can do.
    #[serde(skip)]
    can: BTreeSet<String>,
    /// The exact name Claude Code uses, as far as the session shows it.
    #[serde(skip)]
    pub key: String,
    /// Comes with Claude Code, but can still be switched off.
    pub builtin: bool,
    pub switch: Option<crate::catalog::Switch>,
    /// Why there is no switch.
    pub why: Option<&'static str>,
    /// Tools a server lists, or times a repeating hook fired in the sampled session.
    pub count: usize,
    /// Times used in the sampled history; `None` where use cannot be observed.
    pub used: Option<usize>,
}

const BUILT_IN_TOOLS: &str = "Built-in tools";
/// Goes before the name of an own tool where uses are counted, for a skill may have the same name.
pub const OWN_TOOL: &str = "tool ";

impl Item {
    /// Keeps the name of a tool where it may have to stand in for the name of its server.
    fn knows(&mut self, tool: &str) {
        if is_id(&self.key) && let Some((_, t)) = tool.strip_prefix("mcp__").and_then(|t| t.split_once("__")) {
            self.can.insert(t.into());
        }
    }

    /// Characters that are neither names nor definitions of tools.
    fn text(&self) -> usize {
        self.chars.saturating_sub(self.name_chars + self.tool_chars)
    }

    /// A rule that blocks the tools of a server leaves its instructions, tried with Claude Code 2.1.358. They become a
    /// thing of their own, so that nobody is promised more than comes true.
    pub fn split_instructions(&mut self) -> Option<Item> {
        let chars = self.text();
        if chars == 0 || matches!(self.kind, Kind::Tool) {
            return None;
        }
        let tokens = crate::estimate_tokens(chars, 0, 0);
        self.chars -= chars;
        self.tokens -= tokens;
        Some(Item {
            id: format!("{}:instructions", self.id), name: format!("{}, instructions", self.name), chars, tokens, name_chars: 0, tool_chars: 0, count: 0, used: None, switch: None,
            why: Some("They stay when its tools are blocked. Remove the server where it was added."), ..self.clone()
        })
    }
}

/// `claude.ai Mail MCP` and `claude_ai_Mail_MCP` are the same server in two spellings.
pub fn server_key(name: &str) -> String {
    name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect()
}

fn pretty_server(key: &str) -> String {
    let s = key.strip_prefix("claude_ai_").unwrap_or(key);
    let s = s.strip_prefix("plugin_").unwrap_or(s);
    let s = s.strip_suffix("_MCP").unwrap_or(s);
    s.replace('_', " ").trim().to_string()
}

/// The Claude app gives some connectors to a session under an id, such as `0a1b2c3d-1111-5222-8333-444455556666`.
pub fn is_id(name: &str) -> bool {
    let parts: Vec<&str> = name.split(['-', '_']).collect();
    parts.iter().map(|p| p.len()).eq([8, 4, 4, 4, 12]) && parts.iter().all(|p| p.chars().all(|c| c.is_ascii_hexdigit()))
}

/// Says what a connector can do, for want of a name.
fn by_tools(can: &BTreeSet<String>) -> String {
    let words: Vec<String> = can.iter().take(2).map(|t| t.replace('_', " ")).collect();
    match can.len() {
        0 => "Connector without tools".into(),
        1 | 2 => format!("Connector for {}", words.join(" and ")),
        n => format!("Connector for {} and {} more", words.join(", "), n - 2),
    }
}

pub fn server_of(tool: &str) -> Option<&str> {
    tool.strip_prefix("mcp__")?.split("__").next()
}

/// Why one of Claude Code's own tools is better left on. All others can be blocked by a rule with their name.
/// Tried with Claude Code 2.1.358: without `Skill`, the description of another tool grows to four times its size.
pub fn needed(tool: &str) -> Option<&'static str> {
    Some(match tool {
        "Bash" | "PowerShell" | "Read" | "Edit" | "Write" => "Claude cannot work on your files without it.",
        "ToolSearch" => "It keeps the other tools small: they load only when Claude needs them.",
        "Skill" => "It carries your skills. Switch off single skills instead.",
        _ => return None,
    })
}

fn strings<'a>(v: &'a Value, key: &str) -> Vec<&'a str> {
    v[key].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

fn text_len(v: &Value) -> usize {
    match v {
        Value::String(s) => s.chars().count(),
        Value::Array(a) => a.iter().map(text_len).sum(),
        _ => 0,
    }
}

/// Splits the skill list into `(name, chars)`, one entry per top-level `- name` line.
pub fn split_skills(content: &str, names: &[&str]) -> Vec<(String, usize)> {
    let mut out: Vec<(String, usize)> = Vec::new();
    for line in content.lines() {
        let found = line.strip_prefix("- ").and_then(|rest| {
            names
                .iter()
                .filter(|n| rest.strip_prefix(**n).is_some_and(|r| r.is_empty() || r.starts_with(':') || r.starts_with(' ')))
                .max_by_key(|n| n.len())
        });
        let len = line.chars().count() + 1;
        match (found, out.last_mut()) {
            (Some(n), _) => out.push((n.to_string(), len)),
            (None, Some(last)) => last.1 += len,
            _ => {}
        }
    }
    out
}

#[derive(Default)]
pub struct Builder {
    map: BTreeMap<String, Item>,
}

impl Builder {
    fn add(&mut self, kind: Kind, key: &str, name: String, scope: Scope, when: When, chars: usize, count: usize) -> &mut Item {
        let id = format!("{kind:?}:{when:?}:{key}").to_lowercase();
        let e = self.map.entry(id.clone()).or_insert(Item {
            id, kind, name, scope, when, chars: 0, tokens: 0, name_chars: 0, tool_chars: 0, can: BTreeSet::new(), count: 0, used: None,
            key: key.to_string(), builtin: false, switch: None, why: None,
        });
        e.chars += chars;
        e.count += count;
        // Tool names arrive one per line with a count; server instructions arrive with none.
        if matches!(kind, Kind::Connector | Kind::Mcp) && count > 0 || key == "tools" {
            e.name_chars += chars;
        }
        e
    }

    fn server(&mut self, raw: &str, connected_here: &[String], chars: usize, tools: usize) -> &mut Item {
        let key = &server_key(raw);
        let connector = key.starts_with("claude_ai_");
        let scope = if connected_here.iter().any(|s| server_key(s) == *key) { Scope::Project } else { Scope::Global };
        let kind = if connector { Kind::Connector } else { Kind::Mcp };
        let i = self.add(kind, key, pretty_server(key), scope, When::Startup, chars, tools);
        // Server instructions carry the real name; tool names only a simplified one.
        if raw != key {
            i.key = raw.to_string();
        }
        i
    }

    /// The tools sent whole with every request, as the log notes the request. Most are Claude Code's own. A server can
    /// ask for its tools to be sent this way too, and then they weigh far more than their names.
    pub fn tools(&mut self, tools: &[Value], project_servers: &[String]) {
        for t in tools {
            let (name, chars) = (t["name"].as_str().unwrap_or_default(), t.to_string().chars().count());
            let i = if let Some(s) = server_of(name) {
                self.server(s, project_servers, 0, 0)
            } else if t["input_schema"].is_null() || t["defer_loading"] == true {
                self.add(Kind::System, "tools", BUILT_IN_TOOLS.into(), Scope::Fixed, When::Startup, 0, 0)
            } else {
                self.add(Kind::Tool, name, name.into(), if needed(name).is_some() { Scope::Fixed } else { Scope::Global }, When::Startup, 0, 0)
            };
            i.knows(name);
            i.builtin |= i.kind == Kind::Tool;
            i.chars += chars;
            i.tool_chars += chars;
            i.count += 1;
        }
    }

    fn mark(&mut self, kind: Kind, key: &str, builtin: bool) {
        if let Some(i) = self.map.get_mut(&format!("{kind:?}:startup:{key}").to_lowercase()) {
            i.builtin = builtin;
        }
    }

    /// Reads one startup attachment. `project_servers` are the servers configured for this project.
    pub fn attachment(&mut self, a: &Value, home: &Path, project: &Path, project_servers: &[String]) {
        match a["type"].as_str().unwrap_or_default() {
            "deferred_tools_delta" => {
                let names = strings(a, "addedNames");
                let lines = strings(a, "addedLines");
                for (i, n) in names.iter().enumerate() {
                    let chars = lines.get(i).unwrap_or(n).chars().count() + 1;
                    match server_of(n) {
                        Some(s) => self.server(s, project_servers, chars, 1).knows(n),
                        // Only its name: the description follows when Claude needs it.
                        None => {
                            self.add(Kind::System, "tools", BUILT_IN_TOOLS.into(), Scope::Fixed, When::Startup, chars, 1);
                        }
                    }
                }
            }
            "mcp_instructions_delta" => {
                let blocks = strings(a, "addedBlocks");
                for (i, n) in strings(a, "addedNames").iter().enumerate() {
                    let chars = blocks.get(i).map_or(0, |b| b.chars().count());
                    self.server(n, project_servers, chars, 0);
                }
            }
            "skill_listing" => {
                let names = strings(a, "names");
                for (n, chars) in split_skills(a["content"].as_str().unwrap_or_default(), &names) {
                    let scope = if project != home && project.join(".claude/skills").join(&n).exists() {
                        Scope::Project
                    } else {
                        Scope::Global
                    };
                    let yours = n.contains(':') || scope == Scope::Project || home.join(".claude/skills").join(&n).exists() || [home, project].iter().any(|d| d.join(format!(".claude/commands/{n}.md")).exists());
                    self.add(Kind::Skill, &n, n.clone(), scope, When::Startup, chars, 1);
                    self.mark(Kind::Skill, &n, !yours);
                }
            }
            "agent_listing_delta" => {
                let lines = strings(a, "addedLines");
                let builtin = strings(a, "builtInTypes");
                for (i, n) in strings(a, "addedTypes").iter().enumerate() {
                    let scope = if !builtin.contains(n) && project != home && project.join(format!(".claude/agents/{n}.md")).exists() {
                        Scope::Project
                    } else {
                        Scope::Global
                    };
                    let chars = lines.get(i).map_or(0, |l| l.chars().count());
                    self.add(Kind::Agent, n, n.to_string(), scope, When::Startup, chars, 1);
                    self.mark(Kind::Agent, n, builtin.contains(n));
                }
            }
            "instructions" => {
                for f in a["files"].as_array().into_iter().flatten() {
                    let path = f["path"].as_str().unwrap_or_default();
                    let short = path.replace(&*home.to_string_lossy(), "~");
                    let (kind, scope) = match f["type"].as_str().unwrap_or_default() {
                        "AutoMem" => (Kind::Memory, Scope::Project),
                        "User" | "Managed" => (Kind::Instructions, Scope::Global),
                        _ => (Kind::Instructions, Scope::Project),
                    };
                    let name = if kind == Kind::Memory { "Project memory".into() } else { short.clone() };
                    self.add(kind, &short, name, scope, When::Startup, text_len(&f["content"]), 1);
                }
            }
            "prompt_snapshot" => {
                self.add(Kind::System, "prompt", "System prompt".into(), Scope::Fixed, When::Startup, text_len(&a["systemPrompt"]), 1);
            }
            "hook_success" | "hook_additional_context" => self.hook(a["hookEvent"].as_str().unwrap_or("Hook"), a["command"].as_str().and_then(script_name), text_len(&a["content"]), 1),
            _ => {}
        }
    }

    /// Hooks add text at startup, on each message, or around each tool call.
    /// `chars` were added over `count` times.
    pub fn hook(&mut self, event: &str, script: Option<String>, chars: usize, count: usize) {
        if chars == 0 {
            return;
        }
        let when = hook_when(event);
        // Only some records say which script produced the text; the rest are grouped by event.
        let name = script.unwrap_or_else(|| event_label(event).to_string());
        self.add(Kind::Hook, &format!("{event}:{name}"), name, Scope::Global, when, chars, count);
    }

    /// `used` counts tool calls per server and skill name over the sampled history.
    pub fn finish(self, used: &BTreeMap<String, usize>) -> Vec<Item> {
        let mut items: Vec<Item> = self.map.into_values().collect();
        for i in &mut items {
            if i.when != When::Startup && i.count > 0 {
                i.chars /= i.count;
            }
            i.tokens = crate::estimate_tokens(i.text(), i.name_chars, i.tool_chars);
            if is_id(&i.key) {
                i.name = by_tools(&i.can);
            }
            let key = i.id.splitn(3, ':').nth(2).unwrap_or_default();
            i.used = match i.kind {
                Kind::Connector | Kind::Mcp | Kind::Skill | Kind::Agent => Some(used.get(key).copied().unwrap_or(0)),
                Kind::Tool => Some(used.get(&format!("{OWN_TOOL}{key}")).copied().unwrap_or(0)),
                _ => None,
            };
        }
        items.sort_by(|a, b| b.chars.cmp(&a.chars).then(a.id.cmp(&b.id)));
        items
    }
}

pub fn hook_when(event: &str) -> When {
    match event {
        "SessionStart" | "Setup" => When::Startup,
        "PreToolUse" | "PostToolUse" | "PostToolUseFailure" => When::Tool,
        _ => When::Message,
    }
}

fn event_label(event: &str) -> &str {
    match event {
        "SessionStart" => "Session start hooks",
        "UserPromptSubmit" => "Hooks on every message",
        "PreToolUse" => "Hooks before each tool",
        "PostToolUse" => "Hooks after each tool",
        other => other,
    }
}

/// The script's file name only, so no path or argument leaves this function.
pub fn script_name(command: &str) -> Option<String> {
    command
        .split_whitespace()
        .map(|w| w.trim_matches(|c| c == '"' || c == '\''))
        .find(|w| w.contains('/') && w.rsplit('/').next().is_some_and(|f| f.contains('.')))
        .and_then(|w| w.rsplit('/').next())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn build(list: &[Value], servers: &[String]) -> Vec<Item> {
        let mut b = Builder::default();
        for a in list {
            b.attachment(a, Path::new("/nohome"), Path::new("/nohome/app"), servers);
        }
        b.finish(&BTreeMap::from([("claude_ai_mail_mcp".into(), 3)]))
    }

    #[test]
    fn a_connector_adds_its_names_and_its_instructions_together() {
        let items = build(
            &[
                json!({"type":"deferred_tools_delta","addedNames":["mcp__claude_ai_Mail_MCP__send","Monitor"],"addedLines":["mcp__claude_ai_Mail_MCP__send","Monitor"]}),
                json!({"type":"mcp_instructions_delta","addedNames":["claude.ai Mail MCP"],"addedBlocks":["0123456789"]}),
            ],
            &[],
        );
        let mail = items.iter().find(|i| i.kind == Kind::Connector).unwrap();
        assert_eq!((mail.name.as_str(), mail.count, mail.chars, mail.used), ("Mail", 1, 30 + 10, Some(3)));
        assert!(items.iter().any(|i| i.kind == Kind::System && i.scope == Scope::Fixed));
    }

    #[test]
    fn a_server_configured_for_the_project_is_project_scoped() {
        let a = json!({"type":"deferred_tools_delta","addedNames":["mcp__social__post"],"addedLines":["x"]});
        assert_eq!(build(&[a], &["social".into()])[0].scope, Scope::Project);
    }

    #[test]
    fn skill_text_that_wraps_belongs_to_the_skill_above() {
        let got = split_skills("intro\n- a: one\nmore\n- a-b: two\n", &["a", "a-b"]);
        assert_eq!(got, vec![("a".into(), 14), ("a-b".into(), 11)]);
    }

    #[test]
    fn repeating_hooks_report_the_average_and_never_a_path() {
        let h = |n: usize| json!({"type":"hook_success","hookEvent":"UserPromptSubmit","command":"/Users/me/secret/guard.sh --x","content":"y".repeat(n)});
        let items = build(&[h(100), h(300)], &[]);
        assert_eq!((items[0].name.as_str(), items[0].count, items[0].chars, items[0].when), ("guard.sh", 2, 200, When::Message));
    }

    #[test]
    fn unknown_records_are_ignored() {
        assert!(build(&[json!({"type":"something_new","content":"zzz"})], &[]).is_empty());
    }
}
