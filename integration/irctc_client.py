"""Pure-stdlib live Indian Railways client for https://api.irctc.dev.

Uses x-api-key header authentication via stdlib urllib.request only.
NEVER logs API keys or request headers, and NEVER fabricates 0 delay on errors.
"""

from __future__ import annotations

import json
import math
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from integration.config import IntegrationConfig

DEFAULT_TIMEOUT_S = 4.5
HEALTH_TIMEOUT_S = 3.0
USER_AGENT = "KohraConnect/1.0"
MAX_RESPONSE_BYTES = 1_048_576  # 1 MiB cap against huge/hostile upstream bodies
MAX_REASONABLE_DELAY_MIN = 2880  # 48 hours

_IST = timezone(timedelta(hours=5, minutes=30))
_TRAIN_NO_RE = re.compile(r"^\d{5}\Z")
_STATION_CODE_RE = re.compile(r"^[A-Z]{2,5}\Z")
_DATE_ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\Z")
_DELAY_STR_RE = re.compile(r"^\s*\+?(\d+)(?:\s*(?:min(?:ute)?s?\.?|m))?\s*\Z", re.IGNORECASE)

_STATION_NAME_HINTS: dict[str, str] = {
    "NDLS": "new delhi",
    "CNB": "kanpur central",
    "BSB": "varanasi",
    "LKO": "lucknow",
    "PRYJ": "prayagraj",
    "PNBE": "patna",
}

_STOP_NUMERIC_DELAY_KEYS = (
    "delayMin",
    "delay_min",
    "delayMinutes",
    "delay_minutes",
    "delayInMinutes",
    "arrivalDelay",
    "departureDelay",
    "currentDelay",
)

_NUMERIC_DELAY_KEYS = (
    "currentDelayMin",
    "delayMin",
    "delay_min",
    "delayMinutes",
    "delay_minutes",
    "delayInMinutes",
    "currentDelay",
)

_FALLBACK_STR_DELAY_KEYS = ("delay",)

_LAST_UPDATED_FORMATS = (
    "%d %b %Y %H:%M",
    "%d %b %Y %H:%M:%S",
    "%d %B %Y %H:%M",
    "%d %B %Y %H:%M:%S",
)


def _headers(api_key: str) -> dict[str, str]:
    return {
        "x-api-key": api_key,
        "accept": "application/json",
        "User-Agent": USER_AGENT,
    }


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _parse_finite_delay(value: Any) -> int | None:
    """Parse a finite non-negative numeric delay in minutes; reject bool/str/NaN/Inf/garbage."""
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    val = float(value)
    if not math.isfinite(val) or val < 0 or val > MAX_REASONABLE_DELAY_MIN:
        return None
    return int(round(val))


def _parse_delay_str_fallback(value: Any) -> int | None:
    """Parse simple non-negative legacy delay strings like '+16 min' or '49 Mins.'."""
    if not isinstance(value, str):
        return None
    match = _DELAY_STR_RE.fullmatch(value)
    if not match:
        return None
    parsed = int(match.group(1))
    if parsed < 0 or parsed > MAX_REASONABLE_DELAY_MIN:
        return None
    return parsed


def _parse_delay_duration(value: Any) -> int | None:
    """Parse duration_min for train search (finite numeric or simple integer string)."""
    numeric = _parse_finite_delay(value)
    if numeric is not None:
        return numeric
    return _parse_delay_str_fallback(value)


def _extract_delay(
    obj: dict[str, Any],
    numeric_keys: tuple[str, ...] = _NUMERIC_DELAY_KEYS,
    *,
    allow_str_fallback: bool = True,
) -> int | None:
    for key in numeric_keys:
        if key in obj:
            parsed = _parse_finite_delay(obj[key])
            if parsed is not None:
                return parsed
    if allow_str_fallback:
        for key in _FALLBACK_STR_DELAY_KEYS:
            if key in obj:
                raw = obj[key]
                parsed = _parse_finite_delay(raw)
                if parsed is None:
                    parsed = _parse_delay_str_fallback(raw)
                if parsed is not None:
                    return parsed
    return None


