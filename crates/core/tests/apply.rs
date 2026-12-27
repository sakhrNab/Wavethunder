//! Real files in a throwaway home folder: choose, apply, undo, and prove what stayed untouched.

use serde_json::{Value, json};
use std::{fs, path::PathBuf};
use wavethunder_core::{
    apply::{apply, apply_all, choose, data_dir, edit, go_to, layers, next, recover, redo, undo, undo_only},
    controls::{self, Control, Ref, State},
    own,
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

    assert!(undo(&h.0, &data, &mut s).unwrap().problems.is_empty());
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({}));
    assert_eq!(h.json(".claude.json"), config);
    assert!(undo(&h.0, &data, &mut s).is_err(), "only once");
}

#[test]
fn a_tool_is_blocked_by_its_name_next_to_other_rules_and_comes_back() {
    let h = Home::new("tool");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    let was = json!({"permissions":{"deny":["Bash(rm *)", "Agent(Explore)"], "allow":["Read"]}});
    h.put("a/.claude/settings.local.json", &was);
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Tool, "Workflow"), Some(State::Off)), (Ref::new(Control::Tool, "mcp__easel"), Some(State::Off))]).unwrap();
    let out = apply(&h.0, &data, &mut s, &a).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (2, 0));
    let mut deny: Vec<String> = serde_json::from_value(h.json("a/.claude/settings.local.json")["permissions"]["deny"].clone()).unwrap();
    deny.sort();
    assert_eq!(deny, ["Agent(Explore)", "Bash(rm *)", "Workflow", "mcp__easel"]);
    assert!(undo(&h.0, &data, &mut s).unwrap().problems.is_empty());
    assert_eq!(h.json("a/.claude/settings.local.json"), was);
}

#[test]
fn undo_leaves_a_later_change_alone() {
    let h = Home::new("later");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "x"), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    h.put("a/.claude/settings.local.json", &json!({"skillOverrides":{"x":"name-only"}}));
    let out = undo(&h.0, &data, &mut s).unwrap();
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
fn an_undo_that_cannot_finish_changes_nothing_and_works_later() {
    let h = Home::new("half");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "x"), Some(State::Off)), (mail(), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    let good = h.text("a/.claude/settings.local.json");
    fs::write(h.0.join("a/.claude/settings.local.json"), "{ broken").unwrap();
    let config = h.text(".claude.json");
    let e = undo(&h.0, &data, &mut s).unwrap_err();
    assert!(e.contains("not valid") && e.contains("Nothing else"), "{e}");
    assert_eq!(h.json(".claude.json"), serde_json::from_str::<Value>(&config).unwrap(), "the other file is put back");
    assert_ne!(s.place().unwrap().here, 0, "not there yet");
    fs::write(h.0.join("a/.claude/settings.local.json"), good).unwrap();
    assert_eq!(undo(&h.0, &data, &mut s).unwrap().done.len(), 2);
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({}));
    assert_eq!(s.place().unwrap().here, 0);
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
    let v = s.version(None, false).unwrap();
    s.record(v, &a, &[ChangeItem { what: r, before: State::Inherit, after: State::Off, old: Some(old), new: None, root: None }]).unwrap();
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    h.put("a/.claude/settings.local.json", &json!({"skillOverrides":{"x":"off"}}));
    apply(&h.0, &data, &mut s, &a).unwrap();
    assert!(s.drafts().unwrap().is_empty());
    undo(&h.0, &data, &mut s).unwrap();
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

