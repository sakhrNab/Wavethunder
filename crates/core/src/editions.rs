//! The one place that says what is free and what is paid. The UI and any future licence check read
//! this list; no other file decides it.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Edition {
    Free,
    Team,
}

#[derive(Debug, Clone, Serialize)]
pub struct Feature {
    pub id: &'static str,
    pub name: &'static str,
    pub edition: Edition,
    pub built: bool,
}

const fn feature(id: &'static str, name: &'static str, edition: Edition, built: bool) -> Feature {
    Feature { id, name, edition, built }
}

/// Rule: everything one person needs on their own computer is free. Paid is what a team shares.
pub const FEATURES: &[Feature] = &[
    feature("startup", "See what every project loads", Edition::Free, true),
    feature("hooks", "See what hooks add", Edition::Free, true),
    feature("switches", "Turn things on or off per project", Edition::Free, true),
    feature("limits", "Limits per project, over what sessions really did", Edition::Free, true),
    feature("own_session", "A setup for one session only", Edition::Free, true),
    feature("undo", "Versions, undo and resets", Edition::Free, true),
    feature("edit", "Edit skills, instructions and memory", Edition::Free, true),
    feature("timeline", "Timeline of what was on, where", Edition::Free, true),
    feature("day", "Any day before, and back to how it was", Edition::Free, true),
    feature("news", "Tells you when something new starts loading", Edition::Free, true),
    feature("guard", "A guard over your weekly usage", Edition::Free, true),
    feature("spending", "Which sessions waste tokens, and why", Edition::Free, true),
    feature("advice", "Advice from your own Claude Code or Codex", Edition::Free, true),
    feature("team_profiles", "Shared team profiles", Edition::Team, false),
    feature("team_policy", "Company-wide rules", Edition::Team, false),
    feature("team_reports", "Cost reports across the team", Edition::Team, false),
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_built_for_one_person_is_free() {
        for f in FEATURES.iter().filter(|f| !f.id.starts_with("team_")) {
            assert_eq!(f.edition, Edition::Free, "{}", f.id);
        }
    }
}
