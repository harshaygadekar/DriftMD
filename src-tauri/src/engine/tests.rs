use crate::commands::{
    load_config_from_path, save_config_to_path, ConversionConfig, ConvertBlockRequest,
    ConvertBlockResponse, EngineMode, WorkspaceFile,
};
use crate::engine::{convert_block, convert_document, warm_up};

fn make_req(raw: &str, hint: Option<&str>, config: ConversionConfig) -> ConvertBlockRequest {
    ConvertBlockRequest {
        block_id: "blk-1".to_string(),
        raw_text: raw.to_string(),
        language_hint: hint.map(|s| s.to_string()),
        config,
    }
}

// ---------------------------------------------------------------------------
// 1. Comment Unwrapper (comments.rs) — Positive & Negative
// ---------------------------------------------------------------------------

#[test]
fn comments_positive_unwraps_block_and_jsdoc_stars() {
    let raw = "/**\n * Layer 1: String Cleaning\n * use str.trim()\n */";
    let res = convert_block(&make_req(raw, Some("js"), ConversionConfig::default()));
    assert!(res.changed);
    assert!(res.rules_applied.contains(&"strip_comment".to_string()));
    assert!(res.markdown.contains("## Layer 1: String Cleaning"));
    assert!(res.markdown.contains("use `str.trim()`"));
    assert!(!res.markdown.contains("/*"));
    assert!(!res.markdown.contains("*/"));
}

#[test]
fn comments_positive_unwraps_uniform_slashes_while_preserving_arrow_slash_token() {
    let raw = "// A. Regex basics\n// -> defines a regex\n// \\s -> matches any whitespace character";
    let res = convert_block(&make_req(raw, Some("js"), ConversionConfig::default()));
    assert!(res.changed);
    assert!(res.rules_applied.contains(&"strip_comment".to_string()));
    assert!(res.markdown.contains("### A. Regex basics"));
    assert!(res.markdown.contains("| `//` | defines a regex |"));
    assert!(res.markdown.contains("| `\\s` | matches any whitespace character |"));
}

#[test]
fn comments_positive_unwraps_uniform_hash_comment_block() {
    let raw = "# Layer 2: List Filtering\n# note: prefer comprehensions for clarity";
    let res = convert_block(&make_req(raw, Some("py"), ConversionConfig::default()));
    assert!(res.changed);
    assert!(res.rules_applied.contains(&"strip_comment".to_string()));
    assert!(res.markdown.contains("## Layer 2: List Filtering"));
    assert!(res.markdown.contains("**Note:** prefer comprehensions for clarity"));
}

#[test]
fn comments_negative_respects_disabled_flag() {
    let mut cfg = ConversionConfig::default();
    cfg.strip_code_comments = false;
    let raw = "/*\n * Keep this comment wrapper\n */";
    let res = convert_block(&make_req(raw, None, cfg));
    assert!(!res.rules_applied.contains(&"strip_comment".to_string()));
    assert!(res.markdown.contains("/*"));
    assert!(res.markdown.contains("*/"));
}

#[test]
fn comments_negative_preserves_markdown_headings_and_inline_comment_mention() {
    let raw = "# Single Heading\n\nAuto-strip /* */ comments only when block-wrapped.";
    let res = convert_block(&make_req(raw, None, ConversionConfig::default()));
    assert!(!res.rules_applied.contains(&"strip_comment".to_string()));
    assert!(res.markdown.starts_with("# Single Heading"));
    assert!(res.markdown.contains("/* */"));
}

// ---------------------------------------------------------------------------
// 2. Structure (structure.rs) — Headings, Lists, Callouts, Arrow Tables
// ---------------------------------------------------------------------------

#[test]
fn structure_positive_headings_layer_part_section_colon_and_subheadings() {
    let raw = "Layer 1: Intro\n\nPart 2: Deep Dive\n\nSection 3: Summary\n\nEdge Cases:\n\nA. First Case\nI. Roman Setup";
    let res = convert_block(&make_req(raw, None, ConversionConfig::default()));
    assert!(res.markdown.contains("## Layer 1: Intro"));
    assert!(res.markdown.contains("## Part 2: Deep Dive"));
    assert!(res.markdown.contains("## Section 3: Summary"));
    assert!(res.markdown.contains("## Edge Cases"));
    assert!(res.markdown.contains("### A. First Case"));
    assert!(res.markdown.contains("### I. Roman Setup"));
}

