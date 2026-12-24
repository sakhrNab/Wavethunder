//! Real files in a throwaway home folder: choose, apply, undo, and prove what stayed untouched.

use serde_json::{Value, json};
use std::{fs, path::PathBuf};
use wavethunder_core::{
    apply::{apply, choose, data_dir, layers, undo},
    controls::{self, Control, Ref, State},
    store::{ChangeItem, Store},
};

struct Home(PathBuf);
impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Home {
    fn new(name: &str) -> Self {
        let h = std::env::temp_dir().join(format!("wavethunder-{name}-{}", std::process::id()));
        for d in [".claude", "a/.git/info", "b/.git/info"] {
            fs::create_dir_all(h.join(d)).unwrap();
        }
        let h = Home(fs::canonicalize(h).unwrap());
        h.put(".claude/settings.json", &json!({"env":{"TOKEN":"keep"},"skillOverrides":{"global":"off"}}));
        h.put(".claude.json", &json!({"big":12345678901234567u64,"cost":0.1,"projects":{h.path("a"):{"lastCost":1.25},h.path("b"):{}}}));
        // Numbers no computer number type can hold must come through unchanged.
        let file = h.0.join(".claude.json");
        fs::write(&file, fs::read_to_string(&file).unwrap().replacen('{', "{\"huge\": 123456789012345678901234567890,", 1)).unwrap();
        h
    }
    fn path(&self, p: &str) -> String {
        self.0.join(p).display().to_string()
    }
    fn put(&self, p: &str, v: &Value) {
        fs::write(self.0.join(p), serde_json::to_string_pretty(v).unwrap()).unwrap();
    }
    fn text(&self, p: &str) -> String {
        fs::read_to_string(self.0.join(p)).unwrap_or_default()
    }
    fn json(&self, p: &str) -> Value {
        serde_json::from_str(&self.text(p)).unwrap_or(Value::Null)
    }
}

fn mail() -> Ref {
    Ref::new(Control::Server, "claude.ai Mail MCP")
}

#[test]
fn one_project_changes_and_nothing_else_does_then_undo_restores_it() {
    let h = Home::new("one");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::open(&data.join("wavethunder.db")).unwrap();
    let (global, config) = (h.text(".claude/settings.json"), h.json(".claude.json"));

    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "x"), Some(State::Off)), (mail(), Some(State::Off))]).unwrap();
    assert_eq!(h.text("a/.claude/settings.local.json"), "", "choosing must not write");
    let out = apply(&h.0, &data, &mut s, &a).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (2, 0));

    assert_eq!(h.json("a/.claude/settings.local.json"), json!({"skillOverrides":{"x":"off"}}));
    assert_eq!(h.json(".claude.json")["projects"][&a]["disabledMcpServers"], json!(["claude.ai Mail MCP"]));
    assert_eq!(h.json(".claude.json")["big"], config["big"]);
    assert_eq!(h.json(".claude.json")["projects"][h.path("b")], json!({}));
    assert_eq!(h.text(".claude/settings.json"), global);
    assert!(!h.0.join("b/.claude").exists());
    assert!(h.text("a/.git/info/exclude").contains("settings.local.json"));
    assert!(s.drafts().unwrap().is_empty());

    let change = s.history(&a).unwrap()[0].id;
    assert!(undo(&h.0, &data, &s, change).unwrap().problems.is_empty());
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({}));
    assert_eq!(h.json(".claude.json"), config);
    assert!(undo(&h.0, &data, &s, change).is_err(), "only once");
}

#[test]
fn undo_leaves_a_later_change_alone() {
    let h = Home::new("later");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "x"), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    h.put("a/.claude/settings.local.json", &json!({"skillOverrides":{"x":"name-only"}}));
    let out = undo(&h.0, &data, &s, s.history(&a).unwrap()[0].id).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (0, 1));
    assert_eq!(h.json("a/.claude/settings.local.json")["skillOverrides"]["x"], "name-only");
}

#[test]
fn a_broken_file_is_never_overwritten() {
    let h = Home::new("broken");
    let a = h.path("a");
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    fs::write(h.0.join("a/.claude/settings.local.json"), "{ not json").unwrap();
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Memory, "auto"), Some(State::Off))]).unwrap();
    let out = apply(&h.0, &data_dir(&h.0), &mut s, &a).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (0, 1));
    assert_eq!(h.text("a/.claude/settings.local.json"), "{ not json");
    assert_eq!(s.drafts().unwrap()[&a].len(), 1, "the choice is kept");
}

