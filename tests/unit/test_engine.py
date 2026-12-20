"""Comprehensive offline unit tests for the pure-Python KohraConnect engine/."""

from __future__ import annotations

import ast
import copy
import json
import math
import sys
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

import engine
from engine.config import CURATED_CORRIDORS, select_fog_prior
from engine.risk_engine import evaluate_trip
from integration.engine_adapter import placeholder_evaluate_trip, resolve_engine_callable
from integration.telemetry import build_scenario_event

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT / "contracts" / "schemas" / "trip_response.schema.json"


def _demo_trip_config(
    *,
    transfer_profile: str = "luggage_elderly",
    alert_threshold: float = 0.6,
    leg1_arrival_ist: str = "2026-12-18T21:30:00+05:30",
    leg2_departure_ist: str = "2026-12-18T22:15:00+05:30",
    leg2_train_no: str = "12560",
    leg2_origin: str = "CNB",
    leg2_destination: str = "BSB",
    channel_type: str = "email",
    destination: str = "secret.traveler@example.com",
) -> dict[str, Any]:
    return {
        "traveler_name": "Aarav",
        "alert_channel": {"type": channel_type, "destination": destination},
        "alert_threshold": alert_threshold,
        "transfer_profile": transfer_profile,
        "leg1": {
            "train_no": "12302",
            "origin": "NDLS",
            "destination": leg2_origin,
            "scheduled_arrival_ist": leg1_arrival_ist,
        },
        "leg2": {
            "train_no": leg2_train_no,
            "origin": leg2_origin,
            "destination": leg2_destination,
            "scheduled_departure_ist": leg2_departure_ist,
        },
    }


def _wrap_as_trip_response(
    engine_out: dict[str, Any],
    *,
    trip_id: str = "trip_eng001",
    trace_id: str = "sim_eng001",
    evaluated_at_ist: str = "2026-12-18T19:45:00+05:30",
) -> dict[str, Any]:
    return {
        "trip_id": trip_id,
        "trace_id": trace_id,
        "mode": "SIMULATION",
        "evaluated_at_ist": evaluated_at_ist,
        "risk": engine_out["risk"],
        "telemetry_health": engine_out["telemetry_health"],
        "evidence": engine_out["evidence"],
        "alert_state": {
            "alert_sent": False,
            "last_alerted_band": "NONE",
            "alert_epoch": 0,
            "sns_message_id": None,
            "duplicate_suppressed_count": 0,
        },
        "backup_routes": engine_out["backup_routes"],
        "audit_timeline": [
            {
                "timestamp_ist": evaluated_at_ist,
                "event": "EVALUATED",
                "band": engine_out["risk"]["band"],
                "prob": engine_out["risk"]["survival_probability"],
                "detail": "Engine evaluation unit test.",
            }
        ],
    }


# ---------------------------------------------------------------------------
# 1. Auto-Discovery & Schema Fidelity
# ---------------------------------------------------------------------------


def test_engine_adapter_resolves_real_engine() -> None:
    fn, is_placeholder = resolve_engine_callable()
    assert is_placeholder is False
    assert fn is engine.evaluate_trip
    assert fn is not placeholder_evaluate_trip


@pytest.mark.parametrize(
    "scenario",
    ["clear_morning", "patchy_telemetry", "dense_fog_crisis", "replay_duplicate"],
)
def test_schema_fidelity_for_all_scenarios(scenario: str) -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema)

    ev = build_scenario_event(
        trip_id="trip_schema01", trace_id=f"sim_{scenario}", scenario=scenario
    )
    out = evaluate_trip(_demo_trip_config(), ev["Detail"], "2026-12-18T19:45:00+05:30")
    wrapped = _wrap_as_trip_response(out)
    validator.validate(wrapped)


