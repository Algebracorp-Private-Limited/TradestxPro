"""The owner-only chart reference's pattern illustrations must match what the detectors produce today."""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_pattern_examples_are_current() -> None:
    r = subprocess.run([sys.executable, "scripts/pattern_examples.py", "--check"], cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