#[test]
fn choices_that_cannot_work_are_refused_and_empty_ones_forgotten() {
    let h = Home::new("refuse");
    let a = h.path("a");
    let mut s = Store::in_memory().unwrap();
    assert!(choose(&h.0, &mut s, "", vec![(mail(), Some(State::Off))]).is_err());
    assert!(choose(&h.0, &mut s, &a, vec![(mail(), Some(State::Name))]).is_err());
    choose(&h.0, &mut s, &a, vec![(mail(), Some(State::Inherit))]).unwrap();
    assert!(s.drafts().unwrap().is_empty());
}

#[test]
fn a_half_finished_undo_can_be_finished_later() {
    let h = Home::new("half");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "x"), Some(State::Off)), (mail(), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    let good = h.text("a/.claude/settings.local.json");
    fs::write(h.0.join("a/.claude/settings.local.json"), "{ broken").unwrap();
    let id = s.history(&a).unwrap()[0].id;
    let out = undo(&h.0, &data, &s, id).unwrap();
    assert_eq!(out.done.len(), 1);
    assert!(out.problems[0].contains("not valid"), "{:?}", out.problems);
    assert!(!s.history(&a).unwrap()[0].undone);
    fs::write(h.0.join("a/.claude/settings.local.json"), good).unwrap();
    assert_eq!(undo(&h.0, &data, &s, id).unwrap().done.len(), 1);
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({}));
    assert!(s.history(&a).unwrap()[0].undone);
}

#[test]
fn a_crash_after_the_swap_keeps_the_way_back() {
    let h = Home::new("crash");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let r = Ref::new(Control::Skill, "x");
    choose(&h.0, &mut s, &a, vec![(r.clone(), Some(State::Off))]).unwrap();
    // As if the app died right after the file was swapped.
    let old = controls::old(&json!({}), &r);
    s.record(None, &a, &[ChangeItem { what: r, before: State::Inherit, after: State::Off, old: Some(old), undone: false }]).unwrap();
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    h.put("a/.claude/settings.local.json", &json!({"skillOverrides":{"x":"off"}}));
    apply(&h.0, &data, &mut s, &a).unwrap();
    assert!(s.drafts().unwrap().is_empty());
    undo(&h.0, &data, &s, s.history(&a).unwrap()[0].id).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({}));
}

#[test]
fn a_file_claude_code_has_locked_is_left_alone() {
    let h = Home::new("locked");
    let (a, before) = (h.path("a"), h.text(".claude.json"));
    fs::create_dir(h.0.join(".claude.json.lock")).unwrap();
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(mail(), Some(State::Off))]).unwrap();
    let out = apply(&h.0, &data_dir(&h.0), &mut s, &a).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (0, 1));
    assert_eq!(h.text(".claude.json"), before);
    assert!(h.0.join(".claude.json.lock").is_dir(), "the lock is not ours to remove");
    fs::remove_dir(h.0.join(".claude.json.lock")).unwrap();
    assert_eq!(apply(&h.0, &data_dir(&h.0), &mut s, &a).unwrap().done.len(), 1);
    assert!(!h.0.join(".claude.json.lock").exists());
    assert!(h.text(".claude.json").contains("123456789012345678901234567890"));
}

#[test]
fn a_subfolder_and_a_worktree_use_the_main_folder() {
    let h = Home::new("tree");
    fs::create_dir_all(h.0.join("a/sub")).unwrap();
    fs::create_dir_all(h.0.join("a/.git/worktrees/w")).unwrap();
    fs::create_dir_all(h.0.join("w")).unwrap();
    for link in ["../a/.git/worktrees/w".to_string(), h.path("a/.git/worktrees/w")] {
        fs::write(h.0.join("w/.git"), format!("gitdir: {link}\n")).unwrap();
        for d in ["a/sub", "w"] {
            let l = layers(&h.0, &h.path(d));
            assert_eq!((l.root, l.key), (h.0.join("a"), h.0.join("a")), "{d} {link}");
        }
    }
}
