<div align="center">

# KohraConnect

**Event-driven winter transit guardian that predicts two-leg Indian Railways connection risk during North India fog — with freshness-aware Bayesian math, duplicate-proof Amazon SNS alerts, and deterministic backup routes.**

![Event](https://img.shields.io/badge/WeMakeDevs_x_AWS-Winter_Hacks_2026-0b0f14?style=flat-square&logo=amazonaws&logoColor=FF9900)
![Region](https://img.shields.io/badge/AWS-ap--south--1-232F3E?style=flat-square&logo=amazonaws&logoColor=FF9900)
![Stack](https://img.shields.io/badge/Python_3.11_%2B_React%2FVite-1f6feb?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-54_Pytest_%7C_13_Vitest_%7C_50_E2E-10b981?style=flat-square)
![Math](https://img.shields.io/badge/Zero_LLM-Pure_Bayesian_Math-6366f1?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-slate?style=flat-square)

[Problem](#problem--winter-hacks-fog-mode-fit) · [Architecture](#architecture) · [AWS & Security](#aws-services--security-highlights) · [Engineering](#core-engineering-highlights) · [API](#api-endpoints) · [Verification](#verification-summary) · [Quick Start](#quick-start--deploy)

</div>

---

## Problem & Winter Hacks "Fog Mode" Fit

Every winter across North India's core rail belt (`NDLS → CNB → BSB / LKO / PRYJ / PNBE`), dense fog causes cascading delays while GPS train pings go stale and visibility feeds drop out. Naive delay trackers fail in two ways:
1. **Silent optimism under missing telemetry:** Treating a missing or 38-minute-old reading as `0` delay creates false confidence right before a missed connection.
2. **Alert spam under repeated updates:** Re-evaluating duplicate telemetry events fires noisy, repeated notifications for the same crisis.

KohraConnect solves both with **pure-Python stdlib Bayesian risk modeling**, explicit `DEGRADED_STALE` / `UPSTREAM_UNAVAILABLE` states that **widen uncertainty instead of zeroing delay**, **single-table DynamoDB conditional locks** for duplicate-proof alerts, and a **deterministic 11-corridor backup rail matcher** (zero LLMs inventing schedules).

---

## Live Links

| Surface | URL |
|---|---|
| Live Frontend (AWS Amplify) | `[Add after Amplify deploy]` |
| Live API (API Gateway HTTP API) | `[Add after CloudShell deploy]` |
| Demo Video (`< 3 min`, YouTube) | `[Add after YouTube upload]` |
| Repository | https://github.com/sheikhayaan/KohraConnect |

---

## Architecture

### Event-Driven Pipeline

```mermaid
flowchart LR
  UI["Browser (AWS Amplify)"] -->|"HTTPS / REST JSON"| APIGW["API Gateway (HTTP API v2.0)"]
  APIGW --> API["ApiFunction (Lambda)"]
  API -->|"TelemetryUpdated"| EB["EventBridge (KohraConnectBus)"]
  EB --> EVAL["EvaluatorFunction (Lambda)"]
  EVAL -->|"Invalid Events"| DLQ["SQS Dead-Letter Queue (KohraConnectDlq)"]
  EVAL -->|"Conditional Lock & Audit"| DDB["DynamoDB (KohraConnectTable)"]
  API -->|"Create / Read Trip"| DDB
  API -->|"Auto-Subscribe (FilterPolicy)"| SNS["Amazon SNS (Email / HTTPS)"]
  EVAL -->|"Alert + Backups (destination_hash)"| SNS
  API -->|"Live Fog (6 Stations)"| OMET["Open-Meteo API"]
  API -->|"Optional Live Rail & Board"| IRCTC["irctc.dev API"]
  API -->|"Baseline Eval"| ENG["Pure-Python Bayesian Engine"]
  EVAL -->|"Risk + Backups"| ENG
```

### Alert Lock & Hysteresis State Machine

```mermaid
stateDiagram-v2
  state "NONE (Armed / Standby)" as NONE
  state "RED (Alert Dispatched, epoch +1)" as RED
  state "Locked (ConditionalCheckFailedException -> Suppressed)" as SUPP

  [*] --> NONE
  NONE --> RED: "survival_probability < alert_threshold"
  RED --> SUPP: "Duplicate / repeated RED event"
  SUPP --> SUPP: "duplicate_suppressed_count +1"
  RED --> NONE: "survival_probability >= alert_threshold + 0.10"
  SUPP --> NONE: "survival_probability >= alert_threshold + 0.10"
```

---

## AWS Services & Security Highlights

| AWS Service | Role in KohraConnect |
|---|---|
| **Amazon API Gateway (HTTP API v2.0)** | Serves REST routes with CORS configured for `AllowedCorsOrigin`. |
| **Amazon EventBridge** | Custom `KohraConnectBus` decouples telemetry ingestion from evaluation. |
| **AWS Lambda (Python 3.11)** | Runs `ApiFunction` and `EvaluatorFunction` with minimal stdlib-focused bundles. |
| **Amazon DynamoDB** | Single-table `KohraConnectTable` stores trip state, conditional alert locks, and audit timeline rows (`PAY_PER_REQUEST`, SSE enabled). |
| **Amazon SNS** | Dispatches per-destination isolated Email/HTTPS alerts using `MessageAttributes` (`destination_hash`). |
| **Amazon SQS (DLQ)** | Captures invalid/failed `TelemetryUpdated` events for inspection without silent loss. |
| **AWS Amplify** | Hosts the React + Vite + Tailwind single-screen dashboard (`appRoot: frontend`). |
| **AWS SAM** | Defines the full reproducible serverless stack (`infra/template.yaml`) in `ap-south-1`. |

**Security & Reliability Controls:**
- **Least-privilege IAM — zero `Resource: "*"`:** Every DynamoDB, EventBridge, SNS (`sns:Subscribe`, `sns:ListSubscriptionsByTopic`, `sns:Publish`), and SQS permission is scoped strictly to its resource ARN/Ref.
- **Zero secret leakage:** `IrctcApiKey` is declared `NoEcho: true` in `infra/template.yaml`, omitted from CloudFormation `Outputs`, and never referenced in `frontend/`.
- **SSRF & test-domain protection:** Auto-subscribe enforces HTTPS-only public webhooks (blocking `http://`, `localhost`, `.local`, `.internal`, loopback/private/link-local IPs like `169.254.169.254`) and skips RFC-2606 domains (`example.com`, `.test`, `.invalid`).
- **Strict input & path-injection defense:** Route regexes use `\Z` anchors (`re.DOTALL`) and `fullmatch` without stripping raw path params; non-finite JSON constants (`NaN`, `Infinity`) and traversal payloads (`/live/train/../../etc`, `/live/train/12302%0a`) return HTTP `400`.
- **PII redaction & destination isolation:** Emails (`a***@example.com`) and webhook query tokens are redacted in structured logs and audit rows; SNS subscriptions filter strictly on a 128-bit SHA-256 `destination_hash`.

---

## Core Engineering Highlights

- **Pure Python stdlib Bayesian engine (`engine/`):** Conjugate Normal-Normal delay posterior using `math.erf` (zero `numpy`/`scipy`/`pandas`), clamped to `[0.01, 0.99]` (`1%–99%`) so the dashboard never prints misleading literal `0%` or `100%`. Uncertainty (`±confidence_margin`) widens monotonically on `DEGRADED_STALE` / `UPSTREAM_UNAVAILABLE`, and the UI marks extreme-tail margins (`≤ 10%` or `≥ 90%`) with `(tail-bounded)`.
- **Three calibrated transfer profiles:**

| Profile | Label | Required Buffer | Transfer Jitter (`σ`) |
|---|---|---:|---:|
| `solo_light` | Solo / Light Bag | 10 min | 3.0 min |
| `luggage_elderly` | Luggage / Elderly | 18 min | 5.0 min |
| `terminal_change` | Terminal Change | 32 min | 8.0 min |

- **Live fog visibility (Open-Meteo, CC BY 4.0):** Coordinates mapped for 6 North India stations (`NDLS`, `CNB`, `BSB`, `LKO`, `PRYJ`, `PNBE`) with strict 3s timeout and explicit `DEGRADED_STALE` / `UPSTREAM_UNAVAILABLE` fallback (never silent `0` delay).
- **Optional live Indian Railways tracking (`irctc.dev`):** Stdlib `urllib.request` client (`4.5s` timeout, `1 MiB` response cap, strict schema validation) wired to live train status, station board (`PF 2 (prov.)`, `22:55 → 23:44*`, `+49m`), and onward train search. Verified against live `12302` (Hwh Rajdhani) and `CNB` station board responses.
- **11 curated backup rail corridors:** Deterministic onward matching across `CNB`, `BSB`, `LKO`, and `PRYJ` hubs (with honest empty-corridor messaging for unlisted pairs):
  `CNB→BSB`, `CNB→PRYJ`, `CNB→NDLS`, `NDLS→CNB`, `NDLS→LKO`, `BSB→NDLS`, `BSB→PNBE`, `LKO→BSB`, `LKO→NDLS`, `PRYJ→BSB`, `PRYJ→NDLS`.
- **Reactive Fog-Mode React dashboard:** Dark-slate glassmorphic UI with drifting CSS fog tied to `fog_visibility_m`, ambient band-reactive glow, animated SVG survival gauge with uncertainty halo, live net-margin runway bar, corridor transit dot, EventBridge-to-SNS pipeline micro-tracker, morphing `Duplicates suppressed` counter, `Locked (suppressed)` alert-state tracking, and `Live station board`.

---

## API Endpoints

| Method & Path | Purpose | Status Codes |
|---|---|---|
| `POST /trips` | Validate `TripRequest`, run initial evaluation (optional live `irctc.dev` delay + backups), auto-subscribe SNS safely, persist state. | `201`, `400`, `500` |
| `GET /trips/{trip_id}` | Fetch latest validated `TripResponse` (risk, telemetry health, alert lock state, backups, audit timeline). | `200`, `400`, `404` |
| `POST /trips/{trip_id}/simulate` | Emit schema-valid `TelemetryUpdated` event (`clear_morning`, `patchy_telemetry`, `dense_fog_crisis`, `replay_duplicate`; optional `use_live_weather`) to EventBridge. | `202`, `400`, `404`, `502` |
| `GET /live/station/{code}` | Read-only live station board proxy (capped at 10 trains; returns honest `disabled`/`unavailable` if key missing or API down). | `200`, `400` |
| `GET /live/train/{train_no}` | Read-only live running status proxy for 5-digit trains (`^\d{5}\Z`). | `200`, `400` |
| `OPTIONS /{proxy+}` | CORS preflight scoped to `AllowedCorsOrigin`. | `204` |

---

## Verification Summary

| Check | Command / Scope | Verified Result |
|---|---|---|
| Backend unit tests | `pytest tests/unit -v` | **54 passed** |
| Frontend unit & UI tests | `vitest run --run` | **13 passed (3 files)** |
| Frontend production build | `tsc -b && vite build` | **0 errors (1,670 modules)** |
| Comprehensive API E2E matrix | 50 cases across 4 hubs, monotonicity, idempotency, hysteresis, SSRF, XSS & proxy security | **50 / 50 passed** |
| Local smoke test | `tests/smoke_test.py` vs. `tests/local_e2e_server.py` | **6 / 6 passed** (`band=RED`, `duplicate_suppressed_count=1`) |
| Security & contract freeze audits | Zero `Resource: "*"`, zero hardcoded keys, `contracts/` diff | **0 violations** |

---

## Honest Limitations & Roadmap

| Area | Current Behavior | Future Production Upgrade |
|---|---|---|
| **Live Rail Data (`irctc.dev`)** | Optional unofficial third-party API with no uptime SLA; degrades gracefully without fabricating `0` delay. | Plug an authorized CRIS/NTES feed into the same frozen `TelemetryEvent` contract. |
| **Fog & Stale Simulator** | EventBridge simulator reproduces `clear_morning`, `patchy_telemetry`, `dense_fog_crisis`, and `replay_duplicate` deterministically. | Pair with continuous scheduled polling for real-time fleet tracking. |
| **Backup Timetable** | Curated 11-corridor reference schedule (merged with optional live search); no live IRCTC seat availability. | Integrate live seat/PNR availability APIs before one-click booking. |
| **Alert Channels** | Amazon SNS Email and public HTTPS webhooks only (avoids India SMS DLT registration delays). | Add DLT-registered SMS / WhatsApp notifications post-hackathon. |

---

<details>
<summary><strong>Quick Start & Deploy (Local 60-Second Setup + AWS SAM / Amplify)</strong></summary>

### 1. Local Setup (Windows PowerShell 5.1)

```powershell
# Backend tests (100% offline, zero AWS credentials)
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\pytest.exe tests/unit -v

# Optional: start local HTTP API v2.0 + EventBridge + DynamoDB + SNS harness
$env:ALLOWED_CORS_ORIGIN = "http://localhost:5173"
# Optional live rail data (never commit your key):
# $env:IRCTC_API_KEY = "<your-irctc-dev-key>"
.\.venv\Scripts\python.exe tests/local_e2e_server.py
```

In a second terminal:

```powershell
cd frontend
npm install
$env:VITE_API_BASE_URL = "http://127.0.0.1:8787"
npm run dev
```

### 2. Local Setup (Bash / macOS / Linux)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest tests/unit -v

# Start local E2E backend
ALLOWED_CORS_ORIGIN="http://localhost:5173" python tests/local_e2e_server.py
```

```bash
cd frontend && npm install
VITE_API_BASE_URL="http://127.0.0.1:8787" npm run dev
```

### 3. AWS CloudShell (SAM) & Amplify Deploy

```bash
# Deploy serverless backend in ap-south-1 (leave contracts/ included in package)
sam build --template-file infra/template.yaml
sam deploy --guided --region ap-south-1 \
  --parameter-overrides AllowedCorsOrigin="https://<your-amplify-domain>" IrctcApiKey="<optional-key>"
```

- **AWS Amplify:** Connect this monorepo with `appRoot: frontend` (keep root `contracts/` accessible for mock imports) and set environment variable `VITE_API_BASE_URL` to the `ApiBaseUrl` stack output.
- **Live smoke test:** `API_BASE_URL="<ApiBaseUrl>" SMOKE_TEST_EMAIL="demo@example.com" python tests/smoke_test.py`

</details>

---

## Repository Structure

```text
KohraConnect/
├── contracts/     # Frozen JSON schemas, sample mocks, and DynamoDB key design
├── engine/        # Pure-Python stdlib Bayesian risk model & 11-corridor backup matcher
├── infra/         # AWS SAM template (ap-south-1, least-privilege IAM, HTTP API v2.0)
├── integration/   # Lambda handlers, irctc.dev & Open-Meteo clients, DDB lock, SNS notifier
├── frontend/      # React + Vite + Tailwind reactive Fog-Mode dashboard (AWS Amplify)
├── tests/         # Offline pytest suite, local HTTP API v2.0 E2E harness, smoke_test.py
├── .env.example   # Documented environment variable names (zero secrets)
├── AI_TOOLS.md    # Mandatory hackathon disclosure of AI coding assistants
├── AGENTS.md      # Workspace ownership & engineering invariant rules
└── LICENSE        # MIT License
```

---

## Team & Disclosures

- **Contributors:** `@sheikhayaan` (Lead — `contracts/`, `integration/`, `tests/`, docs/CI), `@suhaib-ilahi` (`infra/`), `@KavyanshKadyan` (`frontend/`), and Zunaid (`engine/` — see [.github/CODEOWNERS](.github/CODEOWNERS)).
- **Third-Party Data:** Live fog visibility via [Open-Meteo](https://open-meteo.com/) (CC BY 4.0); optional live rail status via [irctc.dev](https://api.irctc.dev).
- **AI Tools Disclosure:** See [AI_TOOLS.md](AI_TOOLS.md). Zero LLMs run inside the KohraConnect runtime.
- **License:** Released under the [MIT License](LICENSE).
