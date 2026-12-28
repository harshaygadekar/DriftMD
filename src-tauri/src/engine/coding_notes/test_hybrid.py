"""Run without ML dependencies: python -m unittest test_hybrid."""

import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

from hybrid import decide, predict


class HybridTests(unittest.TestCase):
    @unittest.skipUnless(os.getenv("DRIFTMD_HYBRID_MODEL"), "requires the frozen checkpoint")
    def test_development_scores(self):
        here = Path(__file__).parent
        rows = json.loads((here / "hybrid-dev.json").read_text(encoding="utf-8"))
        for context, expected in [(True, (34, 1)), (False, (64, 1))]:
            inputs = [
                dict(id=r["id"], text=r["text"], before=r["before"] if context else [],
                     after=r["after"] if context else [])
                for r in rows
            ]
            result = subprocess.check_output(
                [sys.executable, str(here / "hybrid.py"), os.environ["DRIFTMD_HYBRID_MODEL"]],
                text=True, input=json.dumps(inputs),
            )
            answers = json.loads(result)
            self.assertEqual([x["id"] for x in answers], [r["id"] for r in rows])
            wrong = [a for r, a in zip(rows, answers) if r["heading"] != a["heading"]]
            false_prompts = sum(a["heading"] for a in wrong)
            self.assertEqual((len(wrong) - false_prompts, false_prompts), expected)

    def test_guards_override_model(self):
        for line in (
            "INFO Server Started", "2026-01-05 Server Started", "Installing dependencies",
            "SELECT Name FROM Users", "DROP TABLE Users", "Import_Data From File",
            "Run Compute(x)", "npm run build", "`Literal Code`", "Existing\nParagraph",
            "# Existing Title", "A" * 120 + " Title", "",
        ):
            with self.subTest(line=line):
                self.assertFalse(decide(line, [], ["Body"], lambda _: 1.0))
        for before, after in [
            (["```python"], []), (["~~~"], ["~~~"]), ([], ["```"]),
            (["INFO Starting Worker"], ["DEBUG Ready"]),
        ]:
            self.assertFalse(decide("File Summary", before, after, lambda _: 1.0))

    def test_context_and_model(self):
        question = "What is the cost of retrying a failed database write?"
        self.assertTrue(decide(question, [], ["Body text."], lambda _: 0.1))
        self.assertFalse(decide(question, [], [], lambda _: 0.1))
        self.assertTrue(decide(question, [], [], lambda _: 0.97))
        self.assertTrue(decide("Rules of Thumb", [], [], lambda _: 0.0))

    def test_output_contract(self):
        rows = [
            dict(id=k, text="Query Plans", before=[], after=[])
            for k in ("a", "b")
        ]
        self.assertEqual(predict(rows, lambda _: 0.0), [
            {"id": "a", "heading": True}, {"id": "b", "heading": True},
        ])

    def test_development_split(self):
        here = Path(__file__).parent
        rows = json.loads((here / "hybrid-dev.json").read_text(encoding="utf-8"))
        self.assertEqual(len(rows), 300)
        self.assertEqual(len({r["id"] for r in rows}), 300)
        self.assertEqual(sum(r["heading"] for r in rows), 150)
        training = {
            line.casefold()
            for name in ("keep", "titles", "extra_keep", "extra_titles")
            for line in (here / f"{name}.txt").read_text(encoding="utf-8").splitlines()
        }
        seen = set()
        for row in rows:
            self.assertIn(row["owner"][0].lower(), "nopqrst")
            key = row["text"].casefold()
            self.assertNotIn(key, training)
            self.assertNotIn(key, seen)
            seen.add(key)
            for side in ("before", "after"):
                self.assertLessEqual(len(row[side]), 2)
                self.assertTrue(all(line.strip() for line in row[side]))
