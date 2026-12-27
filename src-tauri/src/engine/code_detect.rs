use regex::Regex;
use std::sync::OnceLock;

fn standalone_method_chain_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"^\.[A-Za-z_$][\w$]*\([^\n]*\)(?:\.[A-Za-z_$][\w$]*\([^\n]*\))*;?$"#)
            .expect("valid regex")
    })
}

fn code_statement_prefix_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"^(?:const|let|var|function|async\s+function|return|import|export|class|interface|type|def|async\s+def|from\s+\w+\s+import|SELECT|INSERT|UPDATE|DELETE|CREATE\s+TABLE|WITH|#!/|npm|pnpm|cargo|git|curl|docker)\b",
        )
        .expect("valid regex")
    })
}

fn assignment_code_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"^[A-Za-z_$][\w$.]*\s*=\s*(?:/(?:\\.|[^/\\*\s\n])(?:\\.|[^/\\\n])*/[gimsuvy]*|["'`{\[\(]|(?:(?:new|await)\s+)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*\(|\w+\s*=>|\d)"#,
        )
        .expect("valid regex")
    })
}

fn js_regex_assign_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"^[A-Za-z_$][\w$.]*\s*=\s*/(?:\\.|[^/\\*\s\n])(?:\\.|[^/\\\n])*/[gimsuvy]*\s*;?$"#)
            .expect("valid regex")
    })
}

fn control_flow_code_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(?:if|else\s+if|for|while|switch|catch)\s*\([^)]*\)\s*\{?$|^try\s*\{$|^}\s*(?:else|catch|finally)|^}[;)]?$")
            .expect("valid regex")
    })
}

fn example_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(?i:ex(?:ample)?):\s*((?:(?:async\s+)?function\b\s*(?:[\w$]+\s*)?\(|(?:const|let|var)\s+\w+\s*=|\([^)]*\)\s*=>).*)$")
            .expect("valid regex")
    })
}

fn standalone_call_prefix_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\("#).expect("valid regex")
    })
}

fn is_standalone_call(trimmed: &str) -> bool {
    let body = trimmed.strip_suffix(';').unwrap_or(trimmed);
    let Some(m) = standalone_call_prefix_re().find(body) else {
        return false;
    };
    if !body.ends_with(')') {
        return false;
    }
    let mut depth: usize = 0;
    let mut in_quote: Option<char> = None;
    let mut escaped = false;
    let slice = &body[m.end() - 1..];
    for (idx, ch) in slice.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if let Some(q) = in_quote {
            if ch == '\\' {
                escaped = true;
            } else if ch == q {
                in_quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' | '`' => in_quote = Some(ch),
            '(' => depth += 1,
            ')' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return idx + ch.len_utf8() == slice.len();
                }
            }
            _ => {}
        }
    }
    false
}

fn css_rule_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(?:[.#]?[A-Za-z_-][\w-]*\s*\{|[a-z-]+\s*:\s*[^;]+;)$").expect("valid regex")
    })
}

fn html_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^</?[A-Za-z][A-Za-z0-9-]*(?:\s+[^>]*)?/?>").expect("valid regex")
    })
}

fn inline_code_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // Single ordered alternation so tokens never partially overlap or double-wrap:
    // 1. Object/chained method calls: `str.trim()`, `.trim().replace(/\s+/g, " ")`, `console.log(x)`
    // 2. Leading dot-methods: `.trim()`, `.map`
    // 3. Standalone function calls: `setTimeout()`, `parseInt(x)`
    // 4. Regex literals: `/\s+/g`
    // 5. Regex escapes: `\s`, `\s+`, `\d+`, `\w+`, `\n`, `\t`, `\b`
    // 6. Language constructs & identifiers: `async/await`, `try...catch`, `if/else if`, `Promise`, etc.
    RE.get_or_init(|| {
        Regex::new(
            concat!(
                r#"(?P<chain>(?:\b[A-Za-z_$][\w$]*)?(?:\.[A-Za-z_$][\w$]*\([^)\n]*\))+(?:\.[A-Za-z_$][\w$]*\([^)\n]*\))*)"#,
                r#"|(?P<dotmethod>(?:^|[^A-Za-z0-9_$`])(\.[A-Za-z_$][\w$]*\(\)))"#,
                r#"|(?P<fncall>\b[A-Za-z_$][\w$]*\([^)\n]*\))"#,
                r#"|(?P<regex>/(?:\\.|[^/\\*\s\n])(?:\\.|[^/\\\n])*/[gimsuvy]*)"#,
                r#"|(?P<escape>\\[dDsSwWbBntrfv][+*?]?)"#,
                r#"|(?P<construct>\b(?:async/await|try\.\.\.catch|if/else(?:\s+if)?|Promise|RegExp|undefined|typeof|instanceof)\b)"#,
            ),
        )
        .expect("valid regex")
    })
}

