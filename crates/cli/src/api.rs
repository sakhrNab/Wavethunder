//! What the screens can ask for. Setups are named by project id; '' is the global setup.
//! A folder path never comes from the browser: ids are looked up in the last scan.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};
use wavethunder_core::{
    Project, Report,
    apply::{apply, choose, data_dir, recover, undo},
    catalog,
    controls::{Ref, State, main_folder, settings_root},
    scan,
    store::Store,
};

pub struct Api {
    home: PathBuf,
    data: PathBuf,
    store: Store,
    last: Report,
}

type Reply = Result<Value, String>;

#[derive(Deserialize)]
struct Pick {
    #[serde(flatten)]
    what: Ref,
    /// `null` forgets the choice.
    state: Option<State>,
}

fn value(v: impl Serialize) -> Reply {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

impl Api {
    pub fn new(home: PathBuf) -> Result<Self, String> {
        let data = data_dir(&home);
        let mut store = Store::open(&data.join("wavethunder.db"))?;
        recover(&home, &mut store);
        // The page asks for a scan first thing, so opening does not wait for one.
        Ok(Self { last: Report { generated: 0, projects: Vec::new(), features: wavethunder_core::editions::FEATURES }, home, data, store })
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
                self.last = scan(&self.home);
                self.report()
            }
            ("/api/setup", id) => self.detail(id),
            _ => return None,
        })
    }

    fn report(&self) -> Reply {
        let mut v = value(&self.last)?;
        v["drafts"] = self.drafts()?;
        Ok(v)
    }

    fn detail(&mut self, id: &str) -> Reply {
        let path = self.setup(id)?;
        let project = self.last.projects.iter().find(|p| p.id == id);
        let mut v = value(catalog::setup(&self.home, project, &self.last.projects, &mut self.store)?)?;
        v["history"] = value(self.store.history(&path)?)?;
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
        Some(match path {
            "/api/draft" => setup.and_then(|s| {
                let picks: Vec<Pick> = serde_json::from_value(body["picks"].clone()).map_err(|_| "Those choices could not be read.")?;
                choose(&self.home, &mut self.store, &s, picks.into_iter().map(|p| (p.what, p.state)).collect())?;
                Ok(Value::Null)
            }),
            "/api/apply" => setup.and_then(|s| value(apply(&self.home, &self.data, &mut self.store, &s)?)),
            "/api/undo" => body["change"].as_i64().ok_or_else(|| "Which change?".to_string()).and_then(|c| value(undo(&self.home, &self.data, &self.store, c)?)),
            _ => return None,
        })
    }
}