#[test]
fn every_version_can_be_gone_back_to_and_forward_again() {
    let h = Home::new("versions");
    let (a, b, data) = (h.path("a"), h.path("b"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let start = (h.text(".claude/settings.json"), h.json(".claude.json"));
    let x = |st| vec![(Ref::new(Control::Skill, "x"), Some(st))];
    // 1: two projects in one press. 2: a text. 3: the same switch again, and the global setup.
    choose(&h.0, &mut s, &a, x(State::Off)).unwrap();
    choose(&h.0, &mut s, &b, vec![(mail(), Some(State::Off))]).unwrap();
    apply_all(&h.0, &data, &mut s, &[a.clone(), b.clone()]).unwrap();
    let note = h.0.join("a/CLAUDE.md");
    fs::write(&note, "old").unwrap();
    edit(&h.0, &data, &mut s, &a, &note, "old", "new").unwrap();
    assert!(edit(&h.0, &data, &mut s, &a, &note, "old", "other").unwrap_err().contains("changed somewhere else"));
    choose(&h.0, &mut s, &a, x(State::Name)).unwrap();
    choose(&h.0, &mut s, "", x(State::Off)).unwrap();
    apply_all(&h.0, &data, &mut s, &[String::new(), a.clone()]).unwrap();

    let ids: Vec<i64> = s.versions().unwrap().iter().map(|v| v.id).collect();
    assert_eq!(ids.len(), 3, "a failed edit leaves no version");
    let last = (h.text("a/.claude/settings.local.json"), h.text(".claude/settings.json"), h.json(".claude.json"));

    assert!(go_to(&h.0, &data, &mut s, ids[0]).unwrap().problems.is_empty());
    assert_eq!(h.json("a/.claude/settings.local.json")["skillOverrides"]["x"], "off");
    assert_eq!((h.text("a/CLAUDE.md").as_str(), h.text(".claude/settings.json")), ("old", start.0.clone() + "\n"));
    assert!(go_to(&h.0, &data, &mut s, 0).unwrap().problems.is_empty());
    assert_eq!((h.json("a/.claude/settings.local.json"), h.json(".claude.json")), (json!({}), start.1));
    assert!(go_to(&h.0, &data, &mut s, ids[2]).unwrap().problems.is_empty());
    assert_eq!((h.text("a/.claude/settings.local.json"), h.text(".claude/settings.json"), h.json(".claude.json")), last);
    assert_eq!(h.text("a/CLAUDE.md"), "new");
    // One version in the middle, on its own.
    assert_eq!(undo_only(&h.0, &data, &mut s, ids[1]).unwrap().files.len(), 1);
    assert_eq!(h.text("a/CLAUDE.md"), "old");
    let all = s.versions().unwrap();
    assert_eq!((all.len(), all[3].undoes), (4, Some(ids[1])), "that is a version too");
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(h.text("a/CLAUDE.md"), "new");
}

#[test]
fn a_reset_knows_everything_a_project_sets_and_never_touches_global_plugins() {
    let h = Home::new("reset");
    let a = h.path("a");
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    h.put("a/.claude/settings.local.json", &json!({"skillOverrides":{"x":"off"},"enabledPlugins":{"p@m":false},"permissions":{"deny":["Agent(q)","Read(.env)"]},"disableAllHooks":true}));
    let keys: Vec<String> = layers(&h.0, &a).set().into_iter().map(|(r, _)| r.key).collect();
    assert_eq!(keys, ["x", "all", "p@m", "q"]);
    h.put(".claude/settings.json", &json!({"enabledPlugins":{"p@m":true},"skillOverrides":{"g":"off"}}));
    assert_eq!(layers(&h.0, "").set().len(), 1);
}

#[test]
fn going_to_a_version_leaves_undone_what_was_undone_when_it_was_made() {
    let h = Home::new("branches");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let set = |s: &mut Store, key: &str| {
        choose(&h.0, s, &a, vec![(Ref::new(Control::Skill, key), Some(State::Off))]).unwrap();
        apply(&h.0, &data, s, &a).unwrap();
    };
    let keys = || h.json("a/.claude/settings.local.json")["skillOverrides"].as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
    set(&mut s, "one");
    set(&mut s, "two");
    go_to(&h.0, &data, &mut s, 0).unwrap();
    set(&mut s, "three");
    let ids: Vec<i64> = s.versions().unwrap().iter().map(|v| v.id).collect();
    go_to(&h.0, &data, &mut s, ids[1]).unwrap();
    assert_eq!(keys(), ["one", "two"]);
    go_to(&h.0, &data, &mut s, ids[2]).unwrap();
    assert_eq!(keys(), ["three"]);
}

/// A project text with a list of edits, each one a version.
fn texts(h: &Home, s: &mut Store, list: &[&str]) -> PathBuf {
    let f = h.0.join("a/CLAUDE.md");
    fs::write(&f, list[0]).unwrap();
    for w in list.windows(2) {
        edit(&h.0, &data_dir(&h.0), s, &h.path("a"), &f, w[0], w[1]).unwrap();
    }
    f
}

#[test]
fn before_wavethunder_means_the_first_text_even_after_changes_that_cancel_out() {
    let h = Home::new("cancel");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let f = texts(&h, &mut s, &["original", "draft", "original"]);
    let first = s.versions().unwrap()[0].id;
    let out = undo_only(&h.0, &data, &mut s, first).unwrap();
    assert_eq!((out.problems.len(), s.versions().unwrap().len()), (1, 2), "a later version changed it again");
    go_to(&h.0, &data, &mut s, 0).unwrap();
    assert_eq!(fs::read_to_string(&f).unwrap(), "original");
    // The same with a switch.
    for st in [State::Off, State::Inherit] {
        choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "x"), Some(st))]).unwrap();
        apply(&h.0, &data, &mut s, &a).unwrap();
    }
    go_to(&h.0, &data, &mut s, 0).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({}));
}

