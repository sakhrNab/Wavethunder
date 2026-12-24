//! Scans a made-up home folder. Never reads the real one.

use std::{fs, path::PathBuf};
use wavethunder_core::{Kind, Scope, When, scan};

fn home(name: &str) -> PathBuf {
    let h = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(name);
    fs::create_dir_all(h.join(".claude/projects/-demo")).unwrap();
    fs::create_dir_all(h.join("demo")).unwrap();
    h
}

#[test]
fn measures_a_project_without_leaking_contents() {
    let h = home("measures");
    let cwd = h.join("demo").display().to_string();
    fs::write(h.join(".claude.json"), format!(r#"{{"projects":{{"{cwd}":{{"mcpServers":{{"social":{{}}}}}}}}}}"#)).unwrap();
    let rows = [
        format!(r#"{{"type":"attachment","cwd":"{cwd}","version":"9.9.9","attachment":{{"type":"instructions","files":[{{"path":"{0}/.claude/CLAUDE.md","type":"User","content":"TOPSECRET rules"}},{{"path":"{0}/m.md","type":"AutoMem","content":"TOPSECRET memory"}}]}}}}"#, h.display()),
        r#"{"type":"attachment","attachment":{"type":"deferred_tools_delta","addedNames":["mcp__social__post"],"addedLines":["mcp__social__post"]}}"#.into(),
        "not json".into(),
        r#"{"type":"assistant","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":990},"content":[{"type":"tool_use","name":"mcp__social__post","input":{}}]}}"#.into(),
        r#"{"type":"attachment","attachment":{"type":"hook_success","hookEvent":"UserPromptSubmit","command":"/x/guard.sh","content":"TOPSECRET hook"}}"#.into(),
        r#"{"type":"system","subtype":"compact_boundary"}"#.into(),
        r#"{"type":"user","message":{"content":"the words compact_boundary in a message are not one"}}"#.into(),
    ];
    fs::write(h.join(".claude/projects/-demo/a.jsonl"), rows.join("\n")).unwrap();

    let r = scan(&h);
    assert_eq!(r.projects.len(), 1);
    let p = &r.projects[0];
    assert_eq!((p.name.as_str(), p.start_tokens, p.exists), ("demo", 1000, true));
    let social = p.items.iter().find(|i| i.kind == Kind::Mcp).unwrap();
    assert_eq!((social.scope, social.used), (Scope::Project, Some(1)));
    assert!(p.items.iter().any(|i| i.kind == Kind::Memory && i.scope == Scope::Project));
    assert!(p.items.iter().any(|i| i.kind == Kind::Hook && i.when == When::Message));
    assert_eq!((p.timeline_messages, p.compactions.len()), (2, 1));
    assert!(!serde_json::to_string(&r).unwrap().contains("TOPSECRET"));
}

#[test]
fn an_empty_home_gives_an_empty_report() {
    let h = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("nothing-here");
    assert!(scan(&h).projects.is_empty());
}
