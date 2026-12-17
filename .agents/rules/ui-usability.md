---
trigger: glob
globs: "frontend/**"
description: "Zero-bloat, accessible single-screen dashboard rules for KohraConnect."
---
# Frontend UI & Security Rules
- Single-screen dashboard ONLY. Do NOT build login, signup, settings, profile pages, or decorative maps.
- Render strictly from `contracts/schemas/trip_response.schema.json`. Default to `contracts/mocks/` when `VITE_API_BASE_URL` is unset.
- Must include: 1-click `NDLS -> CNB -> BSB` demo preset, 4 simulator buttons (Clear Morning, Patchy Telemetry, Dense Fog Crisis, Replay Duplicate Event), visible Degraded Telemetry banner, Freshness chips, `evidence[]` list, Backup Route cards, and Audit Timeline + `Duplicates Suppressed` counter.
- Never use `dangerouslySetInnerHTML`. Use tabular numerals for probabilities and timers.
