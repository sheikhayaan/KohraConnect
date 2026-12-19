"""Deterministic onward backup route matcher (zero LLM schedule invention)."""

from __future__ import annotations

from datetime import datetime, time, timedelta
from typing import Any, Mapping

from engine.config import CURATED_CORRIDORS, IST, MAX_BACKUP_LOOKAHEAD_MIN


def _parse_hhmm(hhmm: str) -> time:
    hour_str, min_str = hhmm.split(":", 1)
    return time(hour=int(hour_str), minute=int(min_str), second=0)


def match_backup_routes(
    *,
    trip_config: Mapping[str, Any],
    leg1_scheduled_arrival: datetime,
    predicted_leg1_delay_min: int,
    estimated_transfer_buffer_min: int,
    band: str,
    health_status: str,
) -> list[dict[str, Any]]:
    """Return deterministically ranked curated backup routes for the onward corridor."""
    if band == "GREEN" and health_status == "HEALTHY":
        return []

    leg2 = trip_config["leg2"]
    corridor = (str(leg2["origin"]).upper(), str(leg2["destination"]).upper())
    catalog = CURATED_CORRIDORS.get(corridor)
    if not catalog:
        return []

    missed_train_no = str(leg2["train_no"]).strip()
    estimated_leg1_arrival = leg1_scheduled_arrival.astimezone(IST) + timedelta(
        minutes=int(predicted_leg1_delay_min)
    )
    anchor_date = estimated_leg1_arrival.date()

    candidates: list[tuple[datetime, int, str, dict[str, Any]]] = []
    for entry in catalog:
        if entry.service_id == missed_train_no:
            continue

        dep_t = _parse_hhmm(entry.departure_hhmm)
        for day_offset in (0, 1):
            dep_dt = datetime.combine(anchor_date + timedelta(days=day_offset), dep_t, tzinfo=IST)
            wait_min = int((dep_dt - estimated_leg1_arrival).total_seconds() // 60)
            if wait_min < 0 or wait_min > MAX_BACKUP_LOOKAHEAD_MIN:
                continue

            verified_margin_min = wait_min - int(estimated_transfer_buffer_min)
            if verified_margin_min < 0:
                continue

            arr_dt = dep_dt + timedelta(minutes=entry.duration_min)
            prefix = (
                entry.note_prefix
                if entry.mode == "TRAIN" and "rail" in entry.note_prefix.lower()
                else f"{entry.note_prefix} ({entry.mode})"
            )
            route_payload = {
                "rank": 1,  # Assigned contiguously after deterministic sort.
                "mode": entry.mode,
                "service_id": entry.service_id,
                "departure_ist": dep_dt.isoformat(timespec="seconds"),
                "arrival_ist": arr_dt.isoformat(timespec="seconds"),
                "verified_margin_min": verified_margin_min,
                "recovery_note": (
                    f"{prefix} with "
                    f"{verified_margin_min}-min verified transfer buffer under "
                    f"{predicted_leg1_delay_min}-min Leg 1 delay."
                ),
            }
            candidates.append((arr_dt, -verified_margin_min, entry.service_id, route_payload))
            break  # Earliest valid departure for this static schedule entry.

    candidates.sort(key=lambda item: (item[0], item[1], item[2]))

    limit = 3 if band == "RED" else 2
    ranked: list[dict[str, Any]] = []
    for idx, (_, _, _, route_obj) in enumerate(candidates[:limit], start=1):
        route_obj["rank"] = idx
        ranked.append(route_obj)
    return ranked
