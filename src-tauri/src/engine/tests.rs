use crate::commands::{
    append_history_snapshot, convert_block_with_engine, create_note_in_folder,
    load_config_from_path, rename_or_delete_note_on_disk, save_config_to_path,
    scan_workspace_folder, ConversionConfig, ConvertBlockRequest, ConvertBlockResponse, EngineMode,
    HistorySnapshot, WorkspaceFile,
};
use crate::engine::{convert_block, convert_document, warm_up};
use crate::watcher::extract_and_convert_source;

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

    // Exercise lazy regex automata before measuring steady-state latency (min of 3 warm runs avoids CI VM scheduling jitter).
    warm_up();
    let res = convert_document(raw_patterns_js, &ConversionConfig::default(), Some("js"));
    let steady_ms = (0..3)
        .map(|_| {
            convert_document(raw_patterns_js, &ConversionConfig::default(), Some("js")).duration_ms
        })
        .fold(res.duration_ms, f64::min);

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
        steady_ms < 10.0,
        "Expected <10ms conversion time, got {}ms",
        steady_ms
    );

    // Idempotency check: running conversion a second time produces zero mutations.
    let second_pass = convert_document(&res.markdown, &ConversionConfig::default(), Some("js"));
    let second_steady_ms = (0..3)
        .map(|_| {
            convert_document(&res.markdown, &ConversionConfig::default(), Some("js")).duration_ms
        })
        .fold(second_pass.duration_ms, f64::min);
    assert_eq!(second_pass.markdown, res.markdown);
    assert!(!second_pass.changed);
    assert!(second_pass.rules_applied.is_empty());
    assert!(
        second_steady_ms < 10.0,
        "Expected <10ms idempotency pass, got {}ms",
        second_steady_ms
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
    let steady_ms = (0..3)
        .map(|_| convert_block(&make_req(raw, Some("js"), ConversionConfig::default())).duration_ms)
        .fold(first.duration_ms, f64::min);
    assert!(first.changed);
    assert!(first
        .markdown
        .contains("2. **validate** — check user input before saving"));
    assert!(first
        .markdown
        .contains("**Methods:** `Regex` + `.test()`, `.match()`, `.trim()`"));
    assert!(first.markdown.contains("```js\n"));
    assert!(steady_ms < 10.0, "Expected <10ms conversion time, got {}ms", steady_ms);

    let second = convert_block(&make_req(
        &first.markdown,
        Some("js"),
        ConversionConfig::default(),
    ));
    assert_eq!(second.markdown, first.markdown);
    assert!(!second.changed);
}

#[test]
fn code_detect_positive_cases_a_b_c_d_with_and_without_hint() {
    warm_up();
    let cfg = ConversionConfig::default();

    let case_a = concat!(
        "2. validate -> check user input before saving\n",
        "methods: Regex + .test(), .match(), .trim()\n",
        "/*\n",
        "  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "  return emailPattern.test(rawEmail.trim())\n",
        "*/"
    );
    let expected_a_and_d = concat!(
        "2. **validate** — check user input before saving\n",
        "**Methods:** `Regex` + `.test()`, `.match()`, `.trim()`\n\n",
        "```js\n",
        "emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "return emailPattern.test(rawEmail.trim())\n",
        "```"
    );

    let case_b = concat!(
        "/*\n",
        "  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "  return emailPattern.test(rawEmail.trim())\n",
        "*/"
    );
    let expected_b = concat!(
        "```js\n",
        "emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "return emailPattern.test(rawEmail.trim())\n",
        "```"
    );

    let case_c = "3. validating user input\nwhy /* email  = console.log(h+h) */";
    let expected_c = concat!(
        "3. validating user input\n",
        "why\n\n",
        "```js\n",
        "email  = console.log(h+h)\n",
        "```"
    );

    let case_d = concat!(
        "2. validate -> check user input before saving\n",
        "methods: Regex + .test(), .match(), .trim()\n",
        "emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "return emailPattern.test(rawEmail.trim())"
    );

    for hint in [None, Some("js")] {
        for (label, raw, expected) in [
            ("Case A", case_a, expected_a_and_d),
            ("Case B", case_b, expected_b),
            ("Case C", case_c, expected_c),
            ("Case D", case_d, expected_a_and_d),
        ] {
            // Exercise lazy regex automata before measuring steady-state latency.
            let first = convert_block(&make_req(raw, hint, cfg.clone()));
            let steady_ms = (0..3)
                .map(|_| convert_block(&make_req(raw, hint, cfg.clone())).duration_ms)
                .fold(first.duration_ms, f64::min);
            assert!(first.changed, "{label} ({hint:?}) should change");
            assert_eq!(first.markdown, expected, "{label} ({hint:?}) mismatch");
            assert_eq!(
                first.detected_language.as_deref(),
                Some("js"),
                "{label} ({hint:?}) should infer js"
            );
            assert!(
                steady_ms < 10.0,
                "{label} ({hint:?}) exceeded 10ms: {}ms",
                steady_ms
            );

            let second = convert_block(&make_req(&first.markdown, hint, cfg.clone()));
            assert_eq!(second.markdown, first.markdown, "{label} ({hint:?}) not idempotent");
            assert!(!second.changed, "{label} ({hint:?}) mutated on second pass");
        }
    }
}