def _parse_last_updated_ist(raw: Any) -> str:
    """Parse irctc.dev timestamps like '19 Dec 2026 23:55' as IST ISO-8601."""
    if isinstance(raw, str):
        text = raw.strip()
        if text:
            for fmt in _LAST_UPDATED_FORMATS:
                try:
                    dt = datetime.strptime(text, fmt).replace(tzinfo=_IST)
                    return dt.isoformat(timespec="seconds")
                except ValueError:
                    continue
            try:
                dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=_IST)
                return dt.isoformat(timespec="seconds")
            except ValueError:
                pass
    return _utc_now_iso()


def _format_platform(value: Any) -> str | None:
    """Format irctc.dev platform dict or scalar cleanly without dict stringification."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, dict):
        num = value.get("number")
        if num is None or isinstance(num, bool):
            return None
        num_str = str(num).strip()
        if not num_str:
            return None
        label = num_str if num_str.upper().startswith("PF ") else f"PF {num_str}"
        if value.get("isProvisional") is True:
            label = f"{label} (prov.)"
        return label
    text = str(value).strip()
    if not text:
        return None
    return text if text.upper().startswith("PF ") else f"PF {text}"


def _clean_text(value: Any) -> str | None:
    if value is None or isinstance(value, (dict, list, bool)):
        return None
    text = str(value).strip()
    return text or None


def _compose_status_text(body: dict[str, Any]) -> str | None:
    loc_status = _clean_text(body.get("locationStatus"))
    cur_loc = _clean_text(body.get("currentLocation"))
    delay_str = _clean_text(body.get("currentDelayStr"))

    if loc_status or cur_loc:
        phrase = " ".join(part for part in (loc_status, cur_loc) if part)
        if delay_str:
            return f"{phrase} ({delay_str})"
        return phrase

    return (
        _clean_text(body.get("statusText"))
        or _clean_text(body.get("status_text"))
        or _clean_text(body.get("runningStatus"))
        or _clean_text(body.get("status"))
        or delay_str
    )


def _reject_json_constant(token: str) -> Any:
    raise ValueError(f"Non-finite JSON constant rejected: {token}")


def _http_get_json(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    opener: Callable[..., Any] | None = None,
) -> tuple[dict[str, Any] | list[Any] | None, str | None]:
    req = urllib.request.Request(
        url,
        headers=headers or {"accept": "application/json", "User-Agent": USER_AGENT},
        method="GET",
    )
    open_fn = opener or urllib.request.urlopen
    try:
        with open_fn(req, timeout=timeout_s) as resp:
            status_code = getattr(resp, "status", 200)
            if status_code is not None and int(status_code) >= 400:
                return None, f"http_{int(status_code)}"
            raw = resp.read(MAX_RESPONSE_BYTES + 1)
            if len(raw) > MAX_RESPONSE_BYTES:
                return None, "response_too_large"
        parsed = json.loads(raw.decode("utf-8"), parse_constant=_reject_json_constant)
        if not isinstance(parsed, (dict, list)):
            return None, "invalid_json_root"
        return parsed, None
    except urllib.error.HTTPError as exc:
        return None, f"http_{exc.code}"
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        UnicodeDecodeError,
        json.JSONDecodeError,
        ValueError,
    ) as exc:
        return None, type(exc).__name__


def _unwrap_data(payload: Any) -> dict[str, Any]:
    if isinstance(payload, dict):
        inner = payload.get("data")
        if isinstance(inner, dict):
            return inner
        return payload
    return {}


def _match_transfer_halt(body: dict[str, Any], target_station: str) -> dict[str, Any] | None:
    name_hint = _STATION_NAME_HINTS.get(target_station)
    for list_key in ("stops", "route", "halts", "stations"):
        stops = body.get(list_key)
        if not isinstance(stops, list):
            continue
        for stop in stops:
            if not isinstance(stop, dict):
                continue
            code = str(
                stop.get("stationCode")
                or stop.get("station_code")
                or stop.get("code")
                or stop.get("stnCode")
                or ""
            ).strip().upper()
            if code and code == target_station:
                return stop
            if name_hint:
                station_name = str(
                    stop.get("stationName")
                    or stop.get("station_name")
                    or stop.get("name")
                    or ""
                ).strip().lower()
                if station_name and name_hint in station_name:
                    return stop
    return None


def fetch_live_train_status(
    train_no: str,
    journey_date_iso: str,
    *,
    config: IntegrationConfig,
    transfer_station: str | None = None,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    opener: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Fetch live running delay and station status for a 5-digit Indian Railways train."""
    if not config.enable_live_irctc or not config.irctc_api_key:
        return {"status": "disabled"}

    clean_train = str(train_no).strip()
    if not _TRAIN_NO_RE.fullmatch(clean_train):
        return {"status": "unavailable", "reason": "invalid_train_no"}

    clean_date = str(journey_date_iso).strip()[:10]
    if not _DATE_ISO_RE.fullmatch(clean_date):
        return {"status": "unavailable", "reason": "invalid_date"}

    base = config.irctc_api_base_url.rstrip("/")
    query = urllib.parse.urlencode({"date": clean_date})
    url = f"{base}/api/v1/live/{clean_train}?{query}"

    payload, err = _http_get_json(
        url,
        headers=_headers(config.irctc_api_key),
        timeout_s=timeout_s,
        opener=opener,
    )
    if err is not None or payload is None:
        return {"status": "unavailable", "reason": err or "empty_response"}

    if isinstance(payload, dict) and payload.get("success") is False:
        return {"status": "unavailable", "reason": "upstream_unsuccessful"}

    body = _unwrap_data(payload)
    if not body:
        return {"status": "unavailable", "reason": "empty_data"}

    target_station = transfer_station.strip().upper() if transfer_station else None
    matched_halt = _match_transfer_halt(body, target_station) if target_station else None

    delay_min: int | None = None
    if matched_halt is not None:
        delay_min = _extract_delay(
            matched_halt,
            _STOP_NUMERIC_DELAY_KEYS,
            allow_str_fallback=True,
        )
    if delay_min is None:
        delay_min = _extract_delay(body, _NUMERIC_DELAY_KEYS, allow_str_fallback=True)
    if delay_min is None and isinstance(payload, dict) and payload is not body:
        delay_min = _extract_delay(payload, _NUMERIC_DELAY_KEYS, allow_str_fallback=True)

    if delay_min is None:
        return {"status": "unavailable", "reason": "missing_delay"}

    raw_observed = (
        body.get("lastUpdated")
        or body.get("updatedAt")
        or body.get("observed_at")
        or body.get("observedAt")
    )
    observed_at = _parse_last_updated_ist(raw_observed)

    current_station = (
        _clean_text(body.get("currentLocation"))
        or _clean_text(body.get("currentStation"))
        or _clean_text(body.get("current_station"))
        or _clean_text(body.get("lastStation"))
        or (_clean_text(matched_halt.get("stationName")) if matched_halt else None)
        or (_clean_text(matched_halt.get("stationCode")) if matched_halt else None)
    )
    platform = _format_platform(
        (matched_halt.get("platform") or matched_halt.get("pf")) if matched_halt else None
    ) or _format_platform(body.get("platform") or body.get("pf"))

    status_text = _compose_status_text(body)

    return {
        "status": "ok",
        "train_no": clean_train,
        "delay_min": delay_min,
        "observed_at": observed_at,
        "current_station": current_station,
        "platform": platform,
        "status_text": status_text,
        "source": "irctc.dev",
    }


