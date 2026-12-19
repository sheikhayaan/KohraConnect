"""AWS Lambda handler triggered asynchronously by EventBridge TelemetryUpdated."""

from __future__ import annotations

import json
from typing import Any, Callable

from integration.config import IntegrationConfig, load_config
from integration.engine_adapter import EngineCallable, evaluate_trip
from integration.logging_utils import StructuredLogger, now_ist_iso
from integration.notifier import AlertNotifier
from integration.repository import TripRepository
from integration.validation import (
    ValidationError,
    validate_telemetry_event,
    validate_trip_response,
)


def _normalize_eventbridge_payload(event: Any) -> Any:
    """Normalize AWS EventBridge lowercase envelope into schema PascalCase keys."""
    if not isinstance(event, dict):
        return event
    if "source" in event or "detail-type" in event or "detail" in event:
        raw_detail = event.get("detail")
        if isinstance(raw_detail, str):
            try:
                raw_detail = json.loads(raw_detail)
            except json.JSONDecodeError:
                pass
        return {
            "Source": event.get("source"),
            "DetailType": event.get("detail-type"),
            "Detail": raw_detail,
        }
    return event


def _extract_trace_and_trip_safe(event: Any) -> tuple[str, str | None]:
    if not isinstance(event, dict):
        return "unknown", None
    detail = event.get("Detail") if "Detail" in event else event.get("detail")
    if isinstance(detail, dict):
        trace = detail.get("trace_id")
        trip = detail.get("trip_id")
        return (
            str(trace) if isinstance(trace, str) and trace else "unknown",
            str(trip) if isinstance(trip, str) and trip else None,
        )
    return "unknown", None


