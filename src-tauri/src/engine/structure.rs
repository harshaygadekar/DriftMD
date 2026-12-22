use crate::commands::ConversionConfig;
use regex::Regex;
use std::sync::OnceLock;

fn layer_heading_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^\s*(?:Layer|Part|Section)\s+\d+\s*:\s*.+$").expect("valid regex")
    })
}

fn sub_heading_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^\s*(?:[A-Z]|[IVX]{1,4})\.\s+[A-Z].+$").expect("valid regex")
    })
}

fn numbered_arrow_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^\s*(\d+)\.\s+(.+?)\s*(?:->|→)\s*(.+?)\s*$").expect("valid regex")
    })
}

fn arrow_kv_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*(.+?)\s*(?:->|→)\s*(.+?)\s*$").expect("valid regex"))
}

fn callout_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^\s*(methods|tools|note|tip|warn|warning)\s*:\s*(.+)$")
            .expect("valid regex")
    })
}

pub fn warm_up() {
    let _ = layer_heading_re();
    let _ = sub_heading_re();
    let _ = numbered_arrow_re();
    let _ = arrow_kv_re();
    let _ = callout_re();
}

/// Applies heading, callout, numbered arrow list, and arrow-table structural conversions
/// outside existing fenced code blocks.
pub fn apply_structure(input: &str, config: &ConversionConfig) -> (String, Vec<String>) {
    let lines: Vec<&str> = input.lines().collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len() + 8);
    let mut rules: Vec<String> = Vec::new();
    let mut in_fence = false;
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        // Preserve fenced code blocks verbatim.
        if trimmed.starts_with("```") {
            in_fence = !in_fence;
            out.push(line.to_string());
            i += 1;
            continue;
        }
        if in_fence {
            out.push(line.to_string());
            i += 1;
            continue;
        }

        if trimmed.is_empty() {
            out.push(String::new());
            i += 1;
            continue;
        }

        // Preserve already-settled Markdown structures.
        if trimmed.starts_with('#')
            || trimmed.starts_with('|')
            || trimmed.starts_with('>')
            || trimmed == "---"
            || trimmed == "***"
        {
            out.push(line.to_string());
            i += 1;
            continue;
        }

        // 1. Arrow Key-Value Table Detection: 2+ consecutive `<token> -> <meaning>` lines.
        if config.arrows_to_tables && is_arrow_kv_candidate(trimmed) {
            let mut j = i;
            let mut rows: Vec<(String, String)> = Vec::new();
            while j < lines.len() {
                let candidate = lines[j].trim();
                if candidate.is_empty() || !is_arrow_kv_candidate(candidate) {
                    break;
                }
                if let Some(caps) = arrow_kv_re().captures(candidate) {
                    rows.push((caps[1].trim().to_string(), caps[2].trim().to_string()));
                }
                j += 1;
            }

            if rows.len() >= 2 {
                let is_token_table = rows.iter().any(|(lhs, _)| looks_like_code_token(lhs));
                let (h1, h2) = if is_token_table {
                    ("Token", "Meaning")
                } else {
                    ("Concept", "Details")
                };

                if !out.is_empty() && !out.last().map(|s| s.is_empty()).unwrap_or(true) {
                    out.push(String::new());
                }
                out.push(format!("| {h1} | {h2} |"));
                out.push("| --- | --- |".to_string());
                for (lhs, rhs) in rows {
                    let formatted_lhs = format_table_left_cell(&lhs);
                    let escaped_rhs = rhs.replace('|', "\\|");
                    out.push(format!("| {formatted_lhs} | {escaped_rhs} |"));
                }
                if j < lines.len() && !lines[j].trim().is_empty() {
                    out.push(String::new());
                }
                push_unique_rule(&mut rules, "arrow_table");
                i = j;
                continue;
            }
        }

        // 2. Numbered arrow list item: `1. Clean -> problem is asking to...`
        if let Some(caps) = numbered_arrow_re().captures(trimmed) {
            let num = &caps[1];
            let title = caps[2].trim();
            let desc = caps[3].trim();
            let bold_title = if title.starts_with("**") && title.ends_with("**") {
                title.to_string()
            } else {
                format!("**{title}**")
            };
            out.push(format!("{num}. {bold_title} — {desc}"));
            push_unique_rule(&mut rules, "numbered_arrow_list");
            i += 1;
            continue;
        }

        // 3. Method / Keyword callout lines: `methods: ...`, `note: ...`, `tip: ...`, `warn: ...`
        if let Some(caps) = callout_re().captures(trimmed) {
            let raw_label = &caps[1];
            let rest = caps[2].trim();
            let label = capitalize_label(raw_label);
            let lower = raw_label.to_ascii_lowercase();
            let formatted_rest = if lower == "methods" || lower == "tools" {
                format_method_list(rest)
            } else {
                rest.to_string()
            };
            out.push(format!("**{label}:** {formatted_rest}"));
            push_unique_rule(&mut rules, "callout_list");
            i += 1;
            continue;
        }

        // 4. H2 Heading: `Layer N: ...`, `Part N: ...`, `Section N: ...`
        if layer_heading_re().is_match(trimmed) {
            out.push(format!("## {trimmed}"));
            push_unique_rule(&mut rules, "heading_h2");
            i += 1;
            continue;
        }

        // 5. H2 Heading: standalone Title-Case line ending with `:` followed by a blank line or next content
        let next_is_blank_or_eof = i + 1 >= lines.len() || lines[i + 1].trim().is_empty();
        if is_standalone_colon_title(trimmed) && next_is_blank_or_eof {
            let clean_title = trimmed.trim_end_matches(':').trim();
            out.push(format!("## {clean_title}"));
            push_unique_rule(&mut rules, "heading_h2");
            i += 1;
            continue;
        }

        // 6. H3 Sub-heading: `A. Removing unnecessary spaces` or `I. Setup`
        if is_sub_heading(trimmed) {
            out.push(format!("### {trimmed}"));
            push_unique_rule(&mut rules, "heading_h3");
            i += 1;
            continue;
        }

        out.push(line.to_string());
        i += 1;
    }

    (out.join("\n"), rules)
}