def _extract_station_leg(item: dict[str, Any]) -> dict[str, Any] | None:
    arrival = item.get("arrival")
    departure = item.get("departure")
    arr_dict = arrival if isinstance(arrival, dict) else None
    dep_dict = departure if isinstance(departure, dict) else None

    if arr_dict is not None and not arr_dict.get("isSource") and _clean_text(arr_dict.get("scheduled")):
        return arr_dict
    if dep_dict is not None and (
        _clean_text(dep_dict.get("scheduled"))
        or _clean_text(dep_dict.get("actualOrEstimated"))
        or dep_dict.get("delayMinutes") is not None
        or _clean_text(dep_dict.get("status"))
    ):
        return dep_dict
    if arr_dict is not None:
        return arr_dict
    return None


def fetch_live_station_board(
    station_code: str,
    *,
    config: IntegrationConfig,
    hours: int = 2,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    opener: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Fetch upcoming live arrivals/departures at a station (capped at 10 entries)."""
    clean_code = str(station_code).strip().upper()
    if not _STATION_CODE_RE.fullmatch(clean_code):
        return {
            "status": "unavailable",
            "station_code": clean_code,
            "reason": "invalid_station_code",
            "trains": [],
        }

    if not config.enable_live_irctc or not config.irctc_api_key:
        return {"status": "disabled", "station_code": clean_code, "trains": []}

    bounded_hours = max(1, min(12, int(hours)))
    base = config.irctc_api_base_url.rstrip("/")
    url = f"{base}/api/v1/live/station/{clean_code}?hours={bounded_hours}"

    payload, err = _http_get_json(
        url,
        headers=_headers(config.irctc_api_key),
        timeout_s=timeout_s,
        opener=opener,
    )
    if err is not None or payload is None:
        return {
            "status": "unavailable",
            "station_code": clean_code,
            "reason": err or "empty_response",
            "trains": [],
        }

    if isinstance(payload, dict) and payload.get("success") is False:
        return {
            "status": "unavailable",
            "station_code": clean_code,
            "reason": "upstream_unsuccessful",
            "trains": [],
        }

    raw_list: list[Any] | None = None
    if isinstance(payload, list):
        raw_list = payload
    elif isinstance(payload, dict):
        if "trains" in payload:
            if not isinstance(payload.get("trains"), list):
                return {
                    "status": "unavailable",
                    "station_code": clean_code,
                    "reason": "invalid_trains_field",
                    "trains": [],
                }
            raw_list = payload["trains"]
        else:
            inner = payload.get("data")
            if isinstance(inner, list):
                raw_list = inner
            elif isinstance(inner, dict):
                for key in ("trains", "board", "arrivals", "departures"):
                    if key in inner:
                        if not isinstance(inner.get(key), list):
                            return {
                                "status": "unavailable",
                                "station_code": clean_code,
                                "reason": f"invalid_{key}_field",
                                "trains": [],
                            }
                        raw_list = inner[key]
                        break
            if raw_list is None:
                for key in ("board", "arrivals", "departures"):
                    if isinstance(payload.get(key), list):
                        raw_list = payload[key]
                        break

    if raw_list is None:
        return {
            "status": "unavailable",
            "station_code": clean_code,
            "reason": "missing_trains",
            "trains": [],
        }

    normalized: list[dict[str, Any]] = []
    for item in raw_list[:10]:
        if not isinstance(item, dict):
            continue
        t_no = _clean_text(item.get("trainNo") or item.get("train_no") or item.get("number"))
        if not t_no:
            continue

        leg = _extract_station_leg(item)
        if leg is not None:
            scheduled_time = _clean_text(leg.get("scheduled"))
            expected_time = _clean_text(leg.get("actualOrEstimated"))
            delay_min = _parse_finite_delay(leg.get("delayMinutes"))
            if delay_min is None:
                delay_min = _extract_delay(leg, _NUMERIC_DELAY_KEYS, allow_str_fallback=False)
            status_text = _clean_text(leg.get("status")) or _clean_text(leg.get("delay"))
        else:
            scheduled_time = _clean_text(
                item.get("scheduledTime")
                or item.get("scheduled_time")
                or item.get("scheduledArrival")
                or item.get("scheduledDeparture")
            )
            expected_time = _clean_text(
                item.get("expectedTime")
                or item.get("expected_time")
                or item.get("expectedArrival")
                or item.get("expectedDeparture")
            )
            delay_min = _extract_delay(item, _NUMERIC_DELAY_KEYS, allow_str_fallback=False)
            status_text = _clean_text(
                item.get("statusText") or item.get("status_text") or item.get("status")
            )

        normalized.append(
            {
                "train_no": t_no,
                "train_name": _clean_text(
                    item.get("trainName") or item.get("train_name") or item.get("name")
                )
                or "",
                "scheduled_time": scheduled_time,
                "expected_time": expected_time,
                "delay_min": delay_min,
                "platform": _format_platform(item.get("platform")),
                "status_text": status_text,
            }
        )

    return {
        "status": "ok",
        "station_code": clean_code,
        "trains": normalized,
        "source": "irctc.dev",
    }


def _parse_running_days(value: Any) -> str | list[str] | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        text = value.strip()
        return text or None
    if isinstance(value, list):
        days = [str(d).strip() for d in value if d is not None and str(d).strip()]
        return days or None
    if isinstance(value, dict):
        active = [str(k).strip() for k, v in value.items() if v is True and str(k).strip()]
        return active or None
    return None


def _parse_duration_minutes(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return _parse_finite_delay(value)
    if isinstance(value, str):
        text = value.strip()
        hm_match = re.fullmatch(r"(\d{1,2})\s*h(?:\s*(\d{1,2})\s*m?)?", text, re.IGNORECASE)
        if hm_match:
            hrs = int(hm_match.group(1))
            mins = int(hm_match.group(2) or 0)
            return hrs * 60 + mins
        colon_match = re.fullmatch(r"(\d{1,2}):(\d{2})", text)
        if colon_match:
            return int(colon_match.group(1)) * 60 + int(colon_match.group(2))
        return _parse_delay_str_fallback(text)
    return None


def search_stations(
    query: str,
    *,
    config: IntegrationConfig,
    timeout_s: float = 4.0,
    opener: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Search Indian Railways stations by code or name via irctc.dev (capped at 12)."""
    if not config.enable_live_irctc or not config.irctc_api_key:
        return {"status": "disabled", "stations": []}

    clean_q = str(query or "").strip()
    if len(clean_q) < 2 or len(clean_q) > 30 or ".." in clean_q:
        return {"status": "unavailable", "reason": "invalid_query", "stations": []}

    base = config.irctc_api_base_url.rstrip("/")
    url = f"{base}/api/v1/trains/stations?q={urllib.parse.quote(clean_q, safe='')}"

    payload, err = _http_get_json(
        url,
        headers=_headers(config.irctc_api_key),
        timeout_s=timeout_s,
        opener=opener,
    )
    if err is not None or payload is None:
        return {"status": "unavailable", "reason": err or "empty_response", "stations": []}
    if isinstance(payload, dict) and payload.get("success") is False:
        return {"status": "unavailable", "reason": "upstream_unsuccessful", "stations": []}

    raw_list: list[Any] | None = None
    if isinstance(payload, list):
        raw_list = payload
    elif isinstance(payload, dict):
        inner = payload.get("data")
        if isinstance(inner, list):
            raw_list = inner
        elif isinstance(inner, dict):
            for key in ("stations", "results"):
                if isinstance(inner.get(key), list):
                    raw_list = inner[key]
                    break
        if raw_list is None:
            for key in ("stations", "results"):
                if isinstance(payload.get(key), list):
                    raw_list = payload[key]
                    break

    if raw_list is None:
        return {"status": "unavailable", "reason": "missing_stations", "stations": []}

    seen_codes: set[str] = set()
    stations: list[dict[str, str]] = []
    for item in raw_list:
        if len(stations) >= 12:
            break
        if not isinstance(item, dict):
            continue
        code_raw = _clean_text(
            item.get("code")
            or item.get("stationCode")
            or item.get("station_code")
            or item.get("stnCode")
        )
        if not code_raw:
            continue
        code = code_raw.upper()
        if not _STATION_CODE_RE.fullmatch(code) or code in seen_codes:
            continue
        name = (
            _clean_text(
                item.get("name")
                or item.get("stationName")
                or item.get("station_name")
                or item.get("stnName")
            )
            or code
        )
        seen_codes.add(code)
        stations.append({"code": code, "name": name})

    return {"status": "ok", "stations": stations, "source": "irctc.dev"}


def search_live_trains_status(
    from_code: str,
    to_code: str,
    journey_date_iso: str,
    *,
    config: IntegrationConfig,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    opener: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Search connecting trains between two stations with explicit ok/disabled/unavailable status."""
    if not config.enable_live_irctc or not config.irctc_api_key:
        return {"status": "disabled", "trains": [], "source": "irctc.dev"}

    clean_from = str(from_code).strip().upper()
    clean_to = str(to_code).strip().upper()
    clean_date = str(journey_date_iso).strip()[:10]
    if not (
        _STATION_CODE_RE.fullmatch(clean_from)
        and _STATION_CODE_RE.fullmatch(clean_to)
        and _DATE_ISO_RE.fullmatch(clean_date)
    ):
        return {
            "status": "unavailable",
            "reason": "invalid_params",
            "trains": [],
            "source": "irctc.dev",
        }

    base = config.irctc_api_base_url.rstrip("/")
    query = urllib.parse.urlencode({"from": clean_from, "to": clean_to, "date": clean_date})
    url = f"{base}/api/v1/trains/search?{query}"

    payload, err = _http_get_json(
        url,
        headers=_headers(config.irctc_api_key),
        timeout_s=timeout_s,
        opener=opener,
    )
    if err is not None or payload is None:
        return {
            "status": "unavailable",
            "reason": err or "empty_response",
            "trains": [],
            "source": "irctc.dev",
        }
    if isinstance(payload, dict) and payload.get("success") is False:
        return {
            "status": "unavailable",
            "reason": "upstream_unsuccessful",
            "trains": [],
            "source": "irctc.dev",
        }

    raw_list: list[Any] | None = None
    if isinstance(payload, list):
        raw_list = payload
    elif isinstance(payload, dict):
        inner = payload.get("data")
        if isinstance(inner, list):
            raw_list = inner
        elif isinstance(inner, dict) and isinstance(inner.get("trains"), list):
            raw_list = inner["trains"]
        elif isinstance(payload.get("trains"), list):
            raw_list = payload["trains"]

    if raw_list is None:
        return {
            "status": "unavailable",
            "reason": "missing_trains",
            "trains": [],
            "source": "irctc.dev",
        }

    results: list[dict[str, Any]] = []
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        t_no = _clean_text(item.get("trainNo") or item.get("train_no") or item.get("number"))
        if not t_no:
            continue
        duration_raw = item.get("durationMin") or item.get("duration_min") or item.get("duration")
        duration_min = _parse_duration_minutes(duration_raw) if duration_raw is not None else None
        results.append(
            {
                "train_no": t_no,
                "train_name": _clean_text(
                    item.get("trainName") or item.get("train_name") or item.get("name")
                )
                or "",
                "departure_time": _clean_text(
                    item.get("departureTime")
                    or item.get("departure_time")
                    or item.get("departure")
                    or item.get("fromTime")
                )
                or "",
                "arrival_time": _clean_text(
                    item.get("arrivalTime")
                    or item.get("arrival_time")
                    or item.get("arrival")
                    or item.get("toTime")
                )
                or "",
                "duration_min": duration_min,
                "running_days": _parse_running_days(
                    item.get("runningDays") or item.get("running_days") or item.get("runDays")
                ),
                "source": "irctc.dev",
            }
        )
    return {"status": "ok", "trains": results, "source": "irctc.dev"}


def search_live_trains(
    from_code: str,
    to_code: str,
    journey_date_iso: str,
    *,
    config: IntegrationConfig,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    opener: Callable[..., Any] | None = None,
) -> list[dict[str, Any]]:
    """Search onward connecting trains between two stations via irctc.dev."""
    res = search_live_trains_status(
        from_code,
        to_code,
        journey_date_iso,
        config=config,
        timeout_s=timeout_s,
        opener=opener,
    )
    return res["trains"] if res["status"] == "ok" else []


def check_gateway_health(
    config: IntegrationConfig,
    *,
    timeout_s: float = HEALTH_TIMEOUT_S,
    opener: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Check https://api.irctc.dev/health without requiring an API key."""
    base = config.irctc_api_base_url.rstrip("/")
    url = f"{base}/health"
    payload, err = _http_get_json(url, timeout_s=timeout_s, opener=opener)
    if err is not None or payload is None:
        return {"status": "unavailable", "reason": err or "empty_response"}
    return {"status": "ok", "source": "irctc.dev"}
