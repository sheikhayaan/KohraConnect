<img src="docs/assets/kohraconnect-logo.jpg" alt="KohraConnect logo" width="68" align="left" />

# KOHRA CONNECT

**Smarter Railway Connections. Safer Winter Journeys.**

An event-driven railway connection guardian that estimates two-leg journey survival during winter disruptions using live railway telemetry, weather visibility, uncertainty-aware prediction, and intelligent recovery alerts — built for **WeMakeDevs × AWS Winter Hacks 2026**.

<br clear="left" />

[![Event](https://img.shields.io/badge/WeMakeDevs_x_AWS-Winter_Hacks_2026-0b0f14?style=flat-square&logo=amazonaws&logoColor=F59E0B)](https://github.com/sheikhayaan/KohraConnect)
[![AWS Region](https://img.shields.io/badge/AWS-ap--south--1-1e293b?style=flat-square&logo=amazonaws&logoColor=F59E0B)](infra/template.yaml)
[![Backend](https://img.shields.io/badge/Python_3.11-Pure_Stdlib_Engine-0f172a?style=flat-square&logo=python&logoColor=38BDF8)](engine/risk_model.py)
[![Frontend](https://img.shields.io/badge/React_18_%2B_Three.js-Vite_6-0f172a?style=flat-square&logo=react&logoColor=38BDF8)](frontend/package.json)
[![Tests](https://img.shields.io/badge/Checks-56_Pytest_%7C_17_Vitest-10b981?style=flat-square)](#testing-and-engineering-validation)
[![License](https://img.shields.io/badge/License-MIT-334155?style=flat-square)](LICENSE)

> **Quick Nav:** [Live Links](#live-deployment--demo-ap-south-1) · [Problem](#problem--why-kohra-connect) · [Solution](#solution--what-we-built) · [How It Works](#how-it-works) · [AWS Architecture](#aws-architecture) · [Prediction Engine](#prediction-engine) · [Live Telemetry](#live-data-and-telemetry) · [Frontend UX](#frontend-and-user-experience) · [Demo & Gallery](#screenshots) · [Setup & Deploy](#setup-and-deployment) · [Team](#team)

## Live Deployment & Demo (`ap-south-1`)

| Surface | Live Endpoint / Resource | Status |
|---|---|---|
| **Live Frontend (AWS Amplify)** | https://kohraconnect.amplify.app | Live (`kohraconnect`, `ap-south-1`) |
| **Live Backend API (Lambda Function URL)** | https://2cfftid4tciuxhsloeb7gljovu0zozse.lambda-url.ap-south-1.on.aws | Live (`kohraconnect-api`, `ap-south-1`) |
| **Demo Video (`< 3 min`, YouTube)** | `[Add after YouTube upload — Target duration < 3 minutes]` | Pending upload |
| **Repository** | https://github.com/sheikhayaan/KohraConnect | Active |

> **Live Infrastructure Overview (`ap-south-1` Mumbai):** Full stack deployed and verified live across AWS Amplify (`kohraconnect`), two Python 3.12 AWS Lambda functions (`kohraconnect-api` via Function URL and `kohraconnect-evaluator`), Amazon EventBridge (`KohraConnectTelemetryRule`), Amazon DynamoDB (`kohraconnect-trips`, `PK`/`SK` On-Demand with conditional locks), and Amazon SNS (`KohraConnectAlerts`, verified email delivery with SHA-256 `destination_hash` `FilterPolicy`). [`infra/template.yaml`](infra/template.yaml) provides the complete reproducible AWS SAM IaC definition (also provisioning Amazon API Gateway HTTP API v2.0 and an Amazon SQS DLQ).

---

## Problem — Why KohraConnect?

Every winter across North India's high-density rail corridors (`NDLS → CNB → BSB / LKO / PRYJ / PNBE`), radiation fog triggers cascading delays. Passengers booking two-leg rail journeys frequently miss onward trains because single-train trackers only show a point delay number rather than whether the **full connection** remains viable.

| Real-World Failure Mode | Why Traditional Delay Apps Mislead Passengers |
|---|---|
| **Winter fog & collapsing visibility** | Visibility drops below 150 m across the Indo-Gangetic plain, stretching tail delay risk nonlinearly. |
| **Dynamic inbound delays** | Moderate delays compound rapidly during congestion, erasing tight station transfer margins. |
| **Stale or missing telemetry** | Silently treating missing weather or an hour-old ping as `0` delay creates dangerous false green signals. |
| **Insufficient transfer buffers** | A 10-minute walk for a solo traveler is unrealistic for luggage, elderly passengers, or terminal changes. |
| **Lack of actionable recovery** | Telling a passenger they missed a train without ranked onward alternatives leaves them stranded. |
| **Alert fatigue & duplicate spam** | Re-evaluating repeated telemetry pings dispatches noisy duplicate alerts for the same disruption. |

**KohraConnect evaluates the complete connection under explicit uncertainty — not just the clock delay of a single train.**

---

## Solution — What We Built

KohraConnect turns raw, imperfect winter telemetry into a single calibrated decision surface backed by event-driven AWS alerting:

1. **Two-leg connection survival estimation** combining scheduled transfer slack, inbound delay posterior, and traveler profile buffer.
2. **`GREEN` / `AMBER` / `RED` risk classification** governed by configurable alert thresholds and hysteresis reset rules.
3. **Freshness-aware telemetry health** explicitly distinguishing `HEALTHY`, `DEGRADED_STALE`, and `UPSTREAM_UNAVAILABLE` states.
4. **Uncertainty bounds (`±confidence_margin`)** around survival probability that automatically widen as train pings age or feeds drop out.
5. **Winter fog visibility integration** pulling station visibility from Open-Meteo across Northern railway hubs.
6. **Passenger-aware transfer requirements** across `solo_light`, `luggage_elderly`, and `terminal_change` buffer profiles.
7. **Curated alternative train & contingency recommendations** matched deterministically across 11 North India corridors (zero LLM schedule hallucination).
8. **Duplicate-proof alert processing** enforced by Amazon DynamoDB conditional writes before Amazon SNS dispatch.
9. **Disruption & recovery simulation** with reproducible `clear_morning`, `patchy_telemetry`, `dense_fog_crisis`, and `replay_duplicate` scenarios.
10. **Interactive dark-slate Fog-Mode dashboard + 3D Three.js corridor intro** translating Bayesian risk and AWS event locks into clear visual telemetry.

---

## How It Works

```text
  1. Select two-leg journey, stations, transfer profile & SNS channel
        │
        ▼
  2. Fetch live Open-Meteo visibility + optional irctc.dev train delay
        │
        ▼
  3. Assess telemetry freshness (HEALTHY / DEGRADED_STALE / UPSTREAM_UNAVAILABLE)
        │
        ▼
  4. Pure-Python Bayesian model computes delay posterior, uncertainty halo & survival %
        │
        ▼
  5. Classify band (GREEN / AMBER / RED) + match deterministic backup routes
        │
        ├──▶ Band >= threshold ──▶ Reset armed lock if >= threshold + 0.10
        │
        └──▶ Band == RED ──▶ EventBridge ─▶ DynamoDB Conditional Lock
                                               ├── Acquired ──▶ Amazon SNS Alert
                                               └── Conflict ──▶ Suppress Duplicate
```

1. Passenger configures Leg 1 (inbound), transfer hub, Leg 2 (connecting), transfer profile, and alert destination.
2. Backend retrieves Open-Meteo fog visibility and optional `irctc.dev` train status (server-side only).
3. Telemetry assessment stamps explicit staleness/unavailability warnings without fabricating `0` delay.
4. Prediction engine evaluates transfer slack against the Normal-Normal fog-weighted delay posterior and transfer jitter.
5. Engine outputs calibrated `survival_probability` (`[0.01, 0.99]`) and widened `±confidence_margin`.
6. Classifier assigns `GREEN`, `AMBER`, or `RED` relative to `alert_threshold` and `hysteresis_reset_threshold`.
7. Simulated or updated `TelemetryUpdated` events flow through Amazon EventBridge to the async evaluator Lambda.
8. DynamoDB conditional update (`attribute_not_exists(last_alerted_band) OR last_alerted_band <> :new_band`) blocks repeat SNS alerts.
9. Deterministic backup matcher surfaces verified onward rail/bus/cab recovery options alongside signed safety margins.

---

## AWS Architecture

### Serverless Event-Driven Pipeline (`ap-south-1` Live + SAM IaC)

```mermaid
flowchart LR
  UI["Passenger Dashboard (AWS Amplify: kohraconnect)"] -->|"HTTPS JSON + CORS"| ENTRY["Lambda Function URL / SAM API Gateway HTTP API"]
  ENTRY --> API["ApiFunction (Lambda: kohraconnect-api)"]
  API -->|"Live Fog Visibility"| OMET["Open-Meteo API"]
  API -->|"Optional Live Rail & Board"| IRCTC["irctc.dev API"]
  API -->|"Baseline Risk Eval"| ENG["Pure-Python Bayesian Engine"]
  API -->|"Create / Read State"| DDB["Amazon DynamoDB (kohraconnect-trips)"]
  API -->|"Auto-Subscribe (destination_hash FilterPolicy)"| SNS["Amazon SNS (KohraConnectAlerts)"]
  API -->|"PutEvents: TelemetryUpdated"| EB["Amazon EventBridge (KohraConnectTelemetryRule)"]
  EB -->|"Rule Match + Retries"| EVAL["EvaluatorFunction (Lambda: kohraconnect-evaluator)"]
  EVAL -->|"SAM IaC DLQ"| DLQ["Amazon SQS DLQ (infra/template.yaml)"]
  EVAL -->|"Risk + Backup Match"| ENG
  EVAL -->|"Conditional Lock & Audit Rows"| DDB
  EVAL -->|"Publish Alert (MessageAttributes)"| SNS
  API -.->|"Structured trace_id JSON Logs"| CW["Amazon CloudWatch Logs"]
  EVAL -.->|"Structured trace_id JSON Logs"| CW
```

### Alert Lock & Hysteresis State Machine

```mermaid
stateDiagram-v2
  state "NONE (Armed)" as NONE
  state "RED (Alert Dispatched, epoch +1)" as RED
  state "Locked (ConditionalCheckFailedException -> Suppressed)" as SUPP

  [*] --> NONE
  NONE --> RED: "survival_probability < alert_threshold"
  RED --> SUPP: "Duplicate / repeated RED update"
  SUPP --> SUPP: "duplicate_suppressed_count +1"
  RED --> NONE: "survival_probability >= alert_threshold + 0.10"
  SUPP --> NONE: "survival_probability >= alert_threshold + 0.10"
```

### AWS Services Breakdown (`ap-south-1`)

| Service | Live `ap-south-1` Resource / SAM IaC (`infra/template.yaml`) | Why & How It Communicates |
|---|---|---|
| **AWS Lambda** | **Live:** `kohraconnect-api` (Function URL, Python 3.12) & `kohraconnect-evaluator` (Python 3.12)<br>**SAM IaC:** `KohraConnectApi` & `KohraConnectEvaluator` (Python 3.11, 256 MB, 30s) | Decouples synchronous trip/proxy API requests from asynchronous EventBridge risk evaluation and alerting. |
| **Amazon EventBridge** | **Live:** `KohraConnectTelemetryRule`<br>**SAM IaC:** `KohraConnectBus` + `KohraConnectTelemetryUpdatedRule` | Matches `source: kohraconnect.simulator`, `detail-type: TelemetryUpdated` and invokes `kohraconnect-evaluator`. |
| **Amazon DynamoDB** | **Live:** `kohraconnect-trips` (`PK`/`SK`, On-Demand)<br>**SAM IaC:** `KohraConnectTable` (`PAY_PER_REQUEST`, SSE enabled) | Stores `TRIP#<trip_id> / STATE`, conditional alert locks, and `EVENT#<iso_timestamp>#<trace_id>` audit rows. |
| **Amazon SNS** | **Live:** `KohraConnectAlerts` (real verified email delivery)<br>**SAM IaC:** `KohraConnectSnsTopic` (`KohraConnectAlerts`) | Sends Email / public HTTPS alerts filtered per passenger using 128-bit `destination_hash` subscription `FilterPolicy`. |
| **AWS Amplify** | **Live:** `kohraconnect` (`https://kohraconnect.amplify.app`, `appRoot: frontend`) | Hosts and serves the Vite/React single-screen dashboard pointed at the live backend endpoint. |
| **Amazon CloudWatch** | Scoped `/aws/lambda/*` IAM log policies | Records structured JSON logs correlated by `trace_id` and `trip_id` with all emails and webhook URLs redacted. |
| **AWS IAM** | Dedicated `ApiFunctionRole` & `EvaluatorFunctionRole` | Enforces resource-scoped least privilege across DynamoDB, EventBridge, SNS, SQS, and CloudWatch Logs. |
| **Amazon API Gateway & SQS DLQ** | **SAM IaC (`infra/template.yaml`):** `KohraConnectHttpApi` (HTTP API v2.0) & `KohraConnectDlq` | Complete IaC packaging adding HTTP API v2.0 CORS routing and dead-letter queueing for failed evaluation events. |
| **AWS CloudFormation / SAM** | `infra/template.yaml` (`AWSTemplateFormatVersion: 2010-09-09`) | Provides the full one-command reproducible SAM stack with `AllowedCorsOrigin` and `NoEcho` `IrctcApiKey` parameters. |

### Reliability, Privacy & Security Guarantees

- **Idempotent Conditional Lock:** Before publishing to SNS on `RED`, [`integration/repository.py`](integration/repository.py) runs DynamoDB `UpdateItem` with `ConditionExpression: "attribute_not_exists(last_alerted_band) OR last_alerted_band <> :new_band"`. Repeat updates catch `ConditionalCheckFailedException`, increment `duplicate_suppressed_count`, append a `DUPLICATE_SUPPRESSED` audit row, and skip SNS completely.
- **Alert Hysteresis (`+0.10` Reset Band):** Once locked in `RED`, [`integration/evaluator_handler.py`](integration/evaluator_handler.py) resets `last_alerted_band` to `"NONE"` only when `survival_probability >= min(1.0, alert_threshold + 0.10)`, stopping oscillation spam near the boundary.
- **SHA-256 `destination_hash` Isolation:** On `POST /trips`, [`integration/notifier.py`](integration/notifier.py) subscribes each eligible Email/HTTPS destination with `FilterPolicy: {"destination_hash": [<sha256_prefix_32>]}` and publishes matching `MessageAttributes` so passengers never receive each other's alerts.
- **SSRF & RFC-2606 Guardrails:** Auto-subscribe blocks `http://`, `localhost`, `.local`, `.internal`, loopback/private/link-local IPs (such as `169.254.169.254`), and RFC-2606 domains (`example.com`, `.test`, `.invalid`).
- **Least-Privilege IAM & Secret Protection:** Zero `Resource: "*"` statements exist in [`infra/template.yaml`](infra/template.yaml); `IrctcApiKey` uses `NoEcho: true`, is excluded from CloudFormation `Outputs`, and never reaches browser bundles. Logs redact emails (`a***@example.com`) and strip webhook paths/queries.

---

## Prediction Engine

The prediction core inside [`engine/`](engine/) runs **100% on the Python 3.11 standard library** (`math`, `datetime`, `dataclasses`, `types`) — zero `numpy`/`scipy`/`pandas`, zero network I/O, and zero LLMs.

### Verified Mathematical Design (`engine/risk_model.py`, `engine/config.py`)

- **Conjugate Normal-Normal Delay Posterior:** Selects a North India winter fog prior `(mu_prior_min, sigma_prior_min)` from `fog_visibility_m`:
  - **Clear (`>= 800 m`):** `mu = 6.0`, `sigma = 9.5`
  - **Light Mist (`400–799 m`):** `mu = 12.0`, `sigma = 10.5`
  - **Moderate Fog (`150–399 m`):** `mu = 24.0`, `sigma = 11.5`
  - **Dense Fog (`< 150 m`):** `mu = 52.0`, `sigma = 32.0`
  - **Unknown Visibility (`None`):** Conservative `mu = 32.0`, `sigma = 24.0`
- **Freshness-Weighted Observation Noise (`observation_sigma`):** Precision scales down continuously as `train_ping_age_sec` grows: `7.5` (`<= 300s` fresh) → `9.5` (`900s`) → `11.5` (`1800s`) → up to `22.0` (`> 1800s`), and `26.0` under `UPSTREAM_UNAVAILABLE`.
- **Heavy-Tail Disruption Scale Mixture (`math.erf`):** Computes survival probability using a 2-component Normal scale mixture (`0.84 * normal_cdf(z) + 0.16 * normal_cdf(z / 6.0)`) clamped cleanly inside `[0.01, 0.99]` (`1%–99%`) so extreme tails remain realistic.
- **No Silent Optimism Invariant:** Missing/non-finite delays or stale pings (`> 900s`) NEVER default to `0` delay or `HEALTHY`; they trigger `DEGRADED_STALE` or `UPSTREAM_UNAVAILABLE` and widen `confidence_margin` (`0.02` up to `0.50`).

### Transfer Profiles & Classification Thresholds

| Transfer Profile | Required Buffer | Transfer Jitter (`σ_transfer`) |
|---|---:|---:|
| `solo_light` | 10 min | 3.5 min |
| `luggage_elderly` | 18 min | 5.5 min |
| `terminal_change` | 32 min | 8.5 min |

Classification relative to per-trip `alert_threshold` (schema bounds `0.30–0.90`, default `0.60`) and `hysteresis_reset_threshold = min(1.0, alert_threshold + 0.10)` (default `0.70`):

| Band | Condition (`engine/risk_model.py`) | Operational Meaning |
|---|---|---|
| <kbd>GREEN</kbd> | `survival_probability >= hysteresis_reset_threshold` | Safe connection margin; resets any active alert lock. |
| <kbd>AMBER</kbd> | `alert_threshold <= survival_probability < hysteresis_reset_threshold` | Caution / hysteresis buffer zone; monitors uncertainty closely. |
| <kbd>RED</kbd> | `survival_probability < alert_threshold` | Critical risk; triggers DynamoDB conditional lock & SNS alert. |

### Frozen JSON Contracts ([`contracts/schemas/`](contracts/schemas/))

Both schemas enforce `additionalProperties: false` and strict IST (`+05:30`) timestamps.

<details>
<summary><strong>Sample TripRequest &amp; RED Alert TripResponse Payloads</strong></summary>

**Input (`TripRequest` — validated against `trip_request.schema.json`):**

```json
{
  "traveler_name": "Aarav Sharma",
  "alert_channel": { "type": "email", "destination": "aarav@example.com" },
  "alert_threshold": 0.6,
  "transfer_profile": "luggage_elderly",
  "leg1": {
    "train_no": "12302",
    "origin": "NDLS",
    "destination": "CNB",
    "scheduled_arrival_ist": "2026-12-18T21:30:00+05:30"
  },
  "leg2": {
    "train_no": "12560",
    "origin": "CNB",
    "destination": "BSB",
    "scheduled_departure_ist": "2026-12-18T22:15:00+05:30"
  }
}
```

**Output excerpt (`contracts/mocks/red_alert.json` — validated against `trip_response.schema.json`):**

```json
{
  "trip_id": "trip_9f82a1",
  "trace_id": "req_1003rd",
  "mode": "SIMULATION",
  "evaluated_at_ist": "2026-12-18T19:45:00+05:30",
  "risk": {
    "survival_probability": 0.31,
    "confidence_margin": 0.11,
    "band": "RED",
    "alert_threshold": 0.6,
    "hysteresis_reset_threshold": 0.7,
    "estimated_transfer_buffer_min": 18,
    "predicted_leg1_delay_min": 52,
    "net_margin_min": -25
  },
  "telemetry_health": {
    "status": "DEGRADED_STALE",
    "fog_visibility_m": 80,
    "fog_reading_age_sec": 240,
    "train_ping_age_sec": 2280,
    "warnings": ["Train 12302 last GPS ping is 38 mins old; uncertainty band widened."]
  },
  "backup_routes": [
    {
      "rank": 1,
      "mode": "TRAIN",
      "service_id": "14116",
      "departure_ist": "2026-12-18T23:40:00+05:30",
      "arrival_ist": "2026-12-19T05:10:00+05:30",
      "verified_margin_min": 60,
      "recovery_note": "Confirmed 60-min buffer even under current 52-min Leg 1 delay."
    }
  ]
}
```

</details>

---

## Live Data and Telemetry

| Feed | Integration Module | Capabilities & Safety Boundaries |
|---|---|---|
| **Open-Meteo Weather API** | [`integration/telemetry.py`](integration/telemetry.py) | Fetches live meter visibility (`3.0s` timeout) for 8 configured stations (`NDLS`, `CNB`, `BSB`, `LKO`, `PRYJ`, `PNBE`, plus `AGC` & `DDU`). Timeouts or missing fields emit `UPSTREAM_UNAVAILABLE` and widen uncertainty. |
| **irctc.dev API** *(unofficial third-party API)* | [`integration/irctc_client.py`](integration/irctc_client.py) | Optional `urllib.request` client (`4.5s` timeout, `1 MiB` response cap, server-side `IRCTC_API_KEY` header only). Powers live train running status (`/live/train/{train_no}`), station board (`/live/station/{code}`), station autocomplete (`/live/stations`), and onward train search (`/live/search`). |

> **Honest Data Disclaimer:** `irctc.dev` is an unofficial third-party railway API with no guaranteed uptime SLA — it is not official Indian Railways or CRIS infrastructure, and KohraConnect does not perform direct locomotive GPS hardware tracking. When `IRCTC_API_KEY` is unset or `irctc.dev` fails, the backend marks live proxies honestly as `disabled`/`unavailable` without inventing fake schedules or `0` delay.

---

## Frontend and User Experience

Built with **React 18, TypeScript, Vite 6, Tailwind CSS v4, Zod, React Hook Form, React Query, and Three.js** inside [`frontend/`](frontend/).

- **Cinematic 3D Corridor Intro (`FogFlythroughHero.tsx` & `indiaOutline.ts`):** Procedural Three.js scene (capped `devicePixelRatio <= 1.5`, zero external assets) featuring an electrified WAP-7 locomotive + 3 lit LHB coaches, 25 kV catenary portals & contact spark, volumetric headlight cones, drifting fog + 240 mist motes active at `scroll = 0`, and a 4-act scroll flight rising to an overhead 3D India map plotting the 6 fog-belt hubs (`NDLS`, `CNB`, `LKO`, `PRYJ`, `BSB`, `PNBE`). Includes an immediate `Open Live Monitor →` skip button and CSS fallback if WebGL is unavailable.
- **Two-Leg Journey Setup (`JourneyForm.tsx`):** Station autocomplete across Indian Railways hubs, 4 quick transfer hub chips (`CNB`, `BSB`, `LKO`, `PRYJ`), live `Find trains` pickers for **both** Leg 1 and Leg 2 with automatic overnight `+1 day` rollover (`+45m layover`, `+5h 50m layover (next day)`), shortest realistic layover sorting, and auto-bump if Leg 1 arrival shifts past Leg 2 departure.
- **Fog-Reactive Dashboard (`SurvivalRiskCard.tsx`, `FogOverlay.tsx`, `AmbientBandBackdrop.tsx`):** SVG survival probability arc with translucent `±confidence_margin` uncertainty halo, dynamic CSS mist density tied to `fog_visibility_m`, band-reactive ambient glow, `FreshnessChips` + `DegradedBanner`, `ConnectionTimeline` net-margin runway bar, `LiveStationBoard`, deterministic `BackupRoutesPanel` (11 curated corridors), `AlertStatePanel` + `AuditTimeline`, and a 4-scenario EventBridge `SimulatorToolbar` + `PipelineMicroTracker`.

---

## Screenshots

No static UI screenshots are committed yet (optional visual captures are planned alongside the demo video upload). Committed visual assets currently include [`docs/assets/kohraconnect-logo.jpg`](docs/assets/kohraconnect-logo.jpg) and [`frontend/public/favicon.svg`](frontend/public/favicon.svg).

**Optional Capture List (Alongside Demo Video):**
- Main dashboard & 3D fog corridor landing view (`https://kohraconnect.amplify.app`)
- `GREEN` connection baseline gauge vs. `AMBER` stale telemetry & widened uncertainty halo
- `RED` dense fog disruption with negative net margin runway & ranked `14116` / `12582` backup options
- Live `ap-south-1` AWS Console evidence (`kohraconnect-api`, `kohraconnect-evaluator`, `kohraconnect-trips`, `KohraConnectAlerts`) & delivered SNS confirmation/alert email
- `AlertStatePanel` showing `Locked (suppressed)` with `ConditionalCheckFailedException` audit entry

---

## Demo Video

### **KohraConnect — Live AWS Demo**

> **Demo URL:** `[Add after YouTube upload — Target duration < 3 minutes]`

**Walkthrough Scope:**
- Complete two-leg journey setup (`NDLS → CNB → BSB` + station/train search + passenger profile buffers).
- Live state progression across **GREEN → AMBER (stale uncertainty) → RED (dense fog crisis)**.
- Missing/stale telemetry handling without silent zeroing.
- Event-driven duplicate alert suppression via DynamoDB conditional lock (`ConditionalCheckFailedException`).
- Deterministic backup rail recommendations (`14116`, `12582`) and AWS serverless stack architecture.

---

## Tech Stack

| Layer | Technologies Used |
|---|---|
| **Frontend** | React 18, TypeScript 5.6, Vite 6, Tailwind CSS v4, Three.js (`0.187`), React Hook Form, Zod, TanStack React Query, Lucide Icons |
| **Backend & Prediction** | Python 3.12 (live Lambdas) / Python 3.11 (SAM & local dev), Pure-Python Stdlib Bayesian Engine (`engine/`), `jsonschema` 4.23, `boto3` |
| **AWS Infrastructure** | Amazon API Gateway (HTTP API v2.0), AWS Lambda, Amazon EventBridge, Amazon DynamoDB, Amazon SNS, Amazon SQS (DLQ), AWS IAM, Amazon CloudWatch Logs, AWS SAM / CloudFormation, AWS Amplify |
| **External Data APIs** | Open-Meteo Visibility Forecast API, `irctc.dev` Railway API (optional server-side key) |
| **Testing & CI** | `pytest` 8.3.4, `vitest` 2.1.8, Testing Library (`@testing-library/react`, `user-event`), `jsdom`, GitHub Actions |

---

## Repository Structure

```text
KohraConnect/
├── .github/
│   ├── workflows/ci.yml           # GitHub Actions CI (pytest + frontend Vite build)
│   └── CODEOWNERS                 # Team ownership boundaries per module
├── contracts/                     # FROZEN JSON schemas, sample mocks & DynamoDB schema
│   ├── dynamodb_schema.md         # Single-table PK/SK + conditional lock spec
│   ├── mocks/                     # green.json, amber_stale.json, red_alert.json, red_duplicate_suppressed.json
│   └── schemas/                   # trip_request, trip_response, telemetry_event Draft 2020-12 schemas
├── docs/
│   └── assets/kohraconnect-logo.jpg
├── engine/                        # Pure-Python stdlib Bayesian risk model & 11-corridor matcher
│   ├── config.py                  # Fog priors, staleness thresholds, transfer profiles, curated corridors
│   ├── risk_model.py              # math.erf 2-component scale mixture + freshness uncertainty
│   ├── risk_engine.py             # Top-level evaluate_trip orchestration
│   └── backup_matcher.py          # Deterministic onward recovery ranker
├── infra/
│   └── template.yaml              # AWS SAM template (ap-south-1, least-privilege IAM, HTTP API v2.0)
├── integration/                   # Lambda handlers & AWS/external adapters
│   ├── api_handler.py             # HTTP API v2.0 handler + input validation + CORS
│   ├── evaluator_handler.py       # EventBridge consumer + lock acquisition + hysteresis reset
│   ├── repository.py              # DynamoDB client + Decimal roundtrip + offline InMemory fake
│   ├── notifier.py                # SNS destination_hash FilterPolicy subscriber & PII-redacted publisher
│   ├── telemetry.py               # Open-Meteo fetcher + 4 simulator scenario builders
│   ├── irctc_client.py            # Optional stdlib irctc.dev API client
│   └── validation.py              # JSON Schema validator & timestamp/corridor checks
├── frontend/                      # React + Vite + Tailwind + Three.js application
│   └── src/
│       ├── components/            # Hero (3D train & India map), JourneyForm, Dashboard, Alerts, Simulator
│       ├── hooks/                 # Trip workflow polling & local storage context
│       ├── services/              # Fetch API client & Zod-validated trip service
│       ├── utils/                 # IST validation, overnight rollover, formatting
│       └── tests/                 # Vitest + Testing Library unit & integration UI tests
├── tests/
│   ├── local_e2e_server.py        # Offline HTTP API v2.0 + EventBridge + DDB + SNS local runner
│   ├── smoke_test.py              # Live deployed AWS API smoke verification script
│   └── unit/                      # test_contracts, test_engine, test_integration, test_e2e_local
├── .env.example                   # Documented environment variable keys (zero secrets)
├── AGENTS.md                      # Engineering invariants & directory ownership rules
├── AI_TOOLS.md                    # Mandatory hackathon AI assistant disclosure
├── LICENSE                        # MIT License
└── requirements.txt               # Python runtime/test dependencies (pytest, jsonschema)
```

---

## Setup and Deployment

### Prerequisites

- Python `3.11+`
- Node.js `20+` and `npm`
- Optional for live AWS deployment: AWS CLI, AWS SAM CLI, and an AWS account targeting `ap-south-1`

### 1. Clone & Local Offline Development (No AWS Credentials Needed)

```bash
git clone https://github.com/sheikhayaan/KohraConnect.git
cd KohraConnect
```

**Backend setup & unit tests (Bash / macOS / Linux):**

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest tests/unit -v
```

**Backend setup & unit tests (Windows PowerShell 5.1):**

```powershell
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\pytest.exe tests/unit -v
```

**Run local simulated AWS server (`tests/local_e2e_server.py`) + Frontend (`Vite`):**

```powershell
# Terminal 1 — Local HTTP API v2.0 + EventBridge + DynamoDB + SNS simulator
$env:ALLOWED_CORS_ORIGIN = "http://localhost:5173"
# Optional live rail data (server-side only; never commit keys):
# $env:IRCTC_API_KEY = "<your-irctc-dev-key>"
.\.venv\Scripts\python.exe tests/local_e2e_server.py

# Terminal 2 — React + Three.js Frontend
cd frontend
npm install
$env:VITE_API_BASE_URL = "http://127.0.0.1:8787"
npm run dev
```

*Note: On platforms setting `PORT` in the environment, `tests/local_e2e_server.py` automatically binds to `0.0.0.0:$PORT`; locally without `PORT`, it binds safely to `127.0.0.1:8787`.*

### 2. Environment Variables (`.env.example`)

| Variable | Side | Purpose |
|---|---|---|
| `AWS_REGION` | Backend / SAM | Target region (defaults to `ap-south-1`; automatically injected on AWS Lambda). |
| `DYNAMODB_TABLE_NAME` | Backend / SAM | DynamoDB single table name (`KohraConnectTable`). |
| `EVENT_BUS_NAME` | Backend / SAM | Custom EventBridge bus name (`KohraConnectBus`). |
| `SNS_TOPIC_ARN` | Backend / SAM | Amazon SNS topic ARN for Email/HTTPS alerts. |
| `ALLOWED_CORS_ORIGIN` | Backend / SAM | Explicit frontend origin (trailing `/` automatically trimmed). |
| `IRCTC_API_KEY` | Backend Only *(optional)* | Server-side key for `api.irctc.dev` (`NoEcho: true` in SAM; never exposed to `frontend/`). |
| `VITE_API_BASE_URL` | Frontend | Base URL of local server or deployed `ApiBaseUrl` (omit to use browser mock fallback). |

### 3. Live AWS `ap-south-1` & SAM / Amplify Deployment

Our live hackathon environment runs in `ap-south-1` at [`https://kohraconnect.amplify.app`](https://kohraconnect.amplify.app) (AWS Amplify) → [`https://2cfftid4tciuxhsloeb7gljovu0zozse.lambda-url.ap-south-1.on.aws`](https://2cfftid4tciuxhsloeb7gljovu0zozse.lambda-url.ap-south-1.on.aws) (`kohraconnect-api` Function URL). To reproduce the full stack with API Gateway HTTP API v2.0 + SQS DLQ via AWS SAM:

```bash
# 1. Build and deploy backend stack to ap-south-1
sam build --template-file infra/template.yaml
sam deploy --guided --region ap-south-1 \
  --parameter-overrides AllowedCorsOrigin="https://kohraconnect.amplify.app" IrctcApiKey="<optional-key>"

# 2. Verify live backend endpoint with smoke_test.py
API_BASE_URL="https://2cfftid4tciuxhsloeb7gljovu0zozse.lambda-url.ap-south-1.on.aws" \
  SMOKE_TEST_EMAIL="your-verified-inbox@domain.com" \
  python tests/smoke_test.py
```

- **AWS Amplify Hosting:** Connect this GitHub repository, set `appRoot` to `frontend` (keeping root `contracts/` available in the monorepo for shared schema/mock references), and configure `VITE_API_BASE_URL` to the live Function URL or SAM `ApiBaseUrl` output.

---

## Testing and Engineering Validation

All offline backend, frontend, build, and local HTTP API lifecycle checks below were executed directly in this repository:

| Check | Command | Latest Observed Result |
|---|---|---|
| **Backend unit, contract & local E2E tests** | `pytest tests/unit -v` | **56 passed** in 1.44s (`test_contracts` 6, `test_e2e_local` 4, `test_engine` 22, `test_integration` 24) |
| **Frontend unit & UI interaction tests** | `cd frontend && npm test -- --run` | **17 passed (3 files)** (`mockService` 1, `validation` 5, `JourneyDashboard` 11) |
| **Frontend TypeScript & production build** | `cd frontend && npm run build` | **0 errors** (`tsc -b && vite build`, 1,674 modules transformed) |
| **CI pipeline** | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Runs `pytest tests/unit -v` + `npm ci && npm run build` on `main` |
| **Live AWS endpoint smoke script** | `tests/smoke_test.py` | End-to-end health, simulation & idempotency check script against `API_BASE_URL` |

---

## Team

| Role | Contributor | Ownership Scope | GitHub |
|---|---|---|---|
| **Project Lead** | `@sheikhayaan` | Frozen Contracts, Integration Lambdas, Testing & Docs | [github.com/sheikhayaan](https://github.com/sheikhayaan) |
| **Infrastructure / AWS** | `@suhaib-ilahi` | AWS SAM Template, IAM Roles, DynamoDB, EventBridge, SNS, SQS | [github.com/suhaib-ilahi](https://github.com/suhaib-ilahi) |
| **Prediction Engine** | `@mohd-Zunaid` | Pure-Python Bayesian Risk Engine & Deterministic Backup Matcher | [github.com/mohd-Zunaid](https://github.com/mohd-Zunaid) |
| **Frontend** | `@KavyanshKadyan` | React Dashboard, Fog-Mode UX & 3D Three.js Visualization | [github.com/KavyanshKadyan](https://github.com/KavyanshKadyan) |

---

## AI Tools and Transparency

In accordance with WeMakeDevs × AWS Winter Hacks 2026 rules and [`AI_TOOLS.md`](AI_TOOLS.md):

- **Google Antigravity** — development assistance for workspace scaffolding, AWS integration handlers, frontend dashboard components, 3D visualization polish, unit/integration testing, and documentation review.
- **Google Gemini** — architectural reasoning, probability model verification, debugging assistance, and technical writing support.

All code, infrastructure templates, tests, and documentation were reviewed and verified by the team. **Zero LLMs run inside the KohraConnect runtime** — survival scores, uncertainty bounds, alert locks, and backup routes are computed deterministically.

---

## Future Roadmap

Planned post-hackathon enhancements *(not yet implemented)*:

- **Expanded rail corridor coverage:** Grow beyond the 11 curated North India corridors to nationwide junction hubs.
- **Historical winter delay calibration:** Tune corridor-specific fog priors from multi-winter historical arrival logs.
- **Authorized CRIS / NTES telemetry feeds:** Replace best-effort unofficial feeds with official railway APIs under the frozen `TelemetryEvent` contract.
- **Multi-day & weather-radar disruption forecasting:** Incorporate synoptic fog persistence windows along upstream route segments.
- **Passenger notification preferences:** Add India DLT-compliant SMS and WhatsApp alerting channels alongside SNS Email/HTTPS.
- **Mobile-first proactive monitoring:** Add push notifications and background journey re-evaluation schedules.
- **Live seat-aware recovery optimization:** Pair deterministic backup train matching with real-time seat/PNR availability before rebooking.

---

<div align="center">

Released under the [MIT License](LICENSE) · Built for **WeMakeDevs × AWS Winter Hacks 2026** (`ap-south-1`)

</div>
