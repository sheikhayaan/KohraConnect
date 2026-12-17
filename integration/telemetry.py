"""Freshness-aware telemetry builder and Open-Meteo visibility fetcher."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable

from integration.validation import validate_telemetry_event

STALE_FOG_THRESHOLD_SEC = 900
STALE_TRAIN_PING_THRESHOLD_SEC = 900
OPEN_METEO_TIMEOUT_SEC = 3.0

VALID_SCENARIOS = frozenset(
    {"clear_morning", "patchy_telemetry", "dense_fog_crisis", "replay_duplicate"}
)

STATION_COORDS: dict[str, tuple[float, float]] = {
    "NDLS": (28.6419, 77.2195),
    "CNB": (26.4539, 80.3510),
    "BSB": (25.3270, 82.9870),
    "LKO": (26.8318, 80.9191),
    "PRYJ": (25.4460, 81.8325),
    "AGC": (27.1578, 77.9896),
    "DDU": (25.2804, 83.1204),
    "PNBE": (25.6030, 85.1376),
}


@dataclass(frozen=True)
class WeatherReading:
    """Result from fetching or evaluating fog visibility telemetry."""

    visibility_m: int | None
    reading_age_sec: int | None
    status: str
    warning: str | None


def fetch_open_meteo_visibility(
    lat: float,
    lon: float,
    *,
    timeout_sec: float = OPEN_METEO_TIMEOUT_SEC,
    opener: Callable[..., Any] | None = None,
    now_utc: datetime | None = None,
) -> WeatherReading:
    """Fetch current visibility in meters from Open-Meteo with explicit failure semantics.

    Never defaults missing/failed readings to healthy or zero delay.
    """
    url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat:.4f}&longitude={lon:.4f}&current=visibility&timezone=GMT"
    )
    open_fn = opener or urllib.request.urlopen

    try:
        with open_fn(url, timeout=timeout_sec) as resp:
            status_code = getattr(resp, "status", 200)
            if status_code is not None and int(status_code) >= 400:
                return WeatherReading(
                    visibility_m=None,
                    reading_age_sec=None,
                    status="UPSTREAM_UNAVAILABLE",
                    warning=(
                        f"Open-Meteo returned HTTP {status_code}; "
                        "visibility unknown and uncertainty widened."
                    ),
                )
            raw = resp.read()
        data = json.loads(raw.decode("utf-8"))
    except (
        urllib.error.HTTPError,
        urllib.error.URLError,
        TimeoutError,
        OSError,
        UnicodeDecodeError,
        json.JSONDecodeError,
    ) as exc:
        return WeatherReading(
            visibility_m=None,
            reading_age_sec=None,
            status="UPSTREAM_UNAVAILABLE",
            warning=(
                f"Open-Meteo fetch failed ({type(exc).__name__}); "
                "visibility unavailable and uncertainty widened."
            ),
        )

    current = data.get("current") if isinstance(data, dict) else None
    raw_vis = current.get("visibility") if isinstance(current, dict) else None
    if raw_vis is None or isinstance(raw_vis, bool) or not isinstance(raw_vis, (int, float)):
        return WeatherReading(
            visibility_m=None,
            reading_age_sec=None,
            status="UPSTREAM_UNAVAILABLE",
            warning="Open-Meteo response missing visibility field; uncertainty widened.",
        )

    visibility_m = max(0, int(round(float(raw_vis))))
    reading_age_sec: int | None = None
    raw_time = current.get("time") if isinstance(current, dict) else None
    if isinstance(raw_time, str) and raw_time.strip():
        try:
            parsed_time = datetime.fromisoformat(raw_time.replace("Z", "+00:00"))
            if parsed_time.tzinfo is None:
                parsed_time = parsed_time.replace(tzinfo=timezone.utc)
            ref_now = now_utc or datetime.now(timezone.utc)
            reading_age_sec = max(0, int((ref_now - parsed_time).total_seconds()))
        except ValueError:
            reading_age_sec = None

    if reading_age_sec is None:
        return WeatherReading(
            visibility_m=visibility_m,
            reading_age_sec=None,
            status="DEGRADED_STALE",
            warning="Open-Meteo reading timestamp unavailable; treating reading as stale.",
        )

    if reading_age_sec > STALE_FOG_THRESHOLD_SEC:
        return WeatherReading(
            visibility_m=visibility_m,
            reading_age_sec=reading_age_sec,
            status="DEGRADED_STALE",
            warning=(
                f"Fog visibility reading is {reading_age_sec // 60} mins stale; "
                "uncertainty band widened."
            ),
        )

    return WeatherReading(
        visibility_m=visibility_m,
        reading_age_sec=reading_age_sec,
        status="HEALTHY",
        warning=None,
    )


def assess_telemetry_health(
    *,
    fog_visibility_m: int | None,
    fog_reading_age_sec: int | None,
    train_ping_age_sec: int | None,
    upstream_status: str,
    train_no: str | None = None,
    extra_warnings: list[str] | None = None,
) -> dict[str, Any]:
    """Derive schema-compliant telemetry_health with explicit degradation warnings."""
    warnings: list[str] = list(extra_warnings or [])
    status = upstream_status
    train_label = f"Train {train_no}" if train_no else "Leg 1 train"

    if fog_visibility_m is None:
        status = "UPSTREAM_UNAVAILABLE"
        msg = "Fog visibility reading unavailable; uncertainty band widened."
        if msg not in warnings:
            warnings.append(msg)

    if train_ping_age_sec is None:
        status = "UPSTREAM_UNAVAILABLE"
        msg = f"{train_label} GPS ping unavailable; uncertainty band widened."
        if msg not in warnings:
            warnings.append(msg)
    elif train_ping_age_sec > STALE_TRAIN_PING_THRESHOLD_SEC:
        if status == "HEALTHY":
            status = "DEGRADED_STALE"
        msg = (
            f"{train_label} last GPS ping is {train_ping_age_sec // 60} mins old; "
            "uncertainty band widened."
        )
        if msg not in warnings:
            warnings.append(msg)

    if fog_reading_age_sec is not None and fog_reading_age_sec > STALE_FOG_THRESHOLD_SEC:
        if status == "HEALTHY":
            status = "DEGRADED_STALE"
        msg = (
            f"Fog visibility reading is {fog_reading_age_sec // 60} mins old; "
            "uncertainty band widened."
        )
        if msg not in warnings:
            warnings.append(msg)

    if status == "UPSTREAM_UNAVAILABLE" and not warnings:
        warnings.append("Upstream telemetry unavailable; uncertainty band widened.")
    elif status == "DEGRADED_STALE" and not warnings:
        warnings.append("Telemetry reading is stale; uncertainty band widened.")

    return {
        "status": status,
        "fog_visibility_m": fog_visibility_m,
        "fog_reading_age_sec": fog_reading_age_sec,
        "train_ping_age_sec": train_ping_age_sec,
        "warnings": warnings,
    }


def build_scenario_event(
    *,
    trip_id: str,
    trace_id: str,
    scenario: str,
    prior_detail: dict[str, Any] | None = None,
    use_live_weather: bool = False,
    station_code: str = "CNB",
    weather_fetcher: Callable[..., WeatherReading] | None = None,
) -> dict[str, Any]:
    """Build a schema-validated TelemetryUpdated EventBridge event for a simulator scenario."""
    if scenario not in VALID_SCENARIOS:
        raise ValueError(
            f"Unsupported scenario '{scenario}'. Must be one of: {sorted(VALID_SCENARIOS)}."
        )

    if scenario == "clear_morning":
        detail: dict[str, Any] = {
            "trip_id": trip_id,
            "trace_id": trace_id,
            "fog_visibility_m": 900,
            "leg1_delay_min": 5,
            "train_ping_age_sec": 95,
            "upstream_status": "HEALTHY",
            "replay_duplicate": False,
        }
    elif scenario == "patchy_telemetry":
        detail = {
            "trip_id": trip_id,
            "trace_id": trace_id,
            "fog_visibility_m": 250,
            "leg1_delay_min": 24,
            "train_ping_age_sec": 2280,
            "upstream_status": "DEGRADED_STALE",
            "replay_duplicate": False,
        }
    elif scenario == "dense_fog_crisis":
        detail = {
            "trip_id": trip_id,
            "trace_id": trace_id,
            "fog_visibility_m": 80,
            "leg1_delay_min": 52,
            "train_ping_age_sec": 2280,
            "upstream_status": "DEGRADED_STALE",
            "replay_duplicate": False,
        }
    else:  # replay_duplicate
        if prior_detail:
            prior_ping = prior_detail.get("train_ping_age_sec")
            next_ping = (prior_ping + 60) if isinstance(prior_ping, int) else 2340
            detail = {
                "trip_id": trip_id,
                "trace_id": trace_id,
                "fog_visibility_m": prior_detail.get("fog_visibility_m", 80),
                "leg1_delay_min": int(prior_detail.get("leg1_delay_min", 52)),
                "train_ping_age_sec": next_ping,
                "upstream_status": prior_detail.get("upstream_status", "DEGRADED_STALE"),
                "replay_duplicate": True,
            }
        else:
            detail = {
                "trip_id": trip_id,
                "trace_id": trace_id,
                "fog_visibility_m": 80,
                "leg1_delay_min": 52,
                "train_ping_age_sec": 2340,
                "upstream_status": "DEGRADED_STALE",
                "replay_duplicate": True,
            }

    if use_live_weather:
        lat, lon = STATION_COORDS.get(station_code, STATION_COORDS["CNB"])
        fetcher = weather_fetcher or fetch_open_meteo_visibility
        reading = fetcher(lat, lon)
        if reading.status == "UPSTREAM_UNAVAILABLE":
            detail["fog_visibility_m"] = None
            detail["upstream_status"] = "UPSTREAM_UNAVAILABLE"
            # Non-negotiable invariant: never silently treat missing weather as 0 delay.
            detail["leg1_delay_min"] = max(int(detail["leg1_delay_min"]), 15)
        elif reading.status == "DEGRADED_STALE":
            detail["fog_visibility_m"] = reading.visibility_m
            detail["upstream_status"] = "DEGRADED_STALE"
            detail["leg1_delay_min"] = max(int(detail["leg1_delay_min"]), 12)
        else:
            detail["fog_visibility_m"] = reading.visibility_m

    event = {
        "Source": "kohraconnect.simulator",
        "DetailType": "TelemetryUpdated",
        "Detail": detail,
    }
    return validate_telemetry_event(event)