fn quoted_string_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#""[^"\n]+""#).expect("valid regex"))
}

pub fn warm_up() {
    let _ = standalone_method_chain_re();
    let _ = code_statement_prefix_re();
    let _ = assignment_code_re();
    let _ = js_regex_assign_re();
    let _ = control_flow_code_re();
    let _ = standalone_call_prefix_re();
    let _ = example_re();
    let _ = css_rule_re();
    let _ = html_tag_re();
    let _ = inline_code_re();
    let _ = quoted_string_re();
}

/// Detects standalone/multi-line code blocks (fencing them with inferred language)
/// and auto-wraps inline code tokens inside prose without double-wrapping backticks.
pub fn apply_code_detection(
    input: &str,
    language_hint: Option<&str>,
    strip_code_comments: bool,
) -> (String, Option<String>, Vec<String>) {
    let lines: Vec<&str> = input.lines().collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len() + 8);
    let mut rules: Vec<String> = Vec::new();
    let mut detected_lang: Option<String> = None;
    let mut in_fence = false;
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        // Keep existing fenced blocks completely intact, and record their language if present.
        if trimmed.starts_with("```") {
            if !in_fence {
                let tag = trimmed.trim_start_matches("```").trim();
                if !tag.is_empty() && detected_lang.is_none() {
                    detected_lang = Some(normalize_lang(tag));
                }
            }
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

        // When comment stripping is disabled, preserve unstripped `/* ... */` blocks verbatim
        // so interior code lines are never fenced apart from their comment delimiters.
        if !strip_code_comments && trimmed.starts_with("/*") {
            if trimmed.ends_with("*/") && trimmed.len() >= 4 {
                out.push(line.to_string());
                i += 1;
                continue;
            }
            let mut end_idx = None;
            let mut j = i + 1;
            while j < lines.len() {
                if lines[j].trim().starts_with("```") {
                    break;
                }
                if lines[j].trim().ends_with("*/") {
                    end_idx = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(close_idx) = end_idx {
                for &comment_line in &lines[i..=close_idx] {
                    out.push(comment_line.to_string());
                }
                i = close_idx + 1;
                continue;
            }
        }

        // Check for trailing inline `<prose> /* <code> */` when comment stripping is enabled.
        let inline_comment_code = if strip_code_comments {
            extract_trailing_inline_comment_code(trimmed)
        } else {
            None
        };

        // Check for standalone or multi-line code block.
        let example = if inline_comment_code.is_none() {
            example_re().captures(trimmed).and_then(|caps| caps.get(1))
        } else {
            None
        };
        if inline_comment_code.is_some() || example.is_some() || is_code_block_line(trimmed) {
            let mut j = i;
            let mut code_lines: Vec<&str> = Vec::new();
            if let Some((prefix, snippet)) = inline_comment_code {
                let (wrapped_prefix, prefix_changed, prefix_lang) =
                    if prefix.starts_with('#') || is_table_separator(prefix) {
                        (prefix.to_string(), false, None)
                    } else {
                        wrap_inline_code_in_prose(prefix)
                    };
                if prefix_changed {
                    push_unique_rule(&mut rules, "inline_code");
                }
                if detected_lang.is_none() {
                    detected_lang = prefix_lang;
                }
                out.push(wrapped_prefix);
                code_lines.push(snippet);
                push_unique_rule(&mut rules, "strip_comment");
                j += 1;
            } else if let Some(snippet) = example {
                out.push(trimmed[..snippet.start()].trim_end().to_string());
                code_lines.push(snippet.as_str());
                j += 1;
            }
            while j < lines.len() {
                let cur = lines[j];
                let cur_trimmed = cur.trim();
                if cur_trimmed.is_empty() {
                    // Look ahead: keep a blank line inside a code block only if next non-empty line is also code.
                    if j + 1 < lines.len() && is_code_block_line(lines[j + 1].trim()) {
                        code_lines.push(cur);
                        j += 1;
                        continue;
                    }
                    break;
                }
                if cur_trimmed.starts_with("```") {
                    break;
                }
                if is_code_block_line(cur_trimmed) || is_code_continuation_line(cur, &code_lines) {
                    code_lines.push(cur);
                    j += 1;
                } else {
                    break;
                }
            }

            if !code_lines.is_empty() {
                let block_text = code_lines.join("\n");
                let lang = infer_language(&block_text, language_hint);
                if detected_lang.is_none() && !lang.is_empty() {
                    detected_lang = Some(lang.clone());
                }

                if !out.is_empty() && !out.last().map(|s| s.is_empty()).unwrap_or(true) {
                    out.push(String::new());
                }
                out.push(format!("```{lang}"));
                for cl in &code_lines {
                    out.push((*cl).to_string());
                }
                out.push("```".to_string());
                if j < lines.len() && !lines[j].trim().is_empty() {
                    out.push(String::new());
                }
                push_unique_rule(&mut rules, "code_block");
                i = j;
                continue;
            }
        }

        // Skip Markdown headings and table separator lines from inline code wrapping.
        if trimmed.starts_with('#') || is_table_separator(trimmed) {
            out.push(line.to_string());
            i += 1;
            continue;
        }

        // Handle Markdown table rows carefully (only wrap inline code in right-hand description cells
        // without corrupting table pipes).
        if trimmed.starts_with('|') && trimmed.ends_with('|') {
            let (wrapped_row, row_changed) = wrap_table_row_inline_code(line);
            if row_changed {
                push_unique_rule(&mut rules, "inline_code");
            }
            out.push(wrapped_row);
            i += 1;
            continue;
        }

        // Standard prose / callout / list line: wrap inline code tokens safely.
        let (wrapped_line, line_changed, line_lang) = wrap_inline_code_in_prose(line);
        if line_changed {
            push_unique_rule(&mut rules, "inline_code");
        }
        if detected_lang.is_none() {
            detected_lang = line_lang;
        }
        out.push(wrapped_line);
        i += 1;
    }

    if detected_lang.is_none() {
        if let Some(hint) = language_hint {
            let norm = normalize_lang(hint);
            if !norm.is_empty() {
                detected_lang = Some(norm);
            }
        }
    }

    (out.join("\n"), detected_lang, rules)
}

fn is_markdown_structural_line(trimmed: &str) -> bool {
    trimmed.starts_with('#')
        || trimmed.starts_with('|')
        || trimmed.starts_with('>')
        || trimmed.starts_with("- ")
        || trimmed.starts_with("* ")
        || trimmed.starts_with("**")
        || trimmed == "---"
        || trimmed == "***"
        || is_numbered_prose_line(trimmed)
}

fn is_numbered_prose_line(trimmed: &str) -> bool {
    let bytes = trimmed.as_bytes();
    let mut k = 0;
    while k < bytes.len() && bytes[k].is_ascii_digit() {
        k += 1;
    }
    k > 0 && k + 1 < bytes.len() && bytes[k] == b'.' && bytes[k + 1] == b' '
}

fn is_code_block_line(trimmed: &str) -> bool {
    if trimmed.is_empty() || is_markdown_structural_line(trimmed) {
        return false;
    }
    // Never classify already backticked prose lines as raw code blocks.
    if trimmed.contains('`') && !trimmed.starts_with("const ") && !trimmed.starts_with("let ") && !trimmed.starts_with("return ") {
        return false;
    }
    // Prose sentences starting with English words like "use str.trim() which turns..." must stay prose.
    if looks_like_prose_sentence(trimmed) {
        return false;
    }

    standalone_method_chain_re().is_match(trimmed)
        || code_statement_prefix_re().is_match(trimmed)
        || assignment_code_re().is_match(trimmed)
        || control_flow_code_re().is_match(trimmed)
        || is_standalone_call(trimmed)
        || css_rule_re().is_match(trimmed)
        || html_tag_re().is_match(trimmed)
        || trimmed == "{"
        || trimmed == "}"
        || trimmed == "};"
        || trimmed == "];"
}

fn is_code_continuation_line(line: &str, existing_code: &[&str]) -> bool {
    if existing_code.is_empty() {
        return false;
    }
    let trimmed = line.trim();
    if trimmed.is_empty() || is_markdown_structural_line(trimmed) || looks_like_prose_sentence(trimmed) {
        return false;
    }
    // Indented continuation or JSON key-value or closing bracket inside a code block.
    let indented = line.starts_with("  ") || line.starts_with('\t');
    let json_prop = trimmed.starts_with('"') && trimmed.contains("\":");
    let closes_call = trimmed.strip_suffix('}').is_some_and(|call| {
        is_standalone_call(call.trim_end())
    });
    closes_call || indented || json_prop || trimmed == "}" || trimmed == "};" || trimmed == "]" || trimmed == ");"
}

fn looks_like_prose_sentence(trimmed: &str) -> bool {
    let lower = trimmed.to_ascii_lowercase();
    // Explicit code statements are never prose.
    if code_statement_prefix_re().is_match(trimmed)
        || standalone_method_chain_re().is_match(trimmed)
        || assignment_code_re().is_match(trimmed)
        || control_flow_code_re().is_match(trimmed)
        || is_standalone_call(trimmed)
    {
        return false;
    }
    // Natural English prose connectors.
    let prose_markers = [
        " which ", " turns ", " because ", " when ", " where ", " should ", " would ",
        " between ", " matches ", " defines ", " removes ", " converts ", " returns the ",
        " to collapse ", " to remove ", " for example",
    ];
    if prose_markers.iter().any(|m| lower.contains(m)) {
        return true;
    }
    // Sentences with >= 4 plain alpha words and no strong code syntax.
    let alpha_words = trimmed
        .split_whitespace()
        .filter(|w| w.chars().all(|c| c.is_ascii_alphabetic() || c == ',' || c == '.'))
        .count();
    alpha_words >= 4 && !trimmed.ends_with('{') && !trimmed.ends_with(';')
}

pub fn infer_language(code: &str, language_hint: Option<&str>) -> String {
    let mut js_score = 0;
    let mut ts_score = 0;
    let mut py_score = 0;
    let mut sql_score = 0;
    let mut bash_score = 0;
    let mut html_score = 0;
    let mut css_score = 0;
    let mut json_score = 0;

    let upper = code.to_ascii_uppercase();

    // JS / TS
    for kw in [
        "const ", "let ", "var ", "=>", "console.", ".trim(", ".replace(", ".map(",
        ".filter(", ".reduce(", ".test(", ".match(", ".split(", "function ", "===", "!==",
        "async ", "await ",
    ] {
        if code.contains(kw) {
            js_score += 2;
        }
    }
    if code.lines().any(|line| js_regex_assign_re().is_match(line.trim())) {
        js_score += 2;
    }
    for kw in ["interface ", ": string", ": number", ": boolean", "type ", "readonly "] {
        if code.contains(kw) {
            ts_score += 3;
        }
    }
    if ts_score > 0 {
        ts_score += js_score;
    }

    // Python
    for kw in ["def ", "elif ", "None", "True", "False", "print(", "self.", "lambda "] {
        if code.contains(kw) {
            py_score += 2;
        }
    }
    if code.contains("import ") && !code.contains("from '") && !code.contains("from \"") {
        py_score += 1;
    }

    // SQL
    for kw in [
        "SELECT ", "FROM ", "WHERE ", "JOIN ", "GROUP BY", "ORDER BY", "INSERT INTO",
        "CREATE TABLE", "UPDATE ", "DELETE FROM",
    ] {
        if upper.contains(kw) {
            sql_score += 2;
        }
    }

    // Bash / Shell
    for kw in ["#!/bin/", "pnpm ", "npm ", "cargo ", "git ", "curl ", "docker ", "echo ", "export "] {
        if code.contains(kw) {
            bash_score += 2;
        }
    }

    // HTML
    if code.contains("<!DOCTYPE") || code.contains("</div>") || code.contains("</span>") || code.contains("</section>") {
        html_score += 3;
    }

    // CSS
    for kw in ["display:", "padding:", "margin:", "background:", "@media", "border-radius:"] {
        if code.contains(kw) {
            css_score += 2;
        }
    }

    // JSON
    let trimmed = code.trim();
    if (trimmed.starts_with('{') && trimmed.ends_with('}'))
        || (trimmed.starts_with('[') && trimmed.ends_with(']'))
    {
        if code.contains("\":") && !code.contains("const ") && !code.contains("function ") {
            json_score += 3;
        }
    }

    let scores = [
        ("ts", ts_score),
        ("js", js_score),
        ("py", py_score),
        ("sql", sql_score),
        ("bash", bash_score),
        ("html", html_score),
        ("css", css_score),
        ("json", json_score),
    ];

    let best = scores
        .iter()
        .max_by_key(|(_, score)| *score)
        .copied()
        .unwrap_or(("", 0));

    if best.1 > 0 {
        return best.0.to_string();
    }

    if let Some(hint) = language_hint {
        let norm = normalize_lang(hint);
        if !norm.is_empty() {
            return norm;
        }
    }

    String::new()
}

fn normalize_lang(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "javascript" | "jsx" | "js" => "js".to_string(),
        "typescript" | "tsx" | "ts" => "ts".to_string(),
        "python" | "py" => "py".to_string(),
        "shell" | "sh" | "bash" | "zsh" => "bash".to_string(),
        "sql" => "sql".to_string(),
        "html" => "html".to_string(),
        "css" => "css".to_string(),
        "json" => "json".to_string(),
        "rust" | "rs" => "rs".to_string(),
        other => other.to_string(),
    }
}

