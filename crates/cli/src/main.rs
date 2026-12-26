//! `wavethunder scan [--json]` and `wavethunder web [port]`.

mod web;

use std::{env, path::PathBuf, process::ExitCode};
use wavethunder_core::{Scope, scan, scan::by_scope};

const USAGE: &str = "Usage:\n  wavethunder scan [--json]   what every project loads at startup\n  wavethunder web [port]      the same, in your browser (this computer only)";

fn table(home: &std::path::Path) {
    println!("{:<34}{:>8}{:>9}{:>9}{:>9}{:>9}", "project", "start", "global~", "here~", "fixed~", "rest~");
    for p in scan(home).projects.iter().filter(|p| p.exists && !p.temporary) {
        let name: String = p.name.chars().take(32).collect();
        println!(
            "{:<34}{:>8}{:>9}{:>9}{:>9}{:>9}",
            name, p.start_tokens, by_scope(p, Scope::Global), by_scope(p, Scope::Project), by_scope(p, Scope::Fixed), p.unexplained_tokens
        );
    }
    println!("\nstart is measured. Columns marked ~ are estimates; rest is Claude Code's own tools and your first message.");
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let Some(home) = env::var_os("HOME").or_else(|| env::var_os("USERPROFILE")).map(PathBuf::from) else {
        eprintln!("Could not find your home folder.");
        return ExitCode::FAILURE;
    };
    // What Claude Code calls. These never fail loudly: the guard lets a call through rather than be in the way.
    if let [one] = &args[..]
        && wavethunder_core::called(&home, one)
    {
        return ExitCode::SUCCESS;
    }
    let result = match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["scan"] => {
            table(&home);
            Ok(())
        }
        ["scan", "--json"] => serde_json::to_string(&scan(&home)).map(|s| println!("{s}")).map_err(|e| e.to_string()),
        ["web"] | ["web", _] => match args.get(1).map_or(Ok(4777), |p| p.parse::<u16>()) {
            Ok(port) => {
                // Development builds serve ui/dist; packaging will embed the screens instead.
                let ui = env::var_os("WAVETHUNDER_UI").map_or_else(|| PathBuf::from("ui/dist"), PathBuf::from);
                web::run(&home, &ui, port).map_err(|e| e.to_string())
            }
            Err(_) => Err("The port must be a number between 0 and 65535.".into()),
        },
        _ => Err(USAGE.into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
