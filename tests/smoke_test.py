"""Standalone live endpoint smoke test for KohraConnect (AWS ap-south-1).

Usage:
    API_BASE_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com python tests/smoke_test.py
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from integration.validation import validate_trip_response


def _http_json(
    method: str,
    url: str,
    payload: dict[str, Any] | None = None,
    timeout: float = 10.0,
) -> tuple[int, dict[str, Any]]:
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8")
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = {"raw": raw}
        return err.code, parsed


def main() -> int:
    base_url = os.environ.get("API_BASE_URL", "").strip().rstrip("/")
    if not base_url:
        print(
            "API_BASE_URL is not set. Skipping live smoke test.\n"
            "Set API_BASE_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com "
            "and optionally SMOKE_TEST_EMAIL or SMOKE_TEST_WEBHOOK_URL to run live checks."
        )
        return 0

    smoke_email = os.environ.get("SMOKE_TEST_EMAIL", "").strip()
    smoke_webhook = os.environ.get("SMOKE_TEST_WEBHOOK_URL", "").strip()
    if smoke_email:
        alert_channel = {"type": "email", "destination": smoke_email}
    else:
        alert_channel = {
            "type": "webhook",
            "destination": smoke_webhook or "https://example.invalid/kohraconnect-smoke",
        }

    # 1. Invalid POST /trips must return HTTP 400
    status, err_body = _http_json("POST", f"{base_url}/trips", {"traveler_name": ""})
    assert status == 400, f"Expected HTTP 400 for invalid POST /trips, got {status}: {err_body}"
    print("[PASS] Invalid POST /trips returned HTTP 400")

    # 2. Create demo NDLS -> CNB -> BSB trip
    demo_trip = {
        "traveler_name": "Smoke Test Traveler",
        "alert_channel": alert_channel,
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
    status, created = _http_json("POST", f"{base_url}/trips", demo_trip)
    assert status == 201, f"Expected HTTP 201 on POST /trips, got {status}: {created}"
    validate_trip_response(created)
    trip_id = created["trip_id"]
    print(f"[PASS] Created trip {trip_id} (trace_id={created['trace_id']})")

    # 3. Trigger clear_morning, dense_fog_crisis, and replay_duplicate
    for scenario in ("clear_morning", "dense_fog_crisis", "replay_duplicate"):
        sim_status, sim_body = _http_json(
            "POST", f"{base_url}/trips/{trip_id}/simulate", {"scenario": scenario}
        )
        assert sim_status == 202, f"Expected HTTP 202 for {scenario}, got {sim_status}: {sim_body}"
        print(f"[PASS] Simulated {scenario} (trace_id={sim_body.get('trace_id')})")
        time.sleep(2.0)

    # 4. Poll GET /trips/{trip_id} for duplicate_suppressed_count >= 1
    latest: dict[str, Any] = {}
    for _ in range(15):
        get_status, latest = _http_json("GET", f"{base_url}/trips/{trip_id}")
        assert get_status == 200, f"Expected HTTP 200 on GET /trips/{trip_id}, got {get_status}"
        validate_trip_response(latest)
        if latest["alert_state"]["duplicate_suppressed_count"] >= 1:
            break
        time.sleep(2.0)

    assert latest["alert_state"]["duplicate_suppressed_count"] >= 1, (
        f"Expected duplicate_suppressed_count >= 1, got {latest.get('alert_state')}"
    )
    print(
        "[PASS] Verified duplicate suppression & schema compliance: "
        f"band={latest['risk']['band']}, "
        f"duplicate_suppressed_count={latest['alert_state']['duplicate_suppressed_count']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
