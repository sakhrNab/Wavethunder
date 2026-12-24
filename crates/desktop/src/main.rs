//! The desktop app: the same screens in a window of their own. They talk to the engine inside this program, so there is
//! no address, no port and no key, and nothing outside the app can ask it for anything.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::Value;
use std::{env, sync::Mutex};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_window_state::StateFlags;
use wavethunder_core::api::Api;

struct Engine {
    /// The reason instead, if it could not start. The screens show it.
    api: Mutex<Result<Api, String>>,
    /// `--check`: starts without showing itself, and ends as soon as the screens have read the first report.
    check: bool,
}

/// What the screens ask. With a body it changes something.
#[tauri::command(async)]
fn call(app: AppHandle, engine: State<'_, Engine>, path: String, body: Option<Value>) -> Result<Value, String> {
    // After a crash inside the engine only a new start puts half-done work right.
    let mut api = engine.api.lock().map_err(|_| "Something went wrong. Close Wavethunder and open it again.")?;
    let api = api.as_mut().map_err(|e| e.clone())?;
    let answer = match body {
        Some(b) => api.post(&path, &b),
        None => api.get(&path),
    }
    .unwrap_or_else(|| Err("Not found".into()));
    if engine.check && path == "/api/report" {
        println!("{}", answer.as_ref().map_or_else(|e| format!("failed: {e}"), |v| format!("ok, {} projects", v["projects"].as_array().map_or(0, Vec::len))));
        app.exit(i32::from(answer.is_err()));
    }
    answer
}

/// On Linux what was copied is gone with the one who copied it, so this one stays.
static CLIPBOARD: Mutex<Option<arboard::Clipboard>> = Mutex::new(None);

#[tauri::command(async)]
fn copy(text: String) -> Result<(), String> {
    let mut board = CLIPBOARD.lock().map_err(|e| e.to_string())?;
    if board.is_none() {
        *board = Some(arboard::Clipboard::new().map_err(|e| e.to_string())?);
    }
    board.as_mut().map_or(Ok(()), |b| b.set_text(text)).map_err(|e| e.to_string())
}

fn main() {
    let check = env::args().any(|a| a == "--check");
    let api = env::home_dir().ok_or_else(|| "Could not find your home folder.".to_string()).and_then(Api::new);
    tauri::Builder::default()
        // Size and place are kept, but never that it was hidden.
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(StateFlags::all() & !StateFlags::VISIBLE).build())
        .manage(Engine { api: Mutex::new(api), check })
        .invoke_handler(tauri::generate_handler![call, copy])
        .setup(move |app| {
            if check {
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                for w in app.webview_windows().values() {
                    w.hide()?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the window could not be opened");
}