def test_schema_fidelity_with_upstream_unavailable_and_none_fields() -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema)

    detail: dict[str, Any] = {
        "trip_id": "trip_none01",
        "trace_id": "sim_none01",
        "fog_visibility_m": None,
        "leg1_delay_min": None,
        "train_ping_age_sec": None,
        "upstream_status": "UPSTREAM_UNAVAILABLE",
        "replay_duplicate": False,
    }
    out = evaluate_trip(_demo_trip_config(), detail, "2026-12-18T19:45:00+05:30")
    validator.validate(_wrap_as_trip_response(out))


# ---------------------------------------------------------------------------
# 2. 4 Scenario Calibrations
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("scenario", "expected_band", "expected_status"),
    [
        ("clear_morning", "GREEN", "HEALTHY"),
        ("patchy_telemetry", "AMBER", "DEGRADED_STALE"),
        ("dense_fog_crisis", "RED", "DEGRADED_STALE"),
        ("replay_duplicate", "RED", "DEGRADED_STALE"),
    ],
)
def test_four_scenario_calibrations(
    scenario: str, expected_band: str, expected_status: str
) -> None:
    ev = build_scenario_event(
        trip_id="trip_cal01", trace_id=f"sim_{scenario}", scenario=scenario
    )
    out = evaluate_trip(_demo_trip_config(), ev["Detail"], "2026-12-18T19:45:00+05:30")
    risk = out["risk"]
    health = out["telemetry_health"]

    assert risk["band"] == expected_band
    assert health["status"] == expected_status

    if scenario == "clear_morning":
        assert risk["survival_probability"] >= 0.80
        assert risk["confidence_margin"] <= 0.06
        assert out["backup_routes"] == []
    elif scenario == "patchy_telemetry":
        assert 0.60 <= risk["survival_probability"] < 0.70
        assert risk["confidence_margin"] >= 0.10
    else:
        assert risk["survival_probability"] < 0.60
        assert risk["net_margin_min"] < 0
        assert risk["confidence_margin"] >= 0.10


# ---------------------------------------------------------------------------
# 3. Monotonicity Invariants
# ---------------------------------------------------------------------------


def test_monotonicity_delay_profiles_visibility_and_degradation() -> None:
    cfg = _demo_trip_config()
    ts = "2026-12-18T19:45:00+05:30"

    # Higher leg1_delay_min never increases survival_probability
    probs_by_delay = []
    for delay in (0, 10, 20, 30, 45, 60):
        out = evaluate_trip(
            cfg,
            {
                "trip_id": "trip_mono",
                "trace_id": "sim_mono",
                "fog_visibility_m": 250,
                "leg1_delay_min": delay,
                "train_ping_age_sec": 120,
                "upstream_status": "HEALTHY",
                "replay_duplicate": False,
            },
            ts,
        )
        probs_by_delay.append(out["risk"]["survival_probability"])
    assert probs_by_delay == sorted(probs_by_delay, reverse=True)

    # Lower fog_visibility_m maintains/increases prior delay spread
    spreads = [select_fog_prior(v).sigma_prior_min for v in (900, 500, 250, 80)]
    assert spreads == sorted(spreads)

    # Profile ordering: solo_light >= luggage_elderly >= terminal_change
    detail = {
        "trip_id": "trip_prof",
        "trace_id": "sim_prof",
        "fog_visibility_m": 300,
        "leg1_delay_min": 20,
        "train_ping_age_sec": 120,
        "upstream_status": "HEALTHY",
        "replay_duplicate": False,
    }
    p_solo = evaluate_trip(_demo_trip_config(transfer_profile="solo_light"), detail, ts)["risk"][
        "survival_probability"
    ]
    p_lugg = evaluate_trip(_demo_trip_config(transfer_profile="luggage_elderly"), detail, ts)[
        "risk"
    ]["survival_probability"]
    p_term = evaluate_trip(_demo_trip_config(transfer_profile="terminal_change"), detail, ts)[
        "risk"
    ]["survival_probability"]
    assert p_solo >= p_lugg >= p_term

    # Confidence margin monotonicity across HEALTHY < DEGRADED_STALE <= UPSTREAM_UNAVAILABLE
    # Tested across boundary AND deep tail conditions
    for vis, delay in ((900, 5), (250, 24), (50, 120)):
        m_healthy = evaluate_trip(
            cfg,
            {
                "trip_id": "trip_cm",
                "trace_id": "sim_cm1",
                "fog_visibility_m": vis,
                "leg1_delay_min": delay,
                "train_ping_age_sec": 90,
                "upstream_status": "HEALTHY",
                "replay_duplicate": False,
            },
            ts,
        )["risk"]["confidence_margin"]
        m_stale = evaluate_trip(
            cfg,
            {
                "trip_id": "trip_cm",
                "trace_id": "sim_cm2",
                "fog_visibility_m": vis,
                "leg1_delay_min": delay,
                "train_ping_age_sec": 2280,
                "upstream_status": "DEGRADED_STALE",
                "replay_duplicate": False,
            },
            ts,
        )["risk"]["confidence_margin"]
        m_unavail = evaluate_trip(
            cfg,
            {
                "trip_id": "trip_cm",
                "trace_id": "sim_cm3",
                "fog_visibility_m": vis,
                "leg1_delay_min": delay,
                "train_ping_age_sec": 2280,
                "upstream_status": "UPSTREAM_UNAVAILABLE",
                "replay_duplicate": False,
            },
            ts,
        )["risk"]["confidence_margin"]
        assert m_stale > m_healthy
        assert m_unavail >= m_stale > m_healthy