#[test]
fn structure_negative_does_not_turn_lowercase_or_url_colon_into_heading() {
    let raw = "use: this lowercase lead line:\n\nhttp://localhost:11434:";
    let res = convert_block(&make_req(raw, None, ConversionConfig::default()));
    assert!(!res.rules_applied.contains(&"heading_h2".to_string()));
    assert!(!res.markdown.contains("## "));
}

#[test]
fn structure_positive_numbered_arrow_list_and_callouts() {
    let raw = "1. Clean -> problem is asking to normalize spacing\nmethods: .trim(), .replace(/\\s+/g, \" \"), .toUpper(), .split()\nnote: check null inputs first";
    let res = convert_block(&make_req(raw, Some("js"), ConversionConfig::default()));
    assert!(res.rules_applied.contains(&"numbered_arrow_list".to_string()));
    assert!(res.rules_applied.contains(&"callout_list".to_string()));
    assert!(res
        .markdown
        .contains("1. **Clean** — problem is asking to normalize spacing"));
    assert!(res
        .markdown
        .contains("**Methods:** `.trim()`, `.replace(/\\s+/g, \" \")`, `.toUpper()`, `.split()`"));
    assert!(res.markdown.contains("**Note:** check null inputs first"));
}

#[test]
fn structure_positive_arrow_table_token_and_concept_headers() {
    let raw = "// -> defines a regex\n\\s -> matches any whitespace character";
    let res = convert_block(&make_req(raw, Some("js"), ConversionConfig::default()));
    assert!(res.rules_applied.contains(&"arrow_table".to_string()));
    assert_eq!(
        res.markdown,
        "| Token | Meaning |\n| --- | --- |\n| `//` | defines a regex |\n| `\\s` | matches any whitespace character |"
    );

    let concepts = "Flow Mode -> centered single column canvas\nSplit Mode -> linked source and live preview";
    let res2 = convert_block(&make_req(concepts, None, ConversionConfig::default()));
    assert!(res2.markdown.contains("| Concept | Details |"));
    assert!(res2
        .markdown
        .contains("| Flow Mode | centered single column canvas |"));
}

#[test]
fn structure_negative_single_arrow_line_and_disabled_arrows_to_tables() {
    let single = "input -> output";
    let res = convert_block(&make_req(single, None, ConversionConfig::default()));
    assert!(!res.rules_applied.contains(&"arrow_table".to_string()));
    assert!(!res.markdown.contains("| Token |"));

    let mut cfg = ConversionConfig::default();
    cfg.arrows_to_tables = false;
    let pair = "// -> defines a regex\n\\s -> matches any whitespace character";
    let res2 = convert_block(&make_req(pair, None, cfg));
    assert!(!res2.rules_applied.contains(&"arrow_table".to_string()));
    assert!(!res2.markdown.contains("| --- | --- |"));
}

// ---------------------------------------------------------------------------
// 3. Code Detection & Inline Wrapping (code_detect.rs) — Positive & Negative
// ---------------------------------------------------------------------------

#[test]
fn code_detect_positive_inline_methods_regex_quotes_and_constructs() {
    let raw = "Call str.trim() or setTimeout() with /\\s+/g and \\d+ using async/await and Promise. Turns \" Rahul sharma\" to \"Rahul sharma\".";
    let res = convert_block(&make_req(raw, Some("js"), ConversionConfig::default()));
    assert!(res.rules_applied.contains(&"inline_code".to_string()));
    assert!(res.markdown.contains("`str.trim()`"));
    assert!(res.markdown.contains("`setTimeout()`"));
    assert!(res.markdown.contains("`/\\s+/g`"));
    assert!(res.markdown.contains("`\\d+`"));
    assert!(res.markdown.contains("`async/await`"));
    assert!(res.markdown.contains("`Promise`."));
    assert!(res.markdown.contains("`\" Rahul sharma\"`"));
    assert!(res.markdown.contains("`\"Rahul sharma\"`."));
    // Zero awkward space before trailing periods.
    assert!(!res.markdown.contains("` ."));
}

