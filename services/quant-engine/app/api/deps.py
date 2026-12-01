"""Request dependencies: authentication and rate limiting."""

from __future__ import annotations

from fastapi import Request

from ..core.security import check_token


def authorized(request: Request) -> None:
    settings = request.app.state.settings
    check_token(request.headers.get("authorization"), settings)
    client = (request.headers.get("x-client-id") or "default")[:64]
    request.app.state.limiter.take(client)
