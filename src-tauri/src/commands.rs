use crate::engine;
use crate::engine::ollama;
use crate::watcher::{self, WatcherState};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const MIN_IDLE_TIMEOUT_MS: u64 = 1_000;
pub const MAX_IDLE_TIMEOUT_MS: u64 = 30_000;
const MAX_HISTORY_ENTRIES: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineMode {
    LocalInstant,
    LocalOllama,
}

impl Default for EngineMode {
    fn default() -> Self {
        Self::LocalInstant
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionConfig {
    pub idle_timeout_ms: u64,
    pub auto_format_enabled: bool,
    pub pause_locked: bool,
    #[serde(default)]
    pub is_manual_mode: Option<bool>,
    pub engine_mode: EngineMode,
    pub strip_code_comments: bool,
    pub arrows_to_tables: bool,
    pub ollama_url: String,
    pub ollama_model: String,
}

impl Default for ConversionConfig {
    fn default() -> Self {
        Self {
            idle_timeout_ms: 5_000,
            auto_format_enabled: true,
            pause_locked: false,
            is_manual_mode: Some(false),
            engine_mode: EngineMode::LocalInstant,
            strip_code_comments: true,
            arrows_to_tables: true,
            ollama_url: "http://localhost:11434".to_string(),
            ollama_model: "qwen2.5:3b".to_string(),
        }
    }
}

impl ConversionConfig {
    pub fn sanitized(mut self) -> Self {
        self.idle_timeout_ms = self
            .idle_timeout_ms
            .clamp(MIN_IDLE_TIMEOUT_MS, MAX_IDLE_TIMEOUT_MS);
        if self.ollama_url.trim().is_empty() {
            self.ollama_url = "http://localhost:11434".to_string();
        }
        if self.ollama_model.trim().is_empty() {
            self.ollama_model = "qwen2.5:3b".to_string();
        }
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertBlockRequest {
    pub block_id: String,
    pub raw_text: String,
    #[serde(default)]
    pub language_hint: Option<String>,
    pub config: ConversionConfig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertBlockResponse {
    pub block_id: String,
    pub markdown: String,
    pub detected_language: Option<String>,
    pub rules_applied: Vec<String>,
    pub duration_ms: f64,
    pub changed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFile {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_source_path: Option<String>,
    pub word_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFileEntry {
    pub name: String,
    pub path: String,
    pub extension: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTree {
    pub root_path: String,
    pub folder_name: String,
    pub files: Vec<WorkspaceFile>,
    pub source_files: Vec<SourceFileEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePayload {
    pub path: String,
    pub content: String,
    pub word_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySnapshot {
    pub block_id: String,
    pub file_path: String,
    pub before_raw: String,
    pub after_markdown: String,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFileUpdatedEvent {
    pub source_path: String,
    pub target_md_path: String,
    pub source_content: String,
    pub converted_markdown: String,
    pub detected_language: Option<String>,
    pub duration_ms: f64,
}

pub fn count_words(text: &str) -> usize {
    text.split_whitespace().count()
}

fn is_watchable_source_ext(ext: &str) -> bool {
    matches!(ext, "js" | "jsx" | "ts" | "tsx" | "py")
}

fn sanitize_note_filename(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Note name cannot be empty".to_string());
    }
    if trimmed.contains('\0') {
        return Err("Note name cannot contain null bytes".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") {
        return Err(
            "Note name cannot contain path separators or traversal sequences ('..')".to_string(),
        );
    }
    if trimmed == "." {
        return Err("Note name cannot be '.'".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
    {
        return Err(
            "Note name contains invalid filename characters (< > : \" | ? * or control characters)"
                .to_string(),
        );
    }
    let normalized = if trimmed.to_ascii_lowercase().ends_with(".md") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.md")
    };
    let stem = normalized[..normalized.len() - 3].trim();
    if stem.is_empty() {
        return Err("Note name cannot be empty".to_string());
    }
    Ok(normalized)
}

pub fn scan_workspace_folder(root: &Path) -> Result<WorkspaceTree, String> {
    if !root.exists() || !root.is_dir() {
        return Err(format!("Folder does not exist: {}", root.display()));
    }

    let folder_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace")
        .to_string();

    let entries = fs::read_dir(root)
        .map_err(|e| format!("Failed to read folder {}: {e}", root.display()))?;

    let mut md_paths: Vec<PathBuf> = Vec::new();
    let mut source_files: Vec<SourceFileEntry> = Vec::new();
    let mut source_by_stem: HashMap<String, (String, String)> = HashMap::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();

        if ext == "md" {
            md_paths.push(path);
        } else if is_watchable_source_ext(&ext) {
            let full = path.to_string_lossy().to_string();
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                source_by_stem
                    .entry(stem.to_ascii_lowercase())
                    .or_insert_with(|| (name.to_string(), full.clone()));
            }
            source_files.push(SourceFileEntry {
                name: name.to_string(),
                path: full,
                extension: ext,
            });
        }
    }

    md_paths.sort_by(|a, b| {
        a.file_name()
            .unwrap_or_default()
            .to_ascii_lowercase()
            .cmp(&b.file_name().unwrap_or_default().to_ascii_lowercase())
    });
    source_files.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));

    let mut files = Vec::with_capacity(md_paths.len());
    for md_path in md_paths {
        let name = md_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("untitled.md")
            .to_string();
        let stem = md_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let content = fs::read_to_string(&md_path).unwrap_or_default();
        let (linked_source, linked_source_path) = match source_by_stem.get(&stem) {
            Some((src_name, src_path)) => (Some(src_name.clone()), Some(src_path.clone())),
            None => (None, None),
        };
        let full_path = md_path.to_string_lossy().to_string();
        files.push(WorkspaceFile {
            id: full_path.clone(),
            name,
            path: full_path,
            linked_source,
            linked_source_path,
            word_count: count_words(&content),
        });
    }

    Ok(WorkspaceTree {
        root_path: root.to_string_lossy().to_string(),
        folder_name,
        files,
        source_files,
    })
}

pub fn create_note_in_folder(folder: &Path, name: &str) -> Result<WorkspaceFile, String> {
    if !folder.exists() || !folder.is_dir() {
        return Err(format!("Folder does not exist: {}", folder.display()));
    }
    let filename = sanitize_note_filename(name)?;
    let target = folder.join(&filename);
    if target.parent() != Some(folder) {
        return Err("Invalid note path: must stay within workspace folder".to_string());
    }
    if target.exists() {
        return Err(format!("Note already exists: {filename}"));
    }

    let stem = target
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled");
    let initial_content = format!("# {stem}\n\n");
    fs::write(&target, &initial_content)
        .map_err(|e| format!("Failed to create note {}: {e}", target.display()))?;

    let full_path = target.to_string_lossy().to_string();
    Ok(WorkspaceFile {
        id: full_path.clone(),
        name: filename,
        path: full_path,
        linked_source: None,
        linked_source_path: None,
        word_count: count_words(&initial_content),
    })
}

pub fn rename_or_delete_note_on_disk(
    path: &Path,
    action: &str,
    new_name: Option<&str>,
) -> Result<Option<WorkspaceFile>, String> {
    if path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Invalid note path: path traversal ('..') is not allowed".to_string());
    }
    if !path.exists() || !path.is_file() {
        return Err(format!("File does not exist: {}", path.display()));
    }

    match action {
        "delete" => {
            fs::remove_file(path)
                .map_err(|e| format!("Failed to delete {}: {e}", path.display()))?;
            Ok(None)
        }
        "rename" => {
            let requested = new_name.ok_or_else(|| "New name is required for rename".to_string())?;
            let filename = sanitize_note_filename(requested)?;
            let parent = path
                .parent()
                .ok_or_else(|| "File has no parent directory".to_string())?;
            let next_path = parent.join(&filename);
            if next_path.parent() != Some(parent) {
                return Err("Invalid note path: must stay within parent directory".to_string());
            }
            if next_path == path {
                let content = fs::read_to_string(path).unwrap_or_default();
                let full = path.to_string_lossy().to_string();
                return Ok(Some(WorkspaceFile {
                    id: full.clone(),
                    name: filename,
                    path: full,
                    linked_source: None,
                    linked_source_path: None,
                    word_count: count_words(&content),
                }));
            }
            if next_path.exists() {
                return Err(format!("Target note already exists: {filename}"));
            }
            fs::rename(path, &next_path)
                .map_err(|e| format!("Failed to rename file: {e}"))?;
            let content = fs::read_to_string(&next_path).unwrap_or_default();
            let full = next_path.to_string_lossy().to_string();
            Ok(Some(WorkspaceFile {
                id: full.clone(),
                name: filename,
                path: full,
                linked_source: None,
                linked_source_path: None,
                word_count: count_words(&content),
            }))
        }
        other => Err(format!("Unsupported note action: {other}")),
    }
}

pub fn append_history_snapshot(
    workspace_root: &Path,
    snapshot: HistorySnapshot,
) -> Result<(), String> {
    let drift_dir = workspace_root.join(".driftmd");
    fs::create_dir_all(&drift_dir)
        .map_err(|e| format!("Failed to create .driftmd directory: {e}"))?;
    let history_path = drift_dir.join("history.json");

    let mut entries: Vec<HistorySnapshot> = if history_path.exists() {
        fs::read_to_string(&history_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    entries.push(snapshot);
    if entries.len() > MAX_HISTORY_ENTRIES {
        let excess = entries.len() - MAX_HISTORY_ENTRIES;
        entries.drain(0..excess);
    }

    let json = serde_json::to_string_pretty(&entries)
        .map_err(|e| format!("Failed to serialize history.json: {e}"))?;
    fs::write(&history_path, json)
        .map_err(|e| format!("Failed to write history.json: {e}"))
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    Ok(dir.join("config.json"))
}

pub fn load_config_from_path(path: &Path) -> Result<ConversionConfig, String> {
    if !path.exists() {
        return Ok(ConversionConfig::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read config file {}: {e}", path.display()))?;
    let parsed: ConversionConfig = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse config JSON {}: {e}", path.display()))?;
    Ok(parsed.sanitized())
}

pub fn save_config_to_path(path: &Path, config: &ConversionConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config directory {}: {e}", parent.display()))?;
    }
    let clean = config.clone().sanitized();
    let json = serde_json::to_string_pretty(&clean)
        .map_err(|e| format!("Failed to serialize config JSON: {e}"))?;
    fs::write(path, json)
        .map_err(|e| format!("Failed to write config file {}: {e}", path.display()))
}

/// Runs Tier 1 deterministic conversion and optionally upgrades with local Ollama when selected,
/// gracefully falling back to Tier 1 with a quiet status note if Ollama is offline.
pub async fn convert_block_with_engine(req: ConvertBlockRequest) -> ConvertBlockResponse {
    let mut tier1 = engine::convert_block(&req);

    if req.config.engine_mode == EngineMode::LocalOllama && !req.raw_text.trim().is_empty() {
        match ollama::polish_with_ollama(&req.raw_text, &req.config).await {
            Ok(polished) => {
                let normalized_raw = req.raw_text.replace("\r\n", "\n").replace('\r', "\n");
                let changed = polished.trim() != normalized_raw.trim();
                tier1.markdown = polished;
                tier1.changed = changed;
                if !tier1.rules_applied.iter().any(|r| r == "ollama_polish") {
                    tier1.rules_applied.push("ollama_polish".to_string());
                }
                tier1.fallback_note = None;
            }
            Err(_) => {
                tier1.fallback_note =
                    Some("Ollama offline · fell back to Local Instant".to_string());
            }
        }
    }

    tier1
}

#[tauri::command]
pub async fn convert_block(req: ConvertBlockRequest) -> Result<ConvertBlockResponse, String> {
    Ok(convert_block_with_engine(req).await)
}

#[tauri::command]
pub async fn convert_document(
    raw_text: String,
    config: ConversionConfig,
    language_hint: Option<String>,
) -> Result<ConvertBlockResponse, String> {
    let req = ConvertBlockRequest {
        block_id: "document".to_string(),
        raw_text,
        language_hint,
        config,
    };
    Ok(convert_block_with_engine(req).await)
}

#[tauri::command]
pub fn load_config(app: AppHandle) -> Result<ConversionConfig, String> {
    let path = config_file_path(&app)?;
    load_config_from_path(&path)
}

#[tauri::command]
pub fn save_config(
    app: AppHandle,
    state: State<'_, WatcherState>,
    config: ConversionConfig,
) -> Result<(), String> {
    let path = config_file_path(&app)?;
    save_config_to_path(&path, &config)?;
    state.update_config(config);
    Ok(())
}

#[tauri::command]
pub fn open_workspace_folder(path: String) -> Result<WorkspaceTree, String> {
    scan_workspace_folder(Path::new(&path))
}

#[tauri::command]
pub fn read_file(path: String) -> Result<FilePayload, String> {
    let p = Path::new(&path);
    let content = fs::read_to_string(p)
        .map_err(|e| format!("Failed to read file {}: {e}", p.display()))?;
    Ok(FilePayload {
        path,
        word_count: count_words(&content),
        content,
    })
}

#[tauri::command]
pub fn write_file(path: String, content: String) -> Result<(), String> {
    let p = Path::new(&path);
    fs::write(p, content).map_err(|e| format!("Failed to write file {}: {e}", p.display()))
}

#[tauri::command]
pub fn create_note(folder_path: String, name: String) -> Result<WorkspaceFile, String> {
    create_note_in_folder(Path::new(&folder_path), &name)
}

#[tauri::command]
pub fn rename_or_delete_note(
    path: String,
    action: String,
    new_name: Option<String>,
) -> Result<Option<WorkspaceFile>, String> {
    rename_or_delete_note_on_disk(Path::new(&path), &action, new_name.as_deref())
}

#[tauri::command]
pub fn record_history_snapshot(
    workspace_root: String,
    snapshot: HistorySnapshot,
) -> Result<(), String> {
    append_history_snapshot(Path::new(&workspace_root), snapshot)
}

#[tauri::command]
pub fn watch_source_file(
    app: AppHandle,
    state: State<'_, WatcherState>,
    source_path: String,
    target_md_path: String,
    config: ConversionConfig,
) -> Result<SourceFileUpdatedEvent, String> {
    let src = PathBuf::from(&source_path);
    let target = PathBuf::from(&target_md_path);
    let clean_config = config.sanitized();
    state.watch(app, src.clone(), target.clone(), clean_config.clone())?;
    watcher::process_source_update(&src, &target, &clean_config)
}

#[tauri::command]
pub fn stop_watching(state: State<'_, WatcherState>) -> Result<(), String> {
    state.stop();
    Ok(())
}

#[tauri::command]
pub async fn check_ollama_status(ollama_url: String) -> Result<bool, String> {
    Ok(ollama::check_ollama_health(&ollama_url).await)
}
