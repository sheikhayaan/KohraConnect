"""Frozen JSON Schema and domain-invariant validation for KohraConnect."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator

ROOT_DIR = Path(__file__).resolve().parents[1]
SCHEMAS_DIR = ROOT_DIR / "contracts" / "schemas"

_IST_OFFSET = timedelta(hours=5, minutes=30)
_ISO_IST_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?\+05:30\Z"
)
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+\Z")
_TRIP_ID_RE = re.compile(r"^trip_[A-Za-z0-9_-]{3,40}\Z")


class ValidationError(ValueError):
    """Raised when a request, event, or response violates frozen contracts or invariants."""

    def __init__(self, message: str, errors: list[str] | None = None) -> None:
        super().__init__(message)
        self.errors = errors or [message]


@lru_cache(maxsize=8)
def _load_validator(schema_filename: str) -> Draft202012Validator:
    schema_path = SCHEMAS_DIR / schema_filename
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    return Draft202012Validator(schema)


def _validate_against_schema(payload: Any, schema_filename: str, label: str) -> None:
    if not isinstance(payload, dict):
        raise ValidationError(f"{label} must be a JSON object.")

    validator = _load_validator(schema_filename)
    schema_errors = sorted(validator.iter_errors(payload), key=lambda e: list(e.path))
    if schema_errors:
        messages = []
        for err in schema_errors:
            loc = ".".join(str(part) for part in err.path) or "$"
            messages.append(f"{loc}: {err.message}")
        raise ValidationError(f"{label} failed schema validation.", messages)


def parse_ist_timestamp(value: Any, field_name: str) -> datetime:
    """Validate and parse a strict ISO-8601 IST (+05:30) timestamp string."""
    if not isinstance(value, str) or not _ISO_IST_RE.fullmatch(value):
        raise ValidationError(
            f"{field_name} must be a valid ISO-8601 IST timestamp ending with +05:30."
        )
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as exc:
        raise ValidationError(f"{field_name} is not a valid calendar timestamp.") from exc
    if parsed.utcoffset() != _IST_OFFSET:
        raise ValidationError(f"{field_name} must use the +05:30 IST offset.")
    return parsed


def validate_trip_id(trip_id: Any) -> str:
    """Validate a path trip_id identifier to prevent malformed keys or injection."""
    if not isinstance(trip_id, str) or not _TRIP_ID_RE.fullmatch(trip_id):
        raise ValidationError("trip_id must match pattern trip_<alphanumeric>.")
    return trip_id


def validate_trip_request(payload: Any) -> dict[str, Any]:
    """Validate TripRequest against frozen schema and transfer invariants."""
    _validate_against_schema(payload, "trip_request.schema.json", "TripRequest")

    errors: list[str] = []

    if not payload["traveler_name"].strip():
        errors.append("traveler_name must not be blank.")

    channel = payload["alert_channel"]
    channel_type = channel["type"]
    destination = channel["destination"].strip()
    if channel_type == "email":
        if not _EMAIL_RE.fullmatch(destination):
            errors.append("alert_channel.destination must be a valid email address.")
    elif channel_type == "webhook":
        parsed = urlsplit(destination)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            errors.append("alert_channel.destination must be a valid http(s) webhook URL.")

    leg1 = payload["leg1"]
    leg2 = payload["leg2"]

    if leg1["destination"] != leg2["origin"]:
        errors.append(
            f"Transfer station mismatch: leg1.destination ({leg1['destination']}) "
            f"must equal leg2.origin ({leg2['origin']})."
        )

    leg1_arr: datetime | None = None
    leg2_dep: datetime | None = None
    try:
        leg1_arr = parse_ist_timestamp(leg1["scheduled_arrival_ist"], "leg1.scheduled_arrival_ist")
    except ValidationError as exc:
        errors.extend(exc.errors)

    try:
        leg2_dep = parse_ist_timestamp(
            leg2["scheduled_departure_ist"], "leg2.scheduled_departure_ist"
        )
    except ValidationError as exc:
        errors.extend(exc.errors)

    if leg1_arr is not None and leg2_dep is not None and leg2_dep <= leg1_arr:
        errors.append("leg2.scheduled_departure_ist must be strictly after leg1.scheduled_arrival_ist.")

    if errors:
        raise ValidationError("TripRequest failed domain validation.", errors)

    return payload


def validate_telemetry_event(event: Any) -> dict[str, Any]:
    """Validate TelemetryUpdated event strictly against telemetry_event.schema.json."""
    _validate_against_schema(event, "telemetry_event.schema.json", "TelemetryUpdatedEvent")
    detail = event["Detail"]
    if not detail["trip_id"].strip() or not detail["trace_id"].strip():
        raise ValidationError("TelemetryUpdated Detail trip_id and trace_id must not be blank.")
    return event


def validate_trip_response(payload: Any) -> dict[str, Any]:
    """Validate TripResponse strictly against trip_response.schema.json and IST timestamps."""
    _validate_against_schema(payload, "trip_response.schema.json", "TripResponse")

    errors: list[str] = []
    try:
        parse_ist_timestamp(payload["evaluated_at_ist"], "evaluated_at_ist")
    except ValidationError as exc:
        errors.extend(exc.errors)

    for idx, route in enumerate(payload["backup_routes"]):
        for field in ("departure_ist", "arrival_ist"):
            try:
                parse_ist_timestamp(route[field], f"backup_routes[{idx}].{field}")
            except ValidationError as exc:
                errors.extend(exc.errors)

    for idx, row in enumerate(payload["audit_timeline"]):
        try:
            parse_ist_timestamp(row["timestamp_ist"], f"audit_timeline[{idx}].timestamp_ist")
        except ValidationError as exc:
            errors.extend(exc.errors)

    if errors:
        raise ValidationError("TripResponse timestamp validation failed.", errors)

    return payload
