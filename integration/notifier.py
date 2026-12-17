"""Amazon SNS alert notifier (Email / HTTPS webhook only) with PII redaction."""

from __future__ import annotations

import json
from typing import Any

from integration.config import IntegrationConfig, load_config
from integration.logging_utils import StructuredLogger, redact_destination


class NotificationConfigError(RuntimeError):
    """Raised when SNS publishing is attempted without a configured SNS_TOPIC_ARN."""


class AlertNotifier:
    """Publishes idempotent connection risk alerts to Amazon SNS."""

    def __init__(
        self,
        *,
        config: IntegrationConfig | None = None,
        sns_client: Any | None = None,
        logger: StructuredLogger | None = None,
    ) -> None:
        self._config = config or load_config()
        self._sns_client = sns_client
        self._logger = logger or StructuredLogger("kohraconnect.notifier")

    def _get_client(self) -> Any:
        if self._sns_client is None:
            import boto3  # Lazy import so offline unit tests require zero AWS packages.

            self._sns_client = boto3.client("sns", region_name=self._config.aws_region)
        return self._sns_client

    def publish_alert(
        self,
        *,
        trip_id: str,
        trace_id: str,
        trip_config: dict[str, Any],
        risk: dict[str, Any],
        telemetry_health: dict[str, Any],
        backup_routes: list[dict[str, Any]],
        evaluated_at_ist: str,
    ) -> str:
        """Publish an alert via Amazon SNS Email/HTTPS webhook format and return MessageId."""
        topic_arn = self._config.sns_topic_arn
        if not topic_arn:
            raise NotificationConfigError(
                "SNS_TOPIC_ARN environment variable must be set before publishing alerts."
            )

        channel = trip_config.get("alert_channel", {})
        channel_type = str(channel.get("type", "email"))
        if channel_type not in {"email", "webhook"}:
            raise ValueError(f"Unsupported alert channel type for SNS: {channel_type}")

        redacted_dest = redact_destination(channel_type, channel.get("destination"))
        band = risk["band"]
        prob_pct = round(float(risk["survival_probability"]) * 100, 1)

        subject = f"[KohraConnect {band}] Connection Alert ({trip_id})"[:100]
        payload = {
            "trip_id": trip_id,
            "trace_id": trace_id,
            "evaluated_at_ist": evaluated_at_ist,
            "band": band,
            "survival_probability": risk["survival_probability"],
            "confidence_margin": risk["confidence_margin"],
            "predicted_leg1_delay_min": risk["predicted_leg1_delay_min"],
            "net_margin_min": risk["net_margin_min"],
            "telemetry_health": {
                "status": telemetry_health["status"],
                "warnings": telemetry_health["warnings"],
            },
            "backup_routes": backup_routes,
            "summary": (
                f"Trip {trip_id} entered {band} band ({prob_pct}% survival probability). "
                f"Telemetry: {telemetry_health['status']}. "
                f"Deterministic backups available: {len(backup_routes)}."
            ),
        }

        response = self._get_client().publish(
            TopicArn=topic_arn,
            Subject=subject,
            Message=json.dumps(payload, ensure_ascii=False, indent=2),
            MessageAttributes={
                "trip_id": {"DataType": "String", "StringValue": trip_id},
                "trace_id": {"DataType": "String", "StringValue": trace_id},
                "band": {"DataType": "String", "StringValue": band},
                "channel_type": {"DataType": "String", "StringValue": channel_type},
            },
        )
        message_id = str(response["MessageId"])

        self._logger.info(
            "SNS_ALERT_PUBLISHED",
            trace_id=trace_id,
            trip_id=trip_id,
            details={
                "band": band,
                "channel_type": channel_type,
                "destination": redacted_dest,
                "sns_message_id": message_id,
                "backup_count": len(backup_routes),
            },
        )
        return message_id