# ---------------------------------------------------------------------------
# 4. No Silent Zero-Delay Fallback
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_detail",
    [
        {
            "trip_id": "trip_fb1",
            "trace_id": "sim_fb1",
            "fog_visibility_m": None,
            "leg1_delay_min": 0,
            "train_ping_age_sec": 90,
            "upstream_status": "HEALTHY",
            "replay_duplicate": False,
        },
        {
            "trip_id": "trip_fb2",
            "trace_id": "sim_fb2",
            "fog_visibility_m": 900,
            "leg1_delay_min": 0,
            "train_ping_age_sec": None,
            "upstream_status": "HEALTHY",
            "replay_duplicate": False,
        },
        {
            "trip_id": "trip_fb3",
            "trace_id": "sim_fb3",
            "fog_visibility_m": 900,
            "leg1_delay_min": None,
            "train_ping_age_sec": 90,
            "upstream_status": "HEALTHY",
            "replay_duplicate": False,
        },
        {
            "trip_id": "trip_fb4",
            "trace_id": "sim_fb4",
            "fog_visibility_m": None,
            "leg1_delay_min": 0,
            "train_ping_age_sec": None,
            "upstream_status": "UPSTREAM_UNAVAILABLE",
            "replay_duplicate": False,
        },
    ],
)
def test_no_silent_zero_delay_or_healthy_fallback(bad_detail: dict[str, Any]) -> None:
    out = evaluate_trip(_demo_trip_config(), bad_detail, "2026-12-18T19:45:00+05:30")
    assert out["telemetry_health"]["status"] != "HEALTHY"
    assert len(out["telemetry_health"]["warnings"]) >= 1
    assert out["risk"]["predicted_leg1_delay_min"] > 0
    assert out["risk"]["confidence_margin"] >= 0.10


# ---------------------------------------------------------------------------
# 5. Backup Route Math, Midnight Rollover & Determinism
# ---------------------------------------------------------------------------


