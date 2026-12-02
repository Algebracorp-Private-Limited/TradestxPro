"""Writes the OpenAPI contract to docs/project/quant-engine-openapi.json (or checks it is current with --check)."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

os.environ.setdefault("QUANT_ENGINE_ALLOW_NO_AUTH", "1")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import Settings  # noqa: E402
from app.indicators.registry import REGISTRY  # noqa: E402
from app.main import create_app  # noqa: E402

OUT = Path(__file__).resolve().parents[3] / "docs" / "project" / "quant-engine-openapi.json"


def main() -> int:
    app = create_app(Settings(None, True, 1, 1, 1, 1, 1.0, 1, "openapi"))
    doc = app.openapi()
    # Columns each indicator requires (a missing column is a 400). Bars with a gap in any of them except
    # the benchmark are dropped before calculating (the missing-data policy). Published so the app's TypeScript fallback applies the same policy.
    doc["x-indicator-inputs"] = {k: list(d.inputs) for k, d in sorted(REGISTRY.items())}
    spec = json.dumps(doc, indent=1, sort_keys=True) + "\n"
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text() != spec:
            print(f"{OUT} is out of date: run `uv run python scripts/export_openapi.py`", file=sys.stderr)
            return 1
        print("OpenAPI contract is current")
        return 0
    OUT.write_text(spec)
    print(f"wrote {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
