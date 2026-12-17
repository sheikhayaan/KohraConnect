"""Structured JSON logging with mandatory PII redaction for KohraConnect."""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit

IST = timezone(timedelta(hours=5, minutes=30))

_EMAIL_RE = re.compile(r"\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b")
_URL_RE = re.compile(r"https?://[^\s\"'<>]+")

_DESTINATION_KEYS = frozenset({"destination", "alert_destination"})
_EMAIL_KEYS = frozenset({"email", "traveler_email"})
_WEBHOOK_KEYS = frozenset({"webhook", "webhook_url", "callback_url"})
_SECRET_KEYS = frozenset(
    {"token", "secret", "authorization", "api_key", "apikey", "password", "auth"}
)


def now_ist_iso(timespec: str = "microseconds") -> str:
    """Return the current timestamp formatted in ISO-8601 IST (+05:30)."""
    return datetime.now(IST).isoformat(timespec=timespec)


def redact_email(value: str) -> str:
    """Mask an email address while preserving the first character and domain."""
    stripped = value.strip()
    local, sep, domain = stripped.partition("@")
    if not sep or not local or not domain:
        return "***"
    return f"{local[0]}***@{domain}"


def redact_webhook_url(value: str) -> str:
    """Mask a webhook URL, keeping scheme and host/port only (stripping path/query/tokens)."""
    stripped = value.strip()
    parsed = urlsplit(stripped)
    if not parsed.scheme or not parsed.hostname:
        return "[REDACTED_URL]"
    host = parsed.hostname
    if ":" in host:
        host = f"[{host}]"
    port_suffix = f":{parsed.port}" if parsed.port is not None else ""
    return f"{parsed.scheme}://{host}{port_suffix}"


def redact_destination(channel_type: str | None, value: str | None) -> str:
    """Redact a traveler alert destination (email or webhook URL) for safe logging."""
    if not value or not isinstance(value, str):
        return ""
    kind = (channel_type or "").strip().lower()
    stripped = value.strip()
    if kind == "email":
        return redact_email(stripped)
    if kind == "webhook":
        return redact_webhook_url(stripped)
    if stripped.startswith(("http://", "https://")):
        return redact_webhook_url(stripped)
    if "@" in stripped:
        return redact_email(stripped)
    return f"{stripped[0]}***" if stripped else ""


def _sanitize_text(text: str) -> str:
    """Scrub inline email addresses and full webhook URLs from arbitrary log strings."""
    redacted = _URL_RE.sub(lambda m: redact_webhook_url(m.group(0)), text)
    redacted = _EMAIL_RE.sub(lambda m: redact_email(m.group(0)), redacted)
    return redacted


def sanitize_for_log(obj: Any) -> Any:
    """Recursively sanitize dicts, lists, and strings so PII and secrets are never logged."""
    if isinstance(obj, dict):
        channel_hint = obj.get("type") if isinstance(obj.get("type"), str) else None
        sanitized: dict[str, Any] = {}
        for key, val in obj.items():
            key_lower = str(key).lower()
            if key_lower in _SECRET_KEYS:
                sanitized[key] = "[REDACTED]"
            elif key_lower in _EMAIL_KEYS and isinstance(val, str):
                sanitized[key] = redact_email(val)
            elif key_lower in _WEBHOOK_KEYS and isinstance(val, str):
                sanitized[key] = redact_webhook_url(val)
            elif key_lower in _DESTINATION_KEYS and isinstance(val, str):
                sanitized[key] = redact_destination(channel_hint, val)
            else:
                sanitized[key] = sanitize_for_log(val)
        return sanitized
    if isinstance(obj, list):
        return [sanitize_for_log(item) for item in obj]
    if isinstance(obj, tuple):
        return [sanitize_for_log(item) for item in obj]
    if isinstance(obj, str):
        return _sanitize_text(obj)
    return obj


class StructuredLogger:
    """Emits single-line JSON structured logs correlated by trace_id."""

    def __init__(self, name: str = "kohraconnect", logger: logging.Logger | None = None) -> None:
        if logger is not None:
            self._logger = logger
        else:
            self._logger = logging.getLogger(name)
            if not self._logger.handlers:
                handler = logging.StreamHandler()
                handler.setFormatter(logging.Formatter("%(message)s"))
                self._logger.addHandler(handler)
            self._logger.setLevel(logging.INFO)
            self._logger.propagate = False

    def log(
        self,
        level: str,
        event: str,
        *,
        trace_id: str,
        trip_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Serialize and emit a structured JSON log record."""
        record: dict[str, Any] = {
            "timestamp_ist": now_ist_iso(),
            "level": level.upper(),
            "trace_id": trace_id,
            "event": event,
            "details": sanitize_for_log(details or {}),
        }
        if trip_id is not None:
            record["trip_id"] = trip_id

        serialized = json.dumps(record, ensure_ascii=False, separators=(",", ":"))
        level_num = getattr(logging, level.upper(), logging.INFO)
        self._logger.log(level_num, serialized)
        return record

    def info(
        self,
        event: str,
        *,
        trace_id: str,
        trip_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return self.log("INFO", event, trace_id=trace_id, trip_id=trip_id, details=details)

    def warning(
        self,
        event: str,
        *,
        trace_id: str,
        trip_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return self.log("WARNING", event, trace_id=trace_id, trip_id=trip_id, details=details)

    def error(
        self,
        event: str,
        *,
        trace_id: str,
        trip_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return self.log("ERROR", event, trace_id=trace_id, trip_id=trip_id, details=details)