fn is_arrow_kv_candidate(trimmed: &str) -> bool {
    if trimmed.starts_with('|') || numbered_arrow_re().is_match(trimmed) {
        return false;
    }
    let Some(caps) = arrow_kv_re().captures(trimmed) else {
        return false;
    };
    let lhs = caps[1].trim();
    let rhs = caps[2].trim();
    if lhs.is_empty() || rhs.is_empty() || lhs.contains('|') {
        return false;
    }
    // Keep left-hand keys reasonably concise so normal sentences containing `->` aren't turned into tables.
    lhs.len() <= 48 && lhs.split_whitespace().count() <= 5
}

fn looks_like_code_token(token: &str) -> bool {
    let t = token.trim().trim_matches('`');
    if t.is_empty() {
        return false;
    }
    t.contains('/')
        || t.contains('\\')
        || t.contains('.')
        || t.contains('(')
        || t.contains('{')
        || t.contains('[')
        || t.contains('_')
        || t.contains('$')
        || t.contains('=')
        || t.contains('<')
        || t.contains('>')
        || t.contains('*')
        || t.contains('+')
        || t.contains('?')
        || t.contains('^')
}

fn format_table_left_cell(lhs: &str) -> String {
    let trimmed = lhs.trim();
    if trimmed.starts_with('`') && trimmed.ends_with('`') && trimmed.len() >= 2 {
        return trimmed.replace('|', "\\|");
    }
    if looks_like_code_token(trimmed) {
        let escaped = trimmed.replace('|', "\\|");
        format!("`{escaped}`")
    } else {
        trimmed.replace('|', "\\|")
    }
}

fn capitalize_label(label: &str) -> String {
    let mut chars = label.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => {
            let mut s = first.to_uppercase().to_string();
            s.push_str(&chars.as_str().to_ascii_lowercase());
            s
        }
    }
}

