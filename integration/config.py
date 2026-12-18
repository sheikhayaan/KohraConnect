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

    return IntegrationConfig(
        aws_region=aws_region,
        dynamodb_table_name=dynamodb_table_name,
        event_bus_name=event_bus_name,
        sns_topic_arn=sns_topic_arn,
        allowed_cors_origin=allowed_cors_origin,
    )
