//! Wavethunder's own memory, in one SQLite file on this computer.
//!
//! What it keeps: the setups it knows, the things that can be switched, choices not applied yet, and
//! every applied change with its value or text before and after. Claude Code's files stay the truth for what
//! is switched on now, so they are read each time and never copied in here.

use crate::{advice::{Act, Advice, Tip, Tool}, controls::{Control, Old, Ref, State}, own::{Own, Pick}};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::Serialize;
use std::{collections::{BTreeMap, BTreeSet}, fs, path::Path, time::Duration};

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
", "
CREATE TABLE versions (                  -- one press of Apply or Save, over one or many setups
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES versions(id),  -- the version it was made on; none for the first
  undoes_id INTEGER REFERENCES versions(id),  -- set when it only takes back that one
  made_at INTEGER NOT NULL DEFAULT (unixepoch()),
  -- 0 while the files are being written; checked against the files afterwards, also after a crash
  settled INTEGER NOT NULL DEFAULT 0 CHECK (settled IN (0, 1))
) STRICT;
INSERT INTO versions (id, parent_id, made_at, settled)
  SELECT c.id, (SELECT max(i.change_id) FROM change_items i JOIN changes p ON p.id = i.change_id WHERE p.id < c.id AND p.settled = 1 AND i.undone_at IS NULL), c.applied_at, c.settled FROM changes c ORDER BY c.id;
CREATE TABLE place (                     -- one row: where the person is among the versions
  one INTEGER PRIMARY KEY CHECK (one = 1),
  here INTEGER REFERENCES versions(id),  -- none: before the first
  line INTEGER REFERENCES versions(id),  -- the end of the line that Redo follows
  going INTEGER                          -- where the files are being taken right now, 0 for before the first
) STRICT;
INSERT INTO place SELECT 1, max(i.change_id), max(i.change_id), NULL FROM change_items i JOIN changes c ON c.id = i.change_id WHERE i.undone_at IS NULL AND c.settled = 1;
ALTER TABLE changes ADD COLUMN version_id INTEGER REFERENCES versions(id) ON DELETE CASCADE;
UPDATE changes SET version_id = id;
CREATE INDEX changes_by_version ON changes(version_id);
ALTER TABLE changes DROP COLUMN settled;
ALTER TABLE change_items DROP COLUMN undone_at;
ALTER TABLE change_items ADD COLUMN new TEXT;  -- exactly what stood in the file afterwards, as JSON

CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE change_files (              -- a text edited here, whole, before and after
  change_id INTEGER NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id),
  before TEXT NOT NULL,
  after TEXT NOT NULL,
  PRIMARY KEY (change_id, file_id)
) STRICT;

CREATE TABLE things (                    -- anything a session was seen to load
  id INTEGER PRIMARY KEY,
  item TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL
) STRICT;
CREATE TABLE session_things (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  thing_id INTEGER NOT NULL REFERENCES things(id),
  PRIMARY KEY (session_id, thing_id)
) STRICT, WITHOUT ROWID;
-- 0: not read yet, 1: its list is in session_things, 2: it has no complete list (for example resumed)
ALTER TABLE sessions ADD COLUMN started_at INTEGER;
ALTER TABLE sessions ADD COLUMN listed INTEGER NOT NULL DEFAULT 0 CHECK (listed IN (0, 1, 2));
", "
-- 1 when it only notes what was changed outside Wavethunder since the version before
ALTER TABLE versions ADD COLUMN outside INTEGER NOT NULL DEFAULT 0 CHECK (outside IN (0, 1));
ALTER TABLE place ADD COLUMN going_line INTEGER;       -- the line that will be followed once it arrives
ALTER TABLE change_items ADD COLUMN root TEXT;         -- the folder whose settings hold the switch; folders of one repository share it
", "
ALTER TABLE change_files ADD COLUMN real TEXT;         -- the file behind any link, as it was at that moment
", "
-- Limits: one more kind of switch, whose state is a value such as '=3'. SQLite cannot widen a check, so the
-- three tables that have one are made anew.
CREATE TABLE resources_new (
  id INTEGER PRIMARY KEY,
  control TEXT NOT NULL CHECK (control IN ('skill','plugin','server','mcpjson','instructions','memory','hooks','agent','limit')),
  key TEXT NOT NULL,                     -- the exact name Claude Code uses
  UNIQUE (control, key)
) STRICT;
INSERT INTO resources_new SELECT id, control, key FROM resources;
DROP TABLE resources;
ALTER TABLE resources_new RENAME TO resources;

