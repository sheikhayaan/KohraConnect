"""Freshness-aware Normal-Normal Bayesian connection survival model (stdlib only)."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any, Mapping

from engine.config import (
    FRESH_MAX_AGE_SEC,
    MIN_SIGMA_FLOOR,
    PROFILE_SPECS,
    SEVERELY_STALE_THRESHOLD_SEC,
    STALE_FOG_THRESHOLD_SEC,
    STALE_PING_THRESHOLD_SEC,
    select_fog_prior,
)


def normal_cdf(z: float) -> float:
    """Standard normal cumulative distribution function using stdlib math.erf."""
    if math.isnan(z):
        return 0.5
    if math.isinf(z):
        return 1.0 if z > 0 else 0.0
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def predictive_survival_cdf(z: float) -> float:
    """2-component Normal scale mixture accounting for heavy-tailed Indian Railways shocks."""
    return 0.84 * normal_cdf(z) + 0.16 * normal_cdf(z / 6.0)


def _safe_nonneg_int(value: Any) -> int | None:
    """Coerce a finite numeric value to a non-negative int; return None for bool/NaN/Inf/negative."""
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    fval = float(value)
    if not math.isfinite(fval) or fval < 0:
        return None
    return int(round(fval))


def assess_health(
    trip_config: Mapping[str, Any],
    telemetry_detail: Mapping[str, Any],
) -> dict[str, Any]:
    """Assess telemetry freshness and upstream availability without silent defaults."""
    raw_status = str(telemetry_detail.get("upstream_status") or "UPSTREAM_UNAVAILABLE")
    fog_visibility_m = _safe_nonneg_int(telemetry_detail.get("fog_visibility_m"))
    fog_reading_age_sec = _safe_nonneg_int(telemetry_detail.get("fog_reading_age_sec"))
    train_ping_age_sec = _safe_nonneg_int(telemetry_detail.get("train_ping_age_sec"))
    leg1_delay_min = _safe_nonneg_int(telemetry_detail.get("leg1_delay_min"))

    train_no = str(trip_config.get("leg1", {}).get("train_no") or "").strip()
    train_label = f"Train {train_no}" if train_no else "Leg 1 train"

    warnings: list[str] = []

    if (
        raw_status == "UPSTREAM_UNAVAILABLE"
        or (fog_visibility_m is None and train_ping_age_sec is None)
        or leg1_delay_min is None
    ):
        status = "UPSTREAM_UNAVAILABLE"
    elif (
        raw_status == "DEGRADED_STALE"
        or fog_visibility_m is None
        or train_ping_age_sec is None
        or int(train_ping_age_sec) > STALE_PING_THRESHOLD_SEC
        or (
            fog_reading_age_sec is not None
            and int(fog_reading_age_sec) > STALE_FOG_THRESHOLD_SEC
        )
    ):
        status = "DEGRADED_STALE"
    else:
        status = "HEALTHY"

    if train_ping_age_sec is None:
        warnings.append(f"{train_label} GPS ping unavailable; uncertainty band widened.")
    elif int(train_ping_age_sec) > STALE_PING_THRESHOLD_SEC:
        ping_mins = max(1, int(round(int(train_ping_age_sec) / 60)))
        warnings.append(
            f"{train_label} last GPS ping is {ping_mins} mins old; uncertainty band widened."
        )

    if fog_visibility_m is None:
        warnings.append("Fog visibility reading unavailable; uncertainty band widened.")

    if fog_reading_age_sec is not None and int(fog_reading_age_sec) > STALE_FOG_THRESHOLD_SEC:
        fog_mins = max(1, int(round(int(fog_reading_age_sec) / 60)))
        warnings.append(
            f"Fog visibility reading is {fog_mins} mins old; uncertainty band widened."
        )

    if leg1_delay_min is None:
        warnings.append(
            f"{train_label} delay feed unavailable; using conservative winter fog prior."
        )

    if status == "UPSTREAM_UNAVAILABLE" and not warnings:
        warnings.append("Upstream telemetry unavailable; uncertainty band widened.")
    elif status == "DEGRADED_STALE" and not warnings:
        warnings.append("Telemetry reading is stale; uncertainty band widened.")

    if status == "HEALTHY":
        warnings = []

    return {
        "status": status,
        "fog_visibility_m": None if fog_visibility_m is None else int(fog_visibility_m),
        "fog_reading_age_sec": (
            None if fog_reading_age_sec is None else int(fog_reading_age_sec)
        ),
        "train_ping_age_sec": (
            None if train_ping_age_sec is None else int(train_ping_age_sec)
        ),
        "warnings": warnings,
    }


def observation_sigma(train_ping_age_sec: int | None, health_status: str) -> float:
    """Compute observation noise sigma_obs monotonically increasing with ping staleness."""
    if health_status == "UPSTREAM_UNAVAILABLE" or train_ping_age_sec is None:
        return 26.0

    age = max(0, int(train_ping_age_sec))
    if age <= FRESH_MAX_AGE_SEC:
        return 7.5
    if age <= STALE_PING_THRESHOLD_SEC:
        return 7.5 + 2.0 * (age - FRESH_MAX_AGE_SEC) / float(
            STALE_PING_THRESHOLD_SEC - FRESH_MAX_AGE_SEC
        )
    if age <= SEVERELY_STALE_THRESHOLD_SEC:
        return 9.5 + 2.0 * (age - STALE_PING_THRESHOLD_SEC) / float(
            SEVERELY_STALE_THRESHOLD_SEC - STALE_PING_THRESHOLD_SEC
        )
    return min(22.0, 11.5 + 1.5 * (age - SEVERELY_STALE_THRESHOLD_SEC) / 480.0)


def compute_risk_and_evidence(
    trip_config: Mapping[str, Any],
    telemetry_detail: Mapping[str, Any],
    health: Mapping[str, Any],
) -> tuple[dict[str, Any], list[str], datetime]:
    """Compute Normal-Normal Bayesian posterior risk metrics and explainable evidence."""
    leg1 = trip_config["leg1"]
    leg2 = trip_config["leg2"]
    leg1_arr = datetime.fromisoformat(str(leg1["scheduled_arrival_ist"]))
    leg2_dep = datetime.fromisoformat(str(leg2["scheduled_departure_ist"]))

    scheduled_layover_min = max(0, int((leg2_dep - leg1_arr).total_seconds() // 60))
    profile_name = str(trip_config["transfer_profile"])
    profile_spec = PROFILE_SPECS[profile_name]
    estimated_transfer_buffer_min = profile_spec.buffer_min
    slack_min = scheduled_layover_min - estimated_transfer_buffer_min

    fog_visibility_m = health["fog_visibility_m"]
    train_ping_age_sec = health["train_ping_age_sec"]
    status = str(health["status"])

    prior = select_fog_prior(fog_visibility_m)
    sigma_prior = max(MIN_SIGMA_FLOOR, prior.sigma_prior_min)
    mu_prior = prior.mu_prior_min

    raw_delay = _safe_nonneg_int(telemetry_detail.get("leg1_delay_min"))
    if raw_delay is None:
        mu_post = mu_prior
        sigma_post = max(MIN_SIGMA_FLOOR, sigma_prior * 1.25)
    else:
        y_obs = max(0.0, float(raw_delay))
        sigma_obs = max(MIN_SIGMA_FLOOR, observation_sigma(train_ping_age_sec, status))
        tau_prior = 1.0 / (sigma_prior * sigma_prior)
        tau_obs = 1.0 / (sigma_obs * sigma_obs)
        sigma_post = max(MIN_SIGMA_FLOOR, math.sqrt(1.0 / (tau_prior + tau_obs)))
        mu_post = (sigma_post * sigma_post) * (tau_prior * mu_prior + tau_obs * y_obs)

    predicted_leg1_delay_min = max(0, int(round(mu_post)))
    net_margin_min = int(round(slack_min - predicted_leg1_delay_min))
    sigma_total = max(
        MIN_SIGMA_FLOOR,
        math.sqrt(sigma_post * sigma_post + profile_spec.sigma_transfer_min ** 2),
    )

    z = (slack_min - mu_post) / sigma_total
    raw_prob = predictive_survival_cdf(z)
    survival_probability = round(min(0.99, max(0.01, raw_prob)), 2)

    p_hi = predictive_survival_cdf((slack_min - mu_post + 0.5 * sigma_post) / sigma_total)
    p_lo = predictive_survival_cdf((slack_min - mu_post - 0.5 * sigma_post) / sigma_total)
    local_unc = 0.12 * max(0.0, p_hi - p_lo) + 0.0012 * sigma_post

    if status == "UPSTREAM_UNAVAILABLE":
        penalty = 0.18 + (0.02 if raw_delay is None else 0.0)
    elif status == "DEGRADED_STALE":
        missing_bonus = 0.015 if (fog_visibility_m is None or train_ping_age_sec is None) else 0.0
        penalty = 0.11 + missing_bonus
    else:
        penalty = 0.02

    confidence_margin = round(min(0.5, max(0.02, local_unc + penalty)), 2)

    alert_threshold = round(float(trip_config["alert_threshold"]), 2)
    hysteresis_reset_threshold = round(min(1.0, alert_threshold + 0.10), 2)

    if survival_probability < alert_threshold:
        band = "RED"
    elif survival_probability < hysteresis_reset_threshold:
        band = "AMBER"
    else:
        band = "GREEN"

    transfer_station = str(leg1["destination"])
    vis_desc = f"{fog_visibility_m}m visibility" if fog_visibility_m is not None else "visibility unavailable"
    margin_pct = int(round(confidence_margin * 100))

    if status == "UPSTREAM_UNAVAILABLE":
        freshness_line = (
            f"Telemetry status UPSTREAM_UNAVAILABLE widens confidence margin to ±{margin_pct}%."
        )
    elif status == "DEGRADED_STALE":
        age_note = (
            f"{max(1, int(round(train_ping_age_sec / 60)))} mins stale"
            if train_ping_age_sec is not None
            else "ping unavailable"
        )
        freshness_line = (
            f"Stale Leg 1 telemetry ({age_note}) widens confidence margin to ±{margin_pct}%."
        )
    else:
        freshness_line = (
            f"Fresh Leg 1 telemetry ({train_ping_age_sec} sec old) yields tight ±{margin_pct}% confidence margin."
        )

    evidence = [
        f"{prior.label} at {transfer_station} ({vis_desc}) sets posterior Leg 1 delay at {predicted_leg1_delay_min} min.",
        freshness_line,
        (
            f"{profile_name} profile requires {estimated_transfer_buffer_min} min buffer; "
            f"projected net margin is {net_margin_min:+d} min (layover {scheduled_layover_min} min)."
        ),
    ]

    risk = {
        "survival_probability": survival_probability,
        "confidence_margin": confidence_margin,
        "band": band,
        "alert_threshold": alert_threshold,
        "hysteresis_reset_threshold": hysteresis_reset_threshold,
        "estimated_transfer_buffer_min": estimated_transfer_buffer_min,
        "predicted_leg1_delay_min": predicted_leg1_delay_min,
        "net_margin_min": net_margin_min,
    }
    return risk, evidence, leg1_arr
