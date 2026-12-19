# AI Coding Tools Used

Per WeMakeDevs x AWS Winter Hacks 2026 submission rules, all AI coding tools used by our team during the December 17–20, 2026 build are disclosed below:

- **Google Antigravity** — coding assistance across monorepo scaffolding, `integration/` Lambda handlers and DynamoDB/SNS/EventBridge/`irctc.dev` wiring, `engine/` Bayesian model and 11-corridor backup matcher refinement, `frontend/` reactive Fog-Mode UI polish, unit/E2E/adversarial testing (`pytest`, `vitest`, `smoke_test.py`, 50-case matrix), and documentation review.

## Human Review & Runtime Guarantee

- All AI-assisted code, infrastructure templates, tests, and documentation changes were reviewed, executed, and verified by the team before merging to `main`.
- **Zero LLMs run inside the KohraConnect runtime.** Connection survival probabilities, staleness penalties, alert locks, and backup route schedules are computed strictly by deterministic, pure-Python mathematics and static/live rail data.
