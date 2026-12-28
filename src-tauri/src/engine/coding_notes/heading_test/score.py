"""Score a heading predictor on data.json. Prints totals only.

Usage: python score.py COMMAND [ARG...]
COMMAND reads [{"id","text","before","after"}] on stdin and writes
[{"id","heading"}] on stdout. It runs twice: with context, then without.
"""

import json
import subprocess
import sys
from pathlib import Path


def predict(command, rows):
    out = subprocess.run(
        command, input=json.dumps(rows), stdout=subprocess.PIPE, text=True,
        encoding="utf-8", check=True,
    ).stdout
    answers = json.loads(out)
    found = {a["id"]: a["heading"] for a in answers}
    if len(found) != len(answers) or found.keys() != {r["id"] for r in rows}:
        sys.exit("predictor must return every id exactly once")
    if not all(type(h) is bool for h in found.values()):
        sys.exit("predictor must return true or false for heading")
    return found


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    data = json.loads(Path(__file__).with_name("data.json").read_text("utf-8"))
    titles = sum(r["heading"] for r in data)
    for name, keep_context in (("with context", True), ("context blanked", False)):
        rows = [
            {
                "id": r["id"],
                "text": r["text"],
                "before": r["before"] if keep_context else [],
                "after": r["after"] if keep_context else [],
            }
            for r in data
        ]
        found = predict(sys.argv[1:], rows)
        missed = sum(r["heading"] and not found[r["id"]] for r in data)
        wrong = sum(found[r["id"]] and not r["heading"] for r in data)
        print(
            f"{name}: {missed + wrong}/{len(data)} wrong calls, "
            f"{missed}/{titles} missed titles, "
            f"{wrong}/{len(data) - titles} wrong suggestions"
        )


if __name__ == "__main__":
    main()