def test_backup_route_margins_matching_mocks_and_midnight_rollover() -> None:
    cfg = _demo_trip_config()

    # red_alert.json calibration: delay 52m -> 14116 (60m), 12582 (105m)
    red_ev = build_scenario_event(
        trip_id="trip_bk1", trace_id="sim_bk1", scenario="dense_fog_crisis"
    )
    red_out = evaluate_trip(cfg, red_ev["Detail"], "2026-12-18T19:45:00+05:30")
    routes = red_out["backup_routes"]
    assert len(routes) == 3
    assert routes[0]["rank"] == 1
    assert routes[0]["service_id"] == "14116"
    assert routes[0]["verified_margin_min"] == 60
    assert routes[1]["rank"] == 2
    assert routes[1]["service_id"] == "12582"
    assert routes[1]["verified_margin_min"] == 105
    assert "(TRAIN)" not in routes[0]["recovery_note"]
    assert "(TRAIN)" not in routes[1]["recovery_note"]

    # amber_stale.json calibration: delay 24m -> 14116 (88m)
    amber_ev = build_scenario_event(
        trip_id="trip_bk2", trace_id="sim_bk2", scenario="patchy_telemetry"
    )
    amber_out = evaluate_trip(cfg, amber_ev["Detail"], "2026-12-18T19:30:00+05:30")
    assert len(amber_out["backup_routes"]) == 2
    assert amber_out["backup_routes"][0]["service_id"] == "14116"
    assert amber_out["backup_routes"][0]["verified_margin_min"] == 88

    # Midnight year-end rollover: 2026-12-31 -> 2027-01-01
    ny_cfg = _demo_trip_config(
        leg1_arrival_ist="2026-12-31T21:30:00+05:30",
        leg2_departure_ist="2026-12-31T22:15:00+05:30",
    )
    ny_out = evaluate_trip(ny_cfg, red_ev["Detail"], "2026-12-31T19:45:00+05:30")
    assert ny_out["backup_routes"][0]["departure_ist"] == "2026-12-31T23:40:00+05:30"
    assert ny_out["backup_routes"][1]["service_id"] == "12582"
    assert ny_out["backup_routes"][1]["departure_ist"] == "2027-01-01T00:25:00+05:30"

    # Never recommend missed leg2.train_no as its own backup
    self_cfg = _demo_trip_config(leg2_train_no="14116")
    self_out = evaluate_trip(self_cfg, red_ev["Detail"], "2026-12-18T19:45:00+05:30")
    assert all(r["service_id"] != "14116" for r in self_out["backup_routes"])

    # Unknown corridor cleanly returns [] without fabricating schedules
    unk_cfg = _demo_trip_config(leg2_origin="XYZ", leg2_destination="ABC")
    unk_out = evaluate_trip(unk_cfg, red_ev["Detail"], "2026-12-18T19:45:00+05:30")
    assert unk_out["backup_routes"] == []


def test_determinism_and_no_input_mutation() -> None:
    cfg = _demo_trip_config()
    detail = build_scenario_event(
        trip_id="trip_det", trace_id="sim_det", scenario="dense_fog_crisis"
    )["Detail"]
    cfg_snap = copy.deepcopy(cfg)
    detail_snap = copy.deepcopy(detail)

    out_1 = evaluate_trip(cfg, detail, "2026-12-18T19:45:00+05:30")
    out_2 = evaluate_trip(cfg, detail, "2026-12-18T19:45:00+05:30")

    assert out_1 == out_2
    assert cfg == cfg_snap
    assert detail == detail_snap


# ---------------------------------------------------------------------------
# 6. Boundaries, PII Leakage & Stdlib-Only Check
# ---------------------------------------------------------------------------


