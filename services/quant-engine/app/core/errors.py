"""Classified errors. Messages are safe to return; internal details stay in the logs."""

from __future__ import annotations


class EngineError(Exception):
    status = 500
    code = "internal_error"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class BadRequest(EngineError):
    status = 400
    code = "invalid_request"


class NotFound(EngineError):
    status = 404
    code = "not_found"


class Unauthorized(EngineError):
    status = 401
    code = "unauthorized"


class TooLarge(EngineError):
    status = 413
    code = "payload_too_large"


class RateLimited(EngineError):
    status = 429
    code = "rate_limited"


class CalculationTimeout(EngineError):
    status = 504
    code = "calculation_timeout"


class InsufficientData(EngineError):
    status = 422
    code = "insufficient_data"
