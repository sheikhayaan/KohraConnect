"""AWS Lambda handler for API Gateway routes (/trips, /trips/{id}, /simulate)."""

from __future__ import annotations

import base64
import json
import re
from typing import Any, Callable
from uuid import uuid4

from integration.config import IntegrationConfig, load_config
from integration.engine_adapter import EngineCallable, evaluate_trip
from integration.logging_utils import StructuredLogger, now_ist_iso, redact_destination
from integration.notifier import ensure_trip_subscription
from integration.repository import TripRepository
from integration.telemetry import VALID_SCENARIOS, WeatherReading, build_scenario_event
from integration.validation import (
    ValidationError,
    validate_trip_id,
    validate_trip_request,
    validate_trip_response,
)

_TRIP_PATH_RE = re.compile(r"^/trips/([^/]+)$")
_SIMULATE_PATH_RE = re.compile(r"^/trips/([^/]+)/simulate$")
_ALLOWED_SIMULATE_KEYS = frozenset({"scenario", "use_live_weather"})


def _build_headers(config: IntegrationConfig) -> dict[str, str]:
    return {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": config.allowed_cors_origin,
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Trace-Id",
        "Vary": "Origin",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
    }


def _json_response(
    status_code: int,
    body: dict[str, Any] | None,
    config: IntegrationConfig,
) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": _build_headers(config),
        "body": "" if body is None else json.dumps(body, ensure_ascii=False),
    }


def _extract_method_and_path(event: dict[str, Any]) -> tuple[str, str]:
    request_ctx = event.get("requestContext") or {}
    http_ctx = request_ctx.get("http") or {}
    method = str(http_ctx.get("method") or event.get("httpMethod") or "").upper()
    raw_path = str(event.get("rawPath") or event.get("path") or "/")

    stage = str(request_ctx.get("stage") or "")
    if stage and stage != "$default" and raw_path.startswith(f"/{stage}/"):
        raw_path = raw_path[len(stage) + 1 :]
    if len(raw_path) > 1 and raw_path.endswith("/"):
        raw_path = raw_path.rstrip("/")
    return method, raw_path