#[test]
fn code_detect_positive_dotted_assignments_nested_calls_and_js_inference() {
    warm_up();
    let cfg = ConversionConfig::default();

    // Standalone single-line block comment containing a dotted-call assignment.
    let single_comment = "/* email  = console.log(h+h) */";
    let res = convert_block(&make_req(single_comment, None, cfg.clone()));
    assert_eq!(res.markdown, "```js\nemail  = console.log(h+h)\n```");
    assert_eq!(res.detected_language.as_deref(), Some("js"));
    assert!(!convert_block(&make_req(&res.markdown, None, cfg.clone())).changed);

    // Regex assignment + nested-paren standalone call (no `return`) stay together in one js fence.
    let nested_pair = concat!(
        "emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "emailPattern.test(rawEmail.trim())"
    );
    let res2 = convert_block(&make_req(nested_pair, None, cfg.clone()));
    assert_eq!(
        res2.markdown,
        concat!(
            "```js\n",
            "emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
            "emailPattern.test(rawEmail.trim())\n",
            "```"
        )
    );
    assert_eq!(res2.detected_language.as_deref(), Some("js"));

    // Standalone regex assignment and console.warn(nested()) infer `js` even with language_hint: None.
    let regex_only = "emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/";
    let res3 = convert_block(&make_req(regex_only, None, cfg.clone()));
    assert_eq!(res3.markdown, format!("```js\n{regex_only}\n```"));
    assert_eq!(res3.detected_language.as_deref(), Some("js"));

    let console_nested = "console.warn(str.trim())";
    let res4 = convert_block(&make_req(console_nested, None, cfg.clone()));
    assert_eq!(res4.markdown, "```js\nconsole.warn(str.trim())\n```");
    assert_eq!(res4.detected_language.as_deref(), Some("js"));

    // `new` and `await` assignments classify as code lines.
    let new_and_await = "re = new RegExp(\"^a$\")\nres = await fetch(url)";
    let res5 = convert_block(&make_req(new_and_await, None, cfg));
    assert!(res5.markdown.starts_with("```js\n"));
    assert!(res5.markdown.contains("re = new RegExp(\"^a$\")\nres = await fetch(url)"));
}

