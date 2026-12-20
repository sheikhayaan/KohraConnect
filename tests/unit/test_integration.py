"""Offline unit & integration tests for KohraConnect integration/ modules."""

from __future__ import annotations

import copy
import io
import json
import logging
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

from integration import api_handler, evaluator_handler
from integration.config import IntegrationConfig, load_config
from integration.engine_adapter import evaluate_trip
from integration.irctc_client import (
    check_gateway_health,
    fetch_live_station_board,
    fetch_live_train_status,
    search_live_trains,
)
from integration.logging_utils import StructuredLogger, redact_destination, sanitize_for_log
from integration.notifier import (
    AlertNotifier,
    destination_hash,
    ensure_trip_subscription,
    should_skip_subscription,
)
from integration.repository import InMemoryDynamoDBClient, TripRepository
from integration.telemetry import (
    WeatherReading,
    build_scenario_event,
    fetch_open_meteo_visibility,
)
from integration.validation import (
    ValidationError,
    validate_telemetry_event,
    validate_trip_request,
    validate_trip_response,
)


def _test_config() -> IntegrationConfig:
    return IntegrationConfig(
        aws_region="ap-south-1",
        dynamodb_table_name="KohraConnectTableTest",
        event_bus_name="KohraConnectBusTest",
        sns_topic_arn="test-sns-topic-placeholder",
        allowed_cors_origin="https://dashboard.kohraconnect.example",
    )


