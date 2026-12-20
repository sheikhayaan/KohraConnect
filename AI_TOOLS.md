# AI Coding Tools Used

Per WeMakeDevs x AWS Winter Hacks 2026 submission rules, all AI coding tools used by our team during the December 17–20, 2026 build are disclosed below:

- **Google Antigravity** — development and debugging assistance across monorepo scaffolding, `integration/` Lambda handlers and AWS wiring, `engine/` Bayesian model and deterministic backup matcher tests, `frontend/` dashboard and Three.js hero polish, unit/integration testing (`pytest`, `vitest`), and documentation.
- **Google Gemini** — reasoning, architecture review, mathematical verification, and technical documentation assistance during development.

## Human Review & Runtime Guarantee

- All AI-assisted code, infrastructure templates, tests, and documentation changes were reviewed, executed, and verified by the team before merging to `main`.
- **Zero LLMs run inside the KohraConnect runtime.** Connection survival probabilities, staleness penalties, alert locks, and backup route schedules are computed strictly by deterministic, pure-Python mathematics and static/live rail data.
