pub mod code_detect;
pub mod comments;
pub mod ollama;
pub mod structure;

#[cfg(test)]
mod tests;

use crate::commands::{ConversionConfig, ConvertBlockRequest, ConvertBlockResponse};
use std::time::Instant;

/// Pre-compiles all static engine regexes once at startup so the first user pause stays <1ms.
pub fn warm_up() {
    comments::warm_up();
    structure::warm_up();
    code_detect::warm_up();
}

/// Runs the deterministic Tier 1 conversion pipeline on a single raw block.
/// Strictly pure, deterministic, idempotent, and target <10ms per block.
pub fn convert_block(req: &ConvertBlockRequest) -> ConvertBlockResponse {
    let start = Instant::now();
    let normalized_input = normalize_line_endings(&req.raw_text);

    if normalized_input.trim().is_empty() {
        return ConvertBlockResponse {
            block_id: req.block_id.clone(),
            markdown: normalized_input,
            detected_language: req.language_hint.clone(),
            rules_applied: Vec::new(),
            duration_ms: elapsed_ms(start),
            changed: false,
            suggest_heading: false,
            fallback_note: None,
        };
    }

    let mut rules_applied: Vec<String> = Vec::new();
    let mut working = normalized_input.clone();

    // Step 1: Unwrap code comments (`/* ... */`, `* `, uniform `//` / `#`) when enabled.
    if req.config.strip_code_comments {
        let (unwrapped, stripped) = comments::strip_comments(&working);
        if stripped {
            working = unwrapped;
            push_unique(&mut rules_applied, "strip_comment");
        }
    }

    // Step 2: Structural conversion (headings, callouts, numbered arrow lists, arrow tables).
    let (structured, struct_rules) = structure::apply_structure(&working, &req.config);
    working = structured;
    for r in struct_rules {
        push_unique(&mut rules_applied, &r);
    }

    // Step 3: Code block classifier & inline code auto-wrapping.
    let (code_processed, detected_language, code_rules) = code_detect::apply_code_detection(
        &working,
        req.language_hint.as_deref(),
        req.config.strip_code_comments,
    );
    working = code_processed;
    for r in code_rules {
        push_unique(&mut rules_applied, &r);
    }

    let final_markdown = normalize_output_whitespace(&working);
    let changed = final_markdown != normalize_output_whitespace(&normalized_input);

    // If nothing actually changed after normalization, ensure exact input preservation and empty rules.
    let (markdown, rules_applied) = if changed {
        (final_markdown, rules_applied)
    } else {
        (normalized_input, Vec::new())
    };

    ConvertBlockResponse {
        block_id: req.block_id.clone(),
        markdown,
        detected_language,
        rules_applied,
        duration_ms: elapsed_ms(start),
        changed,
        suggest_heading: false,
        fallback_note: None,
    }
}

/// Runs the Tier 1 conversion pipeline across an entire document.
pub fn convert_document(
    raw_text: &str,
    config: &ConversionConfig,
    language_hint: Option<&str>,
) -> ConvertBlockResponse {
    let req = ConvertBlockRequest {
        block_id: "document".to_string(),
        raw_text: raw_text.to_string(),
        language_hint: language_hint.map(|s| s.to_string()),
        config: config.clone(),
    };
    convert_block(&req)
}

fn normalize_line_endings(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn normalize_output_whitespace(text: &str) -> String {
    let mut cleaned_lines: Vec<&str> = Vec::new();
    let mut consecutive_blanks = 0;

    let mut in_fence = false;
    for line in text.lines() {
        let marker = line.trim_start().starts_with("```");
        if in_fence || marker {
            in_fence ^= marker;
            consecutive_blanks = 0;
            cleaned_lines.push(line);
            continue;
        }
        let trimmed_end = line.trim_end();
        if trimmed_end.is_empty() {
            consecutive_blanks += 1;
            if consecutive_blanks <= 1 {
                cleaned_lines.push("");
            }
        } else {
            consecutive_blanks = 0;
            cleaned_lines.push(trimmed_end);
        }
    }

    // Trim leading/trailing blank lines.
    while cleaned_lines.first() == Some(&"") {
        cleaned_lines.remove(0);
    }
    while cleaned_lines.last() == Some(&"") {
        cleaned_lines.pop();
    }

    cleaned_lines.join("\n")
}

fn elapsed_ms(start: Instant) -> f64 {
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    (ms * 1000.0).round() / 1000.0
}

fn push_unique(rules: &mut Vec<String>, rule: &str) {
    if !rules.iter().any(|r| r == rule) {
        rules.push(rule.to_string());
    }
}
