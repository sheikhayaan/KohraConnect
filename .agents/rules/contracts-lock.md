---
trigger: glob
globs: "contracts/**"
description: "Protect frozen API, EventBridge, and DynamoDB contracts."
---
# Frozen Contract Rules
- Do not modify `contracts/schemas/*`, `contracts/mocks/*`, or `contracts/dynamodb_schema.md` unless the Team Leader explicitly approves the PR.
- Any schema change must update all 4 mock files (`green`, `amber_stale`, `red_alert`, `red_duplicate_suppressed`) and pass `pytest tests/unit/test_contracts.py`.
