"""Top-level KohraConnect pure-Python Bayesian risk evaluation entrypoint."""

from __future__ import annotations

from typing import Any, Mapping

from engine.backup_matcher import match_backup_routes
from engine.risk_model import assess_health, compute_risk_and_evidence


def evaluate_trip(
    trip_config: Mapping[str, Any],
    telemetry_detail: Mapping[str, Any],
    evaluated_at_ist: str,  # noqa: ARG001 - part of frozen integration/engine boundary
) -> dict[str, Any]:
    """Evaluate two-leg connection survival risk, telemetry health, and backup routes.

    Pure, deterministic, stdlib-only, and never mutates input mappings.
    """
    health = assess_health(trip_config, telemetry_detail)
    risk, evidence, leg1_arr = compute_risk_and_evidence(
        trip_config, telemetry_detail, health
    )
    backup_routes = match_backup_routes(
        trip_config=trip_config,
        leg1_scheduled_arrival=leg1_arr,
        predicted_leg1_delay_min=risk["predicted_leg1_delay_min"],
        estimated_transfer_buffer_min=risk["estimated_transfer_buffer_min"],
        band=risk["band"],
        health_status=health["status"],
    )

    return {
        "risk": risk,
        "telemetry_health": health,
        "evidence": evidence,
        "backup_routes": backup_routes,
    }
