"""AWS Lambda handler for API Gateway routes (/trips, /trips/{id}, /simulate)."""

from __future__ import annotations

import base64
import json
import math
import re
from datetime import datetime, time, timedelta
from typing import Any, Callable
from uuid import uuid4

from integration.config import IntegrationConfig, load_config
from integration.engine_adapter import EngineCallable, evaluate_trip
from integration.irctc_client import (
    fetch_live_station_board,
    fetch_live_train_status,
    search_live_trains,
    search_live_trains_status,
    search_stations,
)
from integration.logging_utils import IST, StructuredLogger, now_ist_iso, redact_destination
from integration.notifier import ensure_trip_subscription
from integration.repository import TripRepository
from integration.telemetry import VALID_SCENARIOS, WeatherReading, build_scenario_event
from integration.validation import (
    ValidationError,
    parse_ist_timestamp,
    validate_trip_id,
    validate_trip_request,
    validate_trip_response,
)

_TRIP_PATH_RE = re.compile(r"^/trips/([^/]+)\Z")
_SIMULATE_PATH_RE = re.compile(r"^/trips/([^/]+)/simulate\Z")
_LIVE_STATION_PATH_RE = re.compile(r"^/live/station/(.+)\Z", re.DOTALL)
_LIVE_TRAIN_PATH_RE = re.compile(r"^/live/train/(.+)\Z", re.DOTALL)
_STATION_CODE_RE = re.compile(r"^[A-Za-z]{2,5}\Z")
_STATION_QUERY_RE = re.compile(r"^[A-Za-z0-9 .-]{2,30}\Z")
_TRAIN_NO_RE = re.compile(r"^\d{5}\Z")
_DATE_ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\Z")
_HHMM_RE = re.compile(r"^(\d{1,2}):(\d{2})\Z")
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

    def _reject_constant(token: str) -> Any:
        raise ValidationError(f"Non-finite JSON constant rejected: {token}")

    try:
        parsed = json.loads(body_bytes.decode("utf-8"), parse_constant=_reject_constant)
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
    if status == "skipped_invalid_email":
        return "SNS auto-subscribe skipped: invalid email destination."
    if status in {"skipped_unsafe_webhook", "skipped_unsupported_channel"}:
        return "SNS auto-subscribe skipped: webhook requires public HTTPS URL."
    if status == "disabled":
        return "SNS disabled (local mode)."
    return "SNS auto-subscribe skipped (non-blocking error)."


def _parse_live_backup_dt(value: str, anchor_dt: datetime) -> datetime | None:
    raw = value.strip()
    if not raw:
        return None
    if "T" in raw and raw.endswith("+05:30"):
        try:
            return parse_ist_timestamp(raw, "live_backup_time")
        except ValidationError:
            return None
    hhmm = _HHMM_RE.match(raw)
    if hhmm:
        hr, mn = int(hhmm.group(1)), int(hhmm.group(2))
        if 0 <= hr <= 23 and 0 <= mn <= 59:
            base_date = anchor_dt.astimezone(IST).date()
            for day_offset in (0, 1):
                candidate = datetime.combine(
                    base_date + timedelta(days=day_offset), time(hr, mn), tzinfo=IST
                )
                if candidate >= anchor_dt:
                    return candidate
    return None