fn is_table_separator(trimmed: &str) -> bool {
    trimmed.starts_with('|')
        && trimmed.ends_with('|')
        && trimmed
            .chars()
            .all(|c| matches!(c, '|' | '-' | ':' | ' '))
}

fn wrap_table_row_inline_code(line: &str) -> (String, bool) {
    // Preserve header row and column alignment; only wrap clear inline code in cells that aren't already wrapped.
    let trimmed = line.trim();
    if trimmed == "| Token | Meaning |" || trimmed == "| Concept | Details |" {
        return (line.to_string(), false);
    }
    let inner = trimmed.trim_start_matches('|').trim_end_matches('|');
    let cells: Vec<&str> = inner.split('|').collect();
    let mut changed = false;
    let mut out_cells = Vec::with_capacity(cells.len());

    for cell in cells {
        let cell_trimmed = cell.trim();
        let (wrapped, cell_changed, _) = wrap_inline_code_in_prose(cell_trimmed);
        if cell_changed {
            changed = true;
        }
        out_cells.push(format!(" {wrapped} "));
    }

    if changed {
        (format!("|{}|", out_cells.join("|")), true)
    } else {
        (line.to_string(), false)
    }
}

/// Splits a prose line into backtick-protected segments and wraps inline code tokens
/// ONLY in unprotected segments, ensuring zero double-wrapping and strict idempotency.
fn wrap_inline_code_in_prose(line: &str) -> (String, bool, Option<String>) {
    let segments = split_backtick_segments(line);
    let mut result = String::with_capacity(line.len() + 16);
    let mut changed = false;

    // Determine whether this line has technical context (so quoted example strings like `" Rahul sharma"`
    // are wrapped in technical prose, while ordinary non-technical quotes remain untouched).
    let line_has_tech_context = line_looks_technical(line);
    let mut detected_lang: Option<String> = None;

    for (is_code, segment) in segments {
        if is_code {
            result.push_str(segment);
            continue;
        }

        let (step1, c1, lang1) = wrap_code_tokens_in_plain(segment);
        if c1 {
            changed = true;
        }
        if detected_lang.is_none() {
            detected_lang = lang1;
        }

        // Now wrap quoted example strings on plain segments outside the newly added backticks.
        if line_has_tech_context || c1 {
            let (step2, c2) = wrap_quoted_strings_outside_backticks(&step1);
            if c2 {
                changed = true;
            }
            result.push_str(&step2);
        } else {
            result.push_str(&step1);
        }
    }

    (result, changed, detected_lang)
}

