"""Pure-stdlib live Indian Railways client for https://api.irctc.dev.

Uses x-api-key header authentication via stdlib urllib.request only.
NEVER logs API keys or request headers, and NEVER fabricates 0 delay on errors.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable

from integration.config import IntegrationConfig

DEFAULT_TIMEOUT_S = 4.5
HEALTH_TIMEOUT_S = 3.0
USER_AGENT = "KohraConnect/1.0"

_TRAIN_NO_RE = re.compile(r"^\d{5}$")
_STATION_CODE_RE = re.compile(r"^[A-Z]{2,5}$")
_DATE_ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

_DELAY_KEYS = (
    "delay_min",
    "delayMin",
    "delay_minutes",
    "delayInMinutes",
    "currentDelay",
    "delay",
)


def _headers(api_key: str) -> dict[str, str]:
    return {
        "x-api-key": api_key,
        "accept": "application/json",
        "User-Agent": USER_AGENT,
    }


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _parse_delay_value(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return max(0, int(round(float(value))))
    if isinstance(value, str):
        match = re.search(r"-?\d+", value.strip())
        if match:
            return max(0, int(match.group(0)))
    return None


def _extract_delay(obj: dict[str, Any], keys: tuple[str, ...] = _DELAY_KEYS) -> int | None:
    for key in keys:
        if key in obj:
            parsed = _parse_delay_value(obj[key])
            if parsed is not None:
                return parsed
    return None


def _http_get_json(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    opener: Callable[..., Any] | None = None,
) -> tuple[dict[str, Any] | list[Any] | None, str | None]:
    req = urllib.request.Request(url, headers=headers or {"accept": "application/json", "User-Agent": USER_AGENT}, method="GET")
    open_fn = opener or urllib.request.urlopen
    try:
        with open_fn(req, timeout=timeout_s) as resp:
            status_code = getattr(resp, "status", 200)
            if status_code is not None and int(status_code) >= 400:
                return None, f"http_{int(status_code)}"
            raw = resp.read()
        parsed = json.loads(raw.decode("utf-8"))
        return parsed, None
    except urllib.error.HTTPError as exc:
        return None, f"http_{exc.code}"
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        UnicodeDecodeError,
        json.JSONDecodeError,
    ) as exc:
        return None, type(exc).__name__


def _unwrap_data(payload: Any) -> dict[str, Any]:
    if isinstance(payload, dict):
        inner = payload.get("data")
        if isinstance(inner, dict):
            return inner
        return payload
    return {}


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
    if not _TRAIN_NO_RE.match(clean_train):
        return {"status": "unavailable", "reason": "invalid_train_no"}

    clean_date = str(journey_date_iso).strip()[:10]
    if not _DATE_ISO_RE.match(clean_date):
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

    body = _unwrap_data(payload)
    target_station = transfer_station.strip().upper() if transfer_station else None

    matched_halt: dict[str, Any] | None = None
    if target_station:
        for list_key in ("route", "halts", "stations", "stops"):
            stops = body.get(list_key)
            if isinstance(stops, list):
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
                    if code == target_station:
                        matched_halt = stop
                        break
            if matched_halt is not None:
                break

    delay_min: int | None = None
    if matched_halt is not None:
        delay_min = _extract_delay(
            matched_halt,
            ("delay_min", "delayMin", "delay_minutes", "delayInMinutes", "arrivalDelay", "departureDelay", "currentDelay", "delay"),
        )
    if delay_min is None:
        delay_min = _extract_delay(body)
    if delay_min is None and isinstance(payload, dict) and payload is not body:
        delay_min = _extract_delay(payload)

    if delay_min is None:
        return {"status": "unavailable", "reason": "missing_delay"}

    observed_at = str(
        body.get("updatedAt")
        or body.get("lastUpdated")
        or body.get("observed_at")
        or body.get("observedAt")
        or _utc_now_iso()
    )
    current_station = (
        body.get("currentStation")
        or body.get("current_station")
        or body.get("lastStation")
        or (matched_halt.get("stationCode") if matched_halt else None)
    )
    platform = (
        (matched_halt.get("platform") or matched_halt.get("pf")) if matched_halt else None
    ) or body.get("platform") or body.get("pf")
    status_text = (
        body.get("statusText")
        or body.get("status_text")
        or body.get("runningStatus")
        or (body.get("status") if isinstance(body.get("status"), str) else None)
    )

    return {
        "status": "ok",
        "train_no": clean_train,
        "delay_min": delay_min,
        "observed_at": observed_at,
        "current_station": str(current_station) if current_station is not None else None,
        "platform": str(platform) if platform is not None else None,
        "status_text": str(status_text) if status_text is not None else None,
        "source": "irctc.dev",
    }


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
    if not _STATION_CODE_RE.match(clean_code):
        return {"status": "unavailable", "station_code": clean_code, "reason": "invalid_station_code", "trains": []}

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
        return {"status": "unavailable", "station_code": clean_code, "reason": err or "empty_response", "trains": []}

    raw_list: list[Any] = []
    if isinstance(payload, list):
        raw_list = payload
    elif isinstance(payload, dict):
        inner = payload.get("data")
        if isinstance(inner, list):
            raw_list = inner
        elif isinstance(inner, dict):
            for key in ("trains", "board", "arrivals", "departures"):
                if isinstance(inner.get(key), list):
                    raw_list = inner[key]
                    break
        else:
            for key in ("trains", "board", "arrivals", "departures"):
                if isinstance(payload.get(key), list):
                    raw_list = payload[key]
                    break

    normalized: list[dict[str, Any]] = []
    for item in raw_list[:10]:
        if not isinstance(item, dict):
            continue
        t_no = str(item.get("trainNo") or item.get("train_no") or item.get("number") or "").strip()
        if not t_no:
            continue
        normalized.append(
            {
                "train_no": t_no,
                "train_name": str(item.get("trainName") or item.get("train_name") or item.get("name") or "").strip(),
                "scheduled_time": str(
                    item.get("scheduledTime")
                    or item.get("scheduled_time")
                    or item.get("scheduledArrival")
                    or item.get("scheduledDeparture")
                    or ""
                ).strip() or None,
                "expected_time": str(
                    item.get("expectedTime")
                    or item.get("expected_time")
                    or item.get("expectedArrival")
                    or item.get("expectedDeparture")
                    or ""
                ).strip() or None,
                "delay_min": _extract_delay(item),
                "platform": str(item["platform"]) if item.get("platform") is not None else None,
                "status_text": str(
                    item.get("statusText")
                    or item.get("status_text")
                    or item.get("status")
                    or ""
                ).strip() or None,
            }
        )

    return {
        "status": "ok",
        "station_code": clean_code,
        "trains": normalized,
        "source": "irctc.dev",
    }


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
    if not config.enable_live_irctc or not config.irctc_api_key:
        return []

    clean_from = str(from_code).strip().upper()
    clean_to = str(to_code).strip().upper()
    clean_date = str(journey_date_iso).strip()[:10]
    if not (
        _STATION_CODE_RE.match(clean_from)
        and _STATION_CODE_RE.match(clean_to)
        and _DATE_ISO_RE.match(clean_date)
    ):
        return []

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
        return []

    raw_list: list[Any] = []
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

    results: list[dict[str, Any]] = []
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        t_no = str(item.get("trainNo") or item.get("train_no") or item.get("number") or "").strip()
        if not t_no:
            continue
        duration_raw = item.get("durationMin") or item.get("duration_min") or item.get("duration")
        duration_min = _parse_delay_value(duration_raw) if duration_raw is not None else None
        results.append(
            {
                "train_no": t_no,
                "train_name": str(item.get("trainName") or item.get("train_name") or item.get("name") or "").strip(),
                "departure_time": str(
                    item.get("departureTime")
                    or item.get("departure_time")
                    or item.get("departure")
                    or ""
                ).strip(),
                "arrival_time": str(
                    item.get("arrivalTime")
                    or item.get("arrival_time")
                    or item.get("arrival")
                    or ""
                ).strip(),
                "duration_min": duration_min,
                "source": "irctc.dev",
            }
        )
    return results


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
