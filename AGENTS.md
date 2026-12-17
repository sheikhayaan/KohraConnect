# KohraConnect — Workspace Rules (AWS ap-south-1)

## 1. Strict Folder Ownership (4-Person Team)
- `contracts/` — LEADER ONLY. Frozen JSON schemas, mocks, and DynamoDB PK/SK. Never edit or rename fields without leader PR approval.
- `infra/` — Person 1 (AWS SAM `template.yaml`, DynamoDB, EventBridge, SNS, SQS DLQ, API Gateway).
- `engine/` — Person 2 (Pure Python Bayesian risk model + deterministic backup route matcher).
- `frontend/` — Person 3 (React + Vite + Tailwind for AWS Amplify).
- `integration/` & `tests/` — Person 4 (Lambda glue, EventBridge simulator, pytest, live `smoke_test.py`).

## 2. Non-Negotiable Engineering Invariants
- Never silently default missing/stale weather or train data to 0 delay. Always emit explicit `DEGRADED_STALE` or `UPSTREAM_UNAVAILABLE` and widen uncertainty.
- Alerting must be idempotent: acquire DynamoDB conditional lock (`attribute_not_exists(last_alerted_band) OR last_alerted_band <> :new_band`) before calling Amazon SNS.
- Code computes backup routes deterministically; never let an LLM invent train schedules.
- Correlate every request and EventBridge event with a `trace_id` in structured JSON logs.

## 3. Security & Hackathon Compliance
- Zero hardcoded AWS keys, ARNs, emails, or tokens. Use env vars documented in `.env.example`.
- Redact traveler emails/webhooks in all logs. Validate all inputs server-side (return HTTP 400 on invalid payloads).
- Log every AI coding tool used in `AI_TOOLS.md` (mandatory submission rule).

## 4. Verification Before Any PR
- Backend: `pytest tests/unit -v` must pass in <1s offline with zero AWS credentials.
- Frontend: `cd frontend && npm run build` must pass with zero errors.
