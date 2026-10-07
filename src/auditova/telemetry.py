from __future__ import annotations

import logging

import sentry_sdk
from sentry_sdk.integrations.logging import LoggingIntegration

from .config import settings
from .logging_utils import get_logger

log = get_logger(__name__)

_initialized = False


def init_sentry(service: str) -> None:
    global _initialized
    dsn = settings.SENTRY_DSN.strip()
    if _initialized or not dsn:
        return
    sentry_sdk.init(
        dsn=dsn,
        environment=settings.ENVIRONMENT,
        release="auditova-backend",
        integrations=[LoggingIntegration(level=logging.INFO, event_level=None)],
        initial_scope={"tags": {"service": service}},
    )
    _initialized = True
    log.info("sentry_initialized", service=service)


def capture_exception(exc: BaseException) -> None:
    if not _initialized:
        return
    sentry_sdk.capture_exception(exc)
