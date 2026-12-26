use super::ollama::Choice;

pub(super) const TITLES: &str = include_str!("titles.txt");
pub(super) const KEEP: &str = include_str!("keep.txt");

type Vector = [f64; 10];

const WEIGHTS: Vector = [
    -2.156031978,
    -0.728095307,
    0.860209031,
    1.915294821,
    0.239300873,
    -0.602328429,
    2.349501835,
    1.243176100,
    -1.311149041,
    0.746978818,
];

fn features(line: &str) -> Vector {
    let words: Vec<_> = line.split_whitespace().collect();
    let n = words.len() as f64;
    let first = words[0];
    let capitalized = |s: &str| s.starts_with(char::is_uppercase);
    let initial_cap = f64::from(capitalized(first));
    let count = |f: fn(&str) -> bool| words.iter().filter(|w| f(w)).count() as f64;
    [
        1.0,
        n / 8.0,
        line.len() as f64 / 72.0,
        initial_cap,
        (count(capitalized) - initial_cap) / (n - 1.0),
        count(|w| w.chars().all(char::is_uppercase)) / n,
        f64::from(first.ends_with("ing")),
        f64::from(words.last().unwrap().ends_with('s')),
        f64::from(count(|w| matches!(w, "I" | "we" | "it" | "you" | "this" | "my")) > 0.0),
        f64::from(count(|w| matches!(w, "for" | "in" | "of" | "to" | "with" | "on")) > 0.0),
    ]
}

fn score(weights: &Vector, x: &Vector) -> f64 {
    weights.iter().zip(x).map(|(w, v)| w * v).sum()
}

fn train() -> Vector {
    let mut samples = Vec::new();
    for (data, label) in [(TITLES, 1.0), (KEEP, 0.0)] {
        for line in data.lines() {
            assert!(super::ollama::candidate(line), "{line}");
            samples.push((features(line), label));
        }
    }
    let mut weights = [0.0; 10];
    for _ in 0..2000 {
        let mut gradient = [0.0; 10];
        for (x, label) in &samples {
            let error = 1.0 / (1.0 + (-score(&weights, x)).exp()) - label;
            for (g, v) in gradient.iter_mut().zip(x) {
                *g += error * v;
            }
        }
        for (i, w) in weights.iter_mut().enumerate() {
            let penalty = if i == 0 { 0.0 } else { 0.005 * *w };
            *w -= gradient[i] / samples.len() as f64 + penalty;
        }
    }
    weights
}

pub(super) fn classify(text: &str) -> Choice {
    if super::ollama::candidate(text)
        && score(&WEIGHTS, &features(text.lines().next().unwrap())) >= 3.0_f64.ln()
    {
        Choice::Heading
    } else {
        Choice::Keep
    }
}

#[test]
fn reproduce_weights() {
    for (actual, expected) in train().into_iter().zip(WEIGHTS) {
        assert!((actual - expected).abs() < 1e-8);
    }
}
