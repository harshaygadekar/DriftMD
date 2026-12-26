"""Predictor for score.py: python existing.py instant|title-case|trained"""

import os
import subprocess
import sys
from pathlib import Path

if len(sys.argv) != 2 or sys.argv[1] not in ("instant", "title-case", "trained"):
    sys.exit(__doc__)
manifest = Path(__file__).resolve().parents[4] / "Cargo.toml"
run = subprocess.run(
    ["cargo", "test", "--manifest-path", str(manifest), "--lib",
     "coding_notes::predict", "--", "--ignored", "--nocapture"],
    stdin=sys.stdin, stdout=subprocess.PIPE, text=True, encoding="utf-8",
    env={**os.environ, "DRIFTMD_PREDICTOR": sys.argv[1]},
)
_, marker, rest = run.stdout.partition("PREDICTIONS ")
if run.returncode or not marker:
    sys.exit(run.stdout or "cargo test failed")
print(rest.splitlines()[0])
