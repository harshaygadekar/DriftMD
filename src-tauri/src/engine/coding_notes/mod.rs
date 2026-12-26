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

fn title_case(raw: &str) -> bool {
    raw.lines()
        .next()
        .unwrap()
        .split_whitespace()
        .all(|word| word.starts_with(char::is_uppercase))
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
    for line in classifier::TITLES
        .lines()
        .chain(classifier::KEEP.lines())
        .chain(include_str!("extra_titles.txt").lines())
        .chain(include_str!("extra_keep.txt").lines())
    {
        assert!(ollama::candidate(line), "{line}");
        assert!(training.insert(line.to_lowercase()), "duplicate: {line}");
    }
    let mut timings = Vec::new();
    let mut rows = Vec::new();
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
            let start = std::time::Instant::now();
            let mut result = convert_block_with_engine(req).await;
            if candidate && matches!(method, Method::Ollama(_)) {
                timings.push(start.elapsed().as_secs_f64() * 1000.0);
            }
            if candidate {
                result.suggest_heading = match method {
                    Method::Trained => classifier::classify(&raw) == ollama::Choice::Heading,
                    Method::TitleCase => title_case(&raw),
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
            if matches!(method, Method::Instant) {
                rows.push((set, id, raw, heading, candidate, hit));
            }
            if hit != heading {
                println!("{name} {set} {id}: expected heading={heading}, got {hit}");
            }
        }
        println!("{name} {set} [keep, heading]: total={totals:?} eligible={eligible:?} promoted={promoted:?}");
        assert!(totals.iter().all(|&n| n > 0));
        if matches!(method, Method::Trained) {
            let expected = match set {
                "public" => [0, 7],
                "handwritten" => [0, 2],
                "willison" => [1, 11],
                _ => panic!("missing baseline for {set}"),
            };
            assert_eq!(promoted, expected, "{set}");
        }
        if matches!(method, Method::Instant) {
            assert_eq!(promoted[0], 0);
        }
    }
    if timings.len() >= 2 {
        let (first, warm) = timings.split_first_mut().unwrap();
        warm.sort_by(f64::total_cmp);
        let median = (warm[(warm.len() - 1) / 2] + warm[warm.len() / 2]) / 2.0;
        println!(
            "{name} first ms={first} warm median ms={median} repeats={}",
            warm.len()
        );
    }
    if matches!(method, Method::Instant) && std::env::var_os("DRIFTMD_EXPORT_CASES").is_some() {
        println!("CASES {}", serde_json::to_string(&rows).unwrap());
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
#[ignore = "requires local Ollama with qwen2.5:3b unloaded"]
async fn time_qwen() {
    evaluate(Method::Ollama("qwen2.5:3b")).await;
}

#[tokio::test]
#[ignore = "requires local Ollama with both tags installed"]
async fn local_models() {
    for model in ["qwen3:0.6b", "qwen2.5:3b"] {
        evaluate(Method::Ollama(model)).await;
    }
}

#[derive(serde::Deserialize)]
struct Line {
    id: String,
    text: String,
}

#[test]
#[ignore = "run through heading_test/existing.py"]
fn predict() {
    let method = std::env::var("DRIFTMD_PREDICTOR").unwrap();
    let lines: Vec<Line> = serde_json::from_reader(std::io::stdin()).unwrap();
    let out: Vec<_> = lines
        .iter()
        .map(|line| {
            let rules = convert_block(&make_req(&line.text, None, ConversionConfig::default()));
            let candidate = !rules.changed && ollama::candidate(&line.text);
            let heading = rules
                .rules_applied
                .iter()
                .any(|rule| rule.starts_with("heading_"))
                || match method.as_str() {
                    "instant" => false,
                    "title-case" => candidate && title_case(&line.text),
                    "trained" => {
                        candidate && classifier::classify(&line.text) == ollama::Choice::Heading
                    }
                    other => panic!("unknown predictor: {other}"),
                };
            serde_json::json!({"id": line.id, "heading": heading})
        })
        .collect();
    println!("PREDICTIONS {}", serde_json::to_string(&out).unwrap());
}