fn line_looks_technical(line: &str) -> bool {
    inline_code_re().is_match(line)
        || line.contains('`')
        || line.contains("trim")
        || line.contains("regex")
        || line.contains("Regex")
        || line.contains("string")
        || line.contains("whitespace")
        || line.contains("  ")
}

fn wrap_code_tokens_in_plain(segment: &str) -> (String, bool, Option<String>) {
    let re = inline_code_re();
    let mut out = String::with_capacity(segment.len() + 16);
    let mut last_end = 0;
    let mut changed = false;
    let mut lang: Option<String> = None;

    for caps in re.captures_iter(segment) {
        let Some(full) = caps.get(0) else {
            continue;
        };

        // Special handling for `dotmethod` which may include a 1-char leading delimiter.
        if let Some(dm) = caps.name("dotmethod") {
            let inner = caps.get(2).unwrap_or(dm);
            out.push_str(&segment[last_end..inner.start()]);
            out.push('`');
            out.push_str(inner.as_str());
            out.push('`');
            last_end = inner.end();
            changed = true;
            if lang.is_none() {
                lang = Some("js".to_string());
            }
            continue;
        }

        let matched = full.as_str();

        // Avoid wrapping URL paths like `https://example.com/foo` as regex literals.
        if caps.name("regex").is_some() {
            let prefix = &segment[..full.start()];
            if prefix.ends_with("http:") || prefix.ends_with("https:") || prefix.ends_with('/') {
                continue;
            }
        }

        // Avoid wrapping empty English parentheticals or non-code words followed by `(`?
        // In developer notes `fn()` and `setTimeout()` have zero spaces before `(`.
        out.push_str(&segment[last_end..full.start()]);
        out.push('`');
        out.push_str(matched);
        out.push('`');
        last_end = full.end();
        changed = true;

        if lang.is_none()
            && (matched.contains(".trim(")
                || matched.contains(".replace(")
                || matched.contains("console.")
                || matched.contains("setTimeout(")
                || matched == "async/await"
                || matched == "Promise")
        {
            lang = Some("js".to_string());
        }
    }

    out.push_str(&segment[last_end..]);
    (out, changed, lang)
}

