use super::*;
use crate::engine::ollama;

mod classifier;

const SETS: [(&str, &str); 3] = [
    ("public", include_str!("public.json")),
    ("handwritten", include_str!("handwritten.json")),
    ("willison", include_str!("willison.json")),
];

enum Method<'a> {
    Instant,
    Ollama(&'a str),
    TitleCase,
    Trained,
}

async fn evaluate(method: Method<'_>) {
    let mut cfg = ConversionConfig::default();
    let name = match method {
        Method::Instant => "instant",
        Method::Trained => "trained",
        Method::TitleCase => "title-case",
        Method::Ollama(tag) => {
            cfg.engine_mode = EngineMode::LocalOllama;
            cfg.ollama_model = tag.into();
            tag
        }
    };
    let mut seen = std::collections::HashSet::new();
    let mut training = std::collections::HashSet::new();
    for line in classifier::TITLES.lines().chain(classifier::KEEP.lines()) {
        assert!(training.insert(line.to_lowercase()), "duplicate: {line}");
    }
    let mut combined = [0; 2];
    for (set, data) in SETS {
        let cases: Vec<(&str, bool, String)> = serde_json::from_str(data).unwrap();
        let mut totals = [0; 2];
        let mut eligible = [0; 2];
        let mut promoted = [0; 2];
        for (id, heading, raw) in cases {
            assert!(seen.insert(raw.clone()), "duplicate: {id}");
            let first = raw.lines().next().unwrap_or_default().trim().to_lowercase();
            assert!(!training.contains(&first), "training overlap: {id}");
            let i = usize::from(heading);
            totals[i] += 1;
            let req = make_req(&raw, None, cfg.clone());
            let rules = convert_block(&req);
            let candidate = !rules.changed && ollama::candidate(&raw);
            eligible[i] += usize::from(candidate);
            let mut result = convert_block_with_engine(req).await;
            if candidate {
                result.suggest_heading = match method {
                    Method::Trained => classifier::classify(&raw) == ollama::Choice::Heading,
                    Method::TitleCase => raw
                        .lines()
                        .next()
                        .unwrap()
                        .split_whitespace()
                        .all(|word| word.starts_with(char::is_uppercase)),
                    _ => result.suggest_heading,
                };
            }
            assert_eq!(result.fallback_note, None, "{id}");
            assert_eq!(result.markdown, rules.markdown, "{id}");
            if result.suggest_heading {
                assert!(
                    !matches!(method, Method::Instant) && candidate && !result.changed,
                    "{id}"
                );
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
        for i in 0..2 {
            combined[i] += promoted[i];
        }
        if matches!(method, Method::Instant) {
            assert_eq!(promoted[0], 0);
        }
    }
    if matches!(method, Method::Trained) {
        assert_eq!(
            combined,
            [1, 20],
            "review disagreements before changing the benchmark"
        );
    }
}

#[tokio::test]
async fn instant() {
    evaluate(Method::Instant).await;
}

#[tokio::test]
async fn offline_comparison() {
    evaluate(Method::TitleCase).await;
    evaluate(Method::Trained).await;
}

#[tokio::test]
#[ignore = "requires local Ollama with both tags installed"]
async fn local_models() {
    for model in ["qwen3:0.6b", "qwen2.5:3b"] {
        evaluate(Method::Ollama(model)).await;
    }
}