def test_boundaries_band_consistency_and_zero_pii() -> None:
    secret_email = "private.passenger@example.com"
    secret_webhook = "https://hooks.example.org/services/T1/B2?token=topsecret888"

    for ch_type, dest in (("email", secret_email), ("webhook", secret_webhook)):
        cfg = _demo_trip_config(
            alert_threshold=0.9,
            channel_type=ch_type,
            destination=dest,
        )
        extreme_detail = {
            "trip_id": "trip_ext",
            "trace_id": "sim_ext",
            "fog_visibility_m": 0,
            "leg1_delay_min": 720,
            "train_ping_age_sec": 3600,
            "upstream_status": "DEGRADED_STALE",
            "replay_duplicate": False,
        }
        out = evaluate_trip(cfg, extreme_detail, "2026-12-18T19:45:00+05:30")
        risk = out["risk"]

        assert risk["hysteresis_reset_threshold"] == 1.0
        assert math.isfinite(risk["survival_probability"])
        assert 0.0 <= risk["survival_probability"] <= 1.0
        assert math.isfinite(risk["confidence_margin"])
        assert 0.0 <= risk["confidence_margin"] <= 0.5
        assert risk["band"] == "RED"

        serialized = json.dumps(out)
        assert secret_email not in serialized
        assert secret_webhook not in serialized
        assert "topsecret888" not in serialized


def test_engine_uses_stdlib_only() -> None:
    engine_dir = ROOT / "engine"
    allowed_non_stdlib = {"engine"}

    for py_file in engine_dir.glob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".", 1)[0]
                    assert top in sys.stdlib_module_names or top in allowed_non_stdlib, (
                        f"Third-party import '{top}' found in {py_file.name}"
                    )
            elif isinstance(node, ast.ImportFrom) and node.module:
                top = node.module.split(".", 1)[0]
                assert top in sys.stdlib_module_names or top in allowed_non_stdlib, (
                    f"Third-party import '{top}' found in {py_file.name}"
                )


def test_all_eleven_curated_corridors_and_hub_backups() -> None:
    expected_corridors = {
        ("CNB", "BSB"),
        ("NDLS", "CNB"),
        ("NDLS", "LKO"),
        ("CNB", "PRYJ"),
        ("BSB", "NDLS"),
        ("BSB", "PNBE"),
        ("LKO", "BSB"),
        ("LKO", "NDLS"),
        ("PRYJ", "BSB"),
        ("PRYJ", "NDLS"),
        ("CNB", "NDLS"),
    }
    assert set(CURATED_CORRIDORS.keys()) == expected_corridors
    assert len(CURATED_CORRIDORS) == 11

    red_detail = build_scenario_event(
        trip_id="trip_hubs", trace_id="sim_hubs", scenario="dense_fog_crisis"
    )["Detail"]

    hub_cases = [
        ("CNB", "BSB", "12560", "2026-12-18T21:30:00+05:30", "2026-12-18T22:15:00+05:30"),
        ("BSB", "PNBE", "13238", "2026-12-18T21:30:00+05:30", "2026-12-18T22:15:00+05:30"),
        ("LKO", "BSB", "14204", "2026-12-18T17:00:00+05:30", "2026-12-18T17:45:00+05:30"),
        ("PRYJ", "BSB", "15003", "2026-12-18T21:30:00+05:30", "2026-12-18T22:15:00+05:30"),
    ]
    for hub, dest, leg2_train, leg1_arr, leg2_dep in hub_cases:
        cfg = _demo_trip_config(
            leg2_origin=hub,
            leg2_destination=dest,
            leg2_train_no=leg2_train,
            leg1_arrival_ist=leg1_arr,
            leg2_departure_ist=leg2_dep,
        )
        out = evaluate_trip(cfg, red_detail, "2026-12-18T19:45:00+05:30")
        assert out["risk"]["band"] == "RED"
        assert len(out["backup_routes"]) >= 1
        assert all(r["verified_margin_min"] >= 0 for r in out["backup_routes"])


