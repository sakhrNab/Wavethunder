//! What was read out of the logs, kept while the app runs and for the next start. The logs of one person can be
//! gigabytes, but most of them never change again, so each is read once and again only after it changed.

use crate::{apply::write_private, limits, scan::Logs};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread,
};

/// Raise this when something else is read out of a log: what was kept before is then read anew.
const LOOK: u32 = 1;

/// Changed at, bytes, path.
pub(crate) type Log = (u64, u64, PathBuf);

/// One thing read out of each log.
pub(crate) struct Kept<T> {
    known: Mutex<BTreeMap<PathBuf, (u64, u64, Arc<T>)>>,
    grew: AtomicBool,
}

impl<T> Default for Kept<T> {
    fn default() -> Self {
        Kept { known: Mutex::default(), grew: AtomicBool::new(false) }
    }
}

impl<T> Kept<T> {
    pub(crate) fn get(&self, log: &Log, read: impl Fn(&Path) -> T) -> Arc<T> {
        let known = self.known.lock().unwrap_or_else(PoisonError::into_inner).get(&log.2).filter(|k| (k.0, k.1) == (log.0, log.1)).map(|k| k.2.clone());
        known.unwrap_or_else(|| {
            let new = Arc::new(read(&log.2));
            self.known.lock().unwrap_or_else(PoisonError::into_inner).insert(log.2.clone(), (log.0, log.1, new.clone()));
            self.grew.store(true, Ordering::Relaxed);
            new
        })
    }

    /// Whether something was read since this was last asked.
    pub(crate) fn grew(&self) -> bool {
        self.grew.swap(false, Ordering::Relaxed)
    }
}

impl<T: Serialize> Serialize for Kept<T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let known = self.known.lock().unwrap_or_else(PoisonError::into_inner);
        // Claude Code deletes old logs, so what belonged to them goes too.
        s.collect_seq(known.iter().filter(|(p, _)| p.is_file()).filter_map(|(p, k)| Some((p.to_str()?, k.0, k.1, &*k.2))))
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Kept<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let all = Vec::<(PathBuf, u64, u64, T)>::deserialize(d)?;
        Ok(Kept { known: Mutex::new(all.into_iter().map(|(p, at, size, t)| (p, (at, size, Arc::new(t)))).collect()), grew: AtomicBool::new(false) })
    }
}

/// Everything that is kept: names, numbers and times, never a word of a conversation or of a hook.
#[derive(Default, Serialize, Deserialize)]
pub(crate) struct Known {
    look: u32,
    pub logs: Logs,
    pub seen: limits::Seen,
}

impl Known {
    /// Without the file, or with one that cannot be read, everything is read from the logs as the first time.
    pub(crate) fn open(data: &Path) -> Self {
        let known = fs::read(file(data)).ok().and_then(|b| serde_json::from_slice::<Known>(&b).ok());
        known.filter(|k| k.look == LOOK).unwrap_or(Known { look: LOOK, ..Known::default() })
    }

    /// Nothing depends on this file, so when it cannot be written the next start is slow and that is all.
    pub(crate) fn keep(&self, data: &Path) {
        // Both are asked, so that neither is written a second time.
        if !(self.logs.grew() | self.seen.grew()) {
            return;
        }
        let temp = data.join(format!(".logs.wavethunder-{}", std::process::id()));
        let done = serde_json::to_vec(self).is_ok_and(|b| write_private(&temp, &b, Path::new("")).is_ok() && fs::rename(&temp, file(data)).is_ok());
        if !done {
            let _ = fs::remove_file(&temp);
        }
    }
}

fn file(data: &Path) -> PathBuf {
    data.join("logs.json")
}

/// Does `work` for everything in the list, a few at a time, and gives the results in the order of the list.
pub(crate) fn side_by_side<'a, T: Sync, R: Send>(list: &'a [T], work: impl Fn(&'a T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let one = || {
        let mut out = Vec::new();
        while let Some((i, x)) = { let i = next.fetch_add(1, Ordering::Relaxed); list.get(i).map(|x| (i, x)) } {
            out.push((i, work(x)));
        }
        out
    };
    let readers = thread::available_parallelism().map_or(4, |n| n.get()).clamp(1, 6).min(list.len());
    let mut all: Vec<(usize, R)> = thread::scope(|s| {
        let all: Vec<_> = (0..readers).map(|_| s.spawn(one)).collect();
        all.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect()
    });
    all.sort_by_key(|r| r.0);
    all.into_iter().map(|r| r.1).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_log_is_read_once_also_over_a_restart_and_again_after_it_changed() {
        let dir = std::env::temp_dir().join(format!("wavethunder-kept-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.jsonl");
        fs::write(&path, "x").unwrap();
        let log: Log = (5, 1, path.clone());

        let first = Kept::<usize>::default();
        assert_eq!(*first.get(&log, |_| 7), 7);
        assert_eq!((first.grew(), first.grew()), (true, false));

        let later: Kept<usize> = serde_json::from_str(&serde_json::to_string(&first).unwrap()).unwrap();
        assert_eq!(*later.get(&log, |_| panic!("read twice")), 7);
        assert!(!later.grew());
        assert_eq!(*later.get(&(6, 2, path.clone()), |_| 8), 8);
        assert!(later.grew());

        fs::remove_file(&path).unwrap();
        assert_eq!(serde_json::to_string(&later).unwrap(), "[]");
        fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn side_by_side_keeps_the_order() {
        let list: Vec<usize> = (0..200).collect();
        assert_eq!(side_by_side(&list, |x| x * 2), list.iter().map(|x| x * 2).collect::<Vec<_>>());
        assert!(side_by_side(&[] as &[usize], |x| *x).is_empty());
    }
}