def _sample_trip_payload(
    *,
    channel_type: str = "email",
    destination: str = "aarav.sharma@example.com",
) -> dict[str, Any]:
    return {
        "traveler_name": "Aarav Sharma",
        "alert_channel": {"type": channel_type, "destination": destination},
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


class _FakeSNSClient:
    def __init__(self) -> None:
        self.published: list[dict[str, Any]] = []

    def publish(self, **kwargs: Any) -> dict[str, str]:
        idx = len(self.published) + 1
        self.published.append(kwargs)
        return {"MessageId": f"sns-msg-{idx:04d}"}


class _FakeEventBridgeClient:
    def __init__(self) -> None:
        self.entries: list[dict[str, Any]] = []

    def put_events(self, *, Entries: list[dict[str, Any]]) -> dict[str, Any]:
        self.entries.extend(Entries)
        return {"FailedEntryCount": 0, "Entries": [{"EventId": f"eb-{len(self.entries)}"}]}


def _capture_logger() -> tuple[StructuredLogger, io.StringIO]:
    stream = io.StringIO()
    raw_logger = logging.getLogger(f"test.kohraconnect.{id(stream)}")
    raw_logger.handlers.clear()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(logging.Formatter("%(message)s"))
    raw_logger.addHandler(handler)
    raw_logger.setLevel(logging.INFO)
    raw_logger.propagate = False
    return StructuredLogger(logger=raw_logger), stream


# ---------------------------------------------------------------------------
# 1. Config & Validation Tests
# ---------------------------------------------------------------------------


def test_load_config_from_env() -> None:
    cfg = load_config(
        {
            "AWS_REGION": "ap-south-1",
            "DYNAMODB_TABLE_NAME": "CustomTable",
            "EVENT_BUS_NAME": "CustomBus",
            "SNS_TOPIC_ARN": "test-sns-topic-env",
            "ALLOWED_CORS_ORIGIN": "https://app.example.com",
        }
    )
    assert cfg.aws_region == "ap-south-1"
    assert cfg.dynamodb_table_name == "CustomTable"
    assert cfg.event_bus_name == "CustomBus"
    assert cfg.sns_topic_arn == "test-sns-topic-env"
    assert cfg.allowed_cors_origin == "https://app.example.com"


def test_validation_rejects_bad_payloads_and_returns_400() -> None:
    cfg = _test_config()
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    logger, _ = _capture_logger()

    # Malformed JSON
    resp_bad_json = api_handler.lambda_handler(
        {"httpMethod": "POST", "path": "/trips", "body": "{not-json"},
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert resp_bad_json["statusCode"] == 400
    assert "Traceback" not in resp_bad_json["body"]

    # Extra property
    extra = _sample_trip_payload()
    extra["unexpected_field"] = "hack"
    resp_extra = api_handler.lambda_handler(
        {"httpMethod": "POST", "path": "/trips", "body": json.dumps(extra)},
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert resp_extra["statusCode"] == 400

    # Invalid train number
    bad_train = _sample_trip_payload()
    bad_train["leg1"]["train_no"] = "123"
    with pytest.raises(ValidationError):
        validate_trip_request(bad_train)

    # Mismatched transfer station
    mismatch = _sample_trip_payload()
    mismatch["leg2"]["origin"] = "LKO"
    with pytest.raises(ValidationError):
        validate_trip_request(mismatch)

    # leg2 departing before leg1 arrives
    bad_order = _sample_trip_payload()
    bad_order["leg2"]["scheduled_departure_ist"] = "2026-12-18T21:15:00+05:30"
    with pytest.raises(ValidationError):
        validate_trip_request(bad_order)

    # Malformed / non-IST timestamp
    bad_tz = _sample_trip_payload()
    bad_tz["leg1"]["scheduled_arrival_ist"] = "2026-12-18T21:30:00Z"
    with pytest.raises(ValidationError):
        validate_trip_request(bad_tz)

    # Oversized body
    oversized = "x" * (cfg.max_body_bytes + 100)
    resp_big = api_handler.lambda_handler(
        {"httpMethod": "POST", "path": "/trips", "body": oversized},
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert resp_big["statusCode"] == 400


# ---------------------------------------------------------------------------
# 2. PII Redaction & Structured Log Trace Correlation
# ---------------------------------------------------------------------------


def test_pii_redaction_and_trace_correlation() -> None:
    secret_email = "traveler.secret@example.com"
    secret_webhook = "https://hooks.slack.com/services/T12345/B67890?token=supersecret999"

    assert redact_destination("email", secret_email) == "t***@example.com"
    assert redact_destination("webhook", secret_webhook) == "https://hooks.slack.com"

    sanitized = sanitize_for_log(
        {
            "alert_channel": {"type": "webhook", "destination": secret_webhook},
            "note": f"Notify {secret_email} or {secret_webhook}",
            "token": "abc-123",
        }
    )
    dumped = json.dumps(sanitized)
    assert secret_email not in dumped
    assert "supersecret999" not in dumped
    assert "/services/T12345" not in dumped
    assert "abc-123" not in dumped

    # End-to-end log capture with email destination
    cfg = _test_config()
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    eb = _FakeEventBridgeClient()
    sns = _FakeSNSClient()
    logger, stream = _capture_logger()

    create_resp = api_handler.lambda_handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "rawPath": "/trips",
            "body": json.dumps(_sample_trip_payload(destination=secret_email)),
        },
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert create_resp["statusCode"] == 201
    created_body = json.loads(create_resp["body"])
    trip_id = created_body["trip_id"]

    sim_resp = api_handler.lambda_handler(
        {
            "requestContext": {"http": {"method": "POST"}},
            "rawPath": f"/trips/{trip_id}/simulate",
            "body": json.dumps({"scenario": "dense_fog_crisis"}),
        },
        config=cfg,
        repository=repo,
        eventbridge_client=eb,
        logger=logger,
    )
    assert sim_resp["statusCode"] == 202
    sim_body = json.loads(sim_resp["body"])
    sim_trace_id = sim_body["trace_id"]
    assert sim_body["event"]["Detail"]["trace_id"] == sim_trace_id

    eval_out = evaluator_handler.lambda_handler(
        sim_body["event"],
        config=cfg,
        repository=repo,
        sns_client=sns,
        logger=logger,
    )
    assert eval_out["trace_id"] == sim_trace_id

    raw_logs = stream.getvalue()
    assert secret_email not in raw_logs
    assert "t***@example.com" in raw_logs

    parsed_logs = [json.loads(line) for line in raw_logs.strip().splitlines()]
    assert any(entry["trace_id"] == sim_trace_id and entry.get("trip_id") == trip_id for entry in parsed_logs)
    assert all(entry["timestamp_ist"].endswith("+05:30") for entry in parsed_logs)

    # DynamoDB audit rows carry trace_id
    ddb_client = repo._get_client()
    query_res = ddb_client.query(
        TableName=cfg.dynamodb_table_name,
        KeyConditionExpression="PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues={
            ":pk": {"S": f"TRIP#{trip_id}"},
            ":sk": {"S": "EVENT#"},
        },
    )
    assert any(item["trace_id"]["S"] == sim_trace_id for item in query_res["Items"])


# ---------------------------------------------------------------------------
# 3. Open-Meteo Failure / Timeout / Stale Freshness Invariants
# ---------------------------------------------------------------------------


def test_open_meteo_failure_and_stale_never_default_to_zero_delay() -> None:
    def failing_opener(url: str, timeout: float = 3.0) -> Any:
        raise urllib.error.URLError("timed out")

    reading = fetch_open_meteo_visibility(26.45, 80.35, opener=failing_opener)
    assert reading.status == "UPSTREAM_UNAVAILABLE"
    assert reading.visibility_m is None
    assert reading.warning is not None

    # Stale reading (> 900 sec)
    old_time = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()

    class _FakeHttpResp:
        status = 200

        def __enter__(self) -> "_FakeHttpResp":
            return self

        def __exit__(self, *args: Any) -> None:
            return None

        def read(self) -> bytes:
            return json.dumps({"current": {"visibility": 400, "time": old_time}}).encode("utf-8")

    stale_reading = fetch_open_meteo_visibility(
        26.45, 80.35, opener=lambda url, timeout=3.0: _FakeHttpResp()
    )
    assert stale_reading.status == "DEGRADED_STALE"
    assert stale_reading.visibility_m == 400
    assert stale_reading.reading_age_sec is not None and stale_reading.reading_age_sec > 900

    # Building clear_morning with failed live weather must degrade & widen delay/uncertainty
    ev = build_scenario_event(
        trip_id="trip_demo01",
        trace_id="sim_weatherfail",
        scenario="clear_morning",
        use_live_weather=True,
        weather_fetcher=lambda lat, lon: WeatherReading(
            visibility_m=None,
            reading_age_sec=None,
            status="UPSTREAM_UNAVAILABLE",
            warning="Open-Meteo timeout",
        ),
    )
    assert ev["Detail"]["upstream_status"] == "UPSTREAM_UNAVAILABLE"
    assert ev["Detail"]["fog_visibility_m"] is None
    assert ev["Detail"]["leg1_delay_min"] > 0

    evaluated = evaluate_trip(
        _sample_trip_payload(), ev["Detail"], "2026-12-18T19:30:00+05:30"
    )
    assert evaluated["telemetry_health"]["status"] == "UPSTREAM_UNAVAILABLE"
    assert evaluated["risk"]["predicted_leg1_delay_min"] > 0
    assert evaluated["risk"]["confidence_margin"] >= 0.15
    assert len(evaluated["telemetry_health"]["warnings"]) >= 1


# ---------------------------------------------------------------------------
# 4. All 4 Simulator Scenarios Produce Valid Events & Responses
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("scenario", "expected_status", "expected_band"),
    [
        ("clear_morning", "HEALTHY", "GREEN"),
        ("patchy_telemetry", "DEGRADED_STALE", "AMBER"),
        ("dense_fog_crisis", "DEGRADED_STALE", "RED"),
        ("replay_duplicate", "DEGRADED_STALE", "RED"),
    ],
)
def test_all_four_simulator_scenarios_valid(
    scenario: str, expected_status: str, expected_band: str
) -> None:
    cfg = _test_config()
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    sns = _FakeSNSClient()
    logger, _ = _capture_logger()

    trip_resp = json.loads(
        api_handler.lambda_handler(
            {
                "httpMethod": "POST",
                "path": "/trips",
                "body": json.dumps(_sample_trip_payload()),
            },
            config=cfg,
            repository=repo,
            logger=logger,
        )["body"]
    )
    trip_id = trip_resp["trip_id"]

    sim_event = build_scenario_event(
        trip_id=trip_id,
        trace_id=f"sim_{scenario}",
        scenario=scenario,
    )
    validate_telemetry_event(sim_event)
    assert sim_event["Detail"]["upstream_status"] == expected_status

    result = evaluator_handler.lambda_handler(
        sim_event,
        config=cfg,
        repository=repo,
        sns_client=sns,
        logger=logger,
    )
    validate_trip_response(result)
    assert result["risk"]["band"] == expected_band


# ---------------------------------------------------------------------------
# 5. Exact Idempotency & Hysteresis Reset Proofs
# ---------------------------------------------------------------------------


def test_idempotent_alert_lock_and_duplicate_suppression() -> None:
    cfg = _test_config()
    ddb = InMemoryDynamoDBClient()
    repo = TripRepository(config=cfg, client=ddb)
    sns = _FakeSNSClient()
    logger, _ = _capture_logger()

    created = json.loads(
        api_handler.lambda_handler(
            {
                "httpMethod": "POST",
                "path": "/trips",
                "body": json.dumps(_sample_trip_payload()),
            },
            config=cfg,
            repository=repo,
            logger=logger,
        )["body"]
    )
    trip_id = created["trip_id"]

    # First RED transition -> acquires lock, calls SNS once
    red_event_1 = build_scenario_event(
        trip_id=trip_id, trace_id="sim_red_01", scenario="dense_fog_crisis"
    )
    out_1 = evaluator_handler.lambda_handler(
        red_event_1, config=cfg, repository=repo, sns_client=sns, logger=logger
    )
    assert out_1["risk"]["band"] == "RED"
    assert out_1["alert_state"]["alert_sent"] is True
    assert out_1["alert_state"]["last_alerted_band"] == "RED"
    assert out_1["alert_state"]["alert_epoch"] == 1
    assert out_1["alert_state"]["sns_message_id"] == "sns-msg-0001"
    assert out_1["alert_state"]["duplicate_suppressed_count"] == 0
    assert len(sns.published) == 1
    assert len(out_1["backup_routes"]) >= 1

    # Replayed duplicate -> ConditionalCheckFailedException, SNS NOT called again
    red_event_2 = build_scenario_event(
        trip_id=trip_id,
        trace_id="sim_red_dup02",
        scenario="replay_duplicate",
        prior_detail=red_event_1["Detail"],
    )
    out_2 = evaluator_handler.lambda_handler(
        red_event_2, config=cfg, repository=repo, sns_client=sns, logger=logger
    )
    assert out_2["risk"]["band"] == "RED"
    assert out_2["alert_state"]["alert_epoch"] == 1
    assert out_2["alert_state"]["duplicate_suppressed_count"] == 1
    assert out_2["audit_timeline"][-1]["event"] == "DUPLICATE_SUPPRESSED"
    assert len(sns.published) == 1

    # GET /trips/{trip_id} returns updated state with duplicate_suppressed_count == 1
    fetched = api_handler.lambda_handler(
        {"httpMethod": "GET", "path": f"/trips/{trip_id}"},
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert fetched["statusCode"] == 200
    fetched_body = json.loads(fetched["body"])
    validate_trip_response(fetched_body)
    assert fetched_body["alert_state"]["duplicate_suppressed_count"] == 1


def test_hysteresis_reset_rule() -> None:
    cfg = _test_config()
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    sns = _FakeSNSClient()
    logger, _ = _capture_logger()

    created = json.loads(
        api_handler.lambda_handler(
            {
                "httpMethod": "POST",
                "path": "/trips",
                "body": json.dumps(_sample_trip_payload()),
            },
            config=cfg,
            repository=repo,
            logger=logger,
        )["body"]
    )
    trip_id = created["trip_id"]

    # 1. Initial RED -> SNS called (epoch 1)
    red_1 = build_scenario_event(
        trip_id=trip_id, trace_id="sim_hyst_red1", scenario="dense_fog_crisis"
    )
    evaluator_handler.lambda_handler(
        red_1, config=cfg, repository=repo, sns_client=sns, logger=logger
    )
    assert len(sns.published) == 1

    # 2. Recovery to AMBER (prob 0.64 < 0.60 + 0.10 = 0.70) -> latch MUST stay armed ("RED")
    amber = build_scenario_event(
        trip_id=trip_id, trace_id="sim_hyst_amber", scenario="patchy_telemetry"
    )
    out_amber = evaluator_handler.lambda_handler(
        amber, config=cfg, repository=repo, sns_client=sns, logger=logger
    )
    assert out_amber["risk"]["band"] == "AMBER"
    assert out_amber["risk"]["survival_probability"] < 0.70
    assert out_amber["alert_state"]["last_alerted_band"] == "RED"

    # Drop back to RED while latch stayed armed -> suppressed!
    red_2 = build_scenario_event(
        trip_id=trip_id, trace_id="sim_hyst_red2", scenario="dense_fog_crisis"
    )
    out_red2 = evaluator_handler.lambda_handler(
        red_2, config=cfg, repository=repo, sns_client=sns, logger=logger
    )
    assert out_red2["alert_state"]["duplicate_suppressed_count"] == 1
    assert len(sns.published) == 1

    # 3. Full recovery to GREEN (prob >= 0.70) -> resets latch to "NONE"
    green = build_scenario_event(
        trip_id=trip_id, trace_id="sim_hyst_green", scenario="clear_morning"
    )
    out_green = evaluator_handler.lambda_handler(
        green, config=cfg, repository=repo, sns_client=sns, logger=logger
    )
    assert out_green["risk"]["band"] == "GREEN"
    assert out_green["risk"]["survival_probability"] >= 0.70
    assert out_green["alert_state"]["last_alerted_band"] == "NONE"

    # 4. Subsequent RED transition -> acquires lock again (epoch 2) and fires SNS!
    red_3 = build_scenario_event(
        trip_id=trip_id, trace_id="sim_hyst_red3", scenario="dense_fog_crisis"
    )
    out_red3 = evaluator_handler.lambda_handler(
        red_3, config=cfg, repository=repo, sns_client=sns, logger=logger
    )
    assert out_red3["alert_state"]["alert_epoch"] == 2
    assert out_red3["alert_state"]["alert_sent"] is True
    assert len(sns.published) == 2


# ---------------------------------------------------------------------------
# 6. DLQ Failure Semantics & CORS / Security Headers
# ---------------------------------------------------------------------------


def test_invalid_eventbridge_payload_raises_for_dlq() -> None:
    cfg = _test_config()
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    sns = _FakeSNSClient()
    logger, _ = _capture_logger()

    bad_event = {
        "source": "kohraconnect.simulator",
        "detail-type": "TelemetryUpdated",
        "detail": {
            "trip_id": "trip_abc123",
            "trace_id": "sim_bad",
            "fog_visibility_m": -50,  # invalid negative visibility
            "leg1_delay_min": 20,
            "train_ping_age_sec": 60,
            "upstream_status": "HEALTHY",
            "replay_duplicate": False,
        },
    }
    with pytest.raises(ValidationError):
        evaluator_handler.lambda_handler(
            bad_event, config=cfg, repository=repo, sns_client=sns, logger=logger
        )


def test_cors_and_security_headers() -> None:
    cfg = _test_config()
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    logger, _ = _capture_logger()

    opt_resp = api_handler.lambda_handler(
        {"requestContext": {"http": {"method": "OPTIONS"}}, "rawPath": "/trips"},
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert opt_resp["statusCode"] == 204
    headers = opt_resp["headers"]
    assert headers["Access-Control-Allow-Origin"] == cfg.allowed_cors_origin
    assert headers["Access-Control-Allow-Origin"] != "*"
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["Cache-Control"] == "no-store"

    # Also check EventBridge envelope normalization works for valid lowercase events
    created = json.loads(
        api_handler.lambda_handler(
            {
                "httpMethod": "POST",
                "path": "/trips",
                "body": json.dumps(_sample_trip_payload()),
            },
            config=cfg,
            repository=repo,
            logger=logger,
        )["body"]
    )
    trip_id = created["trip_id"]
    eb_envelope = {
        "version": "0",
        "id": "eb-evt-1",
        "source": "kohraconnect.simulator",
        "detail-type": "TelemetryUpdated",
        "detail": {
            "trip_id": trip_id,
            "trace_id": "sim_eb_norm",
            "fog_visibility_m": 900,
            "leg1_delay_min": 5,
            "train_ping_age_sec": 95,
            "upstream_status": "HEALTHY",
            "replay_duplicate": False,
        },
    }
    out = evaluator_handler.lambda_handler(
        eb_envelope, config=cfg, repository=repo, sns_client=_FakeSNSClient(), logger=logger
    )
    validate_trip_response(out)


# ---------------------------------------------------------------------------
# 7. SNS Auto-Subscribe, FilterPolicy Isolation & SAM IAM Wiring
# ---------------------------------------------------------------------------


class _FakeSubscribingSNSClient(_FakeSNSClient):
    def __init__(
        self,
        pages: list[dict[str, Any]] | None = None,
        *,
        fail_subscribe: bool = False,
    ) -> None:
        super().__init__()
        self.pages = pages or [{"Subscriptions": []}]
        self.fail_subscribe = fail_subscribe
        self.list_calls: list[dict[str, Any]] = []
        self.subscribe_calls: list[dict[str, Any]] = []

    def list_subscriptions_by_topic(self, **kwargs: Any) -> dict[str, Any]:
        self.list_calls.append(kwargs)
        token = kwargs.get("NextToken")
        if token is None:
            return self.pages[0]
        idx = int(token.split("_")[-1])
        return self.pages[idx]

    def subscribe(self, **kwargs: Any) -> dict[str, Any]:
        self.subscribe_calls.append(kwargs)
        if self.fail_subscribe:
            raise RuntimeError("SNS subscribe throttled")
        return {"SubscriptionArn": "PendingConfirmation"}


def test_sns_auto_subscribe_isolation_and_deduplication() -> None:
    cfg = _test_config()
    logger, stream = _capture_logger()
    real_email = "Traveler.One@indianrail-alerts.co.in"
    expected_hash = destination_hash("email", real_email)

    # 1. New real email calls sns.subscribe with FilterPolicy containing destination_hash (no raw email)
    sns_new = _FakeSubscribingSNSClient()
    status_new = ensure_trip_subscription(
        "email", real_email, config=cfg, sns_client=sns_new, logger=logger, trace_id="req_sub1"
    )
    assert status_new == "confirmation_sent"
    assert len(sns_new.subscribe_calls) == 1
    sub_call = sns_new.subscribe_calls[0]
    assert sub_call["Protocol"] == "email"
    assert sub_call["Endpoint"] == real_email
    filter_policy = json.loads(sub_call["Attributes"]["FilterPolicy"])
    assert filter_policy == {"destination_hash": [expected_hash]}
    assert real_email not in sub_call["Attributes"]["FilterPolicy"]
    assert real_email not in stream.getvalue()

    # 2. Already confirmed email does NOT call sns.subscribe again
    sns_confirmed = _FakeSubscribingSNSClient(
        pages=[
            {
                "Subscriptions": [
                    {
                        "Protocol": "email",
                        "Endpoint": real_email.lower(),
                        "SubscriptionArn": "test-sub-arn-confirmed",
                    }
                ]
            }
        ]
    )
    assert (
        ensure_trip_subscription(
            "email", real_email, config=cfg, sns_client=sns_confirmed, logger=logger
        )
        == "already_confirmed"
    )
    assert sns_confirmed.subscribe_calls == []

    # 3. Already PendingConfirmation across paginated list_subscriptions_by_topic does NOT re-subscribe
    sns_paginated = _FakeSubscribingSNSClient(
        pages=[
            {
                "Subscriptions": [
                    {
                        "Protocol": "email",
                        "Endpoint": "someone.else@indianrail-alerts.co.in",
                        "SubscriptionArn": "test-other-arn",
                    }
                ],
                "NextToken": "page_1",
            },
            {
                "Subscriptions": [
                    {
                        "Protocol": "email",
                        "Endpoint": real_email.strip().lower(),
                        "SubscriptionArn": "PendingConfirmation",
                    }
                ]
            },
        ]
    )
    assert (
        ensure_trip_subscription(
            "email", real_email, config=cfg, sns_client=sns_paginated, logger=logger
        )
        == "pending_confirmation"
    )
    assert len(sns_paginated.list_calls) == 2
    assert sns_paginated.subscribe_calls == []


def test_sns_skip_rules_for_rfc2606_and_unsafe_webhooks() -> None:
    cfg = _test_config()
    sns = _FakeSubscribingSNSClient()
    logger, _ = _capture_logger()

    for dummy_email in ("alice@example.com", "u@foo.test", "u@bar.invalid"):
        assert should_skip_subscription("email", dummy_email) == "skipped_example_domain"
        assert (
            ensure_trip_subscription("email", dummy_email, config=cfg, sns_client=sns, logger=logger)
            == "skipped_example_domain"
        )

    assert should_skip_subscription("webhook", "https://hooks.example.org/hook") == "skipped_example_domain"
    for unsafe_url in (
        "http://hooks.slack.com/services/T0/B0/X",
        "https://127.0.0.1/hook",
        "https://169.254.169.254/latest/meta-data",
        "https://localhost/hook",
    ):
        assert should_skip_subscription("webhook", unsafe_url) == "skipped_unsafe_webhook"
        assert (
            ensure_trip_subscription("webhook", unsafe_url, config=cfg, sns_client=sns, logger=logger)
            == "skipped_unsafe_webhook"
        )

    assert sns.subscribe_calls == []

    # Public HTTPS webhook subscribes cleanly with Protocol="https"
    public_webhook = "https://hooks.slack.com/services/T0/B0/X"
    assert should_skip_subscription("webhook", public_webhook) is None
    assert (
        ensure_trip_subscription("webhook", public_webhook, config=cfg, sns_client=sns, logger=logger)
        == "confirmation_sent"
    )
    assert len(sns.subscribe_calls) == 1
    assert sns.subscribe_calls[0]["Protocol"] == "https"


def test_post_trips_resilient_on_sns_failure_and_publish_includes_destination_hash() -> None:
    cfg = _test_config()
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    sns_fail = _FakeSubscribingSNSClient(fail_subscribe=True)
    logger, stream = _capture_logger()

    real_email = "passenger@indianrail-alerts.co.in"
    payload = _sample_trip_payload(destination=real_email)

    resp = api_handler.lambda_handler(
        {"httpMethod": "POST", "path": "/trips", "body": json.dumps(payload)},
        config=cfg,
        repository=repo,
        sns_client=sns_fail,
        logger=logger,
    )
    assert resp["statusCode"] == 201
    created = json.loads(resp["body"])
    validate_trip_response(created)
    assert "non-blocking error" in created["audit_timeline"][0]["detail"]
    assert real_email not in created["audit_timeline"][0]["detail"]
    assert real_email not in stream.getvalue()

    # Verify sns.publish includes destination_hash, trip_id, band matching destination_hash()
    sns_pub = _FakeSubscribingSNSClient()
    red_event = build_scenario_event(
        trip_id=created["trip_id"], trace_id="sim_pub_hash", scenario="dense_fog_crisis"
    )
    eval_out = evaluator_handler.lambda_handler(
        red_event, config=cfg, repository=repo, sns_client=sns_pub, logger=logger
    )
    assert eval_out["alert_state"]["alert_sent"] is True
    assert len(sns_pub.published) == 1
    attrs = sns_pub.published[0]["MessageAttributes"]
    assert attrs["destination_hash"]["StringValue"] == destination_hash("email", real_email)
    assert attrs["trip_id"]["StringValue"] == created["trip_id"]
    assert attrs["band"]["StringValue"] == "RED"
    assert real_email not in stream.getvalue()


def test_sam_template_least_privilege_sns_subscribe_wiring() -> None:
    template_path = Path(__file__).resolve().parents[2] / "infra" / "template.yaml"
    text = template_path.read_text(encoding="utf-8")

    assert 'Resource: "*"' not in text
    assert "Resource: '*'" not in text
    assert "SNS_TOPIC_ARN: !Ref KohraConnectSnsTopic" in text
    assert "sns:Subscribe" in text
    assert "sns:ListSubscriptionsByTopic" in text
    assert "Resource: !Ref KohraConnectSnsTopic" in text
    assert "AWS_REGION:" not in text
    assert "IrctcApiKey:" in text
    assert "NoEcho: true" in text
    assert "IRCTC_API_KEY: !Ref IrctcApiKey" in text
    outputs_section = text.split("Outputs:", 1)[1]
    assert "IrctcApiKey" not in outputs_section
    assert "IRCTC_API_KEY" not in outputs_section
    assert "Path: /live/station/{code}" in text
    assert "Path: /live/train/{train_no}" in text


# ---------------------------------------------------------------------------
# 8. Live irctc.dev Client, Proxy Endpoints & Baseline Integration
# ---------------------------------------------------------------------------


def _irctc_test_config(api_key: str | None = "test-irctc-secret-key-999") -> IntegrationConfig:
    return IntegrationConfig(
        aws_region="ap-south-1",
        dynamodb_table_name="KohraConnectTableTest",
        event_bus_name="KohraConnectBusTest",
        sns_topic_arn="test-sns-topic-placeholder",
        allowed_cors_origin="https://dashboard.kohraconnect.example",
        irctc_api_key=api_key,
        irctc_api_base_url="https://api.irctc.dev",
        enable_live_irctc=bool(api_key),
    )


class _FakeJsonHttpResp:
    def __init__(self, body: Any, status: int = 200) -> None:
        self._body = json.dumps(body).encode("utf-8")
        self.status = status

    def __enter__(self) -> "_FakeJsonHttpResp":
        return self

    def __exit__(self, *args: Any) -> None:
        return None

    def read(self, n: int = -1) -> bytes:
        return self._body if n < 0 else self._body[:n]


def test_irctc_client_parsing_errors_and_no_zero_delay_fabrication() -> None:
    cfg = _irctc_test_config()
    seen_headers: list[dict[str, str]] = []

    def ok_live_opener(req: Any, timeout: float = 4.5) -> _FakeJsonHttpResp:
        seen_headers.append({k.lower(): v for k, v in req.header_items()})
        if "/api/v1/live/12302" in req.full_url:
            return _FakeJsonHttpResp(
                {
                    "data": {
                        "currentStation": "CNB",
                        "updatedAt": "2026-12-18T19:30:00Z",
                        "route": [
                            {"stationCode": "NDLS", "delay": 5, "platform": "16"},
                            {"stationCode": "CNB", "delayInMinutes": 42, "platform": "4"},
                        ],
                    }
                }
            )
        if "/api/v1/live/station/CNB" in req.full_url:
            trains = [
                {
                    "trainNo": str(14000 + i),
                    "trainName": f"Express {i}",
                    "scheduledTime": "23:10",
                    "delayMin": 12,
                    "platform": "3",
                }
                for i in range(14)
            ]
            return _FakeJsonHttpResp({"data": {"trains": trains}})
        if "/api/v1/trains/search" in req.full_url:
            return _FakeJsonHttpResp(
                {
                    "data": [
                        {
                            "trainNo": "19999",
                            "trainName": "Live Night Exp",
                            "departureTime": "23:50",
                            "arrivalTime": "05:30",
                            "durationMin": 340,
                        }
                    ]
                }
            )
        return _FakeJsonHttpResp({"ok": True})

    live = fetch_live_train_status(
        "12302", "2026-12-18", config=cfg, transfer_station="CNB", opener=ok_live_opener
    )
    assert live["status"] == "ok"
    assert live["delay_min"] == 42
    assert live["current_station"] == "CNB"
    assert live["platform"] == "PF 4"
    assert live["source"] == "irctc.dev"
    assert seen_headers[0]["x-api-key"] == "test-irctc-secret-key-999"

    board = fetch_live_station_board("CNB", config=cfg, opener=ok_live_opener)
    assert board["status"] == "ok"
    assert len(board["trains"]) == 10  # capped at 10

    found = search_live_trains("CNB", "BSB", "2026-12-18", config=cfg, opener=ok_live_opener)
    assert len(found) == 1
    assert found[0]["train_no"] == "19999"
    assert found[0]["source"] == "irctc.dev"

    health = check_gateway_health(cfg, opener=ok_live_opener)
    assert health["status"] == "ok"
    assert "x-api-key" not in seen_headers[-1]

    # Missing delay MUST return unavailable (never fabricate 0)
    missing = fetch_live_train_status(
        "12302",
        "2026-12-18",
        config=cfg,
        opener=lambda req, timeout=4.5: _FakeJsonHttpResp({"data": {"currentStation": "CNB"}}),
    )
    assert missing["status"] == "unavailable"
    assert "delay_min" not in missing

    # HTTP 500 & timeout MUST return unavailable
    err_500 = fetch_live_train_status(
        "12302",
        "2026-12-18",
        config=cfg,
        opener=lambda req, timeout=4.5: _FakeJsonHttpResp({}, status=500),
    )
    assert err_500["status"] == "unavailable"

    def timeout_opener(req: Any, timeout: float = 4.5) -> Any:
        raise TimeoutError("timed out")

    err_to = fetch_live_train_status("12302", "2026-12-18", config=cfg, opener=timeout_opener)
    assert err_to["status"] == "unavailable"

    # Disabled when key unset
    disabled_cfg = _irctc_test_config(api_key=None)
    assert fetch_live_train_status("12302", "2026-12-18", config=disabled_cfg)["status"] == "disabled"
    assert search_live_trains("CNB", "BSB", "2026-12-18", config=disabled_cfg) == []


def test_post_trips_uses_live_irctc_delay_and_handles_unavailable() -> None:
    secret_key = "test-irctc-secret-key-999"
    cfg = _irctc_test_config(api_key=secret_key)
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    sns = _FakeSubscribingSNSClient()
    logger, stream = _capture_logger()

    def live_ok_fetcher(train_no: str, date_iso: str, *, config: Any, transfer_station: str | None = None) -> dict[str, Any]:
        return {
            "status": "ok",
            "train_no": train_no,
            "delay_min": 50,
            "observed_at": "2026-12-18T19:40:00Z",
            "current_station": "CNB",
            "platform": "4",
            "source": "irctc.dev",
        }

    def live_search_fn(from_code: str, to_code: str, date_iso: str, *, config: Any) -> list[dict[str, Any]]:
        return [
            {
                "train_no": "19999",
                "train_name": "Live Backup Exp",
                "departure_time": "23:55",
                "arrival_time": "05:30",
                "duration_min": 335,
                "source": "irctc.dev",
            }
        ]

    resp_ok = api_handler.lambda_handler(
        {"httpMethod": "POST", "path": "/trips", "body": json.dumps(_sample_trip_payload())},
        config=cfg,
        repository=repo,
        sns_client=sns,
        irctc_fetcher=live_ok_fetcher,
        irctc_search_fn=live_search_fn,
        logger=logger,
    )
    assert resp_ok["statusCode"] == 201
    body_ok = json.loads(resp_ok["body"])
    validate_trip_response(body_ok)
    assert body_ok["risk"]["predicted_leg1_delay_min"] >= 30
    assert "Live train delay via irctc.dev" in body_ok["audit_timeline"][0]["detail"]
    assert "PF 4" in body_ok["audit_timeline"][0]["detail"]
    assert secret_key not in resp_ok["body"]
    assert secret_key not in stream.getvalue()

    # Unavailable live API must degrade and NEVER fabricate 0 delay
    def live_down_fetcher(train_no: str, date_iso: str, *, config: Any, transfer_station: str | None = None) -> dict[str, Any]:
        return {"status": "unavailable", "reason": "http_500"}

    resp_down = api_handler.lambda_handler(
        {"httpMethod": "POST", "path": "/trips", "body": json.dumps(_sample_trip_payload())},
        config=cfg,
        repository=repo,
        sns_client=sns,
        irctc_fetcher=live_down_fetcher,
        logger=logger,
    )
    assert resp_down["statusCode"] == 201
    body_down = json.loads(resp_down["body"])
    validate_trip_response(body_down)
    assert body_down["telemetry_health"]["status"] == "UPSTREAM_UNAVAILABLE"
    assert body_down["risk"]["predicted_leg1_delay_min"] > 0
    assert "irctc.dev unavailable; fallback telemetry used" in body_down["audit_timeline"][0]["detail"]
    assert secret_key not in resp_down["body"]


def test_live_proxy_endpoints_validate_inputs_cors_and_redact_key() -> None:
    secret_key = "test-irctc-secret-key-999"
    cfg = _irctc_test_config(api_key=secret_key)
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    logger, _ = _capture_logger()

    # Valid GET /live/train/12302
    r_train = api_handler.lambda_handler(
        {"httpMethod": "GET", "path": "/live/train/12302"},
        config=cfg,
        repository=repo,
        irctc_fetcher=lambda t, d, **kw: {"status": "ok", "train_no": t, "delay_min": 18, "source": "irctc.dev"},
        logger=logger,
    )
    assert r_train["statusCode"] == 200
    assert r_train["headers"]["Access-Control-Allow-Origin"] == cfg.allowed_cors_origin
    assert secret_key not in r_train["body"]

    # Path injection / invalid train_no rejected with 400
    r_bad_train = api_handler.lambda_handler(
        {"httpMethod": "GET", "path": "/live/train/../../etc", "pathParameters": {"train_no": "../../etc"}},
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert r_bad_train["statusCode"] == 400

    # Valid GET /live/station/CNB
    r_station = api_handler.lambda_handler(
        {"httpMethod": "GET", "path": "/live/station/CNB"},
        config=cfg,
        repository=repo,
        irctc_station_fn=lambda code, **kw: {"status": "ok", "station_code": code, "trains": [], "source": "irctc.dev"},
        logger=logger,
    )
    assert r_station["statusCode"] == 200
    assert r_station["headers"]["Access-Control-Allow-Origin"] == cfg.allowed_cors_origin
    assert secret_key not in r_station["body"]

    # Invalid station code rejected with 400
    r_bad_station = api_handler.lambda_handler(
        {"httpMethod": "GET", "path": "/live/station/../../etc", "pathParameters": {"code": "../../etc"}},
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert r_bad_station["statusCode"] == 400


def test_irctc_live_verified_schema_train_and_station_board() -> None:
    secret_key = "test-irctc-secret-key-999"
    cfg = _irctc_test_config(api_key=secret_key)

    live_train_payload = {
        "success": True,
        "data": {
            "trainNumber": "12302",
            "trainName": "Hwh Rajdhani",
            "currentLocation": "Subedarganj",
            "locationStatus": "departed from",
            "currentDelayMin": 16,
            "currentDelayStr": "+16 min",
            "lastUpdated": "19 Dec 2026 23:55",
            "totalDistanceKm": 1449,
            "totalHalts": 9,
            "stops": [
                None,
                {},
                {
                    "stationName": "Kanpur Central",
                    "day": 1,
                    "date": "19-Dec",
                    "arrives": "21:45",
                    "departs": "21:56",
                    "delayMin": 21,
                    "delayStr": "+21 min",
                    "isOnTime": False,
                    "status": "passed",
                    "distanceKm": 441,
                },
            ],
        },
    }
    res_stop = fetch_live_train_status(
        "12302",
        "2026-12-19",
        config=cfg,
        transfer_station="CNB",
        opener=lambda req, timeout=4.5: _FakeJsonHttpResp(live_train_payload),
    )
    assert res_stop["status"] == "ok"
    assert res_stop["delay_min"] == 21
    assert res_stop["current_station"] == "Subedarganj"
    assert res_stop["status_text"] == "departed from Subedarganj (+16 min)"
    assert res_stop["observed_at"] == "2026-12-19T23:55:00+05:30"

    # When matched stop has delayMin=None, fall back to currentDelayMin=16
    fallback_payload = json.loads(json.dumps(live_train_payload))
    fallback_payload["data"]["stops"][2]["delayMin"] = None
    res_fb = fetch_live_train_status(
        "12302",
        "2026-12-19",
        config=cfg,
        transfer_station="CNB",
        opener=lambda req, timeout=4.5: _FakeJsonHttpResp(fallback_payload),
    )
    assert res_fb["status"] == "ok"
    assert res_fb["delay_min"] == 16

    # Verified station board top-level trains + platform dict + arrival/departure dicts
    station_payload = {
        "success": True,
        "stationCode": "CNB",
        "stationName": "KANPUR CENTRAL",
        "totalTrains": 35,
        "trains": [
            {
                "trainNo": "22433",
                "trainName": "GCT ANVT SF EXP",
                "route": "GCT-ANVT",
                "trainType": "SUPERFAST",
                "platform": {"number": "2", "isProvisional": True},
                "arrival": {
                    "isSource": False,
                    "scheduled": "22:55",
                    "actualOrEstimated": "23:44*",
                    "delay": "49 Mins.",
                    "delayMinutes": 49,
                    "status": "DELAYED",
                },
                "departure": {
                    "isDestination": False,
                    "scheduled": "23:00",
                    "actualOrEstimated": "23:45*",
                    "delay": "45 Mins.",
                    "delayMinutes": 45,
                    "status": "DELAYED",
                },
            },
            {
                "trainNo": "12302",
                "trainName": "HWH RAJDHANI",
                "platform": {"number": "5", "isProvisional": False},
                "arrival": {"isSource": True, "scheduled": None},
                "departure": {
                    "isDestination": False,
                    "scheduled": "00:10",
                    "actualOrEstimated": "00:10",
                    "delay": "On Time",
                    "delayMinutes": 0,
                    "status": "ON_TIME",
                },
            },
            {
                "trainNo": "14000",
                "trainName": "EMPTY PF EXP",
                "platform": {},
                "arrival": {
                    "isSource": False,
                    "scheduled": "01:00",
                    "actualOrEstimated": "01:15",
                    "delayMinutes": True,  # hostile bool
                    "status": "UNKNOWN",
                },
            },
            {
                "trainNo": "14001",
                "trainName": "STR DELAY EXP",
                "platform": {"number": None},
                "arrival": {
                    "isSource": False,
                    "scheduled": "01:30",
                    "actualOrEstimated": "02:19",
                    "delayMinutes": "49",  # hostile string
                    "status": "DELAYED",
                },
            },
        ],
    }
    board = fetch_live_station_board(
        "CNB",
        config=cfg,
        opener=lambda req, timeout=4.5: _FakeJsonHttpResp(station_payload),
    )
    assert board["status"] == "ok"
    assert len(board["trains"]) == 4

    t0, t1, t2, t3 = board["trains"]
    assert t0["platform"] == "PF 2 (prov.)"
    assert t0["scheduled_time"] == "22:55"
    assert t0["expected_time"] == "23:44*"
    assert t0["delay_min"] == 49
    assert t0["status_text"] == "DELAYED"

    assert t1["platform"] == "PF 5"
    assert t1["scheduled_time"] == "00:10"
    assert t1["delay_min"] == 0
    assert t1["status_text"] == "ON_TIME"

    assert t2["platform"] is None
    assert t2["delay_min"] is None

    assert t3["platform"] is None
    assert t3["delay_min"] is None


def test_irctc_hostile_payloads_and_error_handling() -> None:
    import urllib.error

    secret_key = "test-irctc-secret-key-999"
    cfg = _irctc_test_config(api_key=secret_key)

    class _RawBytesResp:
        def __init__(self, raw: bytes, status: int = 200) -> None:
            self._raw = raw
            self.status = status

        def read(self, n: int = -1) -> bytes:
            return self._raw if n < 0 else self._raw[:n]

        def __enter__(self) -> "_RawBytesResp":
            return self

        def __exit__(self, *args: Any) -> bool:
            return False

    hostile_json_cases = [
        {},
        {"success": False},
        {"data": None},
        {"data": {"stops": [None, {}], "currentDelayMin": -5}},
        {"data": {"currentDelayMin": 999999}},
        {"data": {"currentDelayMin": True}},
        {"data": {"currentDelayMin": "16"}},
        {"data": {"lastUpdated": "not-a-date", "currentStation": "कानपुर Central 🚉"}},
    ]
    for payload in hostile_json_cases:
        res = fetch_live_train_status(
            "12302",
            "2026-12-19",
            config=cfg,
            opener=lambda req, timeout=4.5, p=payload: _FakeJsonHttpResp(p),
        )
        assert res["status"] == "unavailable"
        assert "delay_min" not in res
        assert secret_key not in json.dumps(res)

    # Hostile station board payloads
    for payload in (
        {},
        {"success": False},
        {"data": None},
        {"trains": "not-a-list"},
    ):
        res_b = fetch_live_station_board(
            "CNB",
            config=cfg,
            opener=lambda req, timeout=4.5, p=payload: _FakeJsonHttpResp(p),
        )
        assert res_b["status"] == "unavailable"
        assert res_b["trains"] == []

    # Raw hostile HTTP responses: NaN JSON, HTML 502, huge body, HTTP 401/403/429/500/503
    raw_cases = [
        _RawBytesResp(b'{"data":{"currentDelayMin":NaN}}'),
        _RawBytesResp(b"<html>502 Bad Gateway</html>"),
        _RawBytesResp(b"{" + b" " * (1_048_576 + 10) + b"}"),
        _RawBytesResp(b"{}", status=401),
        _RawBytesResp(b"{}", status=403),
        _RawBytesResp(b"{}", status=429),
        _RawBytesResp(b"{}", status=500),
        _RawBytesResp(b"{}", status=503),
    ]
    for resp_obj in raw_cases:
        res_r = fetch_live_train_status(
            "12302",
            "2026-12-19",
            config=cfg,
            opener=lambda req, timeout=4.5, r=resp_obj: r,
        )
        assert res_r["status"] == "unavailable"
        assert "delay_min" not in res_r

    # Network exceptions
    for exc in (TimeoutError("timeout"), urllib.error.URLError("dns fail")):
        def _boom(req: Any, timeout: float = 4.5, e: Exception = exc) -> Any:
            raise e

        res_e = fetch_live_train_status("12302", "2026-12-19", config=cfg, opener=_boom)
        assert res_e["status"] == "unavailable"
        assert "delay_min" not in res_e


def test_api_route_and_input_injection_attacks() -> None:
    cfg = _irctc_test_config(api_key="test-irctc-secret-key-999")
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    sns = _FakeSubscribingSNSClient()
    logger, stream = _capture_logger()

    bad_train_paths = [
        "/live/train/../../etc/passwd",
        "/live/train/1234",
        "/live/train/123456",
        "/live/train/abcde",
        "/live/train/12302%00",
        "/live/train/12302\n",
    ]
    for bad_path in bad_train_paths:
        res = api_handler.lambda_handler(
            {"httpMethod": "GET", "path": bad_path},
            config=cfg,
            repository=repo,
            logger=logger,
        )
        assert res["statusCode"] == 400, f"Expected 400 for {bad_path!r}, got {res['statusCode']}"

    bad_station_paths = [
        "/live/station/../../etc",
        "/live/station/C",
        "/live/station/TOOLONG",
        "/live/station/cnb!",
        "/live/station/CNB\n",
    ]
    for bad_path in bad_station_paths:
        res = api_handler.lambda_handler(
            {"httpMethod": "GET", "path": bad_path},
            config=cfg,
            repository=repo,
            logger=logger,
        )
        assert res["statusCode"] == 400, f"Expected 400 for {bad_path!r}, got {res['statusCode']}"

    # Non-finite JSON constant rejected cleanly with 400
    res_nan = api_handler.lambda_handler(
        {
            "httpMethod": "POST",
            "path": "/trips",
            "body": '{"alert_threshold": NaN}',
        },
        config=cfg,
        repository=repo,
        logger=logger,
    )
    assert res_nan["statusCode"] == 400

    # Extreme alert_threshold values rejected with 400
    for bad_thresh in (0, 1, -0.5, 1.5):
        bad_payload = _sample_trip_payload()
        bad_payload["alert_threshold"] = bad_thresh
        res_t = api_handler.lambda_handler(
            {"httpMethod": "POST", "path": "/trips", "body": json.dumps(bad_payload)},
            config=cfg,
            repository=repo,
            logger=logger,
        )
        assert res_t["statusCode"] == 400

    # RFC-2606 email and SSRF webhooks never trigger sns.subscribe
    for ch_type, dest in (
        ("email", "test@example.com"),
        ("webhook", "http://127.0.0.1/hook"),
        ("webhook", "https://169.254.169.254/latest/meta-data"),
        ("webhook", "https://localhost/hook"),
    ):
        payload = _sample_trip_payload()
        payload["alert_channel"] = {"type": ch_type, "destination": dest}
        payload["traveler_name"] = "<script>alert(1)</script>"
        res_ssrf = api_handler.lambda_handler(
            {"httpMethod": "POST", "path": "/trips", "body": json.dumps(payload)},
            config=cfg,
            repository=repo,
            sns_client=sns,
            irctc_fetcher=lambda *a, **kw: {"status": "disabled"},
            logger=logger,
        )
        assert res_ssrf["statusCode"] == 201
        assert len(sns.subscribe_calls) == 0
        assert "test@example.com" not in stream.getvalue()


def test_lambda_two_positional_arg_signatures() -> None:
    import inspect

    for handler in (api_handler.lambda_handler, evaluator_handler.lambda_handler):
        sig = inspect.signature(handler)
        pos_params = [
            p
            for p in sig.parameters.values()
            if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
        ]
        assert len(pos_params) == 2

    # Ensure 2-positional-arg call works on api_handler without AWS credentials
    res = api_handler.lambda_handler(
        {"requestContext": {"http": {"method": "OPTIONS"}}, "rawPath": "/trips"},
        None,
    )
    assert res["statusCode"] == 204


def test_live_stations_and_train_search_proxy_endpoints() -> None:
    from integration.irctc_client import search_live_trains_status, search_stations

    secret_key = "test-irctc-secret-key-777"
    cfg = _irctc_test_config(api_key=secret_key)
    repo = TripRepository(config=cfg, client=InMemoryDynamoDBClient())
    logger, _ = _capture_logger()

    # Client parsing for search_stations (dedup + cap at 12)
    raw_stations = {
        "data": [{"code": "pnbe", "name": "PATNA JN"}]
        + [{"code": f"ST{chr(65 + i)}", "name": f"Station {i}"} for i in range(14)]
        + [{"code": "PNBE", "name": "DUPLICATE PATNA"}]
    }
    st_res = search_stations(
        "patna",
        config=cfg,
        opener=lambda req, timeout=4.0: _FakeJsonHttpResp(raw_stations),
    )
    assert st_res["status"] == "ok"
    assert len(st_res["stations"]) == 12
    assert st_res["stations"][0] == {"code": "PNBE", "name": "PATNA JN"}
    assert secret_key not in json.dumps(st_res)

    # Disabled when key unset
    disabled_cfg = _irctc_test_config(api_key=None)
    assert search_stations("patna", config=disabled_cfg)["status"] == "disabled"
    assert search_live_trains_status("CNB", "BSB", "2026-12-20", config=disabled_cfg)["status"] == "disabled"

    # Unavailable on upstream HTTP 500
    assert (
        search_stations(
            "patna",
            config=cfg,
            opener=lambda req, timeout=4.0: _FakeJsonHttpResp({}, status=500),
        )["status"]
        == "unavailable"
    )
    assert (
        search_live_trains_status(
            "CNB",
            "BSB",
            "2026-12-20",
            config=cfg,
            opener=lambda req, timeout=4.5: _FakeJsonHttpResp({}, status=500),
        )["status"]
        == "unavailable"
    )

    # Valid GET /live/stations?q=patna
    r_st_ok = api_handler.lambda_handler(
        {
            "httpMethod": "GET",
            "path": "/live/stations",
            "queryStringParameters": {"q": "patna"},
        },
        config=cfg,
        repository=repo,
        irctc_stations_search_fn=lambda q, **kw: {
            "status": "ok",
            "stations": [{"code": "PNBE", "name": "PATNA JN"}],
            "source": "irctc.dev",
        },
        logger=logger,
    )
    assert r_st_ok["statusCode"] == 200
    assert r_st_ok["headers"]["Access-Control-Allow-Origin"] == cfg.allowed_cors_origin
    assert secret_key not in r_st_ok["body"]

    # Invalid /live/stations queries -> HTTP 400
    for bad_q in ("", "a", "../etc", "cnb\n", "bad;query"):
        r_bad = api_handler.lambda_handler(
            {
                "httpMethod": "GET",
                "path": "/live/stations",
                "queryStringParameters": {"q": bad_q},
            },
            config=cfg,
            repository=repo,
            logger=logger,
        )
        assert r_bad["statusCode"] == 400, f"Expected 400 for q={bad_q!r}"

    # Valid GET /live/search?from=CNB&to=BSB&date=2026-12-20
    r_srch_ok = api_handler.lambda_handler(
        {
            "httpMethod": "GET",
            "path": "/live/search",
            "queryStringParameters": {"from": "cnb", "to": "bsb", "date": "2026-12-20"},
        },
        config=cfg,
        repository=repo,
        irctc_search_fn=lambda f, t, d, **kw: [
            {
                "train_no": "14116",
                "train_name": "PRYJ DLI EXP",
                "departure_time": "23:40",
                "arrival_time": "05:10",
                "duration_min": 330,
                "source": "irctc.dev",
            }
        ],
        logger=logger,
    )
    assert r_srch_ok["statusCode"] == 200
    assert r_srch_ok["headers"]["Access-Control-Allow-Origin"] == cfg.allowed_cors_origin
    assert json.loads(r_srch_ok["body"])["trains"][0]["train_no"] == "14116"
    assert secret_key not in r_srch_ok["body"]

    # Invalid /live/search params -> HTTP 400
    for bad_qs in (
        {"from": "X", "to": "BSB", "date": "2026-12-20"},
        {"from": "CNB", "to": "123", "date": "2026-12-20"},
        {"from": "CNB", "to": "BSB", "date": "20-12-2026"},
        {"from": "CNB\n", "to": "BSB", "date": "2026-12-20"},
    ):
        r_bad_s = api_handler.lambda_handler(
            {
                "httpMethod": "GET",
                "path": "/live/search",
                "queryStringParameters": bad_qs,
            },
            config=cfg,
            repository=repo,
            logger=logger,
        )
        assert r_bad_s["statusCode"] == 400, f"Expected 400 for {bad_qs!r}"

    # Verify SAM template declares both new routes with zero Resource: "*"
    tpl_text = (Path(__file__).resolve().parents[2] / "infra" / "template.yaml").read_text(
        encoding="utf-8"
    )
    assert "Path: /live/stations" in tpl_text
    assert "Path: /live/search" in tpl_text
    assert 'Resource: "*"' not in tpl_text
