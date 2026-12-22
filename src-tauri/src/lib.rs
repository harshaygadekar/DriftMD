pub mod commands;
pub mod engine;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    engine::warm_up();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::convert_block,
            commands::convert_document,
            commands::load_config,
            commands::save_config,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
