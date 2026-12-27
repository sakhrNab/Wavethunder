//! Scans a made-up home folder. Never reads the real one.

use std::{fs, path::PathBuf};
use wavethunder_core::{Kind, Scope, When, controls::{Control, Ref}, scan};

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
fn the_tools_of_the_first_request_are_named_weighed_and_given_to_their_owner() {
    let h = home("tools");
    let cwd = h.join("demo").display().to_string();
    fs::write(h.join(".claude.json"), "{}").unwrap();
    let tool = |name: &str, n: usize| serde_json::json!({"name": name, "description": "d".repeat(n), "input_schema": {}});
    let side = serde_json::json!({"type": "api-request-shape", "shape": {"tools": [tool("Side", 9000)]}});
    let main = serde_json::json!({"type": "api-request-shape", "shape": {"tools": [tool("Workflow", 6400), tool("Bash", 3200), tool("mcp__easel__draw", 3200), {"name": "advisor", "type": "x"}]}});
    let rows = [
        format!(r#"{{"type":"attachment","cwd":"{cwd}","version":"9.9.9","attachment":{{"type":"mcp_instructions_delta","addedNames":["easel"],"addedBlocks":["{}"]}}}}"#, "i".repeat(265)),
        r#"{"type":"attachment","attachment":{"type":"instructions","files":[{"path":"/x/CLAUDE.md","type":"User","content":"Be kind."}]}}"#.into(),
        side.to_string(),
        main.to_string(),
        r#"{"type":"assistant","message":{"usage":{"input_tokens":9000},"content":[{"type":"tool_use","name":"Bash","input":{}}]}}"#.into(),
        serde_json::json!({"type": "api-request-shape", "shape": {"tools": vec![tool("Later", 10); 9]}}).to_string(),
    ];
    fs::write(h.join(".claude/projects/-demo/a.jsonl"), rows.join("\n")).unwrap();
    // The same session, continued in a new log: that one leaves the request out.
    let newer = h.join(".claude/projects/-demo/b.jsonl");
    fs::write(&newer, [&rows[..2], &rows[4..5]].concat().join("\n")).unwrap();
    fs::File::options().write(true).open(&newer).unwrap().set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(9)).unwrap();

    let r = scan(&h);
    let p = &r.projects[0];
    let find = |name: &str| p.items.iter().find(|i| i.name == name).unwrap_or_else(|| panic!("{name}: {:?}", p.items.iter().map(|i| &i.name).collect::<Vec<_>>()));
    assert!(p.tools_known);
    let (free, needed, server) = (find("Workflow"), find("Bash"), find("easel"));
    assert_eq!((free.kind, free.scope, free.used, free.builtin), (Kind::Tool, Scope::Global, Some(0), true));
    assert!((2000..2050).contains(&free.tokens), "{}", free.tokens);
    assert_eq!(free.switch.as_ref().map(|s| &s.what), Some(&Ref::new(Control::Tool, "Workflow")));
    assert_eq!((needed.scope, needed.used, needed.switch.is_none(), needed.why.is_some()), (Scope::Fixed, Some(2), true, true));
    // The whole tools of a server count for the server, and a rule cannot take its instructions away.
    assert_eq!((server.kind, server.switch.as_ref().map(|s| &s.what)), (Kind::Mcp, Some(&Ref::new(Control::Tool, "mcp__easel"))));
    assert!((1000..1050).contains(&server.tokens), "{}", server.tokens);
    let words = find("easel, instructions");
    assert_eq!((words.tokens, words.switch.is_none()), (100, true));
    // Neither a side question nor a request after the first reply is the start.
    assert!(!p.items.iter().any(|i| ["Side", "Later"].contains(&i.name.as_str())));
    assert_eq!(p.unexplained_tokens, 9000 - p.items.iter().filter(|i| i.when == When::Startup).map(|i| i.tokens as i64).sum::<i64>());
}

#[test]
fn a_connector_given_under_an_id_never_stays_without_a_name() {
    let h = home("ids");
    let (cwd, known, unknown) = (h.join("demo").display().to_string(), "0a1b2c3d-1111-5222-8333-444455556666", "9f8e7d6c-1111-5222-8333-444455556666");
    fs::write(h.join(".claude.json"), "{}").unwrap();
    let names: Vec<String> = [(known, "make"), (unknown, "read_me"), (unknown, "show_widget"), (unknown, "zoom")].iter().map(|(s, t)| format!("mcp__{s}__{t}")).collect();
    let rows = [
        serde_json::json!({"type": "attachment", "cwd": cwd, "attachment": {"type": "instructions", "files": []}}),
        serde_json::json!({"type": "attachment", "attachment": {"type": "deferred_tools_delta", "addedNames": names, "addedLines": names}}),
        serde_json::json!({"type": "assistant", "message": {"usage": {"input_tokens": 900}, "content": []}}),
    ];
    fs::write(h.join(".claude/projects/-demo/a.jsonl"), rows.map(|r| r.to_string()).join("\n")).unwrap();
    let app = wavethunder_core::apply::data_dir(&h).with_file_name("Claude");
    let app = if cfg!(any(target_os = "macos", windows)) { app } else { h.join(".config/Claude") }.join("claude-code-sessions/a/b");
    fs::create_dir_all(&app).unwrap();
    fs::write(app.join("local_1.json"), serde_json::json!({"title": "TOPSECRET", "remoteMcpServersConfig": [{"uuid": known, "name": "Notes", "url": "https://x.example"}]}).to_string()).unwrap();

    let r = scan(&h);
    let mut names: Vec<&str> = r.projects[0].items.iter().filter(|i| i.kind == Kind::Mcp).map(|i| i.name.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["Connector for read me, show widget and 1 more", "Notes (Claude app)"]);
    assert!(!serde_json::to_string(&r).unwrap().contains("TOPSECRET"));
}

#[test]
fn a_project_is_measured_by_the_start_a_person_began_last() {
    let h = home("last");
    let cwd = h.join("demo").display().to_string();
    fs::write(h.join(".claude.json"), "{}").unwrap();
    // The oldest was written to last, and a script ran after the person's newest session.
    for (name, day, entry, tokens, written) in [("old", "01", "cli", 1000, 9), ("new", "20", "claude-desktop", 2000, 5), ("script", "26", "sdk-cli", 300, 7)] {
        let rows = [
            serde_json::json!({"type": "attachment", "cwd": cwd, "entrypoint": entry, "timestamp": format!("2026-12-{day}T10:00:00.000Z"), "attachment": {"type": "instructions", "files": []}}),
            serde_json::json!({"type": "assistant", "message": {"usage": {"input_tokens": tokens}, "content": []}}),
        ];
        let f = h.join(format!(".claude/projects/-demo/{name}.jsonl"));
        fs::write(&f, rows.map(|r| r.to_string()).join("\n")).unwrap();
        fs::File::options().write(true).open(&f).unwrap().set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(written)).unwrap();
    }
    assert_eq!(scan(&h).projects[0].start_tokens, 2000);
}

#[test]
fn an_empty_home_gives_an_empty_report() {
    let h = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("nothing-here");
    assert!(scan(&h).projects.is_empty());
}