#[test]
fn code_detect_negative_never_double_wraps_existing_backticks_or_plain_quotes() {
    let already = "Use `str.trim()` to normalize `\" Rahul sharma\"` cleanly.";
    let res = convert_block(&make_req(already, Some("js"), ConversionConfig::default()));
    assert!(!res.markdown.contains("``"));
    assert!(!res.changed);

    let plain_prose = "She said \"good morning\" before starting the meeting.";
    let res2 = convert_block(&make_req(plain_prose, None, ConversionConfig::default()));
    assert!(!res2.changed);
    assert_eq!(res2.markdown, plain_prose);
}

#[test]
fn code_detect_positive_fences_multiline_snippets_with_inferred_languages() {
    let js_snippet = "const clean = (s) => s.trim().replace(/\\s+/g, \" \");\nreturn clean(input);";
    let js_res = convert_block(&make_req(js_snippet, None, ConversionConfig::default()));
    assert!(js_res.rules_applied.contains(&"code_block".to_string()));
    assert_eq!(js_res.detected_language.as_deref(), Some("js"));
    assert!(js_res.markdown.starts_with("```js\n"));
    assert!(js_res.markdown.ends_with("\n```"));

    let py_snippet = "def clean_name(s):\n    return s.strip()\nprint(clean_name(\" hi \"))";
    let py_res = convert_block(&make_req(py_snippet, None, ConversionConfig::default()));
    assert_eq!(py_res.detected_language.as_deref(), Some("py"));
    assert!(py_res.markdown.starts_with("```py\n"));

    let sql_snippet = "SELECT id, name FROM users\nWHERE active = 1;";
    let sql_res = convert_block(&make_req(sql_snippet, None, ConversionConfig::default()));
    assert_eq!(sql_res.detected_language.as_deref(), Some("sql"));
    assert!(sql_res.markdown.starts_with("```sql\n"));
}

#[test]
fn code_detect_negative_does_not_fence_prose_sentence_mentioning_code() {
    let prose = "use str.trim() which turns \" Rahul sharma\" to \"Rahul sharma\".";
    let res = convert_block(&make_req(prose, Some("js"), ConversionConfig::default()));
    assert!(!res.rules_applied.contains(&"code_block".to_string()));
    assert!(!res.markdown.contains("```"));
    assert_eq!(
        res.markdown,
        "use `str.trim()` which turns `\" Rahul sharma\"` to `\"Rahul sharma\"`."
    );
}

// ---------------------------------------------------------------------------
// 4. Golden Acceptance Fixture (patterns.js) + Idempotency + <10ms Timing
// ---------------------------------------------------------------------------

#[test]
fn golden_patterns_js_fixture_deterministic_idempotent_and_under_10ms() {
    warm_up();
    let raw_patterns_js = r#"/*
 * Layer 1: String Cleaning, Transformation & Extraction
 *
 * A. Removing unnecessary spaces
 * use str.trim() which turns " Rahul sharma" to "Rahul sharma".
 *
 * .trim().replace(/\s+/g, " ")
 *
 * // -> defines a regex
 * \s -> matches any whitespace character
 */"#;

    let res = convert_document(raw_patterns_js, &ConversionConfig::default(), Some("js"));

    let expected = concat!(
        "## Layer 1: String Cleaning, Transformation & Extraction\n\n",
        "### A. Removing unnecessary spaces\n",
        "use `str.trim()` which turns `\" Rahul sharma\"` to `\"Rahul sharma\"`.\n\n",
        "```js\n",
        ".trim().replace(/\\s+/g, \" \")\n",
        "```\n\n",
        "| Token | Meaning |\n",
        "| --- | --- |\n",
        "| `//` | defines a regex |\n",
        "| `\\s` | matches any whitespace character |"
    );

    assert_eq!(res.markdown, expected);
    assert_eq!(res.detected_language.as_deref(), Some("js"));
    assert!(res.changed);
    assert!(
        res.duration_ms < 10.0,
        "Expected <10ms conversion time, got {}ms",
        res.duration_ms
    );

    // Idempotency check: running conversion a second time produces zero mutations.
    let second_pass = convert_document(&res.markdown, &ConversionConfig::default(), Some("js"));
    assert_eq!(second_pass.markdown, res.markdown);
    assert!(!second_pass.changed);
    assert!(second_pass.rules_applied.is_empty());
    assert!(
        second_pass.duration_ms < 10.0,
        "Expected <10ms idempotency pass, got {}ms",
        second_pass.duration_ms
    );
}