CREATE TABLE drafts_new (                -- chosen, not applied yet
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  state TEXT NOT NULL CHECK (state IN ('inherit','on','name','manual','off') OR state GLOB '=*'),
  chosen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (setup_id, resource_id)
) STRICT, WITHOUT ROWID;
INSERT INTO drafts_new SELECT setup_id, resource_id, state, chosen_at FROM drafts;
DROP TABLE drafts;
ALTER TABLE drafts_new RENAME TO drafts;

CREATE TABLE change_items_new (
  change_id INTEGER NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  before TEXT NOT NULL CHECK (before IN ('inherit','on','name','manual','off','other') OR before GLOB '=*'),
  after TEXT NOT NULL CHECK (after IN ('inherit','on','name','manual','off','other') OR after GLOB '=*'),
  old TEXT,                              -- exactly what stood in the file before, as JSON
  new TEXT,                              -- and afterwards
  root TEXT,                             -- the folder whose settings hold the switch; folders of one repository share it
  PRIMARY KEY (change_id, resource_id)
) STRICT, WITHOUT ROWID;
INSERT INTO change_items_new SELECT change_id, resource_id, before, after, old, new, root FROM change_items;
DROP TABLE change_items;
ALTER TABLE change_items_new RENAME TO change_items;

CREATE TABLE own_sessions (              -- a session with a setup of its own, beside that of its project
  id INTEGER PRIMARY KEY,
  session TEXT NOT NULL UNIQUE,          -- the id Claude Code knows it by, or will once it is started
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  made_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE own_picks (
  own_id INTEGER NOT NULL REFERENCES own_sessions(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  state TEXT NOT NULL CHECK (state IN ('on','name','manual','off') OR state GLOB '=*'),
  chosen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (own_id, resource_id)
) STRICT, WITHOUT ROWID;
", "
ALTER TABLE session_things ADD COLUMN tokens INTEGER;   -- what it weighed at that start
-- 0: its log was read before weights were kept, so it is read once more while it is still there
ALTER TABLE sessions ADD COLUMN weighed INTEGER NOT NULL DEFAULT 0 CHECK (weighed IN (0, 1));

CREATE TABLE looked (                    -- one row, once the person confirmed what was new
  one INTEGER PRIMARY KEY CHECK (one = 1),
  at INTEGER NOT NULL
) STRICT;

CREATE TABLE advices (                   -- one answer of Claude or Codex
  id INTEGER PRIMARY KEY,
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,  -- the project, or '' for all of them at once
  tool TEXT NOT NULL CHECK (tool IN ('claude','codex')),
  model TEXT,
  made_at INTEGER NOT NULL DEFAULT (unixepoch()),
  summary TEXT NOT NULL,
  tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL
) STRICT;
CREATE TABLE advice_items (
  id INTEGER PRIMARY KEY,                -- in the order of the answer
  advice_id INTEGER NOT NULL REFERENCES advices(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  act TEXT NOT NULL CHECK (act IN ('off','name','manual','shorten')),
  why TEXT NOT NULL,
  UNIQUE (advice_id, resource_id)
) STRICT;
CREATE TABLE advice_keeps (              -- the projects that need it, when it is about all of them
  item_id INTEGER NOT NULL REFERENCES advice_items(id) ON DELETE CASCADE,
  setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, setup_id)
) STRICT, WITHOUT ROWID;
", "
-- The usage guard: our own hook and status line, a hook of another guard it takes the place of, and its jobs.
CREATE TABLE resources_new (
  id INTEGER PRIMARY KEY,
  control TEXT NOT NULL CHECK (control IN ('skill','plugin','server','mcpjson','instructions','memory','hooks','agent','limit','guard','hook','job')),
  key TEXT NOT NULL,                     -- the exact name Claude Code uses, or the system for a job
  UNIQUE (control, key)
) STRICT;
INSERT INTO resources_new SELECT id, control, key FROM resources;
DROP TABLE resources;
ALTER TABLE resources_new RENAME TO resources;
", "
-- Claude Code's own tools, and the tools of a server that only a rule can block.
CREATE TABLE resources_new (
  id INTEGER PRIMARY KEY,
  control TEXT NOT NULL CHECK (control IN ('skill','plugin','server','mcpjson','instructions','memory','hooks','agent','tool','limit','guard','hook','job')),
  key TEXT NOT NULL,                     -- the exact name Claude Code uses, or the system for a job
  UNIQUE (control, key)
) STRICT;
INSERT INTO resources_new SELECT id, control, key FROM resources;
DROP TABLE resources;
ALTER TABLE resources_new RENAME TO resources;
-- A token turned out to be 2.65 characters of text and not 4. Logs that are still there are read once more, now with
-- their tools; what is only known from here is corrected in place, so nothing seems to have grown.
UPDATE session_things SET tokens = CAST(round(tokens * 4 / 2.65) AS INTEGER);
UPDATE sessions SET weighed = 0;
"];

pub struct Store {
    db: Connection,
}

#[derive(Debug, Clone, Serialize)]
pub struct Version {
    pub id: i64,
    pub made_at: i64,
    pub undoes: Option<i64>,
    /// It only notes what was changed outside Wavethunder.
    pub outside: bool,
    pub changes: Vec<Change>,
}

/// What a version did in one setup.
#[derive(Debug, Clone, Serialize)]
pub struct Change {
    pub id: i64,
    pub setup: String,
    pub items: Vec<ChangeItem>,
    pub files: Vec<FileChange>,
}

/// Texts can be long and private, so lists carry only their growth in characters.
#[derive(Debug, Clone, Serialize)]
pub struct FileChange {
    pub path: String,
    /// The file behind any link when it was written. A link can point elsewhere by now.
    #[serde(skip)]
    pub real: Option<String>,
    pub grew: i64,
}

/// 0 stands for "before the first version".
#[derive(Debug, Clone, Copy)]
pub struct Place {
    pub here: i64,
    pub line: i64,
    /// Where the files are being taken right now, and the line that goes with it.
    pub going: Option<(i64, i64)>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Thing {
    pub item: String,
    pub kind: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChangeItem {
    #[serde(flatten)]
    pub what: Ref,
    pub before: State,
    pub after: State,
    /// Exactly what stood in the file, before and after.
    #[serde(skip)]
    pub old: Option<Old>,
    #[serde(skip)]
    pub new: Option<Old>,
    /// The folder whose settings hold it. Folders of one repository share theirs.
    #[serde(skip)]
    pub root: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Session {
    pub id: String,
    pub start_tokens: Option<i64>,
    pub started_at: Option<i64>,
    pub claude_version: Option<String>,
    pub file_bytes: i64,
    pub file_modified: i64,
    #[serde(skip)]
    pub listed: i64,
    /// Whether the weights of what it loaded were kept.
    #[serde(skip)]
    pub weighed: bool,
}

impl Session {
    pub fn begun(&self) -> i64 {
        self.started_at.unwrap_or(self.file_modified)
    }
}

/// What one session loaded: places in the list of things, each with its tokens where they are known.
pub type Weighed = Vec<(i64, Option<i64>)>;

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
        // Off while tables are made anew, as SQLite asks for: https://sqlite.org/lang_altertable.html#otheralter
        db.pragma_update(None, "foreign_keys", false).map_err(say)?;
        let at: usize = db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).map_err(say)?.try_into().unwrap_or(0);
        if at > STEPS.len() {
            return Err("This database was made by a newer Wavethunder. Update the app to open it.".into());
        }
        for (i, step) in STEPS.iter().enumerate().skip(at) {
            let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(say)?;
            // Another window may have done this step while we waited.
            if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).map_err(say)? == i as i64 {
                tx.execute_batch(step).map_err(say)?;
                if tx.prepare("PRAGMA foreign_key_check").and_then(|mut q| q.exists([])).map_err(say)? {
                    return Err("Wavethunder's own database does not fit together, so it was left as it is.".into());
                }
                tx.pragma_update(None, "user_version", (i + 1) as i64).map_err(say)?;
            }
            tx.commit().map_err(say)?;
        }
        db.pragma_update(None, "foreign_keys", true).map_err(say)?;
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
                    params![s, id, st.text()],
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

    /// Saves choices for one session. `None` forgets a choice.
    pub fn own_choose(&mut self, setup: &str, session: &str, picks: &[(Ref, Option<State>)]) -> Res<()> {
        let tx = self.db.transaction().map_err(say)?;
        let s = setup_id(&tx, setup)?;
        tx.execute("INSERT INTO own_sessions (session, setup_id) VALUES (?1, ?2) ON CONFLICT DO NOTHING", params![session, s]).map_err(say)?;
        let own: i64 = tx.query_row("SELECT id FROM own_sessions WHERE session = ?1", [session], |r| r.get(0)).map_err(say)?;
        for (r, state) in picks {
            let id = resource_id(&tx, r)?;
            match state {
                Some(st) => tx.execute(
                    "INSERT INTO own_picks (own_id, resource_id, state) VALUES (?1, ?2, ?3)
                     ON CONFLICT DO UPDATE SET state = excluded.state, chosen_at = unixepoch() WHERE state <> excluded.state",
                    params![own, id, st.text()],
                ),
                None => tx.execute("DELETE FROM own_picks WHERE own_id = ?1 AND resource_id = ?2", params![own, id]),
            }
            .map_err(say)?;
        }
        tx.commit().map_err(say)
    }

    pub fn own_forget(&self, session: &str) -> Res<()> {
        self.db.execute("DELETE FROM own_sessions WHERE session = ?1", [session]).map_err(say).map(|_| ())
    }

    pub fn own(&self, session: &str) -> Res<Option<Own>> {
        Ok(self.owns()?.into_iter().find(|o| o.session == session))
    }

    /// Every session with a setup of its own, newest first.
    pub fn owns(&self) -> Res<Vec<Own>> {
        let mut q = self.db.prepare_cached("SELECT o.id, o.session, s.path, o.made_at FROM own_sessions o JOIN setups s ON s.id = o.setup_id ORDER BY o.id DESC").map_err(say)?;
        let heads: Vec<(i64, Own)> = q.query_map([], |r| Ok((r.get(0)?, Own { session: r.get(1)?, setup: r.get(2)?, made_at: r.get(3)?, picks: Vec::new() }))).and_then(Iterator::collect).map_err(say)?;
        let mut q = self.db.prepare_cached("SELECT r.control, r.key, p.state, p.chosen_at FROM own_picks p JOIN resources r ON r.id = p.resource_id WHERE p.own_id = ?1 ORDER BY r.control, r.key").map_err(say)?;
        heads
            .into_iter()
            .map(|(id, o)| {
                let picks = q.query_map([id], |r| Ok(Pick { what: get_ref(r, 0)?, state: get_state(r, 2)?, at: r.get(3)? })).and_then(Iterator::collect).map_err(say)?;
                Ok(Own { picks, ..o })
            })
            .collect()
    }

    /// Starts a version on top of where the person is. `close` ends it.
    pub fn version(&self, undoes: Option<i64>, outside: bool) -> Res<i64> {
        self.db.execute("INSERT INTO versions (parent_id, undoes_id, outside) SELECT here, ?1, ?2 FROM place", params![undoes, outside]).map_err(say)?;
        Ok(self.db.last_insert_rowid())
    }

    /// Ends a version once its changes are checked. An empty one is cleared away.
    pub fn close(&mut self, version: i64) -> Res<()> {
        let tx = self.db.transaction().map_err(say)?;
        tx.execute("DELETE FROM changes WHERE version_id = ?1 AND NOT EXISTS (SELECT 1 FROM change_items WHERE change_id = changes.id) AND NOT EXISTS (SELECT 1 FROM change_files WHERE change_id = changes.id)", [version]).map_err(say)?;
        if tx.execute("DELETE FROM versions WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM changes WHERE version_id = ?1)", [version]).map_err(say)? == 0 {
            tx.execute("UPDATE versions SET settled = 1 WHERE id = ?1", [version]).map_err(say)?;
            tx.execute("UPDATE place SET here = ?1, line = ?1", [version]).map_err(say)?;
        }
        tx.commit().map_err(say)
    }

    /// Versions whose writing was cut short.
    pub fn open_versions(&self) -> Res<Vec<i64>> {
        let mut q = self.db.prepare("SELECT id FROM versions WHERE settled = 0 ORDER BY id").map_err(say)?;
        q.query_map([], |r| r.get(0)).and_then(Iterator::collect).map_err(say)
    }

    pub fn place(&self) -> Res<Place> {
        self.db.query_row("SELECT COALESCE(here, 0), COALESCE(line, 0), going, COALESCE(going_line, line, 0) FROM place", [], |r| {
            let going: Option<i64> = r.get(2)?;
            Ok(Place { here: r.get(0)?, line: r.get(1)?, going: going.map(|g| r.get(3).map(|l| (g, l))).transpose()? })
        }).map_err(say)
    }

    pub fn move_to(&self, here: i64, line: i64) -> Res<()> {
        self.db.execute("UPDATE place SET here = NULLIF(?1, 0), line = NULLIF(?2, 0), going = NULL, going_line = NULL", [here, line]).map_err(say).map(|_| ())
    }

    pub fn going(&self, to: Option<(i64, i64)>) -> Res<()> {
        self.db.execute("UPDATE place SET going = ?1, going_line = ?2", params![to.map(|t| t.0), to.map(|t| t.1)]).map_err(say).map(|_| ())
    }

    /// A version and all it was made on. These are the ones in force when the person is there.
    pub fn path(&self, version: i64) -> Res<BTreeSet<i64>> {
        let mut q = self
            .db
            .prepare_cached("WITH RECURSIVE up(id) AS (SELECT id FROM versions WHERE id = ?1 UNION ALL SELECT v.parent_id FROM versions v JOIN up ON up.id = v.id WHERE v.parent_id IS NOT NULL) SELECT id FROM up")
            .map_err(say)?;
        q.query_map([version], |r| r.get(0)).and_then(Iterator::collect).map_err(say)
    }

    /// Notes a text that is about to be written, before it is.
    pub fn record_file(&mut self, version: i64, setup: &str, path: &str, real: &str, before: &str, after: &str) -> Res<i64> {
        let tx = self.db.transaction().map_err(say)?;
        let change = change_id(&tx, version, setup)?;
        tx.execute("INSERT INTO files (path) VALUES (?1) ON CONFLICT DO NOTHING", [path]).map_err(say)?;
        tx.execute("INSERT INTO change_files (change_id, file_id, before, after, real) SELECT ?1, id, ?3, ?4, ?5 FROM files WHERE path = ?2", params![change, path, before, after, real]).map_err(say)?;
        tx.commit().map_err(say)?;
        Ok(change)
    }

    /// For a text that was not written after all.
    pub fn forget_file(&self, change: i64, path: &str) -> Res<()> {
        self.db.execute("DELETE FROM change_files WHERE change_id = ?1 AND file_id = (SELECT id FROM files WHERE path = ?2)", params![change, path]).map_err(say).map(|_| ())
    }

    /// Notes switches that are about to be written, before they are.
    pub fn record(&mut self, version: i64, setup: &str, items: &[ChangeItem]) -> Res<i64> {
        let tx = self.db.transaction().map_err(say)?;
        let change = change_id(&tx, version, setup)?;
        let json = |o: &Option<Old>| o.as_ref().map(serde_json::to_string).transpose().map_err(|e| e.to_string());
        for i in items {
            let id = resource_id(&tx, &i.what)?;
            tx.execute(
                "INSERT INTO change_items (change_id, resource_id, before, after, old, new, root) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT DO UPDATE SET before = excluded.before, old = excluded.old, new = excluded.new",
                params![change, id, i.before.text(), i.after.text(), json(&i.old)?, json(&i.new)?, i.root],
            )
            .map_err(say)?;
        }
        tx.commit().map_err(say)?;
        Ok(change)
    }

    /// Keeps the switches that really are in the files, and clears the choices they carried out. A
    /// choice made since then stays.
    pub fn settle(&mut self, change: i64, kept: &[ChangeItem]) -> Res<()> {
        let all = self.items(change)?;
        let tx = self.db.transaction().map_err(say)?;
        for i in &all {
            let id = resource_id(&tx, &i.what)?;
            if kept.iter().any(|x| x.what == i.what) {
                tx.execute("DELETE FROM drafts WHERE setup_id = (SELECT setup_id FROM changes WHERE id = ?1) AND resource_id = ?2 AND state = ?3", params![change, id, i.after.text()])
            } else {
                tx.execute("DELETE FROM change_items WHERE change_id = ?1 AND resource_id = ?2", params![change, id])
            }
            .map_err(say)?;
        }
        tx.commit().map_err(say)
    }

    /// Every finished version, oldest first.
    pub fn versions(&self) -> Res<Vec<Version>> {
        let mut q = self.db.prepare_cached("SELECT id, made_at, undoes_id, outside FROM versions WHERE settled = 1 ORDER BY id").map_err(say)?;
        let mut all: Vec<Version> = q.query_map([], |r| Ok(Version { id: r.get(0)?, made_at: r.get(1)?, undoes: r.get(2)?, outside: r.get(3)?, changes: Vec::new() })).and_then(Iterator::collect).map_err(say)?;
        for v in &mut all {
            v.changes = self.changes(v.id)?;
        }
        Ok(all)
    }

    pub fn changes(&self, version: i64) -> Res<Vec<Change>> {
        let mut q = self.db.prepare_cached("SELECT c.id, s.path FROM changes c JOIN setups s ON s.id = c.setup_id WHERE c.version_id = ?1 ORDER BY c.id").map_err(say)?;
        let heads: Vec<(i64, String)> = q.query_map([version], |r| Ok((r.get(0)?, r.get(1)?))).and_then(Iterator::collect).map_err(say)?;
        heads.into_iter().map(|(id, setup)| Ok(Change { id, setup, items: self.items(id)?, files: self.files(id)? })).collect()
    }

    fn files(&self, change: i64) -> Res<Vec<FileChange>> {
        let mut q = self
            .db
            .prepare_cached("SELECT f.path, length(c.after) - length(c.before), c.real FROM change_files c JOIN files f ON f.id = c.file_id WHERE c.change_id = ?1 ORDER BY f.path")
            .map_err(say)?;
        q.query_map([change], |r| Ok(FileChange { path: r.get(0)?, grew: r.get(1)?, real: r.get(2)? })).and_then(Iterator::collect).map_err(say)
    }

    /// An edited text, before and after.
    pub fn text(&self, change: i64, path: &str) -> Res<(String, String)> {
        self.db
            .prepare_cached("SELECT c.before, c.after FROM change_files c JOIN files f ON f.id = c.file_id WHERE c.change_id = ?1 AND f.path = ?2")
            .and_then(|mut q| q.query_row(params![change, path], |r| Ok((r.get(0)?, r.get(1)?))))
            .map_err(say)
    }

    pub fn edited(&self, change: i64) -> Res<Vec<String>> {
        Ok(self.files(change)?.into_iter().map(|f| f.path).collect())
    }

    fn items(&self, change: i64) -> Res<Vec<ChangeItem>> {
        let mut q = self
            .db
            .prepare_cached("SELECT r.control, r.key, i.before, i.after, i.old, i.new, i.root FROM change_items i JOIN resources r ON r.id = i.resource_id WHERE i.change_id = ?1 ORDER BY r.control, r.key")
            .map_err(say)?;
        let json = |t: Option<String>| t.and_then(|t| serde_json::from_str(&t).ok());
        q.query_map([change], |r| Ok(ChangeItem { what: get_ref(r, 0)?, before: get_state(r, 2)?, after: get_state(r, 3)?, old: json(r.get(4)?), new: json(r.get(5)?), root: r.get(6)? }))
            .and_then(Iterator::collect)
            .map_err(say)
    }

    pub fn session(&self, id: &str) -> Res<Option<Session>> {
        self.db.query_row(&format!("SELECT {SESSION} FROM sessions WHERE id = ?1"), [id], get_session).optional().map_err(say)
    }

    /// The sessions of one setup that list what they loaded, also those whose log Claude Code deleted since.
    pub fn listed(&self, setup: &str, since: i64) -> Res<Vec<Session>> {
        let mut q = self.db.prepare_cached(&format!("SELECT {SESSION} FROM sessions WHERE setup_id = (SELECT id FROM setups WHERE path = ?1) AND listed = 1 AND coalesce(started_at, file_modified) >= ?2")).map_err(say)?;
        q.query_map(params![setup, since], get_session).and_then(Iterator::collect).map_err(say)
    }

    /// Saves measured sessions, each with the things it loaded when those were read.
    pub fn save_sessions(&mut self, setup: &str, list: &[(Session, Vec<(Thing, i64)>)]) -> Res<()> {
        let tx = self.db.transaction().map_err(say)?;
        let s = setup_id(&tx, setup)?;
        for (x, things) in list {
            tx.execute(
                "INSERT INTO sessions (id, setup_id, start_tokens, claude_version, file_bytes, file_modified, listed, started_at, weighed) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT (id) DO UPDATE SET setup_id = excluded.setup_id, start_tokens = excluded.start_tokens, claude_version = excluded.claude_version,
                   file_bytes = excluded.file_bytes, file_modified = excluded.file_modified, listed = excluded.listed, started_at = excluded.started_at, weighed = excluded.weighed",
                params![x.id, s, x.start_tokens, x.claude_version, x.file_bytes, x.file_modified, x.listed, x.started_at, x.weighed],
            )
            .map_err(say)?;
            for (t, tokens) in things {
                tx.prepare_cached("INSERT INTO things (item, kind, name) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING").and_then(|mut q| q.execute([&t.item, &t.kind, &t.name])).map_err(say)?;
                tx.prepare_cached("INSERT INTO session_things (session_id, thing_id, tokens) SELECT ?1, id, ?3 FROM things WHERE item = ?2 ON CONFLICT DO UPDATE SET tokens = excluded.tokens").and_then(|mut q| q.execute(params![x.id, t.item, tokens])).map_err(say)?;
            }
        }
        tx.commit().map_err(say)
    }

    pub fn things(&self) -> Res<Vec<(i64, Thing)>> {
        let mut q = self.db.prepare("SELECT id, item, kind, name FROM things ORDER BY id").map_err(say)?;
        q.query_map([], |r| Ok((r.get(0)?, Thing { item: r.get(1)?, kind: r.get(2)?, name: r.get(3)? }))).and_then(Iterator::collect).map_err(say)
    }

    pub fn session_things(&self, session: &str) -> Res<Weighed> {
        let mut q = self.db.prepare_cached("SELECT thing_id, tokens FROM session_things WHERE session_id = ?1").map_err(say)?;
        q.query_map([session], |r| Ok((r.get(0)?, r.get(1)?))).and_then(Iterator::collect).map_err(say)
    }

    /// Up to when the person has seen what is new. `None` before the first time.
    pub fn looked(&self) -> Res<Option<i64>> {
        self.db.query_row("SELECT at FROM looked", [], |r| r.get(0)).optional().map_err(say)
    }

    pub fn look(&self, at: i64) -> Res<()> {
        self.db.execute("INSERT INTO looked (one, at) VALUES (1, ?1) ON CONFLICT DO UPDATE SET at = excluded.at", [at]).map_err(say).map(|_| ())
    }

    /// Keeps an answer. Only the newest one of a setup is ever shown, so the one before it goes.
    pub fn save_advice(&mut self, setup: &str, a: &Advice) -> Res<()> {
        let tx = self.db.transaction().map_err(say)?;
        let s = setup_id(&tx, setup)?;
        tx.execute("DELETE FROM advices WHERE setup_id = ?1", [s]).map_err(say)?;
        tx.execute("INSERT INTO advices (setup_id, tool, model, made_at, summary, tokens_in, tokens_out) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)", params![s, a.tool.as_str(), a.model, a.made_at, a.summary, a.tokens_in, a.tokens_out]).map_err(say)?;
        let id = tx.last_insert_rowid();
        for t in &a.tips {
            let r = resource_id(&tx, &t.what)?;
            tx.execute("INSERT INTO advice_items (advice_id, resource_id, act, why) VALUES (?1, ?2, ?3, ?4)", params![id, r, t.act.as_str(), t.why]).map_err(say)?;
            let item = tx.last_insert_rowid();
            for k in &t.keep {
                let k = setup_id(&tx, k)?;
                tx.execute("INSERT INTO advice_keeps (item_id, setup_id) VALUES (?1, ?2) ON CONFLICT DO NOTHING", [item, k]).map_err(say)?;
            }
        }
        tx.commit().map_err(say)
    }

    pub fn advice(&self, setup: &str) -> Res<Option<Advice>> {
        let head = self.db.query_row("SELECT a.id, a.tool, a.model, a.made_at, a.summary, a.tokens_in, a.tokens_out FROM advices a JOIN setups s ON s.id = a.setup_id WHERE s.path = ?1", [setup], |r| {
            let tool: String = r.get(1)?;
            Ok((r.get::<_, i64>(0)?, Advice { tool: Tool::parse(&tool).ok_or(rusqlite::Error::InvalidQuery)?, model: r.get(2)?, made_at: r.get(3)?, summary: r.get(4)?, tokens_in: r.get(5)?, tokens_out: r.get(6)?, tips: Vec::new() }))
        });
        let Some((id, mut advice)) = head.optional().map_err(say)? else { return Ok(None) };
        let mut q = self.db.prepare("SELECT i.id, r.control, r.key, i.act, i.why FROM advice_items i JOIN resources r ON r.id = i.resource_id WHERE i.advice_id = ?1 ORDER BY i.id").map_err(say)?;
        let rows: Vec<(i64, Tip)> = q
            .query_map([id], |r| {
                let act: String = r.get(3)?;
                Ok((r.get(0)?, Tip { what: get_ref(r, 1)?, act: Act::parse(&act).ok_or(rusqlite::Error::InvalidQuery)?, why: r.get(4)?, keep: Vec::new() }))
            })
            .and_then(Iterator::collect)
            .map_err(say)?;
        let mut keeps = self.db.prepare("SELECT s.path FROM advice_keeps k JOIN setups s ON s.id = k.setup_id WHERE k.item_id = ?1 ORDER BY s.path").map_err(say)?;
        for (item, mut tip) in rows {
            tip.keep = keeps.query_map([item], |r| r.get(0)).and_then(Iterator::collect).map_err(say)?;
            advice.tips.push(tip);
        }
        Ok(Some(advice))
    }
}

const SESSION: &str = "id, start_tokens, claude_version, file_bytes, file_modified, listed, started_at, weighed";

fn setup_id(tx: &Transaction, path: &str) -> Res<i64> {
    tx.execute("INSERT INTO setups (path) VALUES (?1) ON CONFLICT DO NOTHING", [path]).map_err(say)?;
    tx.query_row("SELECT id FROM setups WHERE path = ?1", [path], |r| r.get(0)).map_err(say)
}

/// The part of a version that belongs to one setup.
fn change_id(tx: &Transaction, version: i64, setup: &str) -> Res<i64> {
    let s = setup_id(tx, setup)?;
    let known = tx.query_row("SELECT id FROM changes WHERE version_id = ?1 AND setup_id = ?2", [version, s], |r| r.get(0)).optional().map_err(say)?;
    if let Some(id) = known {
        return Ok(id);
    }
    tx.execute("INSERT INTO changes (setup_id, version_id) VALUES (?1, ?2)", [s, version]).map_err(say)?;
    Ok(tx.last_insert_rowid())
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
    Ok(Session { id: r.get(0)?, start_tokens: r.get(1)?, claude_version: r.get(2)?, file_bytes: r.get(3)?, file_modified: r.get(4)?, listed: r.get(5)?, started_at: r.get(6)?, weighed: r.get(7)? })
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
        let item = ChangeItem { what: r.clone(), before: State::Inherit, after: State::Off, old: None, new: None, root: None };
        let v = s.version(None, false).unwrap();
        let id = s.record(v, "/a", std::slice::from_ref(&item)).unwrap();
        assert!(s.versions().unwrap().is_empty() && s.drafts().unwrap().len() == 1, "not before the file is checked");
        s.draft("/a", &[(r.clone(), Some(State::On))]).unwrap();
        s.settle(id, std::slice::from_ref(&item)).unwrap();
        s.close(v).unwrap();
        assert_eq!(s.drafts().unwrap()["/a"][&r], State::On, "a newer choice stays");
        let empty = s.version(None, false).unwrap();
        let lost = s.record(empty, "/a", &[item]).unwrap();
        s.settle(lost, &[]).unwrap();
        s.close(empty).unwrap();
        assert_eq!(s.versions().unwrap().iter().map(|x| x.id).collect::<Vec<_>>(), [v]);
        assert_eq!(s.place().unwrap().here, v);
    }

    #[test]
    fn an_older_database_keeps_its_history_and_where_the_person_was() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(STEPS[0]).unwrap();
        db.execute_batch(STEPS[1]).unwrap();
        db.execute_batch(
            "INSERT INTO setups (id, path) VALUES (1, '/a'); INSERT INTO resources (id, control, key) VALUES (1, 'skill', 'x');
             INSERT INTO changes (id, setup_id, applied_at) VALUES (1, 1, 10), (2, 1, 20), (3, 1, 30);
             INSERT INTO change_items (change_id, resource_id, before, after, undone_at) VALUES (1, 1, 'inherit', 'off', NULL), (2, 1, 'off', 'name', 25), (3, 1, 'off', 'on', NULL);
             PRAGMA user_version = 2;",
        )
        .unwrap();
        let s = Store::prepare(db).unwrap();
        assert_eq!(s.versions().unwrap().len(), 3);
        assert_eq!((s.place().unwrap().here, s.path(3).unwrap()), (3, BTreeSet::from([1, 3])));
    }

    #[test]
    fn an_older_database_with_a_change_cut_short_still_opens_and_goes_on() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(STEPS[0]).unwrap();
        db.execute_batch(STEPS[1]).unwrap();
        db.execute_batch(
            "INSERT INTO setups (id, path) VALUES (1, '/a'); INSERT INTO resources (id, control, key) VALUES (1, 'skill', 'x');
             INSERT INTO changes (id, setup_id, applied_at, settled) VALUES (1, 1, 10, 1), (2, 1, 20, 0);
             INSERT INTO change_items (change_id, resource_id, before, after) VALUES (1, 1, 'inherit', 'off'), (2, 1, 'off', 'name');
             PRAGMA user_version = 2;",
        )
        .unwrap();
        let mut s = Store::prepare(db).unwrap();
        assert_eq!((s.open_versions().unwrap(), s.place().unwrap().here), (vec![2], 1));
        let id = s.changes(2).unwrap()[0].id;
        s.settle(id, &[]).unwrap();
        s.close(2).unwrap();
        assert_eq!((s.versions().unwrap().len(), s.place().unwrap().here), (1, 1));
    }

    #[test]
    fn the_newest_answer_replaces_the_one_before_and_keeps_its_order() {
        let mut s = Store::in_memory().unwrap();
        let tip = |key: &str, act, keep: &[&str]| Tip { what: Ref::new(Control::Skill, key), act, why: "Because.".into(), keep: keep.iter().map(|x| (*x).to_string()).collect() };
        let advice = |tips| Advice { tool: Tool::Claude, model: Some("m".into()), made_at: 5, summary: "Less.".into(), tokens_in: 7, tokens_out: 3, tips };
        s.save_advice("", &advice(vec![tip("old", Act::Off, &[])])).unwrap();
        s.save_advice("", &advice(vec![tip("z", Act::Off, &["/b", "/a"]), tip("a", Act::Name, &[])])).unwrap();
        let got = s.advice("").unwrap().unwrap();
        assert_eq!(got.tips.iter().map(|t| (t.what.key.as_str(), t.act, t.keep.clone())).collect::<Vec<_>>(), [("z", Act::Off, vec!["/a".to_string(), "/b".into()]), ("a", Act::Name, vec![])]);
        assert!(s.advice("/a").unwrap().is_none(), "a project that is only named has no answer of its own");
        assert_eq!((s.looked().unwrap(), s.look(9).and_then(|()| s.look(12)).and_then(|()| s.looked()).unwrap()), (None, Some(12)));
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
