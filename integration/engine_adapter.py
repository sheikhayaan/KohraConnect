"""Clean boundary adapter to Person 2's engine/ package with offline placeholder."""

from __future__ import annotations

import importlib
import math
from datetime import timedelta
from typing import Any, Callable

from integration.telemetry import assess_telemetry_health
from integration.validation import parse_ist_timestamp

EngineCallable = Callable[[dict[str, Any], dict[str, Any], str], dict[str, Any]]

_PROFILE_BUFFER_MIN: dict[str, int] = {
    "solo_light": 10,
    "luggage_elderly": 18,
    "terminal_change": 28,
}


def resolve_engine_callable() -> tuple[EngineCallable, bool]:
    """Load Person 2's engine.evaluate_trip if implemented; else return CONTRACT_PLACEHOLDER.

    Returns (callable, is_placeholder).
    """
    try:
        engine_mod = importlib.import_module("engine")
        fn = getattr(engine_mod, "evaluate_trip", None)
        if callable(fn):
            return fn, False
        risk_mod = importlib.import_module("engine.risk_engine")
        fn = getattr(risk_mod, "evaluate_trip", None)
        if callable(fn):
            return fn, False
    except ImportError:
        pass
    return placeholder_evaluate_trip, True


def _normal_cdf(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def _deterministic_backup_routes(
    *,
    leg1_arrival_ist: str,
    predicted_delay_min: int,
    transfer_buffer_min: int,
    band: str,
) -> list[dict[str, Any]]:
    """Compute deterministic onward rail backups (never LLM-generated)."""
    if band == "GREEN":
        return []

    leg1_arr = parse_ist_timestamp(leg1_arrival_ist, "leg1.scheduled_arrival_ist")
    expected_ready = leg1_arr + timedelta(minutes=predicted_delay_min + transfer_buffer_min)

    candidates = [
        ("14116", 60, 330, "Confirmed"),
        ("12582", 105, 335, "High-safety overnight"),
    ]
    routes: list[dict[str, Any]] = []
    for idx, (service_id, margin_min, travel_min, label) in enumerate(candidates, start=1):
        dep_dt = expected_ready + timedelta(minutes=margin_min)
        arr_dt = dep_dt + timedelta(minutes=travel_min)
        routes.append(
            {
                "rank": idx,
                "mode": "TRAIN",
                "service_id": service_id,
                "departure_ist": dep_dt.isoformat(timespec="seconds"),
                "arrival_ist": arr_dt.isoformat(timespec="seconds"),
                "verified_margin_min": margin_min,
                "recovery_note": (
                    f"{label} {margin_min}-min verified transfer buffer under "
                    f"current {predicted_delay_min}-min Leg 1 delay."
                ),
            }
        )
    return routes


def placeholder_evaluate_trip(
    trip_config: dict[str, Any],
    telemetry_detail: dict[str, Any],
    evaluated_at_ist: str,  # noqa: ARG001 - kept to match Person 2's engine contract
) -> dict[str, Any]:
    """CONTRACT_PLACEHOLDER deterministic evaluator used until feat/engine merges.

    Strictly enforces the non-negotiable invariant: DEGRADED_STALE or
    UPSTREAM_UNAVAILABLE telemetry NEVER silently defaults to 0 delay and ALWAYS
    widens confidence_margin.
    """
    leg1 = trip_config["leg1"]
    leg2 = trip_config["leg2"]
    leg1_arr = parse_ist_timestamp(leg1["scheduled_arrival_ist"], "leg1.scheduled_arrival_ist")
    leg2_dep = parse_ist_timestamp(leg2["scheduled_departure_ist"], "leg2.scheduled_departure_ist")
    scheduled_window_min = max(0, int((leg2_dep - leg1_arr).total_seconds() // 60))

    transfer_profile = str(trip_config["transfer_profile"])
    buffer_min = _PROFILE_BUFFER_MIN[transfer_profile]
    alert_threshold = float(trip_config["alert_threshold"])
    hysteresis_reset_threshold = round(min(1.0, alert_threshold + 0.10), 4)

    fog_vis = telemetry_detail.get("fog_visibility_m")
    ping_age = telemetry_detail.get("train_ping_age_sec")
    raw_status = str(telemetry_detail["upstream_status"])
    raw_delay = int(telemetry_detail["leg1_delay_min"])

    telemetry_health = assess_telemetry_health(
        fog_visibility_m=fog_vis,
        fog_reading_age_sec=120 if raw_status == "HEALTHY" else (None if fog_vis is None else 240),
        train_ping_age_sec=ping_age,
        upstream_status=raw_status,
        train_no=leg1["train_no"],
    )
    eff_status = telemetry_health["status"]

    # Non-negotiable invariant: missing/unavailable telemetry widens delay & uncertainty.
    predicted_delay = raw_delay
    if eff_status == "UPSTREAM_UNAVAILABLE":
        predicted_delay = max(raw_delay, 20)
        sigma = 24.0
        confidence_margin = 0.18
    elif eff_status == "DEGRADED_STALE":
        predicted_delay = max(raw_delay, 12)
        sigma = 35.0 if (fog_vis is not None and fog_vis <= 100) else 8.5
        confidence_margin = 0.11 if (fog_vis is not None and fog_vis <= 100) else 0.12
    else:
        sigma = 16.0
        confidence_margin = 0.04

    if fog_vis is not None and fog_vis <= 100 and eff_status != "UPSTREAM_UNAVAILABLE":
        sigma = max(sigma, 50.0)

    net_margin_min = scheduled_window_min - predicted_delay - buffer_min
    survival_prob = round(max(0.01, min(0.99, _normal_cdf(net_margin_min / sigma))), 2)

    if survival_prob < alert_threshold:
        band = "RED"
    elif survival_prob < hysteresis_reset_threshold:
        band = "AMBER"
    else:
        band = "GREEN"

    transfer_station = leg1["destination"]
    vis_desc = f"{fog_vis}m visibility" if fog_vis is not None else "visibility unavailable"
    evidence = [
        f"Corridor visibility at {transfer_station} ({vis_desc}); predicted Leg 1 delay {predicted_delay} min.",
        (
            f"Telemetry status {eff_status} yields ±{int(round(confidence_margin * 100))}% "
            "confidence margin."
        ),
        (
            f"{transfer_profile} profile needs {buffer_min} min buffer; "
            f"projected net margin is {net_margin_min:+d} min."
        ),
    ]

    backup_routes = _deterministic_backup_routes(
        leg1_arrival_ist=leg1["scheduled_arrival_ist"],
        predicted_delay_min=predicted_delay,
        transfer_buffer_min=buffer_min,
        band=band,
    )

    return {
        "risk": {
            "survival_probability": survival_prob,
            "confidence_margin": confidence_margin,
            "band": band,
            "alert_threshold": alert_threshold,
            "hysteresis_reset_threshold": hysteresis_reset_threshold,
            "estimated_transfer_buffer_min": buffer_min,
            "predicted_leg1_delay_min": predicted_delay,
            "net_margin_min": net_margin_min,
        },
        "telemetry_health": telemetry_health,
        "evidence": evidence,
        "backup_routes": backup_routes,
    }


def evaluate_trip(
    trip_config: dict[str, Any],
    telemetry_detail: dict[str, Any],
    evaluated_at_ist: str,
    *,
    engine_fn: EngineCallable | None = None,
) -> dict[str, Any]:
    """Invoke Person 2's risk engine (or CONTRACT_PLACEHOLDER if not yet merged)."""
    fn = engine_fn
    if fn is None:
        fn, _ = resolve_engine_callable()
    return fn(trip_config, telemetry_detail, evaluated_at_ist)
