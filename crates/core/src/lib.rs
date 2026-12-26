//! Wavethunder engine: what Claude Code loads into each project, and what it costs.
//!
//! Only `apply` changes a Claude Code file, and only after a person pressed Apply. The rest reads,
//! and reports names, sizes and counts, never the contents of instructions, memory, hooks or
//! conversations.

pub mod advice;
pub mod api;
pub mod apply;
pub mod catalog;
pub mod controls;
pub mod editions;
pub mod guard;
mod kept;
pub mod limits;
pub mod news;
pub mod own;
pub mod rival;
pub mod running;
pub mod scan;
pub mod spend;
pub mod startup;
pub mod store;
pub mod watch;
pub mod week;

pub use scan::{Project, Report, scan};
pub use startup::{Item, Kind, Scope, When};

/// Wavethunder's own folder, or another one that keeps a trial apart.
pub fn data(home: &std::path::Path) -> std::path::PathBuf {
    std::env::var_os("WAVETHUNDER_DATA").map_or_else(|| apply::data_dir(home), std::path::PathBuf::from)
}

/// The words Claude Code calls the program with, and the one it calls itself with. Says whether it was one of them.
pub fn called(home: &std::path::Path, word: &str) -> bool {
    let data = data_beside().unwrap_or_else(|| data(home));
    match word {
        "guard" => guard::hook(home.into(), data),
        "status" => week::status(home, &data),
        "week" => week::look_up(home, &data),
        _ => return false,
    }
    true
}

/// The copy in `bin` of Wavethunder's own folder knows by its place which folder that is.
fn data_beside() -> Option<std::path::PathBuf> {
    let me = std::env::current_exe().ok()?;
    let bin = me.parent().filter(|b| b.ends_with("bin"))?;
    bin.parent().filter(|d| d.join("wavethunder.db").is_file()).map(Into::into)
}

/// Seconds since 1970.
pub(crate) fn now() -> i64 {
    scan::secs(std::time::SystemTime::now()) as i64
}

/// Rough estimate; the UI must label it "about". Prose is taken as 4 characters per token. Tool
/// names cost more: a least-squares fit over 248 real sessions gave 2.4 characters per token.
pub fn estimate_tokens(text_chars: usize, name_chars: usize) -> usize {
    text_chars.div_ceil(4) + (name_chars * 10).div_ceil(24)
}
