"""Environment-backed configuration for KohraConnect integration Lambdas."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping


@dataclass(frozen=True)
class IntegrationConfig:
    """Configuration values sourced strictly from environment variables."""

    aws_region: str
    dynamodb_table_name: str
    event_bus_name: str
    sns_topic_arn: str
    allowed_cors_origin: str
    max_body_bytes: int = 65536
    irctc_api_key: str | None = None
    irctc_api_base_url: str = "https://api.irctc.dev"
    enable_live_irctc: bool = False


def load_config(environ: Mapping[str, str] | None = None) -> IntegrationConfig:
    """Load integration configuration from environment variables documented in .env.example."""
    env = os.environ if environ is None else environ

    aws_region = (env.get("AWS_REGION") or "ap-south-1").strip() or "ap-south-1"
    dynamodb_table_name = (env.get("DYNAMODB_TABLE_NAME") or "KohraConnectTable").strip()
    event_bus_name = (env.get("EVENT_BUS_NAME") or "KohraConnectBus").strip()
    sns_topic_arn = (env.get("SNS_TOPIC_ARN") or "").strip()
    allowed_cors_origin = (
        (env.get("ALLOWED_CORS_ORIGIN") or "http://localhost:5173").strip().rstrip("/")
    )
    irctc_api_key = (env.get("IRCTC_API_KEY") or "").strip() or None
    irctc_api_base_url = (
        (env.get("IRCTC_API_BASE_URL") or "https://api.irctc.dev").strip().rstrip("/")
        or "https://api.irctc.dev"
    )
    enable_live_irctc = bool(irctc_api_key)

    return IntegrationConfig(
        aws_region=aws_region,
        dynamodb_table_name=dynamodb_table_name,
        event_bus_name=event_bus_name,
        sns_topic_arn=sns_topic_arn,
        allowed_cors_origin=allowed_cors_origin,
        irctc_api_key=irctc_api_key,
        irctc_api_base_url=irctc_api_base_url,
        enable_live_irctc=enable_live_irctc,
    )
