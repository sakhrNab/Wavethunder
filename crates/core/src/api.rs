//! What the screens can ask for, in the browser and in the desktop app. Setups are named by project id; '' is the global setup.
//! A folder path never comes from the browser: ids are looked up in the last scan.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};
use crate::{
    Project, Report,
    advice::{self, Advice, Job, Tool},
    apply::{apply_all, choose, edit, go_to, layers, next, recover, redo, undo, undo_only},
    catalog, guard, limits, own, rival,
    controls::{Ref, State, main_folder, settings_root},
    kept::Known,
    news,
    running::{Running, running},
    scan::scan_again,
    spend::Spending,
    store::{Change, Store},
    watch::Eye,
    week,
    Scope,
};

const TEXT_LIMIT: u64 = 1 << 20;
const VERSIONS_SHOWN: usize = 300;

pub struct Api {
    home: PathBuf,
    data: PathBuf,
    store: Store,
    last: Report,
    known: Known,
    eye: Eye,
    /// How many things were new at the last look, with the mark of that look.
    fresh: Option<(u64, usize)>,
    job: Option<Job>,
    /// Why the last question got no answer, and for which setup.
    unanswered: Option<(String, String)>,
    spending: Spending,
    /// When the hour was last spoken about.
    word: i64,
    /// The open sessions and when Claude Code was asked for them. That takes it a moment, and two pages want to know.
    open: Mutex<(i64, Vec<Running>)>,
}

type Reply = Result<Value, String>;

#[derive(Deserialize)]
struct Pick {
    #[serde(flatten)]
    what: Ref,
    /// `null` forgets the choice.
    state: Option<State>,
}

fn now() -> i64 {
    crate::scan::secs(std::time::SystemTime::now()) as i64
}

