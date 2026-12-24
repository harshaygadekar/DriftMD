use crate::commands::ConversionConfig;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const SYSTEM_PROMPT: &str = "\
You are DriftMD's local Markdown formatter. \
Preserve 100% of the user's technical facts, code snippets, variable names, and logic. \
Keep every line break and fenced code block intact. Fix only Markdown structure (headings, inline code backticks, fenced code blocks with language tags, bullet/numbered lists, and tables) and minor grammar. \
Output ONLY clean standard Markdown with zero conversational filler, zero preambles, and zero outer markdown code fences wrapping the whole document.";

#[derive(Serialize)]
struct OllamaGenerateRequest<'a> {
    model: &'a str,
    system: &'a str,
    prompt: &'a str,
    stream: bool,
    options: OllamaOptions,
}

#[derive(Serialize)]
struct OllamaOptions {
    temperature: f32,
}

#[derive(Deserialize)]
struct OllamaGenerateResponse {
    response: String,
}

/// Calls the user's local Ollama endpoint non-blockingly to polish a note block.
/// Fail fast on connection errors but allow time for a cold model load.
pub async fn polish_with_ollama(
    raw_text: &str,
    config: &ConversionConfig,
) -> Result<String, String> {
    let base = config.ollama_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("Ollama URL is empty".to_string());
    }

    let model = config.ollama_model.trim();
    if model.is_empty() {
        return Err("Ollama model is empty".to_string());
    }

    let endpoint = format!("{base}/api/generate");
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(1_500))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let payload = OllamaGenerateRequest {
        model,
        system: SYSTEM_PROMPT,
        prompt: raw_text,
        stream: false,
        options: OllamaOptions { temperature: 0.1 },
    };

    let response = client
        .post(&endpoint)
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Ollama timed out".to_string()
            } else {
                "Ollama offline".to_string()
            }
        })?;

    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err("Ollama model not found".to_string());
    }
    if !response.status().is_success() {
        return Err(format!("Ollama returned HTTP {}", response.status()));
    }

    let body: OllamaGenerateResponse = response
        .json()
        .await
        .map_err(|_| "Invalid Ollama response".to_string())?;

    validate_polish(raw_text, &body.response)
}

pub(super) fn validate_polish(raw_text: &str, output: &str) -> Result<String, String> {
    let cleaned = strip_outer_markdown_fence(output);
    if cleaned.trim().is_empty() {
        return Err("Ollama returned empty output".to_string());
    }

    // Never let a model silently drop or rewrite a detected snippet.
    fn fenced_lines(text: &str) -> impl Iterator<Item = &str> {
        let mut inside = false;
        text.lines().filter(move |line| {
            let marker = line.trim_start().starts_with("```");
            inside ^= marker;
            inside || marker
        })
    }
    if !fenced_lines(raw_text).eq(fenced_lines(&cleaned)) {
        return Err("Ollama changed code".to_string());
    }
    // A short note can elicit entire invented sections. Compare each line so
    // unchanged code cannot mask a large rewrite, ignoring Markdown punctuation.
    let mut output_lines = cleaned.lines().filter(|line| !line.trim().is_empty());
    let content_len = |line: &str| line.chars().filter(|c| c.is_alphanumeric()).count();
    for original in raw_text.lines().filter(|line| !line.trim().is_empty()) {
        let Some(revised) = output_lines.next() else {
            return Err("Ollama dropped lines".to_string());
        };
        let before = content_len(original);
        if before.abs_diff(content_len(revised)) > (before / 2).max(8) {
            return Err("Ollama rewrote too much text".to_string());
        }
    }
    if output_lines.next().is_some() {
        return Err("Ollama added lines".to_string());
    }
    Ok(cleaned)
}

/// Checks if the local Ollama service responds on `/api/tags`.
pub async fn check_ollama_health(ollama_url: &str) -> bool {
    let base = ollama_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return false;
    }
    let Ok(client) = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(1_200))
        .timeout(Duration::from_millis(2_000))
        .build()
    else {
        return false;
    };

    match client.get(format!("{base}/api/tags")).send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

/// Strips accidental outer ````markdown ... ```` fences if a local model wraps the full output.
pub fn strip_outer_markdown_fence(output: &str) -> String {
    let trimmed = output.trim();
    if let Some(rest) = trimmed
        .strip_prefix("```markdown")
        .or_else(|| trimmed.strip_prefix("```md"))
    {
        if rest.starts_with('\n') || rest.starts_with('\r') {
            if let Some(inner) = rest.strip_suffix("```") {
                return inner.trim().to_string();
            }
        }
    }
    trimmed.to_string()
}
