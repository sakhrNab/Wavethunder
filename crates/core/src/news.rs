//! What came into the sessions since the person last looked, and what one project loaded on every day before.

use crate::{catalog::{listed, named_things, things_of}, controls::Control, scan::Project, store::{Store, Thing}};
use serde::Serialize;
use std::{collections::{BTreeMap, BTreeSet}, path::Path};

const DAY: i64 = 86_400;
/// Before the person confirmed anything, a week is told.
const FIRST_LOOK: i64 = 7 * DAY;
/// What loaded within this time before the last look is not new. Some sessions, such as scripted ones, load less on
/// purpose, so one session alone proves nothing.
const KNOWN_FOR: i64 = 14 * DAY;
const KNOWN_AT_LEAST: usize = 5;
/// A thing that is gone again after so many sessions is no news any more.
const STILL: usize = 3;
/// A text always changes a little. From here on it is worth a line.
const GREW: i64 = 200;

#[derive(Debug, Serialize)]
pub struct News {
    pub since: i64,
    /// When this was read.
    pub at: i64,
    /// Nothing was ever confirmed, so `since` is only a week ago.
    pub first: bool,
    pub items: Vec<Came>,
}

/// One thing that is new or grew, in every project where it did so.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Came {
    pub item: String,
    pub kind: String,
    pub name: String,
    /// The project and what the thing weighs at a start there.
    pub projects: Vec<(String, i64)>,
    /// What it weighed before, for one that grew.
    pub was: Option<i64>,
    /// The first session that showed it.
    pub at: i64,
}

/// One session: when it began, and what it loaded with its tokens.
struct Run {
    at: i64,
    things: BTreeMap<i64, Option<i64>>,
}

struct Fresh {
    thing: i64,
    tokens: i64,
    was: Option<i64>,
    at: i64,
}

/// `runs` are those of one project, the oldest first.
fn fresh(runs: &[Run], since: i64) -> Vec<Fresh> {
    let (old, new) = runs.split_at(runs.partition_point(|r| r.at <= since));
    // A project that is new itself has nothing that came: it is all there is.
    if old.is_empty() || new.is_empty() {
        return Vec::new();
    }
    let from = old.partition_point(|r| r.at < since - KNOWN_FOR).min(old.len().saturating_sub(KNOWN_AT_LEAST));
    // The most it weighed, for not every log notes all of it.
    let mut before: BTreeMap<i64, Option<i64>> = BTreeMap::new();
    for (t, n) in old[from..].iter().flat_map(|r| &r.things) {
        let most = before.entry(*t).or_insert(*n);
        *most = (*most).max(*n);
    }
    let still = &new[new.len().saturating_sub(STILL)..];
    let mut out = BTreeMap::new();
    for r in new {
        for thing in r.things.keys() {
            out.entry(*thing).or_insert(r.at);
        }
    }
    out.into_iter()
        .filter_map(|(thing, at)| {
            let tokens = still.iter().rev().find_map(|r| r.things.get(&thing))?.unwrap_or(0);
            let was = match before.get(&thing) {
                None => None,
                Some(Some(n)) if tokens - n >= GREW.max(n / 10) => Some(*n),
                Some(_) => return None,
            };
            Some(Fresh { thing, tokens, was, at })
        })
        .collect()
}

/// How many lines the page shows: a plugin is one, whatever it brings.
pub fn count(items: &[Came], projects: &[Project]) -> usize {
    let mut plugins: BTreeMap<&str, &str> = BTreeMap::new();
    for i in projects.iter().flat_map(|p| &p.items) {
        if let Some(s) = i.switch.as_ref().filter(|s| s.what.control == Control::Plugin) {
            plugins.insert(&i.id, &s.what.key);
        }
    }
    items.iter().map(|c| (plugins.get(c.item.as_str()).copied().unwrap_or(&c.item), c.was.is_some())).collect::<BTreeSet<_>>().len()
}

fn runs(home: &Path, p: &Project, store: &mut Store) -> Result<Vec<Run>, String> {
    let list = listed(home, p, store)?;
    Ok(list.iter().zip(things_of(&list, store)?).map(|(s, on)| Run { at: s.begun(), things: on.into_iter().collect() }).collect())
}

