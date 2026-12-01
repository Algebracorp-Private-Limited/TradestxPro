"""Calculation execution: off the event loop, with a wall-clock timeout."""

from __future__ import annotations

import asyncio
from collections.abc import Callable

from .errors import CalculationTimeout


async def run_calc[T](fn: Callable[[], T], timeout_s: float) -> T:
    """Runs a CPU-bound calculation in a worker thread and gives up waiting after `timeout_s`.

    Python threads cannot be killed, so a timed-out calculation still finishes in the background;
    input-size limits (series length, batch size) bound how long that can be. Deployments should also
    set a container CPU/memory limit and a request timeout at the proxy.
    """
    try:
        return await asyncio.wait_for(asyncio.to_thread(fn), timeout=timeout_s)
    except TimeoutError as e:
        raise CalculationTimeout(f"Calculation exceeded {timeout_s:g} s.") from e