#[test]
fn active_raw_block_converts_cleanly_and_is_idempotent() {
    warm_up();
    let raw = concat!(
        "2. validate -> check user input before saving\n",
        "methods: Regex + .test(), .match(), .trim()\n",
        "/*\n",
        "  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "  return emailPattern.test(rawEmail.trim())\n",
        "*/"
    );

    let first = convert_block(&make_req(raw, Some("js"), ConversionConfig::default()));
    assert!(first.changed);
    assert!(first
        .markdown
        .contains("2. **validate** — check user input before saving"));
    assert!(first
        .markdown
        .contains("**Methods:** `Regex` + `.test()`, `.match()`, `.trim()`"));
    assert!(first.markdown.contains("```js\n"));
    assert!(first.duration_ms < 10.0);

    let second = convert_block(&make_req(
        &first.markdown,
        Some("js"),
        ConversionConfig::default(),
    ));
    assert_eq!(second.markdown, first.markdown);
    assert!(!second.changed);
}

// ---------------------------------------------------------------------------
// 5. Shared IPC Serde Contract & Config Persistence Tests
// ---------------------------------------------------------------------------

#[test]
fn ipc_structs_serialize_with_exact_camel_case_contract() {
    let cfg = ConversionConfig::default();
    let val = serde_json::to_value(&cfg).expect("serialize config");
    assert_eq!(val["idleTimeoutMs"], 5000);
    assert_eq!(val["autoFormatEnabled"], true);
    assert_eq!(val["pauseLocked"], false);
    assert_eq!(val["engineMode"], "local_instant");
    assert_eq!(val["stripCodeComments"], true);
    assert_eq!(val["arrowsToTables"], true);
    assert_eq!(val["ollamaUrl"], "http://localhost:11434");
    assert_eq!(val["ollamaModel"], "qwen2.5:3b");

    let file = WorkspaceFile {
        id: "patterns".to_string(),
        name: "patterns.md".to_string(),
        path: "practice-problems/patterns.md".to_string(),
        linked_source: Some("patterns.js".to_string()),
        word_count: 248,
    };
    let file_val = serde_json::to_value(&file).expect("serialize workspace file");
    assert_eq!(file_val["linkedSource"], "patterns.js");
    assert_eq!(file_val["wordCount"], 248);

    let resp = ConvertBlockResponse {
        block_id: "b1".to_string(),
        markdown: "## Hi".to_string(),
        detected_language: Some("js".to_string()),
        rules_applied: vec!["heading_h2".to_string()],
        duration_ms: 0.25,
        changed: true,
    };
    let resp_val = serde_json::to_value(&resp).expect("serialize response");
    assert_eq!(resp_val["blockId"], "b1");
    assert_eq!(resp_val["detectedLanguage"], "js");
    assert_eq!(resp_val["rulesApplied"][0], "heading_h2");
    assert_eq!(resp_val["durationMs"], 0.25);
}

#[test]
fn config_persistence_round_trips_and_clamps_timeout() {
    let temp_dir = std::env::temp_dir().join(format!(
        "driftmd-config-test-{}",
        std::process::id()
    ));
    let path = temp_dir.join("config.json");
    let _ = std::fs::remove_dir_all(&temp_dir);

    // Missing file returns defaults safely.
    let initial = load_config_from_path(&path).expect("load default");
    assert_eq!(initial, ConversionConfig::default());

    // Saving clamps out-of-range timeout and persists exact settings.
    let mut custom = ConversionConfig::default();
    custom.idle_timeout_ms = 99_000;
    custom.engine_mode = EngineMode::LocalOllama;
    custom.strip_code_comments = false;
    save_config_to_path(&path, &custom).expect("save config");

    let loaded = load_config_from_path(&path).expect("reload config");
    assert_eq!(loaded.idle_timeout_ms, 30_000);
    assert_eq!(loaded.engine_mode, EngineMode::LocalOllama);
    assert!(!loaded.strip_code_comments);

    let _ = std::fs::remove_dir_all(&temp_dir);
}
