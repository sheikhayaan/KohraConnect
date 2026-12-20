"""Unit tests for DynamoDB Decimal safety, HTTP API v2.0, live-weather fallback, and E2E loop."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from decimal import Decimal
from typing import Any

from integration import api_handler
from integration.config import IntegrationConfig
from integration.repository import (
    InMemoryDynamoDBClient,
    TripRepository,
    decimals_to_native,
    floats_to_decimals,
    from_ddb_item,
    to_ddb_item,
)
from integration.telemetry import fetch_open_meteo_visibility
from integration.validation import validate_trip_response
from tests.local_e2e_server import LocalE2ERuntime, resolve_bind_address, start_server


def _demo_payload(destination: str = "demo@example.com") -> dict[str, Any]:
    return {
        "traveler_name": "Demo Traveler",
        "alert_channel": {"type": "email", "destination": destination},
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


def test_dynamodb_float_decimal_roundtrip_and_json_safety() -> None:
    sample = {
        "trip_id": "trip_dec01",
        "prob": 0.62,
        "count": 1,
        "nested": {"margin": 0.12, "delay": 24, "flag": True, "empty": None},
    }
    as_decimal = floats_to_decimals(sample)
    assert isinstance(as_decimal["prob"], Decimal)
    assert isinstance(as_decimal["nested"]["margin"], Decimal)
    assert as_decimal["nested"]["flag"] is True

    # to_ddb_item accepts Decimal cleanly and round-trips back to JSON-serializable int/float
    ddb_item = to_ddb_item(as_decimal)
    restored = from_ddb_item(ddb_item)
    assert restored == sample
    assert json.loads(json.dumps(decimals_to_native(as_decimal))) == sample


def test_http_api_v2_event_and_live_weather_failure_fallback() -> None:
    cfg = IntegrationConfig(
        aws_region="ap-south-1",
        dynamodb_table_name="KohraConnectTableTest",
        event_bus_name="KohraConnectBusTest",
        sns_topic_arn="local-sns-topic",
        allowed_cors_origin="http://localhost:5173",
    )
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    captured_entries: list[dict[str, Any]] = []

    class _EB:
        def put_events(self, *, Entries: list[dict[str, Any]]) -> dict[str, Any]:
            captured_entries.extend(Entries)
            return {"FailedEntryCount": 0}

    # HTTP API v2.0 POST /trips
    create_resp = api_handler.lambda_handler(
        {
            "version": "2.0",
            "rawPath": "/trips",
            "requestContext": {"http": {"method": "POST"}, "stage": "$default"},
            "body": json.dumps(_demo_payload()),
            "isBase64Encoded": False,
        },
        config=cfg,
        repository=repo,
    )
    assert create_resp["statusCode"] == 201
    created = json.loads(create_resp["body"])
    validate_trip_response(created)
    trip_id = created["trip_id"]

    # HTTP API v2.0 POST /trips/{trip_id}/simulate with use_live_weather=True and offline opener
    def _offline_opener(url: str, timeout: float = 3.0) -> Any:
        raise urllib.error.URLError("offline")

    sim_resp = api_handler.lambda_handler(
        {
            "version": "2.0",
            "rawPath": f"/trips/{trip_id}/simulate",
            "pathParameters": {"trip_id": trip_id},
            "requestContext": {"http": {"method": "POST"}, "stage": "$default"},
            "body": json.dumps({"scenario": "clear_morning", "use_live_weather": True}),
            "isBase64Encoded": False,
        },
        config=cfg,
        repository=repo,
        eventbridge_client=_EB(),
        weather_fetcher=lambda lat, lon: fetch_open_meteo_visibility(
            lat, lon, opener=_offline_opener
        ),
    )
    assert sim_resp["statusCode"] == 202
    sim_body = json.loads(sim_resp["body"])
    detail = sim_body["event"]["Detail"]
    assert detail["upstream_status"] == "UPSTREAM_UNAVAILABLE"
    assert detail["fog_visibility_m"] is None
    assert detail["leg1_delay_min"] >= 15
    assert len(captured_entries) == 1


def test_full_local_e2e_lifecycle_over_http() -> None:
    def _offline_weather(lat: float, lon: float) -> Any:
        return fetch_open_meteo_visibility(
            lat,
            lon,
            opener=lambda url, timeout=3.0: (_ for _ in ()).throw(
                urllib.error.URLError("simulated timeout")
            ),
        )

    server, runtime = start_server(
        host="127.0.0.1",
        port=0,
        allowed_cors_origin="http://localhost:5173",
        weather_fetcher=_offline_weather,
    )
    port = server.server_address[1]
    base_url = f"http://127.0.0.1:{port}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        def _req(
            method: str, path: str, payload: dict[str, Any] | None = None
        ) -> tuple[int, dict[str, str], dict[str, Any]]:
            data = None if payload is None else json.dumps(payload).encode("utf-8")
            req = urllib.request.Request(
                f"{base_url}{path}",
                data=data,
                headers={
                    "Content-Type": "application/json",
                    "Origin": "http://localhost:5173",
                },
                method=method,
            )
            try:
                with urllib.request.urlopen(req, timeout=5.0) as resp:
                    raw = resp.read().decode("utf-8")
                    hdrs = {k.lower(): v for k, v in resp.headers.items()}
                    return resp.status, hdrs, (json.loads(raw) if raw else {})
            except urllib.error.HTTPError as err:
                raw = err.read().decode("utf-8")
                hdrs = {k.lower(): v for k, v in err.headers.items()}
                return err.code, hdrs, (json.loads(raw) if raw else {})

        # 1. OPTIONS preflight
        opt_status, opt_headers, _ = _req("OPTIONS", "/trips")
        assert opt_status in (200, 204)
        assert opt_headers["access-control-allow-origin"] == "http://localhost:5173"
        assert "POST" in opt_headers["access-control-allow-methods"]
        assert "Content-Type" in opt_headers["access-control-allow-headers"]

        # 2. Invalid POST /trips -> 400 without traceback
        bad_status, _, bad_body = _req("POST", "/trips", {"traveler_name": ""})
        assert bad_status == 400
        assert "Traceback" not in json.dumps(bad_body)

        # 3. Valid POST /trips -> 201
        c_status, _, created = _req("POST", "/trips", _demo_payload())
        assert c_status == 201
        validate_trip_response(created)
        trip_id = created["trip_id"]

        # 4. clear_morning -> GREEN, HEALTHY, sns_count=0
        s_status, _, sim_clear = _req(
            "POST", f"/trips/{trip_id}/simulate", {"scenario": "clear_morning"}
        )
        assert s_status == 202
        _, _, state = _req("GET", f"/trips/{trip_id}")
        assert state["trace_id"] == sim_clear["trace_id"]
        assert state["risk"]["band"] == "GREEN"
        assert state["telemetry_health"]["status"] == "HEALTHY"
        assert runtime.sns_client.publish_count == 0

        # 5. patchy_telemetry -> AMBER, DEGRADED_STALE, sns_count=0
        _req("POST", f"/trips/{trip_id}/simulate", {"scenario": "patchy_telemetry"})
        _, _, state = _req("GET", f"/trips/{trip_id}")
        assert state["risk"]["band"] == "AMBER"
        assert state["telemetry_health"]["status"] == "DEGRADED_STALE"
        assert state["risk"]["confidence_margin"] >= 0.10
        assert runtime.sns_client.publish_count == 0

        # 6. dense_fog_crisis -> RED, ALERT_DISPATCHED, 14116 rank 1, sns_count=1
        _req("POST", f"/trips/{trip_id}/simulate", {"scenario": "dense_fog_crisis"})
        _, _, state = _req("GET", f"/trips/{trip_id}")
        assert state["risk"]["band"] == "RED"
        assert state["audit_timeline"][-1]["event"] == "ALERT_DISPATCHED"
        assert state["backup_routes"][0]["service_id"] == "14116"
        assert runtime.sns_client.publish_count == 1

        # 7. replay_duplicate -> DUPLICATE_SUPPRESSED, duplicate_suppressed_count=1, sns_count=1
        _req("POST", f"/trips/{trip_id}/simulate", {"scenario": "replay_duplicate"})
        _, _, state = _req("GET", f"/trips/{trip_id}")
        assert state["risk"]["band"] == "RED"
        assert state["audit_timeline"][-1]["event"] == "DUPLICATE_SUPPRESSED"
        assert state["alert_state"]["duplicate_suppressed_count"] == 1
        assert runtime.sns_client.publish_count == 1

        # 8. clear_morning again -> GREEN, hysteresis resets last_alerted_band to NONE
        _req("POST", f"/trips/{trip_id}/simulate", {"scenario": "clear_morning"})
        _, _, state = _req("GET", f"/trips/{trip_id}")
        assert state["risk"]["band"] == "GREEN"
        assert state["alert_state"]["last_alerted_band"] == "NONE"

        # 9. dense_fog_crisis again -> fresh crisis alerts again, sns_count=2
        _req("POST", f"/trips/{trip_id}/simulate", {"scenario": "dense_fog_crisis"})
        _, _, state = _req("GET", f"/trips/{trip_id}")
        assert state["risk"]["band"] == "RED"
        assert runtime.sns_client.publish_count == 2

        # 10. use_live_weather=True with offline timeout -> UPSTREAM_UNAVAILABLE, delay > 0
        _req(
            "POST",
            f"/trips/{trip_id}/simulate",
            {"scenario": "clear_morning", "use_live_weather": True},
        )
        _, _, state = _req("GET", f"/trips/{trip_id}")
        assert state["telemetry_health"]["status"] == "UPSTREAM_UNAVAILABLE"
        assert state["risk"]["predicted_leg1_delay_min"] > 0
        assert state["risk"]["confidence_margin"] >= 0.15
    finally:
        server.shutdown()
        server.server_close()


def test_local_e2e_bind_address_and_cors_trimming(monkeypatch: Any) -> None:
    assert resolve_bind_address({}) == ("127.0.0.1", 8787)
    assert resolve_bind_address({"PORT": "10000"}) == ("0.0.0.0", 10000)
    assert resolve_bind_address({"LOCAL_E2E_PORT": "9090"}) == ("127.0.0.1", 9090)

    monkeypatch.setenv("ALLOWED_CORS_ORIGIN", "https://demo.amplifyapp.com/// ")
    runtime = LocalE2ERuntime()
    assert runtime.config.allowed_cors_origin == "https://demo.amplifyapp.com"

    server, srv_runtime = start_server(host="127.0.0.1", port=0)
    try:
        assert srv_runtime.config.allowed_cors_origin == "https://demo.amplifyapp.com"
    finally:
        server.server_close()
