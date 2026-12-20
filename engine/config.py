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
        "solo_light": TransferProfileSpec(buffer_min=10, sigma_transfer_min=3.5),
        "luggage_elderly": TransferProfileSpec(buffer_min=18, sigma_transfer_min=5.5),
        "terminal_change": TransferProfileSpec(buffer_min=32, sigma_transfer_min=8.5),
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
        "clear": FogPriorRegime(label="Clear corridor", mu_prior_min=6.0, sigma_prior_min=9.5),
        "light_mist": FogPriorRegime(label="Light mist", mu_prior_min=12.0, sigma_prior_min=10.5),
        "moderate_fog": FogPriorRegime(label="Moderate fog", mu_prior_min=24.0, sigma_prior_min=11.5),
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
        ("BSB", "NDLS"): (
            CuratedService(
                mode="TRAIN",
                service_id="22435",
                departure_hhmm="15:00",
                duration_min=480,
                note_prefix="Curated Vande Bharat Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12391",
                departure_hhmm="15:15",
                duration_min=805,
                note_prefix="Curated Shramjeevi Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12381",
                departure_hhmm="18:55",
                duration_min=670,
                note_prefix="Curated Poorva Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="22417",
                departure_hhmm="18:55",
                duration_min=790,
                note_prefix="Curated Mahamana Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="20503",
                departure_hhmm="01:40",
                duration_min=718,
                note_prefix="Curated DBRG NDLS Rajdhani (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12561",
                departure_hhmm="04:49",
                duration_min=656,
                note_prefix="Curated Swatantra S Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="22415",
                departure_hhmm="06:00",
                duration_min=485,
                note_prefix="Curated Vande Bharat Exp (verify running days & IRCTC seats)",
            ),
        ),
        ("BSB", "PNBE"): (
            CuratedService(
                mode="TRAIN",
                service_id="12318",
                departure_hhmm="00:50",
                duration_min=263,
                note_prefix="Curated Akal Takht Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="22669",
                departure_hhmm="01:55",
                duration_min=270,
                note_prefix="Curated ERS Patna Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12392",
                departure_hhmm="02:20",
                duration_min=298,
                note_prefix="Curated Shramjeevi N Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="15125",
                departure_hhmm="06:40",
                duration_min=270,
                note_prefix="Curated Patna Janshatabdi (verify running days & IRCTC seats)",
            ),
        ),
        ("LKO", "BSB"): (
            CuratedService(
                mode="TRAIN",
                service_id="14204",
                departure_hhmm="06:35",
                duration_min=320,
                note_prefix="Curated LKO BSB Intercity Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12238",
                departure_hhmm="07:20",
                duration_min=310,
                note_prefix="Curated Begumpura Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="13010",
                departure_hhmm="08:50",
                duration_min=435,
                note_prefix="Curated Doon Express (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="20402",
                departure_hhmm="18:00",
                duration_min=280,
                note_prefix="Curated LKO BSB SF Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12392",
                departure_hhmm="21:30",
                duration_min=280,
                note_prefix="Curated Shramjivi Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="14236",
                departure_hhmm="22:00",
                duration_min=540,
                note_prefix="Curated BE BSB Exp (verify running days & IRCTC seats)",
            ),
        ),
        ("LKO", "NDLS"): (
            CuratedService(
                mode="TRAIN",
                service_id="12419",
                departure_hhmm="05:45",
                duration_min=555,
                note_prefix="Curated Gomti Express (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12229",
                departure_hhmm="22:00",
                duration_min=540,
                note_prefix="Curated Lucknow Mail (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12429",
                departure_hhmm="23:30",
                duration_min=480,
                note_prefix="Curated LKO NDLS AC SF Exp (verify running days & IRCTC seats)",
            ),
        ),
        ("PRYJ", "BSB"): (
            CuratedService(
                mode="TRAIN",
                service_id="12382",
                departure_hhmm="01:45",
                duration_min=170,
                note_prefix="Curated Poorva Express (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="14006",
                departure_hhmm="03:20",
                duration_min=160,
                note_prefix="Curated Lichchivi Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12562",
                departure_hhmm="05:25",
                duration_min=160,
                note_prefix="Curated Swtantrta S Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="22436",
                departure_hhmm="12:10",
                duration_min=110,
                note_prefix="Curated Vande Bharat Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="11043",
                departure_hhmm="19:10",
                duration_min=155,
                note_prefix="Curated Dadar Ballia Exp (verify running days & IRCTC seats)",
            ),
        ),
        ("PRYJ", "NDLS"): (
            CuratedService(
                mode="TRAIN",
                service_id="12309",
                departure_hhmm="00:12",
                duration_min=463,
                note_prefix="Curated RJPB Tejas Raj (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12559",
                departure_hhmm="00:30",
                duration_min=480,
                note_prefix="Curated Shiv Ganga Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12417",
                departure_hhmm="22:10",
                duration_min=545,
                note_prefix="Curated Prayagraj Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12275",
                departure_hhmm="22:30",
                duration_min=485,
                note_prefix="Curated PRYJ NDLS Humsafar (verify running days & IRCTC seats)",
            ),
        ),
        ("CNB", "NDLS"): (
            CuratedService(
                mode="TRAIN",
                service_id="12417",
                departure_hhmm="00:30",
                duration_min=405,
                note_prefix="Curated Prayagraj Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12309",
                departure_hhmm="02:20",
                duration_min=335,
                note_prefix="Curated Tejas Rajdhani Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12559",
                departure_hhmm="02:50",
                duration_min=340,
                note_prefix="Curated Shiv Ganga Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12555",
                departure_hhmm="23:23",
                duration_min=352,
                note_prefix="Curated Gorakhdham SF Exp (verify running days & IRCTC seats)",
            ),
            CuratedService(
                mode="TRAIN",
                service_id="12451",
                departure_hhmm="23:55",
                duration_min=360,
                note_prefix="Curated Shram Shakti Exp (verify running days & IRCTC seats)",
            ),
        ),
    }
)