#[test]
fn a_refused_save_leaves_no_version() {
    let h = Home::new("refused");
    let data = data_dir(&h.0);
    let mut s = Store::in_memory().unwrap();
    let f = texts(&h, &mut s, &["new"]);
    // Someone else already made the same edit.
    edit(&h.0, &data, &mut s, &h.path("a"), &f, "old", "new").unwrap();
    assert!(edit(&h.0, &data, &mut s, &h.path("a"), &f, "old", "third").is_err());
    let mut p = fs::metadata(&f).unwrap().permissions();
    p.set_readonly(true);
    fs::set_permissions(&f, p).unwrap();
    assert!(edit(&h.0, &data, &mut s, &h.path("a"), &f, "new", "fourth").unwrap_err().contains("protected"));
    assert!(s.versions().unwrap().is_empty() && undo(&h.0, &data, &mut s).is_err());
    assert_eq!(fs::read_to_string(&f).unwrap(), "new");
}

#[test]
fn a_long_history_goes_all_the_way_back() {
    let h = Home::new("long");
    let mut s = Store::in_memory().unwrap();
    let list: Vec<String> = (0..320).map(|i| format!("text {i}")).collect();
    let f = texts(&h, &mut s, &list.iter().map(String::as_str).collect::<Vec<_>>());
    go_to(&h.0, &data_dir(&h.0), &mut s, 0).unwrap();
    assert_eq!(fs::read_to_string(&f).unwrap(), "text 0");
}

#[test]
fn undo_and_redo_walk_the_line_the_person_is_on() {
    let h = Home::new("line");
    let data = data_dir(&h.0);
    let mut s = Store::in_memory().unwrap();
    let f = texts(&h, &mut s, &["0", "1", "2"]);
    let read = || fs::read_to_string(&f).unwrap();
    go_to(&h.0, &data, &mut s, 0).unwrap();
    edit(&h.0, &data, &mut s, &h.path("a"), &f, "0", "3").unwrap();
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(read(), "0");
    redo(&h.0, &data, &mut s).unwrap();
    assert_eq!((read().as_str(), next(&s).unwrap()), ("3", None), "not the older line");
    // Go to the older line: Undo and Redo now follow that one.
    let second = s.versions().unwrap()[1].id;
    go_to(&h.0, &data, &mut s, second).unwrap();
    assert_eq!(read(), "2");
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(read(), "1");
    redo(&h.0, &data, &mut s).unwrap();
    assert_eq!((read().as_str(), next(&s).unwrap()), ("2", None));
}

#[test]
fn a_change_by_hand_is_left_alone_and_going_on_still_works() {
    let h = Home::new("hand");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let pick = |k: &str| (Ref::new(Control::Skill, k), Some(State::Off));
    choose(&h.0, &mut s, &a, vec![pick("x"), pick("y")]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    h.put("a/.claude/settings.local.json", &json!({"skillOverrides":{"x":"off","y":"name-only"}}));
    assert_eq!(undo(&h.0, &data, &mut s).unwrap().problems.len(), 1);
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({"skillOverrides":{"y":"name-only"}}));
    choose(&h.0, &mut s, &a, vec![pick("z")]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    let here = s.place().unwrap().here;
    go_to(&h.0, &data, &mut s, here).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({"skillOverrides":{"y":"name-only","z":"off"}}), "x stays as it was then");
}

