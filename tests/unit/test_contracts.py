import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = ROOT / "contracts" / "schemas"
MOCKS = ROOT / "contracts" / "mocks"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.mark.parametrize(
    "mock_name",
    [
        "green.json",
        "amber_stale.json",
        "red_alert.json",
        "red_duplicate_suppressed.json",
    ],
)
def test_mock_matches_trip_response_schema(mock_name: str) -> None:
    schema = load_json(SCHEMAS / "trip_response.schema.json")
    payload = load_json(MOCKS / mock_name)
    Draft202012Validator(schema).validate(payload)


def test_sample_trip_request_valid() -> None:
    schema = load_json(SCHEMAS / "trip_request.schema.json")
    sample = {
        "traveler_name": "Aarav",
        "alert_channel": {"type": "email", "destination": "aarav@example.com"},
        "alert_threshold": 0.6,
        "transfer_profile": "luggage_elderly",
        "leg1": {
            "train_no": "12302",
            "origin": "NDLS",
            "destination": "CNB",
            "scheduled_arrival_ist": "2026-12-18T21:30:00+05:30",
        },
        "leg2": {
            "train_no": "12560",
            "origin": "CNB",
            "destination": "BSB",
            "scheduled_departure_ist": "2026-12-18T22:15:00+05:30",
        },
    }
    Draft202012Validator(schema).validate(sample)


def test_sample_telemetry_event_valid() -> None:
    schema = load_json(SCHEMAS / "telemetry_event.schema.json")
    sample = {
        "Source": "kohraconnect.simulator",
        "DetailType": "TelemetryUpdated",
        "Detail": {
            "trip_id": "trip_9f82a1",
            "trace_id": "sim_4410bc",
            "fog_visibility_m": 80,
            "leg1_delay_min": 52,
            "train_ping_age_sec": 2280,
            "upstream_status": "DEGRADED_STALE",
            "replay_duplicate": False,
        },
    }
    Draft202012Validator(schema).validate(sample)