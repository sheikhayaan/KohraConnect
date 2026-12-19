# KohraConnect

Event-driven winter transit guardian built on AWS (`ap-south-1`) for WeMakeDevs x AWS Winter Hacks 2026. Predicts real-time two-leg connection survival probability (Green / Amber / Red) during North India fog using a freshness-aware Python Bayesian risk engine, EventBridge, Lambda, single-table DynamoDB idempotency locks, Amazon SNS, and AWS Amplify.

## Architecture

```mermaid
flowchart LR
  UI[Amplify Dashboard] -->|POST /trips & /simulate| APIGW[API Gateway]
  APIGW --> SIM[Simulator / API Lambda]
  SIM -->|TelemetryUpdated| EB[Amazon EventBridge]
  EB --> EVAL[Bayesian Risk Engine Lambda]
  EVAL -->|Failed Events| DLQ[SQS Dead-Letter Queue]
  EVAL -->|Conditional Write Lock| DDB[(DynamoDB Single-Table)]
  EVAL -->|Exactly-Once Alert + Backups| SNS[Amazon SNS]
```

## Folder Ownership

- `contracts/` — Frozen JSON schemas, mocks, and DynamoDB schema (Leader only)
- `infra/` — AWS SAM infrastructure (`ap-south-1`)
- `engine/` — Pure Python Bayesian risk model + deterministic backup matcher
- `frontend/` — Single-screen React + Vite + Tailwind UI (Amplify)
- `integration/` — Lambda handlers and EventBridge simulator
- `tests/` — Offline `pytest` unit suite and live endpoint `smoke_test.py`

## Quick Verification

```bash
pip install -r requirements.txt
pytest tests/unit -v
```

## Third-Party Data & Attribution

- Live fog visibility data: Open-Meteo API (CC BY 4.0).
- AI coding tools used are documented in `AI_TOOLS.md`.