#[test]
fn a_crash_while_saving_or_going_back_is_finished_at_the_next_start() {
    let h = Home::new("crash-text");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let f = texts(&h, &mut s, &["one"]);
    let name = f.display().to_string();
    // Written, but the app died before it was checked.
    let v = s.version(None, false).unwrap();
    s.record_file(v, &a, &name, &name, "one", "two").unwrap();
    fs::write(&f, "two").unwrap();
    fs::write(h.0.join("a/.CLAUDE.md.wavethunder-1"), "half").unwrap();
    recover(&h.0, &data, &mut s);
    assert_eq!((s.versions().unwrap().len(), s.place().unwrap().here), (1, v));
    assert!(!h.0.join("a/.CLAUDE.md.wavethunder-1").exists());
    // Died before it was written.
    let lost = s.version(None, false).unwrap();
    s.record_file(lost, &a, &name, &name, "two", "three").unwrap();
    recover(&h.0, &data, &mut s);
    assert_eq!((s.versions().unwrap().len(), s.place().unwrap().here), (1, v));
    // Died on the way back.
    s.going(Some((0, 0))).unwrap();
    recover(&h.0, &data, &mut s);
    assert_eq!((fs::read_to_string(&f).unwrap().as_str(), s.place().unwrap().here), ("one", 0));
}