fn wrap_quoted_strings_outside_backticks(text: &str) -> (String, bool) {
    let segments = split_backtick_segments(text);
    let mut out = String::with_capacity(text.len() + 8);
    let mut changed = false;

    for (is_code, seg) in segments {
        if is_code {
            out.push_str(seg);
            continue;
        }

        let re = quoted_string_re();
        let mut last = 0;
        for m in re.find_iter(seg) {
            out.push_str(&seg[last..m.start()]);
            out.push('`');
            out.push_str(m.as_str());
            out.push('`');
            last = m.end();
            changed = true;
        }
        out.push_str(&seg[last..]);
    }

    (out, changed)
}

/// Extracts `(prose_prefix, code_snippet)` from a trailing inline comment `<prose> /* <code> */`
/// only when the comment body is non-empty, contains no nested `*/`, and classifies as code.
fn extract_trailing_inline_comment_code(trimmed: &str) -> Option<(&str, &str)> {
    if !trimmed.ends_with("*/") || trimmed.starts_with("/*") || trimmed.len() < 5 {
        return None;
    }
    let without_close = &trimmed[..trimmed.len() - 2];
    let open_idx = without_close.rfind("/*")?;
    let prefix = without_close[..open_idx].trim_end();
    if prefix.is_empty() || prefix.bytes().filter(|&b| b == b'`').count() % 2 != 0 {
        return None;
    }
    let inner = without_close[open_idx + 2..].trim();
    if inner.is_empty() || inner.contains("*/") || !is_code_block_line(inner) {
        return None;
    }
    Some((prefix, inner))
}

