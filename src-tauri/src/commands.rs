use crate::engine;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const MIN_IDLE_TIMEOUT_MS: u64 = 1_000;
pub const MAX_IDLE_TIMEOUT_MS: u64 = 30_000;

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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFile {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_source: Option<String>,
    pub word_count: usize,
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

#[tauri::command]
pub fn convert_block(req: ConvertBlockRequest) -> Result<ConvertBlockResponse, String> {
    Ok(engine::convert_block(&req))
}

#[tauri::command]
pub fn convert_document(
    raw_text: String,
    config: ConversionConfig,
    language_hint: Option<String>,
) -> Result<ConvertBlockResponse, String> {
    Ok(engine::convert_document(
        &raw_text,
        &config,
        language_hint.as_deref(),
    ))
}

#[tauri::command]
pub fn load_config(app: AppHandle) -> Result<ConversionConfig, String> {
    let path = config_file_path(&app)?;
    load_config_from_path(&path)
}

#[tauri::command]
pub fn save_config(app: AppHandle, config: ConversionConfig) -> Result<(), String> {
    let path = config_file_path(&app)?;
    save_config_to_path(&path, &config)
}