fn value(v: impl Serialize) -> Reply {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

impl Api {
    pub fn new(home: PathBuf) -> Result<Self, String> {
        // Another folder keeps a trial version away from the person's own history.
        let data = crate::data(&home);
        guard::know(&data);
        let mut store = Store::open(&data.join("wavethunder.db"))?;
        recover(&home, &data, &mut store);
        // An updated app brings a newer guard along. Where none is in place, nothing is put there.
        if guard::in_place(&home) {
            let _ = guard::install(&data);
        }
        guard::tidy(&data);
        // The page asks for a scan first thing, so opening does not wait for one.
        Ok(Self { last: Report { generated: 0, names: Default::default(), projects: Vec::new(), features: crate::editions::FEATURES }, known: Known::open(&data), eye: Eye::default(), fresh: None, job: None, unanswered: None, spending: Spending::default(), word: now(), open: Mutex::default(), home, data, store })
    }

    fn project(&self, id: &str) -> Result<Option<&Project>, String> {
        if id.is_empty() {
            return Ok(None);
        }
        self.last.projects.iter().find(|p| p.id == id).map(Some).ok_or_else(|| "That project is not in the last scan. Scan again.".into())
    }

    /// The name a setup has in the database: its folder, or '' for the global one.
    fn setup(&self, id: &str) -> Result<String, String> {
        Ok(self.project(id)?.map_or_else(String::new, |p| p.cwd.to_string_lossy().into_owned()))
    }

    fn drafts(&self) -> Reply {
        let all = self.store.drafts()?;
        let id = |path: &str| if path.is_empty() { Some("") } else { self.last.projects.iter().find(|p| p.cwd.to_string_lossy() == path).map(|p| p.id.as_str()) };
        value(all.iter().filter_map(|(path, m)| Some((id(path)?, m))).flat_map(|(id, m)| m.iter().map(move |(r, s)| json!({"setup": id, "control": r.control, "key": r.key, "state": s}))).collect::<Vec<_>>())
    }

    pub fn get(&mut self, path: &str) -> Option<Reply> {
        Some(match path.split_once('?').unwrap_or((path, "")) {
            ("/api/report", _) => {
                self.last = scan_again(&self.home, &self.known.logs);
                self.known.keep(&self.data);
                self.report()
            }
            ("/api/setup", id) => self.detail(id),
            ("/api/limits", id) => self.limits(id),
            ("/api/own", _) => self.owns(),
            ("/api/guard", id) => self.guard(id),
            ("/api/watched", _) => self.watched(),
            ("/api/spend", hours) => self.spend(hours),
            ("/api/running", _) => value(self.open()),
            ("/api/pulse", _) => self.pulse(),
            ("/api/news", _) => self.news(),
            ("/api/past", id) => self.project(id).and_then(|p| p.map(|p| p.id.clone()).ok_or_else(|| "Which project?".into())).and_then(|id| {
                let p = self.last.projects.iter().find(|p| p.id == id).ok_or("Which project?")?;
                value(news::past(&self.home, p, &mut self.store)?)
            }),
            ("/api/advice", id) => self.setup(id).and_then(|s| self.advice(&s)),
            ("/api/timeline", _) => catalog::timeline(&self.home, &self.last.projects, &mut self.store).and_then(value),
            _ => return None,
        })
    }

    /// Whether anything changed since the last time, and how much of it the person has not seen. Cheap enough to be asked
    /// again and again. `stamp` only ever goes up.
    fn pulse(&mut self) -> Reply {
        // Before the first report there is nothing to compare with.
        if self.last.generated == 0 {
            return Ok(json!({"stamp": 0, "news": 0, "ready": false}));
        }
        self.eye.look(&self.home, &self.last.projects);
        if self.fresh.is_none_or(|f| f.0 != self.eye.stamp) {
            self.news()?;
        }
        Ok(json!({"stamp": self.eye.stamp, "news": self.fresh.map_or(0, |f| f.1), "ready": true}))
    }

    /// The week, the numbers in force, what only a person can do, and whether another guard is there.
    fn guard(&self, id: &str) -> Reply {
        let l = layers(&self.home, &self.setup(id)?);
        let (at, person, user) = (now(), guard::person(&self.data), layers(&self.home, "").user);
        let week = week::now(&self.home, &self.data, at);
        self.spending.read_on(&self.home, &self.data, 300);
        let begins = week.as_ref().map_or(at - 7 * 86_400, |w| w.resets_at - 7 * 86_400);
        Ok(json!({
            "now": at,
            "in_place": guard::in_place(&self.home),
            "status": guard::status_is_ours(&user),
            "other_line": !user["statusLine"].is_null() && !guard::status_is_ours(&user),
            "rules": guard::Rules::of(&l, &Value::Null),
            "saving": guard::SAVING,
            "last": guard::LAST,
            "week": week,
            "asking": week::is_asking(&self.data),
            "points": week::points(&self.data),
            "curve": self.spending.curve(begins),
            "read_at": self.spending.read_at(),
            "off": person.off,
            "first": person.first,
            "passes": person.passes,
            "rival": rival::find(&self.home),
            "said": guard::said(&self.data, at - 7 * 86_400),
        }))
    }

    fn open(&self) -> Vec<Running> {
        const FRESH: i64 = 8;
        let mut o = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if now() - o.0 > FRESH {
            // Without an answer the last list is nearer to the truth than none.
            let list = running(&self.home, &self.last.projects).unwrap_or_else(|| std::mem::take(&mut o.1));
            *o = (now(), list);
        }
        o.1.clone()
    }

    /// Every open session as the guard sees it.
    fn watched(&self) -> Reply {
        let open = self.open();
        let at = now();
        let (week, off) = (week::now(&self.home, &self.data, at), guard::person(&self.data).is_off(at));
        let stopped = rival::stopped(&open.iter().map(|r| r.pid).collect::<Vec<_>>());
        let one = |r: &Running| {
            let mut v = serde_json::to_value(r).unwrap_or_default();
            let log = own::log(&self.home, &r.id).unwrap_or_default();
            let cwd = self.last.projects.iter().find(|p| Some(&p.id) == r.project.as_ref()).map(|p| p.cwd.clone()).unwrap_or_default();
            let (context, model) = guard::context(&log);
            let (helpers, begun) = guard::helpers(&log.with_extension(""));
            v["context"] = json!(context);
            v["model"] = json!(model);
            v["helpers"] = json!(helpers);
            v["begun"] = json!(begun);
            v["alone"] = json!(rival::is_run(&self.home, r.pid));
            v["stopped"] = json!(stopped.contains(&r.pid));
            v["held"] = json!(guard::held(&self.data, &r.id));
            let rules = guard::Rules::for_session(&self.home, &self.data, &cwd, &r.id);
            v["line"] = json!(week::parts(week.as_ref(), at, &rules, off, true, context, helpers));
            v["rules"] = json!(rules);
            v
        };
        Ok(open.iter().map(one).collect())
    }

    fn spend(&self, hours: &str) -> Reply {
        const SHOWN: usize = 30;
        let hours: i64 = hours.parse().ok().filter(|h| (1..=168).contains(h)).ok_or("How many hours?")?;
        self.spending.read_on(&self.home, &self.data, 60);
        let all = self.spending.since(now() - hours * 3600);
        let sum = |f: fn(&crate::spend::Slot) -> u64| all.iter().map(|s| f(&s.sum)).sum::<u64>();
        Ok(json!({"read_at": self.spending.read_at(), "count": all.len(), "tokens": sum(|s| s.tokens), "wasted": sum(|s| s.wasted), "idle": sum(|s| s.idle), "answers": sum(|s| s.answers), "sessions": &all[..all.len().min(SHOWN)]}))
    }

    /// Once an hour, if the person wants it: which session wasted most. Called by the app while it is open.
    pub fn hourly(&mut self) {
        let wanted = layers(&self.home, "").own(&Ref::new(crate::controls::Control::Limit, limits::HOURLY)) == State::On;
        if !wanted {
            self.word = now();
            return;
        }
        // Read a little ahead of the hour, so that nobody waits for it.
        if now() - self.word >= 3300 {
            self.spending.read_on(&self.home, &self.data, 400);
        }
        if now() - self.word >= 3600 {
            self.word = now();
            if let Some(w) = self.spending.word(now()) {
                week::tell("Wavethunder", &w);
            }
        }
    }

    /// What only a person decides. It counts at once, so it does not wait for Apply.
    fn person(&self, body: &Value) -> Reply {
        let session = || body["session"].as_str().filter(|s| own::is_id(s)).map(str::to_string).ok_or_else(|| "Which session?".to_string());
        let at = now();
        match body["what"].as_str() {
            // Minutes. 0: until it is switched on again. Nothing: on.
            Some("off") => {
                let minutes = body["minutes"].as_i64().map(|m| m.clamp(0, 7 * 1440));
                guard::change(&self.data, at, |p| p.off = minutes.map(|m| if m == 0 { 0 } else { at + m * 60 }))
            }
            Some("first") => {
                let who = if body["session"].is_null() { None } else { Some(session()?) };
                guard::change(&self.data, at, |p| p.first = who)
            }
            Some("pass") => {
                let who = session()?;
                let calls = body["calls"].as_u64().unwrap_or(10).min(30) as u32;
                guard::change(&self.data, at, |p| {
                    p.passes.insert(who, guard::Pass { calls, until: at + 30 * 60 });
                })
            }
            _ => Err("What should change?".into()),
        }
        .and_then(value)
    }

    /// Lets a run go on that another program stopped. Only that, and only a run without a person.
    fn wake(&self, session: &str) -> Reply {
        let r = self.open().into_iter().find(|r| r.id == session).ok_or("That run has ended.")?;
        if !rival::is_run(&self.home, r.pid) {
            return Err("Only a run without a person can be woken from here.".into());
        }
        rival::go_on(r.pid).and_then(|()| self.watched())
    }

    fn news(&mut self) -> Reply {
        let news = news::news(&self.home, &self.last.projects, &mut self.store, now())?;
        self.fresh = Some((self.eye.stamp, news::count(&news.items, &self.last.projects)));
        value(news)
    }

    /// The newest answer for one setup, and whether one is on its way for any.
    fn advice(&mut self, setup: &str) -> Reply {
        if let Some(answer) = self.job.as_mut().and_then(|j| j.answer(now())) {
            let of = self.job.take().map(|j| j.setup.clone()).unwrap_or_default();
            match answer {
                Ok(a) => self.store.save_advice(&of, &a)?,
                Err(e) => self.unanswered = Some((of, e)),
            }
        }
        let id = |path: &str| if path.is_empty() { Some("") } else { self.last.projects.iter().find(|p| p.cwd.to_string_lossy() == path).map(|p| p.id.as_str()) };
        let say = |a: Advice| {
            let tips: Vec<Value> = a.tips.iter().map(|t| json!({"control": t.what.control, "key": t.what.key, "act": t.act.as_str(), "why": t.why, "keep": t.keep.iter().filter_map(|p| id(p)).collect::<Vec<_>>()})).collect();
            json!({"tool": a.tool.as_str(), "model": a.model, "made_at": a.made_at, "summary": a.summary, "tokens_in": a.tokens_in, "tokens_out": a.tokens_out, "tips": tips})
        };
        Ok(json!({
            "tools": advice::tools(&self.home),
            "asking": self.job.as_ref().map(|j| json!({"setup": id(&j.setup), "tool": j.tool.as_str(), "since": j.since})),
            "problem": self.unanswered.as_ref().filter(|u| u.0 == setup).map(|u| &u.1),
            "advice": self.store.advice(setup)?.map(say),
        }))
    }

    fn question(&mut self, id: &str) -> Result<advice::Question, String> {
        match self.last.projects.iter().find(|p| p.id == id) {
            Some(p) => advice::about_project(&self.home, p, &self.last.projects, &mut self.store),
            None => advice::about_all(&self.home, &self.last.projects, &mut self.store),
        }
    }

    /// The limits of one setup, and what its sessions did. For the global setup: those of every project.
    fn limits(&self, id: &str) -> Reply {
        let setup = self.setup(id)?;
        let logs = self.home.join(".claude/projects");
        let dirs: Vec<PathBuf> = self.last.projects.iter().filter(|p| id.is_empty() || p.id == id).map(|p| logs.join(&p.id)).collect();
        let l = layers(&self.home, &setup);
        let past = limits::past(&dirs, &self.known.seen);
        self.known.keep(&self.data);
        Ok(json!({"limits": limits::set(&l), "saved": limits::saved(&l), "first": limits::first(&l), "past": past}))
    }

    /// Every session with a setup of its own, and how it is started or continued.
    fn owns(&self) -> Reply {
        let one = |o: &own::Own| {
            let started = own::started(&self.home, &o.session);
            let project = self.last.projects.iter().find(|p| p.cwd.to_string_lossy() == o.setup).map(|p| p.id.as_str());
            json!({"session": o.session, "project": project, "made_at": o.made_at, "started": started, "command": own::command(&self.data, o, started), "picks": o.picks})
        };
        Ok(self.store.owns()?.iter().map(one).collect())
    }

    fn report(&self) -> Reply {
        let mut v = value(&self.last)?;
        v["drafts"] = self.drafts()?;
        v["versions"] = self.versions()?;
        v["here"] = json!(self.store.place()?.here);
        v["next"] = json!(next(&self.store)?);
        // Everything each setup sets itself, so a reset knows what to clear.
        let mut set = serde_json::Map::new();
        for (id, path) in std::iter::once((String::new(), String::new())).chain(self.last.projects.iter().filter(|p| p.exists).map(|p| (p.id.clone(), p.cwd.to_string_lossy().into_owned()))) {
            let own = layers(&self.home, &path).set();
            if !own.is_empty() {
                set.insert(id, own.iter().map(|(r, s)| json!({"control": r.control, "key": r.key, "state": s})).collect());
            }
        }
        v["set"] = Value::Object(set);
        Ok(v)
    }

    /// The newest versions first. Numbers count all of them.
    fn versions(&self) -> Reply {
        let all = self.store.versions()?;
        let in_force = self.store.path(self.store.place()?.here)?;
        let number = |id: i64| all.iter().position(|v| v.id == id).map(|i| i + 1);
        let change = |c: &Change| {
            let known = self.last.projects.iter().find(|p| p.cwd.to_string_lossy() == c.setup);
            let name = if c.setup.is_empty() { "Global setup".to_string() } else { known.map_or_else(|| Path::new(&c.setup).file_name().unwrap_or_default().to_string_lossy().into_owned(), |p| p.name.clone()) };
            let files: Vec<Value> = c.files.iter().map(|f| json!({"path": catalog::short(Path::new(&f.path), &self.home), "grew": f.grew / 4})).collect();
            json!({"id": c.id, "setup": if c.setup.is_empty() { Some("") } else { known.map(|p| p.id.as_str()) }, "name": name, "items": c.items, "files": files})
        };
        Ok(all.iter().rev().take(VERSIONS_SHOWN).map(|v| json!({"id": v.id, "number": number(v.id), "at": v.made_at, "undone": !in_force.contains(&v.id), "undoes": v.undoes.and_then(number), "outside": v.outside, "changes": v.changes.iter().map(change).collect::<Vec<_>>()})).collect())
    }

    /// A text the person opened. Only files the listing of that setup names can be asked for, so a
    /// path from the browser never decides what is read or written.
    fn text_file(&mut self, id: &str, file: &str, to_write: bool) -> Result<(PathBuf, String, bool), String> {
        let project = self.project(id)?.map(|p| p.id.clone());
        let project = self.last.projects.iter().find(|p| Some(&p.id) == project.as_ref());
        let setup = catalog::setup(&self.home, project, &self.last.projects, &mut self.store)?;
        let known = setup.entries.iter().find(|e| e.file.as_deref() == Some(file) && (e.editable || !to_write));
        let path = PathBuf::from(catalog::long(file, &self.home));
        let global = known.ok_or("That text cannot be opened here.")?.scope == Scope::Global;
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > TEXT_LIMIT {
            return Err("That file is too large to show here.".into());
        }
        let text = fs::read_to_string(&path).map_err(|_| "That file is not plain text.")?;
        Ok((path, text, global))
    }

    fn detail(&mut self, id: &str) -> Reply {
        self.setup(id)?;
        let project = self.last.projects.iter().find(|p| p.id == id);
        let mut v = value(catalog::setup(&self.home, project, &self.last.projects, &mut self.store)?)?;
        // Folders of one repository share their settings: say so, since a change reaches them all.
        let shared = |root: &dyn Fn(&Path) -> PathBuf| project.map_or_else(Vec::new, |p| self.sharing(p, root));
        v["shared_with"] = value(shared(&|d| settings_root(d, &self.home)))?;
        v["servers_shared_with"] = value(shared(&main_folder))?;
        Ok(v)
    }

    /// The other folders that share `p`'s main folder, also those without a session yet.
    fn sharing(&self, p: &Project, root: &dyn Fn(&Path) -> PathBuf) -> Vec<String> {
        let main = root(&p.cwd);
        let known: Vec<&Project> = self.last.projects.iter().filter(|x| x.exists && root(&x.cwd) == main).collect();
        let mut out: Vec<String> = known.iter().filter(|x| x.id != p.id).map(|x| x.name.clone()).collect();
        let trees = fs::read_dir(main.join(".git/worktrees")).into_iter().flatten().flatten().filter_map(|e| {
            let file = fs::read_to_string(e.path().join("gitdir")).ok()?;
            Path::new(file.trim()).parent().map(Path::to_path_buf)
        });
        for d in std::iter::once(main.clone()).chain(trees.filter(|d| root(d) == main)) {
            if d.is_dir() && !known.iter().any(|x| x.cwd == d) {
                out.extend(d.file_name().map(|n| n.to_string_lossy().into_owned()));
            }
        }
        out
    }

    pub fn post(&mut self, path: &str, body: &Value) -> Option<Reply> {
        let id = body["setup"].as_str().unwrap_or_default().to_string();
        // Missing is not the same as global.
        let setup = if body["setup"].is_string() { self.setup(&id) } else { Err("Which setup?".into()) };
        let tool = || body["tool"].as_str().and_then(Tool::parse).ok_or_else(|| "Claude or Codex?".to_string());
        Some(match path {
            "/api/looked" => body["at"].as_i64().filter(|t| *t <= now()).ok_or_else(|| "Up to when?".to_string()).and_then(|t| self.store.look(t)).and_then(|()| self.news()),
            "/api/advice-show" => setup.and_then(|_| tool()).and_then(|t| value(self.question(&id)?.preview(t))),
            "/api/advice-ask" => setup.and_then(|s| {
                let tool = tool()?;
                if self.job.is_some() {
                    return Err("One question is being answered already.".into());
                }
                let question = self.question(&id)?;
                self.unanswered = None;
                self.job = Some(advice::ask(&self.home, &self.data, &s, tool, question, now())?);
                self.advice(&s)
            }),
            "/api/advice-stop" => setup.and_then(|s| {
                self.job = None;
                self.advice(&s)
            }),
            "/api/draft" => setup.and_then(|s| {
                let picks: Vec<Pick> = serde_json::from_value(body["picks"].clone()).map_err(|_| "Those choices could not be read.")?;
                choose(&self.home, &mut self.store, &s, picks.into_iter().map(|p| (p.what, p.state)).collect())?;
                Ok(Value::Null)
            }),
            "/api/own" => setup.and_then(|s| {
                let picks: Vec<Pick> = serde_json::from_value(body["picks"].clone()).map_err(|_| "Those choices could not be read.")?;
                let session = body["session"].as_str().ok_or("Which session?")?;
                own::choose(&self.home, &self.data, &mut self.store, &s, session, picks.into_iter().map(|p| (p.what, p.state)).collect())?;
                self.owns()
            }),
            "/api/guard-own" => self.person(body),
            "/api/guard-ask" => week::ask(&self.data).map(|()| Value::Null),
            "/api/guard-wake" => self.wake(body["session"].as_str().unwrap_or_default()),
            "/api/own-forget" => body["session"].as_str().ok_or_else(|| "Which session?".to_string()).and_then(|s| own::forget(&self.data, &self.store, s)).and_then(|()| self.owns()),
            "/api/apply" => {
                let ids: Vec<String> = body["setups"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
                let paths = ids.iter().map(|i| self.setup(i)).collect::<Result<Vec<_>, _>>();
                paths.and_then(|p| if p.is_empty() { Err("Which setup?".into()) } else { value(apply_all(&self.home, &self.data, &mut self.store, &p)?) })
            }
            "/api/text" => setup.and_then(|_| {
                let (_, text, _) = self.text_file(&id, body["file"].as_str().unwrap_or_default(), false)?;
                Ok(json!({"text": text}))
            }),
            "/api/edit" => setup.and_then(|s| {
                let (was, text) = (body["was"].as_str().ok_or("Which text?")?, body["text"].as_str().ok_or("Which text?")?);
                let (path, _, global) = self.text_file(&id, body["file"].as_str().unwrap_or_default(), true)?;
                value(edit(&self.home, &self.data, &mut self.store, if global { "" } else { &s }, &path, was, text)?)
            }),
            "/api/compare" => body["change"].as_i64().ok_or_else(|| "Which change?".to_string()).and_then(|c| {
                let texts = self.store.edited(c)?.into_iter().map(|p| self.store.text(c, &p).map(|(before, after)| json!({"path": catalog::short(Path::new(&p), &self.home), "before": before, "after": after})));
                texts.collect()
            }),
            "/api/goto" => body["version"].as_i64().ok_or_else(|| "Which version?".to_string()).and_then(|v| value(go_to(&self.home, &self.data, &mut self.store, v)?)),
            // The button named a version, so nothing else may be undone or put back.
            "/api/undo" | "/api/redo" if self.store.place().is_ok_and(|p| body["here"].as_i64() != Some(p.here)) => Err("Something was changed in another window meanwhile. The list is up to date again, so look and press once more.".into()),
            "/api/undo" => undo(&self.home, &self.data, &mut self.store).and_then(value),
            "/api/redo" => redo(&self.home, &self.data, &mut self.store).and_then(value),
            "/api/undo-only" => body["version"].as_i64().ok_or_else(|| "Which version?".to_string()).and_then(|v| value(undo_only(&self.home, &self.data, &mut self.store, v)?)),
            _ => return None,
        })
    }
}