#[test]
fn a_pinned_plugin_comes_back_exactly_from_any_version() {
    let h = Home::new("pin");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    let start = json!({"enabledPlugins":{"p@m":["1.2.0"],"q@m":true}});
    h.put("a/.claude/settings.local.json", &start);
    let mut s = Store::in_memory().unwrap();
    let p = || Ref::new(Control::Plugin, "p@m");
    choose(&h.0, &mut s, &a, vec![(p(), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    let first = s.versions().unwrap()[0].id;
    undo_only(&h.0, &data, &mut s, first).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json"), start);
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json")["enabledPlugins"]["p@m"], false);
    redo(&h.0, &data, &mut s).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json"), start);
}

#[test]
fn what_was_changed_by_hand_between_two_saves_is_what_undo_gives_back() {
    let h = Home::new("hand");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let f = h.0.join("a/CLAUDE.md");
    let set = |s: &mut Store, st| {
        choose(&h.0, s, &a, vec![(Ref::new(Control::Skill, "x"), Some(st))]).unwrap();
        assert!(apply(&h.0, &data, s, &a).unwrap().problems.is_empty());
    };
    fs::write(&f, "one").unwrap();
    edit(&h.0, &data, &mut s, &a, &f, "one", "two").unwrap();
    fs::write(&f, "by hand").unwrap();
    edit(&h.0, &data, &mut s, &a, &f, "by hand", "by hand plus").unwrap();
    let v = s.versions().unwrap();
    assert_eq!(v.iter().map(|x| x.outside).collect::<Vec<_>>(), [false, true, false]);
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(fs::read_to_string(&f).unwrap(), "by hand");
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(fs::read_to_string(&f).unwrap(), "two");
    redo(&h.0, &data, &mut s).unwrap();
    redo(&h.0, &data, &mut s).unwrap();
    assert!(undo_only(&h.0, &data, &mut s, v[2].id).unwrap().problems.is_empty());
    assert_eq!(fs::read_to_string(&f).unwrap(), "by hand");

    set(&mut s, State::Off);
    h.put("a/.claude/settings.local.json", &json!({"skillOverrides":{"x":"name-only"}}));
    set(&mut s, State::On);
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json")["skillOverrides"]["x"], "name-only");
    go_to(&h.0, &data, &mut s, 0).unwrap();
    assert_eq!((h.json("a/.claude/settings.local.json"), fs::read_to_string(&f).unwrap()), (json!({}), "one".into()));
}

#[test]
fn folders_that_share_a_settings_file_share_one_history() {
    let h = Home::new("shared");
    let data = data_dir(&h.0);
    fs::create_dir_all(h.0.join("a/.git/worktrees/t")).unwrap();
    fs::create_dir_all(h.0.join("t")).unwrap();
    fs::write(h.0.join("t/.git"), format!("gitdir: {}\n", h.path("a/.git/worktrees/t"))).unwrap();
    let (a, t) = (h.path("a"), h.path("t"));
    let mut s = Store::in_memory().unwrap();
    let x = Ref::new(Control::Skill, "x");
    for (setup, st) in [(&a, State::Off), (&t, State::Name)] {
        choose(&h.0, &mut s, setup, vec![(x.clone(), Some(st)), (mail(), Some(if st == State::Off { State::Off } else { State::Inherit }))]).unwrap();
        assert!(apply(&h.0, &data, &mut s, setup).unwrap().problems.is_empty());
    }
    // The worktree is gone by then, the settings are not.
    fs::remove_dir_all(h.0.join("t")).unwrap();
    assert!(undo(&h.0, &data, &mut s).unwrap().problems.is_empty());
    assert_eq!(layers(&h.0, &a).own(&x), State::Off);
    assert!(go_to(&h.0, &data, &mut s, 0).unwrap().problems.is_empty());
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({}));
    assert_eq!(layers(&h.0, &a).own(&mail()), State::Inherit);
}

#[test]
fn two_different_choices_for_one_shared_switch_are_not_both_written() {
    let h = Home::new("two");
    let data = data_dir(&h.0);
    fs::create_dir_all(h.0.join("a/sub")).unwrap();
    let (a, sub) = (h.path("a"), h.path("a/sub"));
    let mut s = Store::in_memory().unwrap();
    let x = Ref::new(Control::Skill, "x");
    choose(&h.0, &mut s, &a, vec![(x.clone(), Some(State::Off))]).unwrap();
    choose(&h.0, &mut s, &sub, vec![(x.clone(), Some(State::Name))]).unwrap();
    let out = apply_all(&h.0, &data, &mut s, &[a.clone(), sub.clone()]).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (1, 1));
    assert_eq!((layers(&h.0, &a).own(&x), s.drafts().unwrap()[&sub].len()), (State::Off, 1));
    go_to(&h.0, &data, &mut s, 0).unwrap();
    assert_eq!(layers(&h.0, &a).own(&x), State::Inherit);
}

#[cfg(unix)]
#[test]
fn a_file_protected_since_then_is_left_alone_and_does_not_block_the_way_back() {
    use std::os::unix::fs::PermissionsExt;
    let h = Home::new("protected");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let (f, x) = (h.0.join("a/CLAUDE.md"), Ref::new(Control::Skill, "x"));
    fs::write(&f, "one").unwrap();
    choose(&h.0, &mut s, &a, vec![(x.clone(), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    edit(&h.0, &data, &mut s, &a, &f, "one", "two").unwrap();
    fs::set_permissions(&f, fs::Permissions::from_mode(0o444)).unwrap();
    let out = go_to(&h.0, &data, &mut s, 0).unwrap();
    assert!(out.problems.len() == 1 && out.problems[0].contains("protected"), "{:?}", out.problems);
    assert_eq!((s.place().unwrap().here, layers(&h.0, &a).own(&x)), (0, State::Inherit));
    assert_eq!(fs::read_to_string(&f).unwrap(), "two");
}

#[test]
fn a_move_cut_short_ends_on_the_line_it_was_going_to() {
    let h = Home::new("line");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let f = h.0.join("a/CLAUDE.md");
    fs::write(&f, "0").unwrap();
    edit(&h.0, &data, &mut s, &a, &f, "0", "1").unwrap();
    let one = s.place().unwrap().here;
    undo(&h.0, &data, &mut s).unwrap();
    edit(&h.0, &data, &mut s, &a, &f, "0", "2").unwrap();
    // As if the app died while going to the first line, with a half-written file left behind.
    s.going(Some((one, one))).unwrap();
    let left = h.0.join("a/.CLAUDE.md.wavethunder-1");
    fs::write(&left, "half").unwrap();
    recover(&h.0, &data, &mut s);
    assert_eq!((fs::read_to_string(&f).unwrap(), s.place().unwrap().here, next(&s).unwrap()), ("1".into(), one, None));
    assert!(!left.exists());
}

#[cfg(unix)]
#[test]
fn a_link_pointed_elsewhere_never_mixes_two_files() {
    use std::os::unix::fs::symlink;
    let h = Home::new("link");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let (link, one, two) = (h.0.join("a/S.md"), h.0.join("a/one.md"), h.0.join("a/two.md"));
    fs::write(&one, "ONE").unwrap();
    fs::write(&two, "TWO").unwrap();
    symlink(&one, &link).unwrap();
    edit(&h.0, &data, &mut s, &a, &link, "ONE", "one changed").unwrap();
    fs::remove_file(&link).unwrap();
    symlink(&two, &link).unwrap();
    edit(&h.0, &data, &mut s, &a, &link, "TWO", "two changed").unwrap();
    assert!(go_to(&h.0, &data, &mut s, 0).unwrap().problems.is_empty());
    assert_eq!((fs::read_to_string(&one).unwrap(), fs::read_to_string(&two).unwrap()), ("ONE".into(), "TWO".into()));
}

#[test]
fn a_move_that_fails_puts_back_only_what_it_wrote_itself() {
    let h = Home::new("only-own");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let f = h.0.join("a/CLAUDE.md");
    fs::write(&f, "old").unwrap();
    edit(&h.0, &data, &mut s, &a, &f, "old", "new").unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "x"), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    // Put back by hand, and another file is broken.
    fs::write(&f, "old").unwrap();
    fs::write(h.0.join("a/.claude/settings.local.json"), "{ broken").unwrap();
    assert!(go_to(&h.0, &data, &mut s, 0).is_err());
    assert_eq!(fs::read_to_string(&f).unwrap(), "old");
}

#[test]
fn a_file_broken_after_a_crash_does_not_block_other_projects() {
    let h = Home::new("block");
    let (a, b, data) = (h.path("a"), h.path("b"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    let x = Ref::new(Control::Skill, "x");
    let v = s.version(None, false).unwrap();
    s.record(v, &a, &[ChangeItem { what: x.clone(), before: State::Inherit, after: State::Off, old: None, new: None, root: Some(a.clone()) }]).unwrap();
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    fs::write(h.0.join("a/.claude/settings.local.json"), "{ broken").unwrap();
    choose(&h.0, &mut s, &b, vec![(x.clone(), Some(State::Off))]).unwrap();
    let out = apply(&h.0, &data, &mut s, &b).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (1, 0));
    assert_eq!(s.versions().unwrap().len(), 2, "the change cut short stays known");
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Skill, "y"), Some(State::Off))]).unwrap();
    assert!(apply(&h.0, &data, &mut s, &a).unwrap().problems[0].contains(&a), "says which file");
}