def _merge_live_backups(
    *,
    existing_routes: list[dict[str, Any]],
    live_trains: list[dict[str, Any]],
    trip_config: dict[str, Any],
    predicted_delay_min: int,
    buffer_min: int,
) -> list[dict[str, Any]]:
    merged = list(existing_routes)
    if len(merged) >= 3 or not live_trains:
        return merged

    seen_ids = {str(r["service_id"]) for r in merged}
    missed_train = str(trip_config["leg2"]["train_no"])
    leg1_arr = parse_ist_timestamp(
        trip_config["leg1"]["scheduled_arrival_ist"], "leg1.scheduled_arrival_ist"
    )
    est_arr = leg1_arr + timedelta(minutes=predicted_delay_min)

    for train in live_trains:
        if len(merged) >= 3:
            break
        service_id = str(train.get("train_no") or "").strip()
        if not service_id or service_id == missed_train or service_id in seen_ids:
            continue

        dep_dt = _parse_live_backup_dt(str(train.get("departure_time") or ""), est_arr)
        if dep_dt is None:
            continue
        wait_min = int((dep_dt - est_arr).total_seconds() // 60)
        margin_min = wait_min - buffer_min
        if margin_min < 0 or wait_min > 12 * 60:
            continue

        arr_dt = _parse_live_backup_dt(str(train.get("arrival_time") or ""), dep_dt)
        if arr_dt is None or arr_dt <= dep_dt:
            dur = train.get("duration_min")
            if isinstance(dur, int) and dur > 0:
                arr_dt = dep_dt + timedelta(minutes=dur)
            else:
                continue

        train_name = str(train.get("train_name") or "").strip()
        name_part = f" {train_name}" if train_name else ""
        merged.append(
            {
                "rank": len(merged) + 1,
                "mode": "TRAIN",
                "service_id": service_id,
                "departure_ist": dep_dt.isoformat(timespec="seconds"),
                "arrival_ist": arr_dt.isoformat(timespec="seconds"),
                "verified_margin_min": margin_min,
                "recovery_note": (
                    f"Live rail option{name_part} (via irctc.dev) with "
                    f"{margin_min}-min margin under {predicted_delay_min}-min Leg 1 delay."
                ),
            }
        )
        seen_ids.add(service_id)

    for idx, route in enumerate(merged, start=1):
        route["rank"] = idx
    return merged


def _handle_create_trip(
    *,
    event: dict[str, Any],
    trace_id: str,
    config: IntegrationConfig,
    repo: TripRepository,
    logger: StructuredLogger,
    engine_fn: EngineCallable | None,
    sns_client: Any | None = None,
    irctc_fetcher: Callable[..., dict[str, Any]] | None = None,
    irctc_search_fn: Callable[..., list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    payload = _parse_json_body(event, config.max_body_bytes)
    trip_config = validate_trip_request(payload)

    trip_id = f"trip_{uuid4().hex[:8]}"
    evaluated_at_ist = now_ist_iso()

    baseline_detail: dict[str, Any] = {
        "trip_id": trip_id,
        "trace_id": trace_id,
        "fog_visibility_m": 900,
        "leg1_delay_min": 0,
        "train_ping_age_sec": 30,
        "upstream_status": "HEALTHY",
        "replay_duplicate": False,
    }

    live_status = "disabled"
    live_note = ""
    leg1 = trip_config["leg1"]
    leg2 = trip_config["leg2"]
    journey_date_ist = leg1["scheduled_arrival_ist"][:10]
    transfer_station = leg1["destination"]

    if config.enable_live_irctc or irctc_fetcher is not None:
        fetcher = irctc_fetcher or fetch_live_train_status
        live_res = fetcher(
            leg1["train_no"],
            journey_date_ist,
            config=config,
            transfer_station=transfer_station,
        )
        live_status = str(live_res.get("status") or "unavailable")
        if live_status == "ok" and live_res.get("delay_min") is not None:
            raw_live_delay = live_res["delay_min"]
            if (
                isinstance(raw_live_delay, bool)
                or not isinstance(raw_live_delay, (int, float))
                or not math.isfinite(float(raw_live_delay))
                or float(raw_live_delay) < 0
            ):
                live_status = "unavailable"
                baseline_detail["upstream_status"] = "UPSTREAM_UNAVAILABLE"
                baseline_detail["train_ping_age_sec"] = None
                baseline_detail["leg1_delay_min"] = None
                live_note = "irctc.dev unavailable; fallback telemetry used."
            else:
                delay_val = max(0, min(720, int(round(float(raw_live_delay)))))
                baseline_detail["leg1_delay_min"] = delay_val
                baseline_detail["train_ping_age_sec"] = 30
                baseline_detail["upstream_status"] = "HEALTHY"
                parts = [f"Live train delay via irctc.dev ({delay_val}m)"]
                if live_res.get("current_station"):
                    parts.append(f"at {live_res['current_station']}")
                if live_res.get("platform"):
                    pf_text = str(live_res["platform"]).strip()
                    pf_label = pf_text if pf_text.upper().startswith("PF ") else f"PF {pf_text}"
                    parts.append(pf_label)
                live_note = " ".join(parts) + "."
        elif live_status == "unavailable":
            # Non-negotiable invariant: never fabricate 0 delay when live API is unavailable.
            baseline_detail["upstream_status"] = "UPSTREAM_UNAVAILABLE"
            baseline_detail["train_ping_age_sec"] = None
            baseline_detail["leg1_delay_min"] = None
            live_note = "irctc.dev unavailable; fallback telemetry used."

    eval_result = evaluate_trip(
        trip_config, baseline_detail, evaluated_at_ist, engine_fn=engine_fn
    )
    risk = eval_result["risk"]
    backup_routes = list(eval_result["backup_routes"])

    if (
        live_status == "ok"
        and risk["band"] != "GREEN"
        and len(backup_routes) < 3
        and (config.enable_live_irctc or irctc_search_fn is not None)
    ):
        search_fn = irctc_search_fn or search_live_trains
        live_candidates = search_fn(
            transfer_station,
            leg2["destination"],
            journey_date_ist,
            config=config,
        )
        backup_routes = _merge_live_backups(
            existing_routes=backup_routes,
            live_trains=live_candidates,
            trip_config=trip_config,
            predicted_delay_min=risk["predicted_leg1_delay_min"],
            buffer_min=risk["estimated_transfer_buffer_min"],
        )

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

    detail_parts = ["Trip registered; initial baseline evaluation completed."]
    if live_note:
        detail_parts.append(live_note)
    detail_parts.append(sns_note)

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
        "backup_routes": backup_routes,
        "audit_timeline": [
            {
                "timestamp_ist": evaluated_at_ist,
                "event": "EVALUATED",
                "band": risk["band"],
                "prob": risk["survival_probability"],
                "detail": " ".join(detail_parts),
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
            "irctc_status": live_status,
        },
    )
    return _json_response(201, validated_response, config)


def _handle_live_station_board(
    *,
    code_raw: str,
    event: dict[str, Any],
    trace_id: str,
    config: IntegrationConfig,
    logger: StructuredLogger,
    irctc_station_fn: Callable[..., dict[str, Any]] | None,
) -> dict[str, Any]:
    raw_code = str(code_raw) if code_raw is not None else ""
    if not _STATION_CODE_RE.fullmatch(raw_code):
        raise ValidationError("station code must be 2-5 alphabetic characters.")
    code = raw_code.upper()

    query_params = (event or {}).get("queryStringParameters") or {}
    hours_raw = query_params.get("hours") if isinstance(query_params, dict) else None
    hours = 2
    if hours_raw is not None and str(hours_raw).strip():
        try:
            hours = max(1, min(12, int(hours_raw)))
        except ValueError as exc:
            raise ValidationError("hours query parameter must be an integer.") from exc

    fn = irctc_station_fn or fetch_live_station_board
    board = fn(code, config=config, hours=hours)
    logger.info(
        "LIVE_STATION_BOARD_FETCHED",
        trace_id=trace_id,
        details={"station_code": code, "status": board.get("status")},
    )
    return _json_response(200, board, config)


def _handle_live_train_status(
    *,
    train_no_raw: str,
    event: dict[str, Any],
    trace_id: str,
    config: IntegrationConfig,
    logger: StructuredLogger,
    irctc_fetcher: Callable[..., dict[str, Any]] | None,
) -> dict[str, Any]:
    train_no = str(train_no_raw) if train_no_raw is not None else ""
    if not _TRAIN_NO_RE.fullmatch(train_no):
        raise ValidationError("train_no must be exactly 5 digits.")

    query_params = (event or {}).get("queryStringParameters") or {}
    date_iso = (
        str(query_params.get("date")).strip()
        if isinstance(query_params, dict) and query_params.get("date")
        else now_ist_iso()[:10]
    )
    if not _DATE_ISO_RE.fullmatch(date_iso):
        raise ValidationError("date query parameter must use YYYY-MM-DD format.")

    transfer_station: str | None = None
    if isinstance(query_params, dict) and query_params.get("transfer_station"):
        raw_st = str(query_params["transfer_station"]).strip()
        if not _STATION_CODE_RE.fullmatch(raw_st):
            raise ValidationError("transfer_station must be 2-5 alphabetic characters.")
        transfer_station = raw_st.upper()

    fn = irctc_fetcher or fetch_live_train_status
    status = fn(
        train_no,
        date_iso,
        config=config,
        transfer_station=transfer_station,
    )
    logger.info(
        "LIVE_TRAIN_STATUS_FETCHED",
        trace_id=trace_id,
        details={"train_no": train_no, "status": status.get("status")},
    )
    return _json_response(200, status, config)


def _handle_live_stations_search(
    *,
    event: dict[str, Any],
    trace_id: str,
    config: IntegrationConfig,
    logger: StructuredLogger,
    irctc_stations_search_fn: Callable[..., dict[str, Any]] | None,
) -> dict[str, Any]:
    query_params = (event or {}).get("queryStringParameters") or {}
    q_raw = query_params.get("q") if isinstance(query_params, dict) else None
    q_val = str(q_raw) if q_raw is not None else ""
    if not _STATION_QUERY_RE.fullmatch(q_val) or ".." in q_val or len(q_val.strip()) < 2:
        raise ValidationError(
            "q query parameter must be 2-30 safe alphanumeric characters (no '..')."
        )
    clean_q = q_val.strip()
    fn = irctc_stations_search_fn or search_stations
    res = fn(clean_q, config=config)
    logger.info(
        "LIVE_STATIONS_SEARCHED",
        trace_id=trace_id,
        details={"query_len": len(clean_q), "status": res.get("status")},
    )
    return _json_response(200, res, config)


def _handle_live_train_search(
    *,
    event: dict[str, Any],
    trace_id: str,
    config: IntegrationConfig,
    logger: StructuredLogger,
    irctc_search_fn: Callable[..., Any] | None,
) -> dict[str, Any]:
    query_params = (event or {}).get("queryStringParameters") or {}
    if not isinstance(query_params, dict):
        raise ValidationError("from, to, and date query parameters are required.")

    from_raw = str(query_params.get("from")) if query_params.get("from") is not None else ""
    to_raw = str(query_params.get("to")) if query_params.get("to") is not None else ""
    date_raw = str(query_params.get("date")) if query_params.get("date") is not None else ""

    if not _STATION_CODE_RE.fullmatch(from_raw):
        raise ValidationError("from query parameter must be 2-5 alphabetic characters.")
    if not _STATION_CODE_RE.fullmatch(to_raw):
        raise ValidationError("to query parameter must be 2-5 alphabetic characters.")
    if not _DATE_ISO_RE.fullmatch(date_raw):
        raise ValidationError("date query parameter must use YYYY-MM-DD format.")

    from_code = from_raw.upper()
    to_code = to_raw.upper()
    if irctc_search_fn is not None:
        raw = irctc_search_fn(from_code, to_code, date_raw, config=config)
        if isinstance(raw, dict):
            payload = {
                "status": str(raw.get("status") or "ok"),
                "trains": list(raw.get("trains") or []),
                "source": "irctc.dev",
            }
        else:
            payload = {"status": "ok", "trains": list(raw or []), "source": "irctc.dev"}
    else:
        payload = search_live_trains_status(from_code, to_code, date_raw, config=config)

    logger.info(
        "LIVE_TRAINS_SEARCHED",
        trace_id=trace_id,
        details={
            "from": from_code,
            "to": to_code,
            "status": payload.get("status"),
            "count": len(payload.get("trains") or []),
        },
    )
    return _json_response(200, payload, config)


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
    irctc_fetcher: Callable[..., dict[str, Any]] | None = None,
    irctc_search_fn: Callable[..., list[dict[str, Any]]] | None = None,
    irctc_station_fn: Callable[..., dict[str, Any]] | None = None,
    irctc_stations_search_fn: Callable[..., dict[str, Any]] | None = None,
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
                irctc_fetcher=irctc_fetcher,
                irctc_search_fn=irctc_search_fn,
            )

        path_params = (event or {}).get("pathParameters") or {}
        if method == "GET":
            if path == "/live/stations":
                return _handle_live_stations_search(
                    event=event,
                    trace_id=trace_id,
                    config=cfg,
                    logger=log,
                    irctc_stations_search_fn=irctc_stations_search_fn,
                )

            if path == "/live/search":
                return _handle_live_train_search(
                    event=event,
                    trace_id=trace_id,
                    config=cfg,
                    logger=log,
                    irctc_search_fn=irctc_search_fn,
                )

            st_match = _LIVE_STATION_PATH_RE.match(path)
            if st_match:
                code_raw = path_params.get("code") or st_match.group(1)
                return _handle_live_station_board(
                    code_raw=code_raw,
                    event=event,
                    trace_id=trace_id,
                    config=cfg,
                    logger=log,
                    irctc_station_fn=irctc_station_fn,
                )

            tr_match = _LIVE_TRAIN_PATH_RE.match(path)
            if tr_match:
                train_no_raw = path_params.get("train_no") or tr_match.group(1)
                return _handle_live_train_status(
                    train_no_raw=train_no_raw,
                    event=event,
                    trace_id=trace_id,
                    config=cfg,
                    logger=log,
                    irctc_fetcher=irctc_fetcher,
                )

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