def _parse_json_body(event: dict[str, Any], max_bytes: int) -> dict[str, Any]:
    raw_body = event.get("body")
    if raw_body is None or raw_body == "":
        raise ValidationError("Request body is required.")

    if isinstance(raw_body, dict):
        encoded = json.dumps(raw_body).encode("utf-8")
        if len(encoded) > max_bytes:
            raise ValidationError("Request body exceeds maximum allowed size.")
        return raw_body

    if not isinstance(raw_body, str):
        raise ValidationError("Request body must be a JSON string.")

    if event.get("isBase64Encoded"):
        try:
            body_bytes = base64.b64decode(raw_body, validate=True)
        except ValueError as exc:
            raise ValidationError("Invalid base64-encoded request body.") from exc
    else:
        body_bytes = raw_body.encode("utf-8")

    if len(body_bytes) > max_bytes:
        raise ValidationError(f"Request body exceeds {max_bytes} bytes limit.")

    try:
        parsed = json.loads(body_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValidationError("Malformed JSON request body.") from exc

    if not isinstance(parsed, dict):
        raise ValidationError("Request body must be a JSON object.")
    return parsed


def _get_eventbridge_client(config: IntegrationConfig, injected: Any | None) -> Any:
    if injected is not None:
        return injected
    import boto3  # Lazy import so offline unit tests require zero AWS packages.

    return boto3.client("events", region_name=config.aws_region)


def _sns_status_detail(channel_type: str, status: str) -> str:
    if status == "confirmation_sent":
        if channel_type == "webhook":
            return "SNS HTTPS subscription created — confirm endpoint to activate alerts."
        return "SNS confirmation email sent — click the link from AWS Notifications to activate alerts."
    if status == "already_confirmed":
        return "SNS subscription already confirmed."
    if status == "pending_confirmation":
        return "SNS confirmation still pending — check inbox/spam."
    if status == "skipped_example_domain":
        return "SNS auto-subscribe skipped for example/test domain."
    if status in {"skipped_unsafe_webhook", "skipped_invalid_email", "skipped_unsupported_channel"}:
        return "SNS auto-subscribe skipped: webhook requires public HTTPS URL."
    if status == "disabled":
        return "SNS disabled (local mode)."
    return "SNS auto-subscribe skipped (non-blocking error)."


def _handle_create_trip(
    *,
    event: dict[str, Any],
    trace_id: str,
    config: IntegrationConfig,
    repo: TripRepository,
    logger: StructuredLogger,
    engine_fn: EngineCallable | None,
    sns_client: Any | None = None,
) -> dict[str, Any]:
    payload = _parse_json_body(event, config.max_body_bytes)
    trip_config = validate_trip_request(payload)

    trip_id = f"trip_{uuid4().hex[:8]}"
    evaluated_at_ist = now_ist_iso()

    baseline_detail = {
        "trip_id": trip_id,
        "trace_id": trace_id,
        "fog_visibility_m": 900,
        "leg1_delay_min": 0,
        "train_ping_age_sec": 30,
        "upstream_status": "HEALTHY",
        "replay_duplicate": False,
    }
    eval_result = evaluate_trip(
        trip_config, baseline_detail, evaluated_at_ist, engine_fn=engine_fn
    )
    risk = eval_result["risk"]

    channel = trip_config["alert_channel"]
    sub_status = ensure_trip_subscription(
        channel["type"],
        channel["destination"],
        config=config,
        sns_client=sns_client,
        logger=logger,
        trace_id=trace_id,
        trip_id=trip_id,
    )
    sns_note = _sns_status_detail(channel["type"], sub_status)

    initial_response = {
        "trip_id": trip_id,
        "trace_id": trace_id,
        "mode": "LIVE",
        "evaluated_at_ist": evaluated_at_ist,
        "risk": risk,
        "telemetry_health": eval_result["telemetry_health"],
        "evidence": eval_result["evidence"],
        "alert_state": {
            "alert_sent": False,
            "last_alerted_band": "NONE",
            "alert_epoch": 0,
            "sns_message_id": None,
            "duplicate_suppressed_count": 0,
        },
        "backup_routes": eval_result["backup_routes"],
        "audit_timeline": [
            {
                "timestamp_ist": evaluated_at_ist,
                "event": "EVALUATED",
                "band": risk["band"],
                "prob": risk["survival_probability"],
                "detail": f"Trip registered; initial baseline evaluation completed. {sns_note}",
            }
        ],
    }
    validated_response = validate_trip_response(initial_response)

    repo.create_trip(
        trip_id=trip_id,
        trip_config=trip_config,
        initial_response=validated_response,
        trace_id=trace_id,
    )

    channel = trip_config["alert_channel"]
    logger.info(
        "TRIP_CREATED",
        trace_id=trace_id,
        trip_id=trip_id,
        details={
            "leg1_train": trip_config["leg1"]["train_no"],
            "leg2_train": trip_config["leg2"]["train_no"],
            "transfer_station": trip_config["leg1"]["destination"],
            "channel_type": channel["type"],
            "destination": redact_destination(channel["type"], channel["destination"]),
            "band": risk["band"],
        },
    )
    return _json_response(201, validated_response, config)


def _handle_get_trip(
    *,
    trip_id_raw: str,
    trace_id: str,
    config: IntegrationConfig,
    repo: TripRepository,
    logger: StructuredLogger,
) -> dict[str, Any]:
    trip_id = validate_trip_id(trip_id_raw)
    state = repo.get_trip_state(trip_id)
    if state is None:
        logger.info("TRIP_NOT_FOUND", trace_id=trace_id, trip_id=trip_id)
        return _json_response(
            404,
            {"error": "Trip not found.", "trip_id": trip_id, "trace_id": trace_id},
            config,
        )

    latest = validate_trip_response(state["latest_response"])
    logger.info(
        "TRIP_FETCHED",
        trace_id=trace_id,
        trip_id=trip_id,
        details={"band": latest["risk"]["band"]},
    )
    return _json_response(200, latest, config)


def _handle_simulate_trip(
    *,
    event: dict[str, Any],
    trip_id_raw: str,
    trace_id: str,
    config: IntegrationConfig,
    repo: TripRepository,
    eb_client: Any,
    logger: StructuredLogger,
    weather_fetcher: Callable[..., WeatherReading] | None,
) -> dict[str, Any]:
    trip_id = validate_trip_id(trip_id_raw)
    payload = _parse_json_body(event, config.max_body_bytes)

    unknown_keys = set(payload.keys()) - _ALLOWED_SIMULATE_KEYS
    if unknown_keys:
        raise ValidationError(f"Unsupported fields in simulate request: {sorted(unknown_keys)}")

    scenario = payload.get("scenario")
    if not isinstance(scenario, str) or scenario not in VALID_SCENARIOS:
        raise ValidationError(
            f"scenario must be one of: {sorted(VALID_SCENARIOS)}."
        )

    use_live_weather = payload.get("use_live_weather", False)
    if not isinstance(use_live_weather, bool):
        raise ValidationError("use_live_weather must be a boolean.")

    state = repo.get_trip_state(trip_id)
    if state is None:
        return _json_response(
            404,
            {"error": "Trip not found.", "trip_id": trip_id, "trace_id": trace_id},
            config,
        )

    prior_detail: dict[str, Any] | None = None
    if scenario == "replay_duplicate":
        latest = state.get("latest_response") or {}
        latest_health = latest.get("telemetry_health") or {}
        latest_risk = latest.get("risk") or {}
        if latest_health and latest_risk:
            prior_detail = {
                "fog_visibility_m": latest_health.get("fog_visibility_m", 80),
                "leg1_delay_min": latest_risk.get("predicted_leg1_delay_min", 52),
                "train_ping_age_sec": latest_health.get("train_ping_age_sec", 2280),
                "upstream_status": latest_health.get("status", "DEGRADED_STALE"),
            }

    transfer_station = state["trip_config"]["leg1"]["destination"]
    telemetry_event = build_scenario_event(
        trip_id=trip_id,
        trace_id=trace_id,
        scenario=scenario,
        prior_detail=prior_detail,
        use_live_weather=use_live_weather,
        station_code=transfer_station,
        weather_fetcher=weather_fetcher,
    )

    put_resp = eb_client.put_events(
        Entries=[
            {
                "Source": telemetry_event["Source"],
                "DetailType": telemetry_event["DetailType"],
                "Detail": json.dumps(telemetry_event["Detail"], ensure_ascii=False),
                "EventBusName": config.event_bus_name,
            }
        ]
    )
    if int(put_resp.get("FailedEntryCount", 0)) > 0:
        logger.error(
            "EVENTBRIDGE_PUT_FAILED",
            trace_id=trace_id,
            trip_id=trip_id,
            details={"scenario": scenario},
        )
        return _json_response(
            502,
            {"error": "Failed to publish telemetry event.", "trace_id": trace_id},
            config,
        )

    logger.info(
        "SIMULATION_EVENT_PUBLISHED",
        trace_id=trace_id,
        trip_id=trip_id,
        details={
            "scenario": scenario,
            "upstream_status": telemetry_event["Detail"]["upstream_status"],
            "replay_duplicate": telemetry_event["Detail"]["replay_duplicate"],
        },
    )
    return _json_response(
        202,
        {
            "trip_id": trip_id,
            "trace_id": trace_id,
            "scenario": scenario,
            "status": "ACCEPTED",
            "event": telemetry_event,
        },
        config,
    )


def lambda_handler(
    event: dict[str, Any],
    context: Any = None,  # noqa: ARG001 - standard AWS Lambda signature
    *,
    config: IntegrationConfig | None = None,
    repository: TripRepository | None = None,
    eventbridge_client: Any | None = None,
    sns_client: Any | None = None,
    engine_fn: EngineCallable | None = None,
    weather_fetcher: Callable[..., WeatherReading] | None = None,
    logger: StructuredLogger | None = None,
) -> dict[str, Any]:
    """AWS Lambda entrypoint for API Gateway HTTP/REST requests."""
    cfg = config or load_config()
    log = logger or StructuredLogger("kohraconnect.api")
    repo = repository or TripRepository(config=cfg)
    trace_id = f"req_{uuid4().hex[:8]}"

    try:
        method, path = _extract_method_and_path(event or {})
        if method == "OPTIONS":
            return _json_response(204, None, cfg)

        if method == "POST" and path == "/trips":
            return _handle_create_trip(
                event=event,
                trace_id=trace_id,
                config=cfg,
                repo=repo,
                logger=log,
                engine_fn=engine_fn,
                sns_client=sns_client,
            )

        path_params = (event or {}).get("pathParameters") or {}
        if method == "GET":
            match = _TRIP_PATH_RE.match(path)
            if match:
                trip_id_raw = path_params.get("trip_id") or match.group(1)
                return _handle_get_trip(
                    trip_id_raw=trip_id_raw,
                    trace_id=trace_id,
                    config=cfg,
                    repo=repo,
                    logger=log,
                )

        if method == "POST":
            sim_match = _SIMULATE_PATH_RE.match(path)
            if sim_match:
                sim_trace_id = f"sim_{uuid4().hex[:8]}"
                trip_id_raw = path_params.get("trip_id") or sim_match.group(1)
                eb = _get_eventbridge_client(cfg, eventbridge_client)
                return _handle_simulate_trip(
                    event=event,
                    trip_id_raw=trip_id_raw,
                    trace_id=sim_trace_id,
                    config=cfg,
                    repo=repo,
                    eb_client=eb,
                    logger=log,
                    weather_fetcher=weather_fetcher,
                )

        return _json_response(
            404,
            {"error": "Route not found.", "trace_id": trace_id},
            cfg,
        )

    except ValidationError as exc:
        log.warning(
            "API_VALIDATION_FAILED",
            trace_id=trace_id,
            details={"errors": exc.errors},
        )
        return _json_response(
            400,
            {
                "error": str(exc),
                "details": exc.errors,
                "trace_id": trace_id,
            },
            cfg,
        )
    except Exception as exc:
        log.error(
            "API_UNHANDLED_ERROR",
            trace_id=trace_id,
            details={"error_type": type(exc).__name__},
        )
        return _json_response(
            500,
            {"error": "Internal server error.", "trace_id": trace_id},
            cfg,
        )
