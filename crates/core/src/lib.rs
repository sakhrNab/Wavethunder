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
mod kept;
pub mod limits;
pub mod news;
pub mod own;
pub mod running;
pub mod scan;
pub mod startup;
pub mod store;
pub mod watch;

pub use scan::{Project, Report, scan};
pub use startup::{Item, Kind, Scope, When};

/// Rough estimate; the UI must label it "about". Prose is taken as 4 characters per token. Tool
/// names cost more: a least-squares fit over 248 real sessions gave 2.4 characters per token.
pub fn estimate_tokens(text_chars: usize, name_chars: usize) -> usize {
    text_chars.div_ceil(4) + (name_chars * 10).div_ceil(24)
}
