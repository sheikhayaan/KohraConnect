"""Amazon SNS alert notifier and isolated auto-subscription with PII redaction."""

from __future__ import annotations

import hashlib
import ipaddress
import json
from typing import Any
from urllib.parse import urlparse, urlsplit, urlunsplit

from integration.config import IntegrationConfig, load_config
from integration.logging_utils import StructuredLogger, redact_destination

_RFC2606_EXACT_DOMAINS = frozenset({"example.com", "example.org", "example.net"})
_RFC2606_SUFFIXES = (".example", ".test", ".invalid")
_UNSAFE_LOCAL_SUFFIXES = (".localhost", ".local", ".internal")


class NotificationConfigError(RuntimeError):
    """Raised when SNS publishing is attempted without a configured SNS_TOPIC_ARN."""


def _normalize_destination(channel: str, destination: str) -> str:
    kind = channel.strip().lower()
    trimmed = destination.strip()
    if kind == "email":
        return trimmed.lower()
    parsed = urlsplit(trimmed)
    if parsed.scheme and parsed.hostname:
        host = parsed.hostname.lower()
        if ":" in host:
            host = f"[{host}]"
        port_part = f":{parsed.port}" if parsed.port is not None else ""
        return urlunsplit((parsed.scheme.lower(), f"{host}{port_part}", parsed.path, parsed.query, ""))
    return trimmed


def destination_hash(channel: str, destination: str) -> str:
    """Compute a deterministic 128-bit hex hash of a normalized alert destination (zero PII)."""
    normalized = _normalize_destination(channel, destination)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:32]


def should_skip_subscription(channel: str, destination: str) -> str | None:
    """Return a concise skip reason for RFC-2606 test domains or unsafe/private webhooks."""
    kind = channel.strip().lower()
    dest = destination.strip()

    if kind == "email":
        _, sep, domain = dest.lower().partition("@")
        if not sep or not domain:
            return "skipped_invalid_email"
        if (
            domain == "localhost"
            or domain in _RFC2606_EXACT_DOMAINS
            or domain.endswith(_RFC2606_SUFFIXES)
            or domain.endswith((".example.com", ".example.org", ".example.net"))
            or domain.endswith(_UNSAFE_LOCAL_SUFFIXES)
        ):
            return "skipped_example_domain"
        return None

    if kind == "webhook":
        parsed = urlparse(dest)
        if parsed.scheme.lower() != "https" or not parsed.hostname:
            return "skipped_unsafe_webhook"

        host = parsed.hostname.lower().rstrip(".")
        if host == "localhost" or host.endswith(_UNSAFE_LOCAL_SUFFIXES):
            return "skipped_unsafe_webhook"
        if (
            host in _RFC2606_EXACT_DOMAINS
            or host.endswith(_RFC2606_SUFFIXES)
            or host.endswith((".example.com", ".example.org", ".example.net"))
        ):
            return "skipped_example_domain"

        try:
            ip_obj = ipaddress.ip_address(host.strip("[]"))
        except ValueError:
            ip_obj = None

        if ip_obj is not None and (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            return "skipped_unsafe_webhook"
        return None

    return "skipped_unsupported_channel"


def ensure_trip_subscription(
    channel: str,
    destination: str,
    *,
    config: IntegrationConfig | None = None,
    sns_client: Any | None = None,
    logger: StructuredLogger | None = None,
    trace_id: str = "sns_subscribe",
    trip_id: str | None = None,
) -> str:
    """Idempotently subscribe a validated destination to SNS with a destination_hash FilterPolicy.

    Never blocks trip creation on SNS errors and never logs raw destinations.
    """
    cfg = config or load_config()
    log = logger or StructuredLogger("kohraconnect.notifier")
    topic_arn = cfg.sns_topic_arn
    if not topic_arn:
        return "disabled"

    skip_reason = should_skip_subscription(channel, destination)
    if skip_reason is not None:
        log.info(
            "SNS_SUBSCRIPTION_SKIPPED",
            trace_id=trace_id,
            trip_id=trip_id,
            details={
                "channel_type": channel,
                "destination": redact_destination(channel, destination),
                "reason": skip_reason,
            },
        )
        return skip_reason

    protocol = "email" if channel.strip().lower() == "email" else "https"
    target_norm = _normalize_destination(channel, destination)
    redacted = redact_destination(channel, destination)

    try:
        client = sns_client
        if client is None:
            import boto3  # Lazy import so offline unit tests require zero AWS packages.

            client = boto3.client("sns", region_name=cfg.aws_region)

        next_token: str | None = None
        while True:
            list_kwargs: dict[str, Any] = {"TopicArn": topic_arn}
            if next_token:
                list_kwargs["NextToken"] = next_token
            page = client.list_subscriptions_by_topic(**list_kwargs)
            for sub in page.get("Subscriptions", []):
                sub_proto = str(sub.get("Protocol", "")).lower()
                sub_endpoint = _normalize_destination(channel, str(sub.get("Endpoint", "")))
                if sub_proto == protocol and sub_endpoint == target_norm:
                    sub_arn = str(sub.get("SubscriptionArn", ""))
                    if sub_arn and sub_arn.lower().replace(" ", "") != "pendingconfirmation":
                        log.info(
                            "SNS_SUBSCRIPTION_ALREADY_CONFIRMED",
                            trace_id=trace_id,
                            trip_id=trip_id,
                            details={"channel_type": channel, "destination": redacted},
                        )
                        return "already_confirmed"
                    log.info(
                        "SNS_SUBSCRIPTION_PENDING_EXISTS",
                        trace_id=trace_id,
                        trip_id=trip_id,
                        details={"channel_type": channel, "destination": redacted},
                    )
                    return "pending_confirmation"
            next_token = page.get("NextToken")
            if not next_token:
                break

        dest_hash = destination_hash(channel, destination)
        sub_resp = client.subscribe(
            TopicArn=topic_arn,
            Protocol=protocol,
            Endpoint=destination.strip(),
            Attributes={"FilterPolicy": json.dumps({"destination_hash": [dest_hash]})},
            ReturnSubscriptionArn=True,
        )
        sub_arn = str(sub_resp.get("SubscriptionArn", ""))
        if sub_arn and sub_arn.lower().replace(" ", "") != "pendingconfirmation":
            status = "already_confirmed"
        else:
            status = "confirmation_sent"

        log.info(
            "SNS_SUBSCRIPTION_CREATED",
            trace_id=trace_id,
            trip_id=trip_id,
            details={
                "channel_type": channel,
                "destination": redacted,
                "destination_hash": dest_hash,
                "status": status,
            },
        )
        return status
    except Exception as exc:
        log.warning(
            "SNS_SUBSCRIPTION_FAILED",
            trace_id=trace_id,
            trip_id=trip_id,
            details={
                "channel_type": channel,
                "destination": redacted,
                "error_type": type(exc).__name__,
            },
        )
        return "failed"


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

        raw_dest = str(channel.get("destination", ""))
        redacted_dest = redact_destination(channel_type, raw_dest)
        dest_hash = destination_hash(channel_type, raw_dest)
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
                "destination_hash": {"DataType": "String", "StringValue": dest_hash},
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
                "destination_hash": dest_hash,
                "sns_message_id": message_id,
                "backup_count": len(backup_routes),
            },
        )
        return message_id
