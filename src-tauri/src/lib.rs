pub mod commands;
pub mod engine;
pub mod watcher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    engine::warm_up();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(watcher::WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            commands::convert_block,
            commands::convert_document,
            commands::load_config,
            commands::save_config,
            commands::open_workspace_folder,
            commands::read_file,
            commands::write_file,
            commands::create_note,
            commands::rename_or_delete_note,
            commands::record_history_snapshot,
            commands::watch_source_file,
            commands::stop_watching,
            commands::check_ollama_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