/// Splits a comma-separated method/tool list while respecting nested parentheses,
/// wrapping code-like tokens in backticks without double-wrapping.
fn format_method_list(input: &str) -> String {
    let parts = split_top_level_commas(input);
    let formatted: Vec<String> = parts
        .into_iter()
        .map(|part| {
            let trimmed = part.trim();
            if trimmed.is_empty() {
                return String::new();
            }
            if trimmed.starts_with('`') && trimmed.ends_with('`') {
                return trimmed.to_string();
            }
            // Handle patterns like `Regex + .test()` by wrapping code-like segments around ` + `.
            if trimmed.contains(" + ") {
                return trimmed
                    .split(" + ")
                    .map(|sub| wrap_method_token(sub.trim()))
                    .collect::<Vec<_>>()
                    .join(" + ");
            }
            wrap_method_token(trimmed)
        })
        .filter(|s| !s.is_empty())
        .collect();

    formatted.join(", ")
}

fn wrap_method_token(token: &str) -> String {
    if token.starts_with('`') && token.ends_with('`') {
        return token.to_string();
    }
    if token.starts_with('.')
        || token.contains('(')
        || token.contains('/')
        || token.contains('\\')
        || matches!(
            token,
            "Regex" | "RegExp" | "Promise" | "Map" | "Set" | "Array" | "Object" | "JSON"
        )
    {
        format!("`{token}`")
    } else {
        token.to_string()
    }
}

fn split_top_level_commas(input: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut current = String::new();
    let mut paren_depth: usize = 0;
    let mut in_quotes: Option<char> = None;
    let mut escaped = false;

    for ch in input.chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' {
            current.push(ch);
            escaped = true;
            continue;
        }
        if let Some(q) = in_quotes {
            current.push(ch);
            if ch == q {
                in_quotes = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' | '`' => {
                in_quotes = Some(ch);
                current.push(ch);
            }
            '(' => {
                paren_depth += 1;
                current.push(ch);
            }
            ')' => {
                paren_depth = paren_depth.saturating_sub(1);
                current.push(ch);
            }
            ',' if paren_depth == 0 => {
                result.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(ch),
        }
    }

    if !current.trim().is_empty() {
        result.push(current.trim().to_string());
    }
    result
}

fn is_standalone_colon_title(trimmed: &str) -> bool {
    if !trimmed.ends_with(':') || trimmed.len() < 4 || trimmed.len() > 80 {
        return false;
    }
    // Exclude URLs, callouts, code statements, or lines with backticks/braces/semicolons/arrows.
    if trimmed.contains("->")
        || trimmed.contains('→')
        || trimmed.contains('{')
        || trimmed.contains(';')
        || trimmed.contains('`')
        || trimmed.contains("http://")
        || trimmed.contains("https://")
        || trimmed.starts_with("use:")
        || trimmed.starts_with("Use:")
    {
        return false;
    }
    let body = trimmed.trim_end_matches(':').trim();
    let words: Vec<&str> = body.split_whitespace().collect();
    if words.is_empty() || words.len() > 10 {
        return false;
    }
    // Must start with an uppercase letter, and most significant words should be Title-Cased.
    let first_is_upper = words[0]
        .chars()
        .next()
        .map(|c| c.is_ascii_uppercase())
        .unwrap_or(false);
    if !first_is_upper {
        return false;
    }
    let minor = ["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "with", "&"];
    let mut significant = 0;
    let mut capitalized = 0;
    for word in &words {
        let lower = word.to_ascii_lowercase();
        if minor.contains(&lower.as_str()) {
            continue;
        }
        significant += 1;
        if word
            .chars()
            .next()
            .map(|c| c.is_ascii_uppercase())
            .unwrap_or(false)
        {
            capitalized += 1;
        }
    }
    significant > 0 && capitalized == significant
}

fn is_sub_heading(trimmed: &str) -> bool {
    if trimmed.len() > 90
        || trimmed.contains("->")
        || trimmed.contains('→')
        || trimmed.contains(';')
        || trimmed.contains('{')
    {
        return false;
    }
    sub_heading_re().is_match(trimmed)
}

fn push_unique_rule(rules: &mut Vec<String>, rule: &str) {
    if !rules.iter().any(|r| r == rule) {
        rules.push(rule.to_string());
    }
}