#[test]
fn a_plugin_pinned_by_hand_since_then_is_left_alone() {
    let h = Home::new("pin-hand");
    let (a, data) = (h.path("a"), data_dir(&h.0));
    let mut s = Store::in_memory().unwrap();
    choose(&h.0, &mut s, &a, vec![(Ref::new(Control::Plugin, "p@m"), Some(State::On))]).unwrap();
    assert_eq!(apply(&h.0, &data, &mut s, &a).unwrap().done.len(), 1);
    h.put("a/.claude/settings.local.json", &json!({"enabledPlugins":{"p@m":["2.0.0"]}}));
    assert_eq!(undo(&h.0, &data, &mut s).unwrap().problems.len(), 1);
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({"enabledPlugins":{"p@m":["2.0.0"]}}));
}

#[test]
fn a_limit_is_applied_undone_and_reset_like_every_other_switch() {
    let h = Home::new("limits");
    let (data, a) = (data_dir(&h.0), h.path("a"));
    let mut s = Store::open(&data.join("w.db")).unwrap();
    let limit = |k: &str| Ref::new(Control::Limit, k);
    let (together, window) = (limit("CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS"), limit("autoCompactWindow"));
    h.put(".claude/settings.json", &json!({"env":{"TOKEN":"keep","CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS":"8"}}));
    fs::create_dir_all(h.0.join("a/.claude")).unwrap();
    h.put("a/.claude/settings.local.json", &json!({"autoCompactWindow": 300_000}));
    let before = h.json("a/.claude/settings.local.json");
    assert_eq!(layers(&h.0, &a).inherited(&together), State::Number(8));
    assert_eq!(layers(&h.0, &a).inherited(&window), State::Inherit);

    assert!(choose(&h.0, &mut s, &a, vec![(window.clone(), Some(State::Number(5)))]).is_err());
    assert!(choose(&h.0, &mut s, &a, vec![(limit("TOKEN"), Some(State::Number(5)))]).is_err());
    choose(&h.0, &mut s, &a, vec![(together.clone(), Some(State::Number(3))), (window.clone(), Some(State::Number(150_000))), (limit("CLAUDE_CODE_SUBAGENT_MODEL"), Some(State::Model("haiku")))]).unwrap();
    let out = apply(&h.0, &data, &mut s, &a).unwrap();
    assert_eq!((out.done.len(), out.problems.len()), (3, 0));
    assert_eq!(h.json("a/.claude/settings.local.json"), json!({"autoCompactWindow":150_000,"env":{"CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS":"3","CLAUDE_CODE_SUBAGENT_MODEL":"haiku"}}));
    assert_eq!(h.json(".claude/settings.json")["env"]["TOKEN"], "keep");
    assert_eq!(layers(&h.0, &a).set().len(), 3);
    undo(&h.0, &data, &mut s).unwrap();
    assert_eq!(h.json("a/.claude/settings.local.json"), before);
    redo(&h.0, &data, &mut s).unwrap();
    assert_eq!(layers(&h.0, &a).own(&together), State::Number(3));
}

