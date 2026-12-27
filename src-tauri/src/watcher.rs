use crate::commands::{count_words, ConversionConfig, SourceFileUpdatedEvent};
use crate::engine;
use crate::file_safety::{
    compute_revision, detect_line_ending, normalize_lock_key, read_file_with_revision,
    reject_parent_dir_traversal, IpcError, IpcErrorCode, LineEnding,
};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const DEBOUNCE_WINDOW: Duration = Duration::from_millis(250);
const NOTE_DEBOUNCE_WINDOW: Duration = Duration::from_millis(150);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteFileChangedEvent {
    pub path: String,
    pub exists: bool,
    pub revision: Option<String>,
    pub content: Option<String>,
    pub word_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_ending: Option<LineEnding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ObservedNoteState {
    exists: bool,
    revision: Option<String>,
    has_error: bool,
}

impl ObservedNoteState {
    fn from_event(ev: &NoteFileChangedEvent) -> Self {
        Self {
            exists: ev.exists,
            revision: ev.revision.clone(),
            has_error: ev.error.is_some(),
        }
    }
}

struct ActiveWatcher {
    _watcher: RecommendedWatcher,
    stop_flag: Arc<AtomicBool>,
}

struct NoteWatcherShared {
    observed: ObservedNoteState,
    self_write_gen: u64,
}

struct ActiveNoteWatcher {
    _watcher: RecommendedWatcher,
    stop_flag: Arc<AtomicBool>,
    lock_key: PathBuf,
    note_path: PathBuf,
    shared: Arc<Mutex<NoteWatcherShared>>,
}

#[derive(Default)]
pub struct WatcherState {
    active: Mutex<Option<ActiveWatcher>>,
    active_note: Mutex<Option<ActiveNoteWatcher>>,
    shared_config: Arc<Mutex<ConversionConfig>>,
}

fn read_shared_config(shared: &Arc<Mutex<ConversionConfig>>) -> ConversionConfig {
    shared
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

fn filename_matches(candidate: &Path, target_name: &str) -> bool {
    let Some(name) = candidate.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        name.eq_ignore_ascii_case(target_name)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        name == target_name
    }
}

fn is_transient_read_lock(err: &io::Error) -> bool {
    if err.kind() == io::ErrorKind::PermissionDenied {
        return true;
    }
    #[cfg(windows)]
    {
        // ERROR_SHARING_VIOLATION (32) and ERROR_LOCK_VIOLATION (33) do not map to PermissionDenied.
        if matches!(err.raw_os_error(), Some(32 | 33)) {
            return true;
        }
    }
    false
}

/// Inspects a watched note on disk, retrying briefly on transient Windows sharing/lock violations.
pub fn inspect_note_on_disk(note_path: &Path) -> NoteFileChangedEvent {
    let path_str = note_path.to_string_lossy().to_string();
    let retry_delays_ms = [20u64, 40, 80];

    for attempt in 0..=retry_delays_ms.len() {
        match fs::read(note_path) {
            Ok(bytes) => {
                let revision = compute_revision(&bytes);
                let line_ending = detect_line_ending(&bytes);
                return match String::from_utf8(bytes) {
                    Ok(content) => NoteFileChangedEvent {
                        path: path_str,
                        exists: true,
                        revision: Some(revision),
                        word_count: count_words(&content),
                        content: Some(content),
                        line_ending: Some(line_ending),
                        error: None,
                    },
                    Err(e) => {
                        let ipc = IpcError::invalid_utf8(note_path, &e.utf8_error());
                        NoteFileChangedEvent {
                            path: path_str,
                            exists: true,
                            revision: Some(revision),
                            word_count: 0,
                            content: None,
                            line_ending: Some(line_ending),
                            error: Some(ipc.to_string()),
                        }
                    }
                };
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return NoteFileChangedEvent {
                    path: path_str,
                    exists: false,
                    revision: None,
                    content: None,
                    word_count: 0,
                    line_ending: None,
                    error: None,
                };
            }
            Err(e) if is_transient_read_lock(&e) && attempt < retry_delays_ms.len() => {
                thread::sleep(Duration::from_millis(retry_delays_ms[attempt]));
                continue;
            }
            Err(e) => {
                return NoteFileChangedEvent {
                    path: path_str,
                    exists: note_path.exists(),
                    revision: None,
                    content: None,
                    word_count: 0,
                    line_ending: None,
                    error: Some(format!("Failed to read {}: {e}", note_path.display())),
                };
            }
        }
    }

    NoteFileChangedEvent {
        path: path_str,
        exists: note_path.exists(),
        revision: None,
        content: None,
        word_count: 0,
        line_ending: None,
        error: Some(format!("Failed to read {}", note_path.display())),
    }
}

impl WatcherState {
    pub fn stop(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(prev) = guard.take() {
                prev.stop_flag.store(true, Ordering::SeqCst);
            }
        }
    }

    pub fn stop_note(&self) {
        if let Ok(mut guard) = self.active_note.lock() {
            if let Some(prev) = guard.take() {
                prev.stop_flag.store(true, Ordering::SeqCst);
            }
        }
    }

    /// Updates the watched note's last observed revision inside DriftMD's write lock
    /// so self-writes never trigger a redundant external-change event.
    pub fn record_self_write(&self, path: &Path, new_revision: &str) {
        let key = normalize_lock_key(path);
        if let Ok(guard) = self.active_note.lock() {
            if let Some(ref active) = *guard {
                if active.lock_key == key {
                    let mut state = active
                        .shared
                        .lock()
                        .unwrap_or_else(|p| p.into_inner());
                    state.observed = ObservedNoteState {
                        exists: true,
                        revision: Some(new_revision.to_string()),
                        has_error: false,
                    };
                    state.self_write_gen = state.self_write_gen.wrapping_add(1);
                }
            }
        }
    }

    /// Stops the active note watcher if it is currently watching `path` (used before
    /// DriftMD's own rename/delete so self-actions never emit a false deletion conflict).
    pub fn suspend_note_if_matches(&self, path: &Path) -> Option<PathBuf> {
        let key = normalize_lock_key(path);
        if let Ok(mut guard) = self.active_note.lock() {
            if guard.as_ref().is_some_and(|w| w.lock_key == key) {
                if let Some(prev) = guard.take() {
                    prev.stop_flag.store(true, Ordering::SeqCst);
                    return Some(prev.note_path);
                }
            }
        }
        None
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

    pub fn watch_note(&self, app: AppHandle, note_path: PathBuf) -> Result<(), IpcError> {
        self.watch_note_with_callback(note_path, move |payload| {
            let _ = app.emit("note-file-changed", payload);
        })
    }

    /// Watches the active note's parent directory so atomic rename-replace, edits,
    /// and external deletions all deliver `NoteFileChangedEvent` to `on_event`.
    pub fn watch_note_with_callback<F>(
        &self,
        note_path: PathBuf,
        on_event: F,
    ) -> Result<(), IpcError>
    where
        F: Fn(NoteFileChangedEvent) + Send + 'static,
    {
        self.watch_note_with_inspector(note_path, inspect_note_on_disk, on_event)
    }

    /// Watches the active note's parent directory using a custom disk inspector
    /// (allowing deterministic race and ordering tests).
    pub fn watch_note_with_inspector<I, F>(
        &self,
        note_path: PathBuf,
        inspector: I,
        on_event: F,
    ) -> Result<(), IpcError>
    where
        I: Fn(&Path) -> NoteFileChangedEvent + Send + 'static,
        F: Fn(NoteFileChangedEvent) + Send + 'static,
    {
        reject_parent_dir_traversal(&note_path)?;
        self.stop_note();

        let parent_dir = note_path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .ok_or_else(|| {
                IpcError::invalid_input("Note file has no parent directory", Some(&note_path))
            })?
            .to_path_buf();

        let target_file_name = note_path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| IpcError::invalid_input("Invalid note filename", Some(&note_path)))?
            .to_string();

        let (tx, rx) = mpsc::channel::<()>();
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_for_cb = Arc::clone(&stop_flag);
        let name_for_cb = target_file_name.clone();

        let mut watcher =
            notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
                if stop_for_cb.load(Ordering::SeqCst) {
                    return;
                }
                if let Ok(event) = res {
                    let interesting = matches!(
                        event.kind,
                        EventKind::Modify(_)
                            | EventKind::Create(_)
                            | EventKind::Remove(_)
                            | EventKind::Any
                    );
                    if !interesting {
                        return;
                    }
                    let matches_target = event.paths.is_empty()
                        || event
                            .paths
                            .iter()
                            .any(|p| filename_matches(p, &name_for_cb));
                    if matches_target {
                        let _ = tx.send(());
                    }
                }
            })
            .map_err(|e| {
                IpcError::new(
                    IpcErrorCode::IoError,
                    format!("Failed to create note watcher: {e}"),
                    Some(&note_path),
                    Some(e.to_string()),
                )
            })?;

        // Register the directory watch BEFORE taking the initial snapshot so changes
        // occurring during or immediately after inspection are buffered in `rx` and not missed.
        watcher
            .watch(&parent_dir, RecursiveMode::NonRecursive)
            .map_err(|e| {
                IpcError::new(
                    IpcErrorCode::IoError,
                    format!("Failed to watch {}: {e}", parent_dir.display()),
                    Some(&parent_dir),
                    Some(e.to_string()),
                )
            })?;

        let initial_state = ObservedNoteState::from_event(&inspector(&note_path));
        let shared = Arc::new(Mutex::new(NoteWatcherShared {
            observed: initial_state,
            self_write_gen: 0,
        }));

        let stop_for_thread = Arc::clone(&stop_flag);
        let note_for_thread = note_path.clone();
        let shared_for_thread = Arc::clone(&shared);

        thread::spawn(move || {
            let mut pending_since: Option<Instant> = None;

            loop {
                if stop_for_thread.load(Ordering::SeqCst) {
                    break;
                }

                let wait = match pending_since {
                    Some(ts) => NOTE_DEBOUNCE_WINDOW.saturating_sub(ts.elapsed()),
                    None => Duration::from_millis(150),
                };

                match rx.recv_timeout(wait) {
                    Ok(()) => {
                        pending_since = Some(Instant::now());
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if let Some(ts) = pending_since {
                            if ts.elapsed() >= NOTE_DEBOUNCE_WINDOW {
                                pending_since = None;
                                if stop_for_thread.load(Ordering::SeqCst) {
                                    break;
                                }
                                let gen_before = {
                                    shared_for_thread
                                        .lock()
                                        .unwrap_or_else(|p| p.into_inner())
                                        .self_write_gen
                                };
                                let event = inspector(&note_for_thread);
                                let next_obs = ObservedNoteState::from_event(&event);
                                let mut stale_due_to_self_write = false;
                                let should_emit = {
                                    let mut guard = shared_for_thread
                                        .lock()
                                        .unwrap_or_else(|p| p.into_inner());
                                    if guard.self_write_gen != gen_before {
                                        // A self-write completed while we were reading disk;
                                        // discard this potentially stale pre-write read and re-check.
                                        stale_due_to_self_write = true;
                                        false
                                    } else if guard.observed == next_obs {
                                        false
                                    } else {
                                        guard.observed = next_obs;
                                        true
                                    }
                                };
                                if stale_due_to_self_write {
                                    pending_since = Some(Instant::now());
                                } else if should_emit && !stop_for_thread.load(Ordering::SeqCst) {
                                    on_event(event);
                                }
                            }
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        let lock_key = normalize_lock_key(&note_path);
        let mut guard = self
            .active_note
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Some(ActiveNoteWatcher {
            _watcher: watcher,
            stop_flag,
            lock_key,
            note_path,
            shared,
        });

        Ok(())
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
            .to_string();

        let (tx, rx) = mpsc::channel::<()>();
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_for_cb = Arc::clone(&stop_flag);
        let name_for_cb = target_file_name.clone();

        let mut watcher =
            notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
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
                    let matches_target = event
                        .paths
                        .iter()
                        .any(|p| filename_matches(p, &name_for_cb));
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
    match path
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase()
        .as_str()
    {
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
    let snapshot = read_file_with_revision(source_path)
        .map_err(|e| format!("Failed to read watched source {}: {e}", source_path.display()))?;
    let lang_hint = infer_hint_from_path(source_path);
    let (converted_markdown, detected_language, duration_ms) =
        extract_and_convert_source(&snapshot.content, lang_hint.as_deref(), config);

    Ok(SourceFileUpdatedEvent {
        source_path: source_path.to_string_lossy().to_string(),
        target_md_path: target_md_path.to_string_lossy().to_string(),
        source_content: snapshot.content,
        source_revision: snapshot.revision,
        source_line_ending: snapshot.line_ending,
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
        assert!(before.source_revision.starts_with("sha256:"));
        assert_eq!(before.source_line_ending, LineEnding::Lf);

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
