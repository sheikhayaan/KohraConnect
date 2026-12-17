# Single-Table DynamoDB Design (`KohraConnectTable`)

**Billing Mode:** `PAY_PER_REQUEST` | **Region:** `ap-south-1` | **SSE:** Enabled

| Item Type | PK | SK | Key Attributes |
| --- | --- | --- | --- |
| Trip State & Lock | `TRIP#<trip_id>` | `STATE` | `trip_config`, `latest_response`, `last_alerted_band`, `alert_epoch`, `sns_message_id`, `duplicate_suppressed_count` |
| Audit Event Row | `TRIP#<trip_id>` | `EVENT#<iso_timestamp>#<trace_id>` | `event`, `band`, `prob`, `detail`, `trace_id` |

## Idempotent Alert Lock Rule

Before calling Amazon SNS on a transition into `RED` (or below `alert_threshold`), execute `UpdateItem` on `(TRIP#<trip_id>, STATE)` with:

```text
ConditionExpression: attribute_not_exists(last_alerted_band) OR last_alerted_band <> :new_band
```

- If `UpdateItem` succeeds: publish to Amazon SNS and store `sns_message_id`.
- If `ConditionalCheckFailedException` is raised: increment `duplicate_suppressed_count`, append a `DUPLICATE_SUPPRESSED` audit row, and do **not** call Amazon SNS.
- Reset latch only when `survival_probability >= alert_threshold + 0.10` (hysteresis).