def lambda_handler(
    event: dict[str, Any],
    context: Any = None,  # noqa: ARG001 - standard AWS Lambda signature
    *,
    config: IntegrationConfig | None = None,
    repository: TripRepository | None = None,
    sns_client: Any | None = None,
    notifier: AlertNotifier | None = None,
    engine_fn: EngineCallable | None = None,
    irctc_fetcher: Callable[..., dict[str, Any]] | None = None,  # noqa: ARG001
    irctc_search_fn: Callable[..., list[dict[str, Any]]] | None = None,  # noqa: ARG001
    logger: StructuredLogger | None = None,
) -> dict[str, Any]:
    """Evaluate TelemetryUpdated events, enforce DynamoDB alert lock, and notify SNS.

    Invalid events raise so AWS EventBridge routes them to the configured SQS DLQ.
    """
    cfg = config or load_config()
    log = logger or StructuredLogger("kohraconnect.evaluator")
    repo = repository or TripRepository(config=cfg)
    alert_notifier = notifier or AlertNotifier(
        config=cfg, sns_client=sns_client, logger=log
    )

    raw_trace_id, raw_trip_id = _extract_trace_and_trip_safe(event)

    try:
        normalized = _normalize_eventbridge_payload(event)
        validated_event = validate_telemetry_event(normalized)
    except ValidationError as exc:
        log.error(
            "TELEMETRY_EVENT_INVALID_DLQ",
            trace_id=raw_trace_id,
            trip_id=raw_trip_id,
            details={"errors": exc.errors},
        )
        raise

    detail = validated_event["Detail"]
    trip_id = detail["trip_id"]
    trace_id = detail["trace_id"]

    state = repo.get_trip_state(trip_id)
    if state is None:
        log.error(
            "EVALUATOR_TRIP_NOT_FOUND_DLQ",
            trace_id=trace_id,
            trip_id=trip_id,
        )
        raise LookupError(f"Trip {trip_id} does not exist in DynamoDB.")

    trip_config = state["trip_config"]
    evaluated_at_ist = now_ist_iso()

    eval_result = evaluate_trip(
        trip_config, detail, evaluated_at_ist, engine_fn=engine_fn
    )
    risk = eval_result["risk"]
    telemetry_health = eval_result["telemetry_health"]
    backup_routes = eval_result["backup_routes"]
    band = risk["band"]
    prob = float(risk["survival_probability"])

    alert_threshold = float(trip_config["alert_threshold"])
    hysteresis_reset_threshold = round(min(1.0, alert_threshold + 0.10), 4)

    if band == "RED":
        lock = repo.acquire_alert_lock(
            trip_id,
            "RED",
            trace_id=trace_id,
            timestamp_ist=evaluated_at_ist,
            prob=prob,
            detail="ConditionalCheckFailedException caught; duplicate SNS alert suppressed.",
        )
        if lock.acquired:
            sns_message_id = alert_notifier.publish_alert(
                trip_id=trip_id,
                trace_id=trace_id,
                trip_config=trip_config,
                risk=risk,
                telemetry_health=telemetry_health,
                backup_routes=backup_routes,
                evaluated_at_ist=evaluated_at_ist,
            )
            repo.record_sns_message_id(trip_id, sns_message_id)
            repo.append_audit_event(
                trip_id=trip_id,
                timestamp_ist=evaluated_at_ist,
                trace_id=trace_id,
                event="ALERT_DISPATCHED",
                band=band,
                prob=prob,
                detail=(
                    "DynamoDB conditional lock acquired; SNS alert sent "
                    f"with {len(backup_routes)} verified backups."
                ),
            )
            alert_state = {
                "alert_sent": True,
                "last_alerted_band": "RED",
                "alert_epoch": lock.alert_epoch,
                "sns_message_id": sns_message_id,
                "duplicate_suppressed_count": lock.duplicate_suppressed_count,
            }
        else:
            log.info(
                "ALERT_DUPLICATE_SUPPRESSED",
                trace_id=trace_id,
                trip_id=trip_id,
                details={
                    "band": band,
                    "duplicate_suppressed_count": lock.duplicate_suppressed_count,
                },
            )
            alert_state = {
                "alert_sent": bool(lock.sns_message_id),
                "last_alerted_band": lock.last_alerted_band,
                "alert_epoch": lock.alert_epoch,
                "sns_message_id": lock.sns_message_id,
                "duplicate_suppressed_count": lock.duplicate_suppressed_count,
            }
    else:
        prev_band = str(state.get("last_alerted_band", "NONE"))
        prev_epoch = int(state.get("alert_epoch", 0))
        prev_sns_id = state.get("sns_message_id")
        prev_dup_count = int(state.get("duplicate_suppressed_count", 0))

        if prob >= hysteresis_reset_threshold and prev_band != "NONE":
            repo.reset_alert_latch(trip_id)
            current_latch_band = "NONE"
        else:
            current_latch_band = prev_band

        audit_event_type = (
            "DEGRADED_DETECTED"
            if telemetry_health["status"] != "HEALTHY"
            else "EVALUATED"
        )
        audit_detail = (
            "; ".join(telemetry_health["warnings"])
            if telemetry_health["warnings"]
            else f"Healthy telemetry evaluated; band {band}."
        )
        repo.append_audit_event(
            trip_id=trip_id,
            timestamp_ist=evaluated_at_ist,
            trace_id=trace_id,
            event=audit_event_type,
            band=band,
            prob=prob,
            detail=audit_detail,
        )
        alert_state = {
            "alert_sent": False,
            "last_alerted_band": current_latch_band,
            "alert_epoch": prev_epoch,
            "sns_message_id": prev_sns_id,
            "duplicate_suppressed_count": prev_dup_count,
        }

    audit_timeline = repo.get_audit_timeline(trip_id)

    response = {
        "trip_id": trip_id,
        "trace_id": trace_id,
        "mode": "SIMULATION",
        "evaluated_at_ist": evaluated_at_ist,
        "risk": risk,
        "telemetry_health": telemetry_health,
        "evidence": eval_result["evidence"],
        "alert_state": alert_state,
        "backup_routes": backup_routes,
        "audit_timeline": audit_timeline,
    }
    validated_response = validate_trip_response(response)
    repo.save_latest_response(trip_id, validated_response)

    log.info(
        "EVALUATION_COMPLETED",
        trace_id=trace_id,
        trip_id=trip_id,
        details={
            "band": band,
            "survival_probability": prob,
            "telemetry_status": telemetry_health["status"],
            "alert_sent": alert_state["alert_sent"],
            "last_alerted_band": alert_state["last_alerted_band"],
            "duplicate_suppressed_count": alert_state["duplicate_suppressed_count"],
        },
    )
    return validated_response
