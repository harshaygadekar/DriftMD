use regex::Regex;
use std::sync::OnceLock;

fn arrow_slash_token_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*//\s*(?:->|→)\s*.+$").expect("valid regex"))
}

pub fn warm_up() {
    let _ = arrow_slash_token_re();
}

fn is_arrow_slash_token(line: &str) -> bool {
    arrow_slash_token_re().is_match(line)
}

/// Unwraps `/* ... */`, JSDoc `* ` prefixes, and uniform `//` or `#` line comments
/// outside existing fenced code blocks. Preserves literal `// -> ...` arrow tokens.
pub fn strip_comments(input: &str) -> (String, bool) {
    if input.trim().is_empty() {
        return (input.to_string(), false);
    }

    let mut changed = false;
    let mut text = input.to_string();

    // Pass 1: Unwrap block comments `/* ... */` (whole block or standalone /* ... */ regions outside fences).
    let (after_block, block_changed) = unwrap_block_comments(&text);
    if block_changed {
        text = after_block;
        changed = true;
    }

    // Pass 2: Unwrap uniform `//` or `#` comment prefixes across non-fenced text.
    let (after_line, line_changed) = unwrap_uniform_line_comments(&text);
    if line_changed {
        text = after_line;
        changed = true;
    }

    if changed {
        (dedent_non_fenced(&text), true)
    } else {
        (input.to_string(), false)
    }
}

fn unwrap_block_comments(input: &str) -> (String, bool) {
    let lines: Vec<&str> = input.lines().collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut in_fence = false;
    let mut changed = false;
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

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

        // Single-line standalone `/* ... */`
        if trimmed.starts_with("/*") && trimmed.ends_with("*/") && trimmed.len() >= 4 {
            let inner = trimmed
                .trim_start_matches("/**")
                .trim_start_matches("/*")
                .trim_end_matches("*/")
                .trim();
            if !inner.is_empty() {
                out.push(inner.to_string());
            }
            changed = true;
            i += 1;
            continue;
        }

        // Multi-line `/* ...` through `... */`
        if trimmed.starts_with("/*") {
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
                let mut block_lines: Vec<String> = Vec::new();

                // Opening line content after `/*` or `/**`
                let open_rest = trimmed
                    .trim_start_matches("/**")
                    .trim_start_matches("/*")
                    .trim();
                if !open_rest.is_empty() {
                    block_lines.push(open_rest.to_string());
                }

                // Interior lines (strip leading JSDoc `* ` or bare `*`)
                for &mid in &lines[(i + 1)..close_idx] {
                    block_lines.push(strip_jsdoc_star(mid));
                }

                // Closing line content before `*/`
                let close_trimmed = lines[close_idx].trim();
                let close_before = close_trimmed.trim_end_matches("*/").trim();
                let close_cleaned = strip_jsdoc_star(close_before);
                if !close_cleaned.trim().is_empty() {
                    block_lines.push(close_cleaned);
                }

                let dedented = dedent_lines(&block_lines);
                out.extend(dedented);
                changed = true;
                i = close_idx + 1;
                continue;
            }
        }

        out.push(line.to_string());
        i += 1;
    }

    (out.join("\n"), changed)
}

fn strip_jsdoc_star(line: &str) -> String {
    let trimmed_start = line.trim_start();
    if let Some(rest) = trimmed_start.strip_prefix('*') {
        // Avoid stripping Markdown bold `**text**` or italic `*word*` if it wasn't a JSDoc prefix,
        // wait: inside `/* ... */` leading `* ` or bare `*` is JSDoc.
        if rest.is_empty() {
            return String::new();
        }
        if let Some(after_space) = rest.strip_prefix(' ') {
            return after_space.to_string();
        }
        if let Some(after_tab) = rest.strip_prefix('\t') {
            return after_tab.to_string();
        }
    }
    line.to_string()
}

fn unwrap_uniform_line_comments(input: &str) -> (String, bool) {
    let lines: Vec<&str> = input.lines().collect();

    // Do not attempt uniform line-comment unwrap if there are fenced blocks present.
    if lines.iter().any(|l| l.trim_start().starts_with("```")) {
        return (input.to_string(), false);
    }

    let non_empty: Vec<&str> = lines.iter().copied().filter(|l| !l.trim().is_empty()).collect();
    if non_empty.is_empty() {
        return (input.to_string(), false);
    }

    // Check uniform `//` comment block:
    // Every non-empty line either starts with `//` (normal comment) or is a literal `// -> ...` token.
    // We require at least one non-arrow `//` comment line so a standalone `// -> defines a regex`
    // arrow block is NOT treated as a comment to strip.
    let all_slash_prefixed = non_empty
        .iter()
        .all(|l| l.trim_start().starts_with("//"));
    let has_non_arrow_slash = non_empty
        .iter()
        .any(|l| l.trim_start().starts_with("//") && !is_arrow_slash_token(l));

    if all_slash_prefixed && has_non_arrow_slash {
        let mut out = Vec::with_capacity(lines.len());
        for line in lines {
            if line.trim().is_empty() {
                out.push(String::new());
            } else if is_arrow_slash_token(line) {
                // Preserve literal `// -> ...` untouched.
                out.push(line.trim_start().to_string());
            } else {
                let ts = line.trim_start();
                let rest = ts.strip_prefix("//").unwrap_or(ts);
                let rest = rest.strip_prefix(' ').unwrap_or(rest);
                out.push(rest.to_string());
            }
        }
        return (out.join("\n"), true);
    }

    // Check uniform `#` comment block (Python / Shell):
    // Require >= 2 non-empty lines and EVERY non-empty line starts with a single `#` (not `##`),
    // so single Markdown `# Heading` or `## Heading` lines are never stripped.
    if non_empty.len() >= 2 {
        let all_single_hash = non_empty.iter().all(|l| {
            let ts = l.trim_start();
            ts.starts_with('#')
                && !ts.starts_with("##")
                && (ts.len() == 1 || ts.as_bytes()[1] == b' ' || ts.as_bytes()[1] == b'\t')
        });

        if all_single_hash {
            let mut out = Vec::with_capacity(lines.len());
            for line in lines {
                if line.trim().is_empty() {
                    out.push(String::new());
                } else {
                    let ts = line.trim_start();
                    let rest = ts.strip_prefix('#').unwrap_or(ts);
                    let rest = rest.strip_prefix(' ').unwrap_or(rest);
                    out.push(rest.to_string());
                }
            }
            return (out.join("\n"), true);
        }
    }

    (input.to_string(), false)
}

fn dedent_lines(lines: &[String]) -> Vec<String> {
    let min_indent = lines
        .iter()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.len() - l.trim_start_matches([' ', '\t']).len())
        .min()
        .unwrap_or(0);

    if min_indent == 0 {
        return lines.to_vec();
    }

    lines
        .iter()
        .map(|l| {
            if l.trim().is_empty() {
                String::new()
            } else if l.len() >= min_indent {
                l[min_indent..].to_string()
            } else {
                l.trim_start().to_string()
            }
        })
        .collect()
}

fn dedent_non_fenced(input: &str) -> String {
    let lines: Vec<String> = input.lines().map(|l| l.to_string()).collect();
    let has_fence = lines.iter().any(|l| l.trim_start().starts_with("```"));
    if has_fence {
        return input.to_string();
    }
    dedent_lines(&lines).join("\n")
}
