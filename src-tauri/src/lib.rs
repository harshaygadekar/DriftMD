pub mod commands;
pub mod engine;
pub mod file_safety;
pub mod watcher;

#[cfg(desktop)]
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    engine::warm_up();
    let mut builder = tauri::Builder::default();

    // Register single-instance plugin FIRST so a second launch focuses the existing window.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = app.emit(
                "second-instance",
                serde_json::json!({
                    "args": args,
                    "cwd": cwd,
                }),
            );
        }));
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(watcher::WatcherState::default())
        .manage(file_safety::PathLockRegistry::default())
        .manage(file_safety::WorkspaceLockState::default())
        .invoke_handler(tauri::generate_handler![
            commands::convert_block,
            commands::convert_document,
            commands::load_config,
            commands::save_config,
            commands::open_workspace_folder,
            commands::read_file,
            commands::write_file,
            commands::save_note_copy,
            commands::create_note,
            commands::rename_or_delete_note,
            commands::record_history_snapshot,
            commands::watch_source_file,
            commands::stop_watching,
            commands::watch_note_file,
            commands::stop_watching_note,
            commands::check_ollama_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
