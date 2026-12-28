# Heading test: 60 new authors

**Evaluation only.** Don't train, tune or pick a variant on these lines,
their documents, or paraphrases of them. Report totals, not individual rows.

`data.json` holds 1,000 lines, 500 titles and 500 lines to leave alone, from
60 GitHub owners whose names start with a to m. None appears in the earlier
sets. `sources.json` pins each repository's revision, licence and copyright
notice; full licence texts are in `licences/`. Lines were extracted from the
notes and had heading markers removed; no other wording was changed.

## How the lines were chosen

- **Titles** are lines the author marked as a top-level Markdown heading.
  173 open a file; the other 327 are inside documents.
- **Lines to leave alone** are plain paragraph lines, list items and lines in
  fenced code. 33 open a file. They are the author's own formatting.
- `before` and `after` hold up to two nonblank lines each. Front matter and
  setext underlines are omitted; code fences stay as written.
- Lines are 3 to 110 characters (200 for paragraphs that open a file), in
  English, with no links or HTML. READMEs, tables and quotes are not sampled.
  Repeated text and text from the earlier training and test sets is excluded.
- An agent read all 1,000 lines and swapped out plain lines that work as
  titles and malformed headings. It also dropped sources that were
  site templates, product documentation or copied notes. Some odd titles and
  a few title-like list items may remain. This was not an
  independent human review. Labels were committed before any scoring.

The even split does not match real notes, where most lines are not titles,
so expect a different share of wrong suggestions in use.

## Results

Scored once, on 2026-12-26, after the labels were committed.

| Predictor | Wrong calls | Missed titles | Wrong suggestions |
|---|---|---|---|
| Local Instant | 497/1000 | 496/500 | 1/500 |
| Capitalization rule | 386/1000 | 385/500 | 1/500 |
| Current model (`classifier.rs`) | 420/1000 | 419/500 | 1/500 |

Totals are the same with context blanked, because these three read only
`text`. As in the app, the rule and the model run only on lines that pass
`ollama::candidate`, and Local Instant's own headings count for all three.

## Score a candidate

```sh
cd src-tauri/src/engine/coding_notes/heading_test
python score.py python existing.py trained   # instant, title-case or trained
python score.py path/to/candidate --its-args
```

The command reads `[{"id","text","before","after"}]` on stdin and writes
`[{"id","heading": bool}]` on stdout. It never receives the label or source.
A line it declines must be returned as `false`.