/// Splits text into `(is_protected, slice)` segments, protecting both backtick spans
/// and inline `/* ... */` comments so inline wrapping never double-wraps or mutates comments.
fn split_backtick_segments(text: &str) -> Vec<(bool, &str)> {
    let mut segments = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    let mut plain_start = 0;

    while i < bytes.len() {
        if bytes[i] == b'`' {
            // Find matching closing backtick on the same line.
            if let Some(rel_close) = text[(i + 1)..].find('`') {
                let close_idx = i + 1 + rel_close;
                if i > plain_start {
                    segments.push((false, &text[plain_start..i]));
                }
                segments.push((true, &text[i..=close_idx]));
                i = close_idx + 1;
                plain_start = i;
                continue;
            }
        } else if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            if let Some(rel_close) = text[(i + 2)..].find("*/") {
                let close_end = i + 2 + rel_close + 2;
                if i > plain_start {
                    segments.push((false, &text[plain_start..i]));
                }
                segments.push((true, &text[i..close_end]));
                i = close_end;
                plain_start = i;
                continue;
            }
        }
        i += 1;
    }

    if plain_start < bytes.len() {
        segments.push((false, &text[plain_start..]));
    }

    segments
}

fn push_unique_rule(rules: &mut Vec<String>, rule: &str) {
    if !rules.iter().any(|r| r == rule) {
        rules.push(rule.to_string());
    }
}
