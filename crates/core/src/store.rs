//! Wavethunder's own memory, in one SQLite file on this computer.
//!
//! What it keeps: the setups it knows, the things that can be switched, choices not applied yet, and
//! every applied change with its value before and after. Claude Code's files stay the truth for what
//! is switched on now, so they are read each time and never copied in here.

use crate::controls::{Control, Old, Ref, State};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::Serialize;
use std::{collections::BTreeMap, fs, path::Path, time::Duration};

/// One step per version; never edit a step that has shipped, add the next one.
const STEPS: &[&str] = &["
CREATE TABLE setups (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,             -- project folder, or '' for the global setup
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE resources (
  id INTEGER PRIMARY KEY,
  control TEXT NOT NULL CHECK (control IN ('skill','plugin','server','mcpjson','instructions','memory','hooks','agent')),
  key TEXT NOT NULL,                     -- the exact name Claude Code uses
  UNIQUE (control, key)
) STRICT;

CREATE TABLE drafts (                    -- chosen, not applied yet
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  state TEXT NOT NULL CHECK (state IN ('inherit','on','name','manual','off')),
  chosen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (setup_id, resource_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE changes (                   -- one press of Apply, for one setup
  id INTEGER PRIMARY KEY,
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  applied_at INTEGER NOT NULL DEFAULT (unixepoch()),
  undone_at INTEGER
) STRICT;
CREATE INDEX changes_by_setup ON changes(setup_id, id DESC);

CREATE TABLE change_items (
  change_id INTEGER NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  before TEXT NOT NULL CHECK (before IN ('inherit','on','name','manual','off')),
  after TEXT NOT NULL CHECK (after IN ('inherit','on','name','manual','off')),
  PRIMARY KEY (change_id, resource_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE sessions (                  -- measured once, re-read only when the log file changes
  id TEXT PRIMARY KEY,
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  start_tokens INTEGER,                  -- NULL when the session never got a reply
  claude_version TEXT,
  file_bytes INTEGER NOT NULL,
  file_modified INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX sessions_by_setup ON sessions(setup_id, file_modified DESC);
", "
ALTER TABLE change_items ADD COLUMN old TEXT;          -- exactly what stood in the file, as JSON
ALTER TABLE change_items ADD COLUMN undone_at INTEGER; -- each switch is undone on its own
UPDATE change_items SET undone_at = (SELECT undone_at FROM changes WHERE id = change_id);
ALTER TABLE changes DROP COLUMN undone_at;
-- 0 while the files are being written; checked against the files afterwards, also after a crash
ALTER TABLE changes ADD COLUMN settled INTEGER NOT NULL DEFAULT 1 CHECK (settled IN (0, 1));
"];

pub struct Store {
    db: Connection,
}

#[derive(Debug, Serialize)]
pub struct Change {
    pub id: i64,
    pub applied_at: i64,
    pub undone: bool,
    pub items: Vec<ChangeItem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChangeItem {
    #[serde(flatten)]
    pub what: Ref,
    pub before: State,
    pub after: State,
    #[serde(skip)]
    pub old: Option<Old>,
    pub undone: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Session {
    pub id: String,
    pub start_tokens: Option<i64>,
    pub claude_version: Option<String>,
    pub file_bytes: i64,
    pub file_modified: i64,
}

type Res<T> = Result<T, String>;
fn say(e: rusqlite::Error) -> String {
    format!("Wavethunder's own database had a problem: {e}")
}

impl Store {
    pub fn open(file: &Path) -> Res<Self> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
        }
        let db = Connection::open(file).map_err(say)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(file, fs::Permissions::from_mode(0o600));
        }
        Self::prepare(db)
    }

    pub fn in_memory() -> Res<Self> {
        Self::prepare(Connection::open_in_memory().map_err(say)?)
    }

    fn prepare(mut db: Connection) -> Res<Self> {
        db.busy_timeout(Duration::from_secs(5)).map_err(say)?;
        db.pragma_update(None, "journal_mode", "WAL").map_err(say)?;
        db.pragma_update(None, "foreign_keys", true).map_err(say)?;
        let at: usize = db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).map_err(say)?.try_into().unwrap_or(0);
        if at > STEPS.len() {
            return Err("This database was made by a newer Wavethunder. Update the app to open it.".into());
        }
        for (i, step) in STEPS.iter().enumerate().skip(at) {
            let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(say)?;
            // Another window may have done this step while we waited.
            if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).map_err(say)? == i as i64 {
                tx.execute_batch(step).map_err(say)?;
                tx.pragma_update(None, "user_version", (i + 1) as i64).map_err(say)?;
            }
            tx.commit().map_err(say)?;
        }
        Ok(Self { db })
    }

    /// Saves choices. `None` forgets a choice.
    pub fn draft(&mut self, setup: &str, picks: &[(Ref, Option<State>)]) -> Res<()> {
        let tx = self.db.transaction().map_err(say)?;
        let s = setup_id(&tx, setup)?;
        for (r, state) in picks {
            let id = resource_id(&tx, r)?;
            match state {
                Some(st) => tx.execute(
                    "INSERT INTO drafts (setup_id, resource_id, state) VALUES (?1, ?2, ?3)
                     ON CONFLICT DO UPDATE SET state = excluded.state, chosen_at = unixepoch()",
                    params![s, id, st.as_str()],
                ),
                None => tx.execute("DELETE FROM drafts WHERE setup_id = ?1 AND resource_id = ?2", params![s, id]),
            }
            .map_err(say)?;
        }
        tx.commit().map_err(say)
    }

    pub fn discard(&self, setup: &str) -> Res<()> {
        self.db.execute("DELETE FROM drafts WHERE setup_id = (SELECT id FROM setups WHERE path = ?1)", [setup]).map_err(say).map(|_| ())
    }

    /// Choices waiting, for every setup.
    pub fn drafts(&self) -> Res<BTreeMap<String, BTreeMap<Ref, State>>> {
        let mut q = self
            .db
            .prepare("SELECT s.path, r.control, r.key, d.state FROM drafts d JOIN setups s ON s.id = d.setup_id JOIN resources r ON r.id = d.resource_id")
            .map_err(say)?;
        let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, get_ref(r, 1)?, get_state(r, 3)?))).map_err(say)?;
        let mut out: BTreeMap<String, BTreeMap<Ref, State>> = BTreeMap::new();
        for row in rows {
            let (path, r, s) = row.map_err(say)?;
            out.entry(path).or_default().insert(r, s);
        }
        Ok(out)
    }

    /// Notes what is about to be written, before it is. Adds to `change` when one press of Apply
    /// touches a second file.
    pub fn record(&mut self, change: Option<i64>, setup: &str, items: &[ChangeItem]) -> Res<i64> {
        let tx = self.db.transaction().map_err(say)?;
        let change = match change {
            Some(c) => c,
            None => {
                let s = setup_id(&tx, setup)?;
                tx.execute("INSERT INTO changes (setup_id, settled) VALUES (?1, 0)", [s]).map_err(say)?;
                tx.last_insert_rowid()
            }
        };
        for i in items {
            let id = resource_id(&tx, &i.what)?;
            let old = i.old.as_ref().map(serde_json::to_string).transpose().map_err(|e| e.to_string())?;
            tx.execute(
                "INSERT INTO change_items (change_id, resource_id, before, after, old) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT DO UPDATE SET before = excluded.before, old = excluded.old",
                params![change, id, i.before.as_str(), i.after.as_str(), old],
            )
            .map_err(say)?;
        }
        tx.commit().map_err(say)?;
        Ok(change)
    }

    /// Keeps the items that really are in the files, and clears the choices they carried out. A
    /// choice made since then stays.
    pub fn settle(&mut self, change: i64, kept: &[ChangeItem]) -> Res<()> {
        let all = self.items(change)?;
        let tx = self.db.transaction().map_err(say)?;
        for i in &all {
            let id = resource_id(&tx, &i.what)?;
            if kept.iter().any(|x| x.what == i.what) {
                tx.execute("DELETE FROM drafts WHERE setup_id = (SELECT setup_id FROM changes WHERE id = ?1) AND resource_id = ?2 AND state = ?3", params![change, id, i.after.as_str()])
            } else {
                tx.execute("DELETE FROM change_items WHERE change_id = ?1 AND resource_id = ?2", params![change, id])
            }
            .map_err(say)?;
        }
        tx.execute("DELETE FROM changes WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM change_items WHERE change_id = ?1)", [change]).map_err(say)?;
        tx.execute("UPDATE changes SET settled = 1 WHERE id = ?1", [change]).map_err(say)?;
        tx.commit().map_err(say)
    }

    /// Changes whose writing was cut short, in one setup or in all, at least `age` seconds old.
    pub fn unsettled(&self, setup: Option<&str>, age: i64) -> Res<Vec<i64>> {
        let mut q = self
            .db
            .prepare("SELECT c.id FROM changes c JOIN setups s ON s.id = c.setup_id WHERE c.settled = 0 AND c.applied_at <= unixepoch() - ?1 AND (?2 IS NULL OR s.path = ?2) ORDER BY c.id")
            .map_err(say)?;
        q.query_map(params![age, setup], |r| r.get(0)).and_then(Iterator::collect).map_err(say)
    }

    pub fn undone(&self, change: i64, which: &[Ref]) -> Res<()> {
        for r in which {
            self.db
                .execute(
                    "UPDATE change_items SET undone_at = unixepoch() WHERE change_id = ?1 AND resource_id = (SELECT id FROM resources WHERE control = ?2 AND key = ?3)",
                    params![change, r.control.as_str(), r.key],
                )
                .map_err(say)?;
        }
        Ok(())
    }

    pub fn items(&self, change: i64) -> Res<Vec<ChangeItem>> {
        let mut q = self
            .db
            .prepare_cached("SELECT r.control, r.key, i.before, i.after, i.old, i.undone_at IS NOT NULL FROM change_items i JOIN resources r ON r.id = i.resource_id WHERE i.change_id = ?1 ORDER BY r.control, r.key")
            .map_err(say)?;
        q.query_map([change], |r| {
            let old: Option<String> = r.get(4)?;
            Ok(ChangeItem { what: get_ref(r, 0)?, before: get_state(r, 2)?, after: get_state(r, 3)?, old: old.and_then(|t| serde_json::from_str(&t).ok()), undone: r.get(5)? })
        })
        .and_then(Iterator::collect)
        .map_err(say)
    }

    pub fn history(&self, setup: &str) -> Res<Vec<Change>> {
        let mut q = self
            .db
            .prepare("SELECT c.id, c.applied_at FROM changes c JOIN setups s ON s.id = c.setup_id WHERE s.path = ?1 AND c.settled = 1 ORDER BY c.id DESC LIMIT 50")
            .map_err(say)?;
        let heads: Vec<(i64, i64)> = q.query_map([setup], |r| Ok((r.get(0)?, r.get(1)?))).and_then(Iterator::collect).map_err(say)?;
        heads
            .into_iter()
            .map(|(id, applied_at)| {
                let items = self.items(id)?;
                Ok(Change { id, applied_at, undone: items.iter().all(|i| i.undone), items })
            })
            .collect()
    }

    /// The folder a change belongs to.
    pub fn change_setup(&self, change: i64) -> Res<Option<String>> {
        self.db.query_row("SELECT s.path FROM changes c JOIN setups s ON s.id = c.setup_id WHERE c.id = ?1", [change], |r| r.get(0)).optional().map_err(say)
    }

    pub fn session(&self, id: &str) -> Res<Option<Session>> {
        self.db.query_row("SELECT id, start_tokens, claude_version, file_bytes, file_modified FROM sessions WHERE id = ?1", [id], get_session).optional().map_err(say)
    }

    pub fn save_sessions(&mut self, setup: &str, list: &[Session]) -> Res<()> {
        let tx = self.db.transaction().map_err(say)?;
        let s = setup_id(&tx, setup)?;
        for x in list {
            tx.execute(
                "INSERT INTO sessions VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (id) DO UPDATE SET
                   setup_id = excluded.setup_id, start_tokens = excluded.start_tokens, claude_version = excluded.claude_version,
                   file_bytes = excluded.file_bytes, file_modified = excluded.file_modified",
                params![x.id, s, x.start_tokens, x.claude_version, x.file_bytes, x.file_modified],
            )
            .map_err(say)?;
        }
        tx.commit().map_err(say)
    }
}

fn setup_id(tx: &Transaction, path: &str) -> Res<i64> {
    tx.execute("INSERT INTO setups (path) VALUES (?1) ON CONFLICT DO NOTHING", [path]).map_err(say)?;
    tx.query_row("SELECT id FROM setups WHERE path = ?1", [path], |r| r.get(0)).map_err(say)
}

fn resource_id(tx: &Transaction, r: &Ref) -> Res<i64> {
    let p = params![r.control.as_str(), r.key];
    tx.execute("INSERT INTO resources (control, key) VALUES (?1, ?2) ON CONFLICT DO NOTHING", p).map_err(say)?;
    tx.query_row("SELECT id FROM resources WHERE control = ?1 AND key = ?2", p, |r| r.get(0)).map_err(say)
}

fn get_ref(r: &rusqlite::Row, at: usize) -> rusqlite::Result<Ref> {
    let word: String = r.get(at)?;
    let control = Control::parse(&word).ok_or(rusqlite::Error::InvalidQuery)?;
    Ok(Ref { control, key: r.get(at + 1)? })
}

fn get_state(r: &rusqlite::Row, at: usize) -> rusqlite::Result<State> {
    let word: String = r.get(at)?;
    State::parse(&word).ok_or(rusqlite::Error::InvalidQuery)
}

fn get_session(r: &rusqlite::Row) -> rusqlite::Result<Session> {
    Ok(Session { id: r.get(0)?, start_tokens: r.get(1)?, claude_version: r.get(2)?, file_bytes: r.get(3)?, file_modified: r.get(4)? })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choices_belong_to_one_setup_and_the_last_one_counts() {
        let mut s = Store::in_memory().unwrap();
        let r = Ref::new(Control::Skill, "x");
        s.draft("/a", &[(r.clone(), Some(State::Name))]).unwrap();
        s.draft("/a", &[(r.clone(), Some(State::Off))]).unwrap();
        s.draft("/b", &[(r.clone(), Some(State::On))]).unwrap();
        let d = s.drafts().unwrap();
        assert_eq!((d["/a"][&r], d["/b"][&r]), (State::Off, State::On));
        s.discard("/a").unwrap();
        assert_eq!(s.drafts().unwrap().keys().collect::<Vec<_>>(), ["/b"]);
    }

    #[test]
    fn applying_moves_a_choice_into_the_history() {
        let mut s = Store::in_memory().unwrap();
        let r = Ref::new(Control::Hooks, "all");
        s.draft("/a", &[(r.clone(), Some(State::Off))]).unwrap();
        let item = ChangeItem { what: r.clone(), before: State::Inherit, after: State::Off, old: None, undone: false };
        let id = s.record(None, "/a", std::slice::from_ref(&item)).unwrap();
        assert!(s.history("/a").unwrap().is_empty() && s.drafts().unwrap().len() == 1, "not before the file is checked");
        s.draft("/a", &[(r.clone(), Some(State::On))]).unwrap();
        s.settle(id, std::slice::from_ref(&item)).unwrap();
        assert_eq!(s.drafts().unwrap()["/a"][&r], State::On, "a newer choice stays");
        let lost = s.record(None, "/a", &[item]).unwrap();
        s.settle(lost, &[]).unwrap();
        s.undone(id, &[r]).unwrap();
        let h = s.history("/a").unwrap();
        assert_eq!((h.len(), h[0].undone, h[0].items[0].before), (1, true, State::Inherit));
    }

    #[test]
    fn choices_survive_closing_the_app_and_the_tables_are_made_once() {
        let file = std::env::temp_dir().join(format!("wavethunder-test-{}.db", std::process::id()));
        let r = Ref::new(Control::Agent, "a");
        Store::open(&file).unwrap().draft("/a", &[(r.clone(), Some(State::Off))]).unwrap();
        assert_eq!(Store::open(&file).unwrap().drafts().unwrap()["/a"][&r], State::Off);
        for end in ["db", "db-wal", "db-shm"] {
            let _ = fs::remove_file(file.with_extension(end));
        }
    }
}
