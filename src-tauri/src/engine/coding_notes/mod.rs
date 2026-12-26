use super::*;
use crate::engine::ollama;

const SETS: [(&str, &str); 2] = [
    ("public", include_str!("public.json")),
    ("handwritten", include_str!("handwritten.json")),
];

async fn evaluate(model: Option<&str>) {
    let mut cfg = ConversionConfig::default();
    if let Some(tag) = model {
        cfg.engine_mode = EngineMode::LocalOllama;
        cfg.ollama_model = tag.into();
    }
    let name = model.unwrap_or("instant");
    let mut seen = std::collections::HashSet::new();
    for (set, data) in SETS {
        let cases: Vec<(&str, bool, String)> = serde_json::from_str(data).unwrap();
        let mut totals = [0; 2];
        let mut eligible = [0; 2];
        let mut promoted = [0; 2];
        for (id, heading, raw) in cases {
            assert!(seen.insert(raw.clone()), "duplicate: {id}");
            let i = usize::from(heading);
            totals[i] += 1;
            let req = make_req(&raw, None, cfg.clone());
            let rules = convert_block(&req);
            let candidate = !rules.changed && ollama::candidate(&raw);
            eligible[i] += usize::from(candidate);
            let result = convert_block_with_engine(req).await;
            assert_eq!(result.fallback_note, None, "{id}");
            assert_eq!(result.markdown, rules.markdown, "{id}");
            if result.suggest_heading {
                assert!(model.is_some() && candidate && !result.changed, "{id}");
                assert_eq!(result.markdown, raw, "{id}");
            }
            let hit = result.suggest_heading
                || rules
                    .rules_applied
                    .iter()
                    .any(|rule| rule.starts_with("heading_"));
            if rules.changed && !hit {
                println!("{name} {set} {id}: other rules {:?}", rules.rules_applied);
            }
            promoted[i] += usize::from(hit);
            if hit != heading {
                println!("{name} {set} {id}: expected heading={heading}, got {hit}");
            }
        }
        println!("{name} {set} [keep, heading]: total={totals:?} eligible={eligible:?} promoted={promoted:?}");
        assert!(totals.iter().all(|&n| n > 0));
        if model.is_none() {
            assert_eq!(promoted[0], 0);
        }
    }
}

#[tokio::test]
async fn instant() {
    evaluate(None).await;
}

#[tokio::test]
#[ignore = "requires local Ollama with both tags installed"]
async fn local_models() {
    for model in ["qwen3:0.6b", "qwen2.5:3b"] {
        evaluate(Some(model)).await;
    }
}
