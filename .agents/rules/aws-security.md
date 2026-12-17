---
trigger: glob
globs: "infra/**, engine/**, integration/**"
description: "AWS serverless security, idempotency, and Python engine standards."
---
# AWS & Backend Security Rules
- Target region `ap-south-1`. Tag all SAM resources with `Project: KohraConnect` and `Event: WinterHacks2026`.
- Least-privilege IAM only: scope DynamoDB, SNS, and SQS policies to exact resource ARNs (never `Resource: "*"`).
- Use Amazon SNS Email or HTTPS webhook subscriptions (avoid India SMS DLT delays).
- Attach an SQS Dead-Letter Queue (DLQ) to async EventBridge-triggered Lambdas.
- Use Python standard-library `math.erf` for the Bayesian normal CDF so Lambda bundles remain lightweight.
- Never log raw traveler email addresses or webhook URLs.
