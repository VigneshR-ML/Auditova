from __future__ import annotations

import logging
import sys

import structlog


def setup_logging(level: str = "INFO") -> None:
    logging.basicConfig(stream=sys.stdout, level=getattr(logging, level.upper(), logging.INFO))
    structlog.configure(
        processors=[
            structlog.processors.TimeStamper(fmt="iso"),
            structlog.processors.add_log_level,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(
            getattr(logging, level.upper(), logging.INFO)
        ),
    )


def get_logger(name: str = "auditova"):
    setup_done = getattr(get_logger, "_done", False)
    if not setup_done:
        try:
            from .config import settings

            setup_logging(settings.LOG_LEVEL)
        except (TypeError, ValueError):
            setup_logging("INFO")
        get_logger._done = True  # type: ignore[attr-defined]
    return structlog.get_logger(name)
