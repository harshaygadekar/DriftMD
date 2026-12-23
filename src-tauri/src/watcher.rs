use crate::commands::{ConversionConfig, SourceFileUpdatedEvent};
use crate::engine;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const DEBOUNCE_WINDOW: Duration = Duration::from_millis(250);

struct ActiveWatcher {
    _watcher: RecommendedWatcher,
    stop_flag: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct WatcherState {
    active: Mutex<Option<ActiveWatcher>>,
    shared_config: Arc<Mutex<ConversionConfig>>,
}

fn read_shared_config(shared: &Arc<Mutex<ConversionConfig>>) -> ConversionConfig {
    shared
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

impl WatcherState {
    pub fn stop(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(prev) = guard.take() {
                prev.stop_flag.store(true, Ordering::SeqCst);
            }
        }
    }

    /// Updates the shared conversion configuration read live by the active watcher thread.
    pub fn update_config(&self, config: ConversionConfig) {
        let clean = config.sanitized();
        let mut guard = self
            .shared_config
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = clean;
    }

    /// Returns a snapshot of the current sanitized conversion configuration.
    pub fn current_config(&self) -> ConversionConfig {
        read_shared_config(&self.shared_config)
    }

    #[cfg(test)]
    pub(crate) fn shared_config_handle(&self) -> Arc<Mutex<ConversionConfig>> {
        Arc::clone(&self.shared_config)
    }

    pub fn watch(
        &self,
        app: AppHandle,
        source_path: PathBuf,
        target_md_path: PathBuf,
        config: ConversionConfig,
    ) -> Result<(), String> {
        self.stop();

        let parent_dir = source_path
            .parent()
            .ok_or_else(|| "Source file has no parent directory".to_string())?
            .to_path_buf();

        let target_file_name = source_path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| "Invalid source filename".to_string())?
            .to_ascii_lowercase();

        let (tx, rx) = mpsc::channel::<()>();
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_for_cb = Arc::clone(&stop_flag);
        let name_for_cb = target_file_name.clone();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if stop_for_cb.load(Ordering::SeqCst) {
                return;
            }
            if let Ok(event) = res {
                let interesting = matches!(
                    event.kind,
                    EventKind::Modify(_) | EventKind::Create(_) | EventKind::Any
                );
                if !interesting {
                    return;
                }
                let matches_target = event.paths.iter().any(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.to_ascii_lowercase() == name_for_cb)
                        .unwrap_or(false)
                });
                if matches_target {
                    let _ = tx.send(());
                }
            }
        })
        .map_err(|e| format!("Failed to create filesystem watcher: {e}"))?;

        watcher
            .watch(&parent_dir, RecursiveMode::NonRecursive)
            .map_err(|e| format!("Failed to watch {}: {e}", parent_dir.display()))?;

        // Publish sanitized config only once watcher setup succeeds.
        self.update_config(config);
        let config_for_thread = Arc::clone(&self.shared_config);

        let stop_for_thread = Arc::clone(&stop_flag);
        let source_for_thread = source_path.clone();
        let target_for_thread = target_md_path.clone();

        // Dedicated 250ms debounce loop for external VS Code saves.
        thread::spawn(move || {
            let mut pending_since: Option<Instant> = None;

            loop {
                if stop_for_thread.load(Ordering::SeqCst) {
                    break;
                }

                let wait = match pending_since {
                    Some(ts) => DEBOUNCE_WINDOW.saturating_sub(ts.elapsed()),
                    None => Duration::from_millis(200),
                };

                match rx.recv_timeout(wait) {
                    Ok(()) => {
                        pending_since = Some(Instant::now());
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if let Some(ts) = pending_since {
                            if ts.elapsed() >= DEBOUNCE_WINDOW {
                                pending_since = None;
                                let latest_config = read_shared_config(&config_for_thread);
                                if let Ok(payload) = process_source_update(
                                    &source_for_thread,
                                    &target_for_thread,
                                    &latest_config,
                                ) {
                                    let _ = app.emit("source-file-updated", payload);
                                }
                            }
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        let mut guard = self
            .active
            .lock()
            .map_err(|_| "Watcher lock poisoned".to_string())?;
        *guard = Some(ActiveWatcher {
            _watcher: watcher,
            stop_flag,
        });

        Ok(())
    }
}

pub fn infer_hint_from_path(path: &Path) -> Option<String> {
    match path.extension().and_then(|e| e.to_str())?.to_ascii_lowercase().as_str() {
        "js" | "jsx" | "mjs" | "cjs" => Some("js".to_string()),
        "ts" | "tsx" => Some("ts".to_string()),
        "py" => Some("py".to_string()),
        "rs" => Some("rs".to_string()),
        "sql" => Some("sql".to_string()),
        "sh" | "bash" => Some("bash".to_string()),
        _ => None,
    }
}

/// Converts a watched source file (`.js`/`.ts`/`.py`) containing raw developer note
/// comment blocks and adjacent functions into clean companion Markdown via Tier 1.
pub fn extract_and_convert_source(
    source_content: &str,
    language_hint: Option<&str>,
    config: &ConversionConfig,
) -> (String, Option<String>, f64) {
    let mut sections: Vec<String> = Vec::new();
    let lines: Vec<&str> = source_content.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        let trimmed = lines[i].trim();
        if trimmed.is_empty() {
            i += 1;
            continue;
        }

        // Capture `/* ... */` multi-line or single-line comment note block.
        if trimmed.starts_with("/*") {
            let mut block = Vec::new();
            block.push(lines[i]);
            if !trimmed.ends_with("*/") || trimmed.len() < 4 {
                i += 1;
                while i < lines.len() {
                    block.push(lines[i]);
                    if lines[i].trim().ends_with("*/") {
                        break;
                    }
                    i += 1;
                }
            }
            sections.push(block.join("\n"));
            i += 1;
            continue;
        }

        // Capture contiguous `#` or `//` comment lines as a single note block.
        if trimmed.starts_with("//") || (trimmed.starts_with('#') && !trimmed.starts_with("#!")) {
            let prefix = if trimmed.starts_with("//") { "//" } else { "#" };
            let mut block = Vec::new();
            while i < lines.len() && lines[i].trim().starts_with(prefix) {
                block.push(lines[i]);
                i += 1;
            }
            sections.push(block.join("\n"));
            continue;
        }

        // Capture contiguous code lines until the next blank line or comment block.
        let mut code_block = Vec::new();
        while i < lines.len() {
            let cur = lines[i].trim();
            if cur.is_empty() {
                // Keep single blank lines inside braced functions when followed by indented code or `}`.
                if i + 1 < lines.len()
                    && (lines[i + 1].starts_with("  ")
                        || lines[i + 1].starts_with('\t')
                        || lines[i + 1].trim() == "}")
                {
                    code_block.push(lines[i]);
                    i += 1;
                    continue;
                }
                break;
            }
            if cur.starts_with("/*") {
                break;
            }
            code_block.push(lines[i]);
            i += 1;
        }
        if !code_block.is_empty() {
            sections.push(code_block.join("\n"));
        }
    }

    let mut rendered_parts = Vec::with_capacity(sections.len());
    let mut detected_lang = language_hint.map(|s| s.to_string());
    let mut total_ms = 0.0;

    for section in sections {
        let res = engine::convert_document(&section, config, language_hint);
        total_ms += res.duration_ms;
        if detected_lang.is_none() {
            detected_lang = res.detected_language;
        }
        if !res.markdown.trim().is_empty() {
            rendered_parts.push(res.markdown);
        }
    }

    let combined = rendered_parts.join("\n\n");
    (combined, detected_lang, (total_ms * 1000.0).round() / 1000.0)
}

pub fn process_source_update(
    source_path: &Path,
    target_md_path: &Path,
    config: &ConversionConfig,
) -> Result<SourceFileUpdatedEvent, String> {
    let source_content = fs::read_to_string(source_path)
        .map_err(|e| format!("Failed to read watched source {}: {e}", source_path.display()))?;
    let lang_hint = infer_hint_from_path(source_path);
    let (converted_markdown, detected_language, duration_ms) =
        extract_and_convert_source(&source_content, lang_hint.as_deref(), config);

    Ok(SourceFileUpdatedEvent {
        source_path: source_path.to_string_lossy().to_string(),
        target_md_path: target_md_path.to_string_lossy().to_string(),
        source_content,
        converted_markdown,
        detected_language,
        duration_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::EngineMode;

    #[test]
    fn watcher_state_update_config_propagates_live_to_shared_handle() {
        let state = WatcherState::default();
        let thread_handle = state.shared_config_handle();

        // Starts with sanitized defaults.
        let initial = read_shared_config(&thread_handle);
        assert!(initial.strip_code_comments);
        assert!(initial.arrows_to_tables);
        assert_eq!(initial.engine_mode, EngineMode::LocalInstant);

        // Simulate toggling options via save_config while watcher thread holds the Arc.
        let mut updated = initial.clone();
        updated.strip_code_comments = false;
        updated.arrows_to_tables = false;
        updated.engine_mode = EngineMode::LocalOllama;
        updated.idle_timeout_ms = 99_000;
        updated.ollama_url = "   ".to_string();
        updated.ollama_model = "".to_string();

        state.update_config(updated);

        let observed = read_shared_config(&thread_handle);
        assert!(!observed.strip_code_comments);
        assert!(!observed.arrows_to_tables);
        assert_eq!(observed.engine_mode, EngineMode::LocalOllama);
        assert_eq!(observed.idle_timeout_ms, 30_000);
        assert_eq!(observed.ollama_url, "http://localhost:11434");
        assert_eq!(observed.ollama_model, "qwen2.5:3b");
        assert_eq!(state.current_config(), observed);
    }

    #[test]
    fn watcher_live_config_changes_process_source_update_output() {
        let temp_dir = std::env::temp_dir().join(format!(
            "driftmd-watcher-live-cfg-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).expect("create temp dir");

        let source_path = temp_dir.join("notes.js");
        let target_path = temp_dir.join("notes.md");
        fs::write(
            &source_path,
            "/*\n * // -> defines a regex\n * \\s -> matches whitespace\n */\n",
        )
        .expect("write source file");

        let state = WatcherState::default();
        let thread_handle = state.shared_config_handle();

        // With defaults (strip_code_comments = true, arrows_to_tables = true), renders Markdown table.
        let before = process_source_update(
            &source_path,
            &target_path,
            &read_shared_config(&thread_handle),
        )
        .expect("process before update");
        assert!(!before.converted_markdown.contains("/*"));
        assert!(before.converted_markdown.contains("| Token | Meaning |"));

        // Toggle both flags off live via update_config.
        let mut next_cfg = state.current_config();
        next_cfg.strip_code_comments = false;
        next_cfg.arrows_to_tables = false;
        state.update_config(next_cfg);

        let after = process_source_update(
            &source_path,
            &target_path,
            &read_shared_config(&thread_handle),
        )
        .expect("process after update");
        assert!(after.converted_markdown.contains("/*"));
        assert!(!after.converted_markdown.contains("| Token | Meaning |"));

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