/// The largest first, counting every project it reached.
pub fn news(home: &Path, projects: &[Project], store: &mut Store, now: i64) -> Result<News, String> {
    let looked = store.looked()?;
    let since = looked.unwrap_or(now - FIRST_LOOK);
    let mut found: BTreeMap<(i64, bool), Came> = BTreeMap::new();
    let mut lists = Vec::new();
    for p in projects.iter().filter(|p| p.exists && !p.temporary) {
        lists.push((p, fresh(&runs(home, p, store)?, since)));
    }
    let names: BTreeMap<i64, Thing> = named_things(home, store)?.into_iter().collect();
    for (p, list) in lists {
        for f in list {
            let Some(t) = names.get(&f.thing) else { continue };
            let c = found.entry((f.thing, f.was.is_some())).or_insert_with(|| Came { item: t.item.clone(), kind: t.kind.clone(), name: t.name.clone(), projects: Vec::new(), was: f.was, at: f.at });
            c.projects.push((p.id.clone(), f.tokens));
            c.at = c.at.min(f.at);
        }
    }
    let mut items: Vec<Came> = found.into_values().collect();
    let weight = |c: &Came| c.projects.iter().map(|p| p.1 - c.was.unwrap_or(0)).sum::<i64>();
    items.sort_by_key(|c| (-weight(c), c.name.clone()));
    Ok(News { since, at: now, first: looked.is_none(), items })
}

/// Every session of one project that lists what it loaded, the oldest first: when it began, what it started with, and the
/// places of the things in the list of the timeline, each with its tokens.
pub fn past(home: &Path, p: &Project, store: &mut Store) -> Result<Vec<(i64, i64, crate::store::Weighed)>, String> {
    let list = listed(home, p, store)?;
    let place: BTreeMap<i64, i64> = store.things()?.iter().enumerate().map(|(i, (id, _))| (*id, i as i64)).collect();
    Ok(list.iter().zip(things_of(&list, store)?).map(|(s, on)| (s.begun(), s.start_tokens.unwrap_or(0), on.into_iter().filter_map(|(t, n)| Some((*place.get(&t)?, n))).collect())).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(at: i64, things: &[(i64, i64)]) -> Run {
        Run { at, things: things.iter().map(|(t, n)| (*t, Some(*n))).collect() }
    }
    fn told(runs: &[Run], since: i64) -> Vec<(i64, i64, Option<i64>)> {
        fresh(runs, since).into_iter().map(|f| (f.thing, f.tokens, f.was)).collect()
    }

    #[test]
    fn what_came_and_what_grew_is_told_with_its_weight() {
        let list = [run(1, &[(1, 100), (2, 1000)]), run(5, &[(1, 100), (2, 1500), (3, 40)]), run(6, &[(1, 150), (2, 1600), (3, 50)])];
        assert_eq!(told(&list, 1), [(2, 1600, Some(1000)), (3, 50, None)]);
        assert!(told(&list, 6).is_empty(), "nothing began since");
        assert!(told(&list, 0).is_empty(), "a project that is new itself is no news");
    }

    #[test]
    fn a_log_that_notes_only_a_part_does_not_make_the_next_one_grow() {
        let list = [run(1, &[(1, 7000)]), run(2, &[(1, 900)]), run(3, &[(1, 7000)])];
        assert!(told(&list, 2).is_empty());
    }

    #[test]
    fn a_session_that_loads_less_makes_nothing_new() {
        let list = [run(1, &[(1, 100), (2, 900)]), run(2, &[(1, 100)]), run(3, &[(1, 100), (2, 900)])];
        assert!(told(&list, 2).is_empty());
        // Known long ago only counts as known while the last sessions still showed it.
        let day = |d: i64| d * DAY;
        let long = |from: i64| (0..6).map(move |i| run(day(from + i), &[(1, 100)]));
        let list: Vec<Run> = [run(0, &[(1, 100), (2, 900)])].into_iter().chain(long(60)).chain([run(day(70), &[(1, 100), (2, 900)])]).collect();
        assert_eq!(told(&list, day(66)), [(2, 900, None)]);
    }

    #[test]
    fn what_went_again_meanwhile_is_no_news() {
        let list = [run(1, &[(1, 100)]), run(2, &[(1, 100), (9, 70)]), run(3, &[(1, 100)]), run(4, &[(1, 100)]), run(5, &[(1, 100)])];
        assert!(told(&list, 1).is_empty());
    }
}