#[test]
fn one_session_gets_its_own_file_and_nothing_of_claude_code_changes() {
    let h = Home::new("own");
    let (data, a) = (data_dir(&h.0), h.path("a"));
    let mut s = Store::open(&data.join("w.db")).unwrap();
    let id = "3f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b";
    let was = (h.text(".claude.json"), h.text(".claude/settings.json"));
    let paint = Ref::new(Control::Skill, "paint");
    own::choose(&h.0, &data, &mut s, &a, id, vec![(mail(), Some(State::Off)), (paint.clone(), Some(State::Off)), (Ref::new(Control::Skill, "global"), Some(State::On))]).unwrap();
    let file = own::file(&data, id);
    let read = || serde_json::from_str::<Value>(&fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(read(), json!({"skillOverrides":{"global":"on","paint":"off"},"deniedMcpServers":[{"serverName":mail().key}]}));
    assert_eq!((h.text(".claude.json"), h.text(".claude/settings.json")), was);
    assert!(!h.0.join("a/.claude/settings.local.json").exists());

    // The same as the project says is no choice, and what the project blocks one session cannot bring back.
    own::choose(&h.0, &data, &mut s, &a, id, vec![(paint, Some(State::On))]).unwrap();
    assert_eq!(s.own(id).unwrap().unwrap().picks.len(), 2);
    choose(&h.0, &mut s, &a, vec![(mail(), Some(State::Off))]).unwrap();
    apply(&h.0, &data, &mut s, &a).unwrap();
    assert!(own::choose(&h.0, &data, &mut s, &a, "0f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b", vec![(mail(), Some(State::On))]).is_err() || s.own("0f2b8a10-0c4d-4e6f-8a9b-1c2d3e4f5a6b").unwrap().unwrap().picks.is_empty());
    assert!(own::choose(&h.0, &data, &mut s, &a, "../../x", vec![]).is_err());

    assert!(!own::started(&h.0, id));
    fs::create_dir_all(h.0.join(".claude/projects/a")).unwrap();
    fs::write(h.0.join(format!(".claude/projects/a/{id}.jsonl")), "{}").unwrap();
    assert!(own::started(&h.0, id));
    own::forget(&data, &s, id).unwrap();
    assert!(!file.exists() && s.own(id).unwrap().is_none());
}
