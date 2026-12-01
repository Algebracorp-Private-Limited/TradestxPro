"""Structured JSON logs (one line per event) with the request's correlation id."""

from __future__ import annotations

import json
import logging
import sys
import time
from typing import Any

_logger = logging.getLogger("quant-engine")
if not _logger.handlers:
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(logging.Formatter("%(message)s"))
    _logger.addHandler(h)
    _logger.setLevel(logging.INFO)
    _logger.propagate = False


def log(event: str, **fields: Any) -> None:
    _logger.info(json.dumps({"ts": round(time.time(), 3), "event": event, **fields}, default=str, separators=(",", ":")))