def test_probability_non_saturation_and_tight_layover_sensitivity() -> None:
    baseline_detail = {
        "trip_id": "trip_sat",
        "trace_id": "req_sat",
        "fog_visibility_m": 900,
        "leg1_delay_min": 0,
        "train_ping_age_sec": 30,
        "upstream_status": "HEALTHY",
        "replay_duplicate": False,
    }
    # Standard 45m layover sits realistically around 93–96%, never slamming into 99% ceiling
    base_out = evaluate_trip(_demo_trip_config(), baseline_detail, "2026-12-18T19:45:00+05:30")
    assert 0.85 <= base_out["risk"]["survival_probability"] <= 0.96
    assert base_out["risk"]["band"] == "GREEN"

    # Tight 15m layover drops sharply into RED
    tight_cfg = _demo_trip_config(leg2_departure_ist="2026-12-18T21:45:00+05:30")
    tight_out = evaluate_trip(tight_cfg, baseline_detail, "2026-12-18T19:45:00+05:30")
    assert tight_out["risk"]["survival_probability"] < 0.60
    assert tight_out["risk"]["band"] == "RED"

    # terminal_change (32m buffer) on 35m layover drops out of GREEN
    term_cfg = _demo_trip_config(
        transfer_profile="terminal_change",
        leg2_departure_ist="2026-12-18T22:05:00+05:30",
    )
    term_out = evaluate_trip(term_cfg, baseline_detail, "2026-12-18T19:45:00+05:30")
    assert term_out["risk"]["survival_probability"] < 0.70
    assert term_out["risk"]["band"] in {"AMBER", "RED"}

    # Extreme 720m delay never returns literal 0.0
    extreme_detail = {
        **baseline_detail,
        "fog_visibility_m": 0,
        "leg1_delay_min": 720,
        "train_ping_age_sec": 3600,
        "upstream_status": "DEGRADED_STALE",
    }
    ext_out = evaluate_trip(_demo_trip_config(), extreme_detail, "2026-12-18T19:45:00+05:30")
    assert ext_out["risk"]["survival_probability"] == 0.01


def test_hostile_telemetry_values_and_monotonicity() -> None:
    cfg = _demo_trip_config()
    now_ist = "2026-12-18T19:45:00+05:30"

    # Hostile extreme / NaN / Inf / negative / bool telemetry never crashes or violates schema bounds
    for fog in (0, 50, 80, 250, 900, 10000, -50, float("nan"), float("inf")):
        for delay in (0, 300, float("nan"), True):
            for ping_age in (0, 900, 3600, 86400):
                detail = {
                    "trip_id": "trip_hostile",
                    "trace_id": "sim_hostile",
                    "fog_visibility_m": fog,
                    "leg1_delay_min": delay,
                    "train_ping_age_sec": ping_age,
                    "upstream_status": "HEALTHY",
                    "replay_duplicate": False,
                }
                out = evaluate_trip(cfg, detail, now_ist)
                prob = out["risk"]["survival_probability"]
                margin = out["risk"]["confidence_margin"]
                assert math.isfinite(prob) and 0.01 <= prob <= 0.99
                assert math.isfinite(margin) and 0.02 <= margin <= 0.5
                vis = out["telemetry_health"]["fog_visibility_m"]
                assert vis is None or vis >= 0

    # Strict monotonicity: worse visibility and worse delay never increase survival probability
    vis_probs = [
        evaluate_trip(
            cfg,
            {
                "trip_id": "trip_m",
                "trace_id": "sim_m",
                "fog_visibility_m": v,
                "leg1_delay_min": 20,
                "train_ping_age_sec": 60,
                "upstream_status": "HEALTHY",
                "replay_duplicate": False,
            },
            now_ist,
        )["risk"]["survival_probability"]
        for v in (10000, 900, 250, 80, 50, 0)
    ]
    assert all(vis_probs[i] >= vis_probs[i + 1] for i in range(len(vis_probs) - 1))

    delay_probs = [
        evaluate_trip(
            cfg,
            {
                "trip_id": "trip_d",
                "trace_id": "sim_d",
                "fog_visibility_m": 250,
                "leg1_delay_min": d,
                "train_ping_age_sec": 60,
                "upstream_status": "HEALTHY",
                "replay_duplicate": False,
            },
            now_ist,
        )["risk"]["survival_probability"]
        for d in (0, 15, 30, 60, 120, 300)
    ]
    assert all(delay_probs[i] >= delay_probs[i + 1] for i in range(len(delay_probs) - 1))