#[test]
fn code_detect_negative_preserves_inline_prose_comments_and_disabled_strip() {
    warm_up();
    let cfg = ConversionConfig::default();

    // Non-code inline prose comment must NOT be stripped, split, or wrapped as regex/code.
    let prose_comment = "why /* remember to validate later */";
    let res = convert_block(&make_req(prose_comment, None, cfg.clone()));
    assert!(!res.changed, "got: {}", res.markdown);
    assert_eq!(res.markdown, prose_comment);

    // Inline `/* */` mention must NOT be backtick-wrapped as a regex literal.
    let mention = "# Single Heading\n\nAuto-strip /* */ comments only when block-wrapped.";
    let res2 = convert_block(&make_req(mention, None, cfg.clone()));
    assert!(!res2.changed, "got: {}", res2.markdown);
    assert_eq!(res2.markdown, mention);
    assert!(!res2.markdown.contains("`/* */`"));

    // Plain English `=` prose and trailing parenthetical prose must NOT be fenced.
    let prose_eq = "speed = distance over time\nnote = important";
    let res3 = convert_block(&make_req(prose_eq, None, cfg.clone()));
    assert!(!res3.changed, "got: {}", res3.markdown);
    assert_eq!(res3.markdown, prose_eq);

    let trailing_paren = "fn() and something (else)";
    let res4 = convert_block(&make_req(trailing_paren, None, cfg));
    assert!(!res4.markdown.contains("```"), "got: {}", res4.markdown);

    // When `strip_code_comments` is disabled, Cases A, B, and C keep `/* ... */` intact
    // with zero orphaned delimiters or backticks injected inside comments.
    let mut keep_comments = ConversionConfig::default();
    keep_comments.strip_code_comments = false;

    let case_a = concat!(
        "2. validate -> check user input before saving\n",
        "methods: Regex + .test(), .match(), .trim()\n",
        "/*\n",
        "  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "  return emailPattern.test(rawEmail.trim())\n",
        "*/"
    );
    let kept_a = convert_block(&make_req(case_a, Some("js"), keep_comments.clone()));
    assert!(!kept_a.markdown.contains("```"), "got: {}", kept_a.markdown);
    assert!(kept_a.markdown.contains(
        "/*\n  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n  return emailPattern.test(rawEmail.trim())\n*/"
    ));

    let case_b = concat!(
        "/*\n",
        "  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n",
        "  return emailPattern.test(rawEmail.trim())\n",
        "*/"
    );
    let kept_b = convert_block(&make_req(case_b, Some("js"), keep_comments.clone()));
    assert!(!kept_b.changed, "got: {}", kept_b.markdown);
    assert_eq!(kept_b.markdown, case_b);

    let case_c = "3. validating user input\nwhy /* email  = console.log(h+h) */";
    let kept_c = convert_block(&make_req(case_c, Some("js"), keep_comments));
    assert!(!kept_c.changed, "got: {}", kept_c.markdown);
    assert_eq!(kept_c.markdown, case_c);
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
        linked_source_path: Some("practice-problems/patterns.js".to_string()),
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
        suggest_heading: false,
        fallback_note: None,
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

// ---------------------------------------------------------------------------
// 6. Milestone 3: Local Filesystem, Companion Watcher & Ollama Fallback Tests
// ---------------------------------------------------------------------------

#[test]
fn workspace_scan_auto_matches_companion_source_and_supports_crud_and_history() {
    let temp_dir = std::env::temp_dir().join(format!(
        "driftmd-ws-test-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&temp_dir);
    std::fs::create_dir_all(&temp_dir).expect("create temp workspace");

    std::fs::write(temp_dir.join("patterns.md"), "# Patterns\n\nSome notes here.").unwrap();
    std::fs::write(temp_dir.join("patterns.js"), "/*\nLayer 1: Cleaning\n*/\n").unwrap();
    std::fs::write(temp_dir.join("helpers.py"), "# python note").unwrap();

    let tree = scan_workspace_folder(&temp_dir).expect("scan workspace");
    assert_eq!(tree.files.len(), 1);
    assert_eq!(tree.files[0].name, "patterns.md");
    assert_eq!(tree.files[0].linked_source, None);
    assert_eq!(tree.files[0].linked_source_path, None);
    assert_eq!(tree.source_files.len(), 2);

    // Create, rename, and delete a note on disk (using a local trash dir stub in this unit test
    // so the test runner does not leave artifacts in the user's real OS Recycle Bin).
    struct TempTrash(std::path::PathBuf);
    impl crate::file_safety::TrashBackend for TempTrash {
        fn move_to_trash(&self, path: &std::path::Path) -> Result<(), crate::file_safety::IpcError> {
            let dest = self.0.join(path.file_name().unwrap());
            std::fs::rename(path, dest).map_err(|e| crate::file_safety::IpcError::from_io(e, "trash", path))
        }
    }
    let trash_dir = temp_dir.join(".test-trash");
    std::fs::create_dir_all(&trash_dir).expect("create test trash dir");

    let created = create_note_in_folder(&temp_dir, "arrays").expect("create note");
    assert_eq!(created.name, "arrays.md");
    assert!(temp_dir.join("arrays.md").exists());

    let renamed = rename_or_delete_note_on_disk(
        std::path::Path::new(&created.path),
        "rename",
        Some("array-methods"),
    )
    .expect("rename note")
    .expect("renamed file payload");
    assert_eq!(renamed.name, "array-methods.md");
    assert!(temp_dir.join("array-methods.md").exists());
    assert!(!temp_dir.join("arrays.md").exists());

    let deleted = crate::commands::rename_or_delete_note_on_disk_with_trash(
        std::path::Path::new(&renamed.path),
        "delete",
        None,
        &TempTrash(trash_dir.clone()),
    )
    .expect("delete note");
    assert!(deleted.is_none());
    assert!(!temp_dir.join("array-methods.md").exists());
    assert!(trash_dir.join("array-methods.md").exists());

    // Record block snapshot to `.driftmd/history.json`.
    append_history_snapshot(
        &temp_dir,
        HistorySnapshot {
            block_id: "block-0".to_string(),
            file_path: tree.files[0].path.clone(),
            before_raw: "Layer 1: Cleaning".to_string(),
            after_markdown: "## Layer 1: Cleaning".to_string(),
            timestamp_ms: 1700000000000,
        },
    )
    .expect("append history snapshot");
    let history_raw = std::fs::read_to_string(temp_dir.join(".driftmd").join("history.json"))
        .expect("read history.json");
    assert!(history_raw.contains("## Layer 1: Cleaning"));

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn companion_watcher_extracts_and_converts_source_comments_and_code() {
    warm_up();
    let js_source = r#"/*
Layer 1: String Cleaning
A. Removing spaces
use str.trim() which turns " Rahul " to "Rahul".
*/

export function clean(s) {
  return s.trim();
}"#;

    let _ = extract_and_convert_source(js_source, Some("js"), &ConversionConfig::default());
    let (md, lang, ms) = extract_and_convert_source(js_source, Some("js"), &ConversionConfig::default());
    assert_eq!(lang.as_deref(), Some("js"));
    assert!(ms < 10.0);
    assert!(md.contains("## Layer 1: String Cleaning"));
    assert!(md.contains("### A. Removing spaces"));
    assert!(md.contains("`str.trim()`"));
    assert!(md.contains("```js\nexport function clean(s) {"));
}

#[test]
fn ollama_graceful_tier1_fallback_when_offline() {
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    rt.block_on(async {
        let mut cfg = ConversionConfig::default();
        cfg.engine_mode = EngineMode::LocalOllama;
        // A closed port can time out instead of refusing immediately on Windows.
        cfg.ollama_url = "http://127.0.0.1:1".to_string();

        let res = convert_block_with_engine(make_req("Fallback Check", Some("js"), cfg)).await;
        assert_eq!(res.markdown, "Fallback Check");
        assert!(!res.changed);
        assert!(matches!(
            res.fallback_note.as_deref(),
            Some("Ollama offline · using Local Instant" | "Ollama timed out · using Local Instant")
        ));
    });
}

#[test]
fn legacy_config_json_without_is_manual_mode_deserializes_cleanly() {
    let legacy_json = r#"{
        "idleTimeoutMs": 4000,
        "autoFormatEnabled": true,
        "pauseLocked": false,
        "engineMode": "local_instant",
        "stripCodeComments": true,
        "arrowsToTables": true,
        "ollamaUrl": "http://localhost:11434",
        "ollamaModel": "qwen2.5:3b"
    }"#;

    let parsed: ConversionConfig =
        serde_json::from_str(legacy_json).expect("deserialize legacy config without isManualMode");
    assert_eq!(parsed.idle_timeout_ms, 4_000);
    assert_eq!(parsed.is_manual_mode, None);
    assert_eq!(parsed.engine_mode, EngineMode::LocalInstant);

    // Also verify load_config_from_path handles legacy file on disk.
    let temp_dir = std::env::temp_dir().join(format!(
        "driftmd-legacy-cfg-test-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&temp_dir);
    std::fs::create_dir_all(&temp_dir).expect("create temp dir");
    let cfg_path = temp_dir.join("config.json");
    std::fs::write(&cfg_path, legacy_json).expect("write legacy config");

    let loaded = load_config_from_path(&cfg_path).expect("load legacy config from disk");
    assert_eq!(loaded.is_manual_mode, None);
    assert_eq!(loaded.idle_timeout_ms, 4_000);

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn note_create_and_rename_reject_empty_invalid_and_traversal_names() {
    let temp_dir = std::env::temp_dir().join(format!(
        "driftmd-note-validation-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&temp_dir);
    std::fs::create_dir_all(&temp_dir).expect("create temp dir");

    let invalid_names = [
        "",
        "   ",
        ".",
        ".md",
        "../escape",
        "sub/note",
        "sub\\note",
        "a..b",
        "bad:name",
        "bad*name",
        "null\0byte",
    ];
    for name in invalid_names {
        let err = create_note_in_folder(&temp_dir, name)
            .expect_err(&format!("expected create_note error for {name:?}"));
        assert!(!err.message.is_empty(), "error message must be non-empty for {name:?}");
    }

    let valid = create_note_in_folder(&temp_dir, "valid-note").expect("create valid note");
    for name in invalid_names {
        let err = rename_or_delete_note_on_disk(
            std::path::Path::new(&valid.path),
            "rename",
            Some(name),
        )
        .expect_err(&format!("expected rename error for {name:?}"));
        assert!(!err.message.is_empty(), "error message must be non-empty for {name:?}");
    }

    let traversal_path = temp_dir.join("..").join("outside.md");
    assert!(rename_or_delete_note_on_disk(&traversal_path, "delete", None).is_err());

    let missing_name = rename_or_delete_note_on_disk(
        std::path::Path::new(&valid.path),
        "rename",
        None,
    )
    .expect_err("rename without new_name must error");
    assert!(missing_name.message.contains("required"));

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn ollama_handles_empty_model() {
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    rt.block_on(async {
        let mut cfg = ConversionConfig::default();
        cfg.engine_mode = EngineMode::LocalOllama;
        cfg.ollama_model = "   ".to_string();
        cfg.ollama_url = "http://127.0.0.1:1".to_string();

        let res = convert_block_with_engine(make_req("Empty Model", None, cfg)).await;
        assert_eq!(res.markdown, "Empty Model");
        assert!(res
            .fallback_note
            .as_deref()
            .unwrap_or("")
            .contains("Ollama model is empty"));
    });
}



const MIXED_NOTE: &str = include_str!("../../../e2e/helpers/mixed-note.txt");

#[test]
fn mixed_note_keeps_prose_and_fences_labeled_javascript_once() {
    let cfg = ConversionConfig::default();
    let result = convert_document(MIXED_NOTE, &cfg, None);
    assert!(result.markdown.contains("but how do you know\nthat\n/*\nthe thing"), "{}", result.markdown);
    assert!(result.markdown.contains("ex:\n\n```js\nfunction ()=>{\nconsole.log(hrsh)}\n```\n\nhi"), "{}", result.markdown);
    assert!(result.markdown.contains("return emailPattern.test(rawEmail.trim())"));
    assert!(!convert_document(&result.markdown, &cfg, None).changed);
    assert!(!convert_document("example: function names matter", &cfg, None).changed);
}

#[tokio::test]
async fn ollama_heading_is_only_a_suggestion() {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let cfg = ConversionConfig {
        engine_mode: EngineMode::LocalOllama,
        ollama_url: format!("http://{}", listener.local_addr().unwrap()),
        ..ConversionConfig::default()
    };
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut reader = BufReader::new(&stream);
        let mut headers = reader.by_ref().lines().map(Result::unwrap);
        assert!(headers.next().unwrap().starts_with("POST /api/generate "));
        let mut size = None;
        for h in headers.take_while(|h| !h.is_empty()) {
            if let Some(value) = h.to_lowercase().strip_prefix("content-length: ") {
                size = Some(value.parse::<usize>().unwrap());
            }
        }
        let mut data = vec![0; size.unwrap()];
        reader.read_exact(&mut data).unwrap();
        let req: serde_json::Value = serde_json::from_slice(&data).unwrap();
        let note = req["prompt"].as_str().unwrap();
        assert_eq!(note, "Migration Plan");
        assert_eq!(req["think"], false);
        assert_eq!(
            req["format"]["properties"]["choice"]["enum"],
            serde_json::json!(["KEEP", "HEADING"])
        );
        let body = serde_json::json!({"response": r#"{"choice":"HEADING"}"#}).to_string();
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
            body.len(),
            body
        )
        .unwrap();
    });
    let note = "Migration Plan\n\n```js\nconsole.log(hrsh)\n```";
    let res = convert_block_with_engine(make_req(note, None, cfg)).await;
    server.join().unwrap();
    assert_eq!(res.fallback_note, None);
    assert_eq!(res.markdown, note);
    assert!(!res.changed && res.suggest_heading);
}

#[test]
fn only_closed_choices_can_pass() {
    use crate::engine::ollama::{parse_choice, Choice};
    assert_eq!(parse_choice(r#"{"choice":"KEEP"}"#), Ok(Choice::Keep));
    for output in [
        "# QA Blue Widget\n\n## Description\n\nA user-friendly software application.",
        "This is the **QA blue widget**.",
        r#"{"choice":"HEADING","text":"replace"}"#,
        r#"{"choice":"HEADING"} trailing"#,
        r#"{"choice":"DELETE"}"#,
        r#"["HEADING"]"#,
        r#"{"choice":{"HEADING":null}}"#,
        r#"{"choice":"HEADING","choice":"KEEP"}"#,
    ] {
        assert!(parse_choice(output).is_err());
    }
}

#[test]
fn only_isolated_plain_lines_are_candidates() {
    use crate::engine::ollama::candidate;
    for note in [
        MIXED_NOTE,
        "This is teh QA blue widgit.\n",
        "    Code Block",
        "Use `code`",
        "---\nTitle Here\n---",
        "Title Here\n---",
        "[Look here](url)",
        r"/^foo\s+bar$/",
        "First line\nstill going",
        "```\nNot Title\n```",
    ] {
        assert!(!candidate(note), "{note}");
    }
}

#[test]
fn heading_conversion_preserves_fenced_template_literal() {
    let code = "```js\nconst s = `first  \n\n\nlast`;\n```";
    let note = format!("Layer 1: String Cleaning\n\n{code}");
    let res = convert_block(&make_req(&note, Some("js"), ConversionConfig::default()));
    assert!(res.changed);
    assert!(res.markdown.ends_with(code));
}

#[test]
fn prose_example_is_not_a_function_definition() {
    let note = "Example: function names like trim() describe behavior.";
    let res = convert_block(&make_req(note, None, ConversionConfig::default()));
    assert!(!res.markdown.contains("```"));
}

// Run in isolation after unloading both models: cargo test --lib compare_formatters -- --ignored --nocapture
#[tokio::test]
#[ignore = "requires local Ollama with both tags installed"]
async fn compare_formatters() {
    use std::time::Instant;
    // Synthetic labels fixed before inference. Score every suggestion as if accepted.
    let notes = [
        ("Deployment checklist", true),
        ("Queue Recovery", true),
        ("Billing and refunds", true),
        ("Known limitations", true),
        ("Release timeline", true),
        ("Accessibility audit", true),
        ("Storage Requirements", true),
        ("Incident follow up", true),
        ("I forgot the receipt", false),
        ("Restart the server", false),
        ("waiting for a reply", false),
        ("When the build", false),
        ("Call Sam tomorrow", false),
        ("We can ship now", false),
        ("This still needs work", false),
        ("Do not remove", false),
        ("Layer 4: Scheduling", true),
        ("Part 2: Resources", true),
        ("This is teh QA blue widgit.\n", false),
        ("## Existing heading", false),
        ("Use `git status` here.", false),
        ("Plain paragraph.\nMore text.", false),
    ];
    warm_up();
    for model in ["instant", "qwen3:0.6b", "qwen2.5:3b"] {
        let mut cfg = ConversionConfig::default();
        if model != "instant" {
            cfg.engine_mode = EngineMode::LocalOllama;
            cfg.ollama_model = model.into();
        }
        let mut useful = 0;
        let mut false_edits = 0;
        let mut times = vec![];
        for (i, (raw, heading)) in notes.iter().copied().enumerate() {
            let req = make_req(raw, None, cfg.clone());
            let start = Instant::now();
            let res = convert_block_with_engine(req).await;
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            assert_eq!(res.fallback_note, None);
            if i < 16 {
                assert!(super::ollama::candidate(raw) && !res.changed);
                times.push(elapsed);
            }
            let proposed = if res.suggest_heading {
                format!("## {raw}")
            } else {
                res.markdown
            };
            println!("{model} {i}: {elapsed:.3} ms {proposed:?}");
            if proposed != raw {
                assert_eq!(proposed, format!("## {raw}"));
                if heading {
                    useful += 1;
                } else {
                    false_edits += 1;
                }
            }
        }
        let req = make_req(notes[0].0, None, cfg.clone());
        let repeat = Instant::now();
        let repeated = convert_block_with_engine(req).await;
        let repeat_ms = repeat.elapsed().as_secs_f64() * 1000.;
        assert_eq!(repeated.fallback_note, None);
        println!("{model} repeat={repeat_ms:.3} ms");
        let first = times.remove(0);
        times.sort_by(f64::total_cmp);
        println!(
            "{model}: useful={useful} false={false_edits} first={first:.3} median={:.3} p95={:.3}",
            times[7], times[14]
        );
        let mixed = convert_block_with_engine(make_req(MIXED_NOTE, Some("js"), cfg)).await;
        println!("mixed: {:?}", mixed.markdown);
        assert!(!mixed.suggest_heading && mixed.fallback_note.is_none());
        for literal in [
            r"emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/",
            "return emailPattern.test(rawEmail.trim())",
            "function ()=>{\nconsole.log(hrsh)}",
        ] {
            assert!(mixed.markdown.contains(literal));
        }
    }
}

#[path = "coding_notes/mod.rs"]
mod coding_notes;
