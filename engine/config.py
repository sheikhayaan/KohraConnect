"""Immutable constants, Bayesian priors, staleness thresholds, and curated corridors."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta, timezone
from types import MappingProxyType
from typing import Mapping

IST = timezone(timedelta(hours=5, minutes=30))

# Staleness thresholds aligned with integration/telemetry.py (in seconds).
FRESH_MAX_AGE_SEC: int = 300
STALE_PING_THRESHOLD_SEC: int = 900
STALE_FOG_THRESHOLD_SEC: int = 900
SEVERELY_STALE_THRESHOLD_SEC: int = 1800

MIN_SIGMA_FLOOR: float = 1.0
MAX_BACKUP_LOOKAHEAD_MIN: int = 12 * 60


@dataclass(frozen=True)
class TransferProfileSpec:
    """Required buffer and transfer jitter standard deviation per traveler profile."""

    buffer_min: int
    sigma_transfer_min: float


PROFILE_SPECS: Mapping[str, TransferProfileSpec] = MappingProxyType(
    {
        "solo_light": TransferProfileSpec(buffer_min=10, sigma_transfer_min=3.0),
        "luggage_elderly": TransferProfileSpec(buffer_min=18, sigma_transfer_min=5.0),
        "terminal_change": TransferProfileSpec(buffer_min=32, sigma_transfer_min=8.0),
    }
)


@dataclass(frozen=True)
class FogPriorRegime:
    """Historical North India winter fog delay prior (Normal mean and spread in minutes)."""

    label: str
    mu_prior_min: float
    sigma_prior_min: float


FOG_PRIORS: Mapping[str, FogPriorRegime] = MappingProxyType(
    {
        "clear": FogPriorRegime(label="Clear corridor", mu_prior_min=4.0, sigma_prior_min=8.0),
        "light_mist": FogPriorRegime(label="Light mist", mu_prior_min=12.0, sigma_prior_min=9.5),
        "moderate_fog": FogPriorRegime(label="Moderate fog", mu_prior_min=24.0, sigma_prior_min=11.0),
        "dense_fog": FogPriorRegime(label="Dense fog", mu_prior_min=52.0, sigma_prior_min=32.0),
        "unknown": FogPriorRegime(label="Unknown visibility", mu_prior_min=32.0, sigma_prior_min=24.0),
    }
)


def select_fog_prior(fog_visibility_m: int | None) -> FogPriorRegime:
    """Select historical North India winter fog delay prior from visibility in meters."""
    if fog_visibility_m is None:
        return FOG_PRIORS["unknown"]
    if fog_visibility_m >= 800:
        return FOG_PRIORS["clear"]
    if fog_visibility_m >= 400:
        return FOG_PRIORS["light_mist"]
    if fog_visibility_m >= 150:
        return FOG_PRIORS["moderate_fog"]
    return FOG_PRIORS["dense_fog"]


@dataclass(frozen=True)
class CuratedService:
    """Deterministic static contingency schedule entry (never LLM-generated)."""

    mode: str
    service_id: str
    departure_hhmm: str
    duration_min: int
    note_prefix: str


# Curated static North India winter corridor contingency options.
# Unknown corridors cleanly return () without fabricating schedules.
CURATED_CORRIDORS: Mapping[tuple[str, str], tuple[CuratedService, ...]] = MappingProxyType(
    {
        ("CNB", "BSB"): (
            CuratedService(
                mode="TRAIN",
                service_id="14116",
                departure_hhmm="23:40",
                duration_min=330,
                note_prefix="Curated rail backup",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12582",
                departure_hhmm="00:25",
                duration_min=335,
                note_prefix="Curated overnight rail backup",
            ),
            CuratedService(
                mode="BUS",
                service_id="UPSRTC-AC-0115",
                departure_hhmm="01:15",
                duration_min=375,
                note_prefix="Curated contingency AC coach",
            ),
            CuratedService(
                mode="CAB",
                service_id="NH19-CAB-0200",
                departure_hhmm="02:00",
                duration_min=345,
                note_prefix="Curated highway transfer contingency",
            ),
        ),
        ("NDLS", "CNB"): (
            CuratedService(
                mode="TRAIN",
                service_id="12004",
                departure_hhmm="06:10",
                duration_min=305,
                note_prefix="Curated Shatabdi corridor option",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12452",
                departure_hhmm="23:55",
                duration_min=345,
                note_prefix="Curated overnight rail backup",
            ),
            CuratedService(
                mode="BUS",
                service_id="UPSRTC-CNB-0130",
                departure_hhmm="01:30",
                duration_min=420,
                note_prefix="Curated expressway coach contingency",
            ),
        ),
        ("NDLS", "LKO"): (
            CuratedService(
                mode="TRAIN",
                service_id="12230",
                departure_hhmm="22:00",
                duration_min=525,
                note_prefix="Curated overnight rail backup",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12420",
                departure_hhmm="12:20",
                duration_min=540,
                note_prefix="Curated daytime rail backup",
            ),
            CuratedService(
                mode="BUS",
                service_id="UPSRTC-LKO-0045",
                departure_hhmm="00:45",
                duration_min=480,
                note_prefix="Curated expressway coach contingency",
            ),
        ),
        ("CNB", "PRYJ"): (
            CuratedService(
                mode="TRAIN",
                service_id="12418",
                departure_hhmm="04:15",
                duration_min=165,
                note_prefix="Curated rail backup",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="14164",
                departure_hhmm="06:00",
                duration_min=190,
                note_prefix="Curated daytime rail backup",
            ),
            CuratedService(
                mode="BUS",
                service_id="UPSRTC-PRYJ-0100",
                departure_hhmm="01:00",
                duration_min=240,
                note_prefix="Curated highway coach contingency",
            ),
        ),
    }
)
