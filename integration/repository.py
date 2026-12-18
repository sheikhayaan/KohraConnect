"""Single-table DynamoDB repository with idempotent alert locking for KohraConnect."""

from __future__ import annotations

import copy
import math
import re
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from integration.config import IntegrationConfig, load_config
from integration.logging_utils import now_ist_iso


class ConditionalCheckFailedError(Exception):
    """Offline-compatible exception mirroring botocore ConditionalCheckFailedException."""

    def __init__(self, message: str = "The conditional request failed") -> None:
        super().__init__(message)
        self.response = {
            "Error": {
                "Code": "ConditionalCheckFailedException",
                "Message": message,
            }
        }


def is_conditional_check_failed(exc: Exception) -> bool:
    """Return True if exc represents a DynamoDB ConditionalCheckFailedException."""
    if isinstance(exc, ConditionalCheckFailedError):
        return True
    response = getattr(exc, "response", None)
    if isinstance(response, dict):
        code = response.get("Error", {}).get("Code")
        if code == "ConditionalCheckFailedException":
            return True
    return type(exc).__name__ == "ConditionalCheckFailedException"


def floats_to_decimals(value: Any) -> Any:
    """Recursively convert finite Python floats to Decimal for boto3 DynamoDB safety."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"Non-finite float not supported by DynamoDB: {value!r}")
        return Decimal(str(value))
    if isinstance(value, list):
        return [floats_to_decimals(item) for item in value]
    if isinstance(value, dict):
        return {k: floats_to_decimals(v) for k, v in value.items()}
    return value


def decimals_to_native(value: Any) -> Any:
    """Recursively convert Decimal values back to int or float for JSON/jsonschema."""
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise ValueError(f"Non-finite Decimal returned from DynamoDB: {value!r}")
        return int(value) if value == value.to_integral_value() and "." not in str(value) else float(value)
    if isinstance(value, list):
        return [decimals_to_native(item) for item in value]
    if isinstance(value, dict):
        return {k: decimals_to_native(v) for k, v in value.items()}
    return value


def to_ddb_attr(value: Any) -> dict[str, Any]:
    """Convert a Python value into DynamoDB low-level AttributeValue JSON."""
    if value is None:
        return {"NULL": True}
    if isinstance(value, bool):
        return {"BOOL": value}
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise ValueError(f"Non-finite Decimal not supported by DynamoDB: {value!r}")
        return {"N": str(value)}
    if isinstance(value, int):
        return {"N": str(value)}
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"Non-finite float not supported by DynamoDB: {value!r}")
        return {"N": str(Decimal(str(value)))}
    if isinstance(value, str):
        return {"S": value}
    if isinstance(value, list):
        return {"L": [to_ddb_attr(item) for item in value]}
    if isinstance(value, dict):
        return {"M": {str(k): to_ddb_attr(v) for k, v in value.items()}}
    raise TypeError(f"Unsupported DynamoDB attribute type: {type(value).__name__}")


def from_ddb_attr(attr: dict[str, Any]) -> Any:
    """Convert a DynamoDB low-level AttributeValue back to native Python types."""
    if "NULL" in attr:
        return None
    if "BOOL" in attr:
        return bool(attr["BOOL"])
    if "S" in attr:
        return str(attr["S"])
    if "N" in attr:
        raw = str(attr["N"])
        return float(raw) if ("." in raw or "e" in raw.lower()) else int(raw)
    if "L" in attr:
        return [from_ddb_attr(item) for item in attr["L"]]
    if "M" in attr:
        return {k: from_ddb_attr(v) for k, v in attr["M"].items()}
    raise ValueError(f"Unsupported DynamoDB AttributeValue: {attr!r}")


def to_ddb_item(item: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Serialize a Python dict into a DynamoDB AttributeValue item map."""
    return {str(k): to_ddb_attr(v) for k, v in item.items()}


def from_ddb_item(item: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Deserialize a DynamoDB AttributeValue item map into a Python dict."""
    return {k: from_ddb_attr(v) for k, v in item.items()}


class InMemoryDynamoDBClient:
    """Offline DynamoDB low-level client fake implementing conditional expressions."""

    def __init__(self) -> None:
        self._tables: dict[str, dict[tuple[str, str], dict[str, dict[str, Any]]]] = {}

    def _table(self, table_name: str) -> dict[tuple[str, str], dict[str, dict[str, Any]]]:
        return self._tables.setdefault(table_name, {})

    def put_item(
        self,
        *,
        TableName: str,
        Item: dict[str, dict[str, Any]],
        ConditionExpression: str | None = None,
    ) -> dict[str, Any]:
        table = self._table(TableName)
        pk = Item["PK"]["S"]
        sk = Item["SK"]["S"]
        existing = table.get((pk, sk))
        if ConditionExpression:
            if ConditionExpression.strip() == "attribute_not_exists(PK)" and existing is not None:
                raise ConditionalCheckFailedError("Item already exists.")
        table[(pk, sk)] = copy.deepcopy(Item)
        return {}

    def get_item(
        self,
        *,
        TableName: str,
        Key: dict[str, dict[str, Any]],
    ) -> dict[str, Any]:
        table = self._table(TableName)
        pk = Key["PK"]["S"]
        sk = Key["SK"]["S"]
        item = table.get((pk, sk))
        if item is None:
            return {}
        return {"Item": copy.deepcopy(item)}

    def update_item(
        self,
        *,
        TableName: str,
        Key: dict[str, dict[str, Any]],
        UpdateExpression: str,
        ConditionExpression: str | None = None,
        ExpressionAttributeValues: dict[str, dict[str, Any]] | None = None,
        ReturnValues: str | None = None,
    ) -> dict[str, Any]:
        table = self._table(TableName)
        pk = Key["PK"]["S"]
        sk = Key["SK"]["S"]
        values = ExpressionAttributeValues or {}
        existing = table.get((pk, sk))

        if ConditionExpression and not self._eval_condition(ConditionExpression, existing, values):
            raise ConditionalCheckFailedError()

        item = copy.deepcopy(existing) if existing is not None else copy.deepcopy(Key)
        self._apply_update(item, UpdateExpression, values)
        table[(pk, sk)] = item

        if ReturnValues == "ALL_NEW":
            return {"Attributes": copy.deepcopy(item)}
        return {}

    def query(
        self,
        *,
        TableName: str,
        KeyConditionExpression: str,
        ExpressionAttributeValues: dict[str, dict[str, Any]],
        ScanIndexForward: bool = True,
    ) -> dict[str, Any]:
        table = self._table(TableName)
        pk_match = re.search(r"PK\s*=\s*(:\w+)", KeyConditionExpression)
        sk_match = re.search(r"begins_with\(\s*SK\s*,\s*(:\w+)\s*\)", KeyConditionExpression)
        if not pk_match:
            raise ValueError(f"Unsupported KeyConditionExpression: {KeyConditionExpression}")
        pk_val = ExpressionAttributeValues[pk_match.group(1)]["S"]
        sk_prefix = ExpressionAttributeValues[sk_match.group(1)]["S"] if sk_match else ""

        matched = [
            copy.deepcopy(item)
            for (item_pk, item_sk), item in table.items()
            if item_pk == pk_val and item_sk.startswith(sk_prefix)
        ]
        matched.sort(key=lambda row: row["SK"]["S"], reverse=not ScanIndexForward)
        return {"Items": matched, "Count": len(matched)}

    @staticmethod
    def _eval_condition(
        expr: str,
        existing: dict[str, dict[str, Any]] | None,
        values: dict[str, dict[str, Any]],
    ) -> bool:
        clauses = [part.strip() for part in re.split(r"\s+OR\s+", expr)]
        for clause in clauses:
            not_exists_match = re.fullmatch(r"attribute_not_exists\((\w+)\)", clause)
            if not_exists_match:
                attr = not_exists_match.group(1)
                if existing is None or attr not in existing:
                    return True
                continue
            neq_match = re.fullmatch(r"(\w+)\s*<>\s*(:\w+)", clause)
            if neq_match:
                attr, val_key = neq_match.group(1), neq_match.group(2)
                if existing is not None and attr in existing:
                    current_val = from_ddb_attr(existing[attr])
                    target_val = from_ddb_attr(values[val_key])
                    if current_val != target_val:
                        return True
                continue
            raise ValueError(f"Unsupported ConditionExpression clause: {clause}")
        return False

    @staticmethod
    def _split_top_level_commas(expr: str) -> list[str]:
        parts: list[str] = []
        depth = 0
        start = 0
        for idx, ch in enumerate(expr):
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth = max(0, depth - 1)
            elif ch == "," and depth == 0:
                parts.append(expr[start:idx].strip())
                start = idx + 1
        tail = expr[start:].strip()
        if tail:
            parts.append(tail)
        return parts

    @classmethod
    def _apply_update(
        cls,
        item: dict[str, dict[str, Any]],
        update_expr: str,
        values: dict[str, dict[str, Any]],
    ) -> None:
        stripped = update_expr.strip()
        if not stripped.upper().startswith("SET "):
            raise ValueError(f"Unsupported UpdateExpression: {update_expr}")
        assignments = cls._split_top_level_commas(stripped[4:])
        for assignment in assignments:
            lhs, _, rhs = assignment.partition("=")
            attr = lhs.strip()
            expr = rhs.strip()
            add_match = re.fullmatch(
                r"if_not_exists\(\s*(\w+)\s*,\s*(:\w+)\s*\)\s*\+\s*(:\w+)", expr
            )
            if add_match:
                src_attr, default_key, delta_key = add_match.groups()
                base = (
                    from_ddb_attr(item[src_attr])
                    if src_attr in item
                    else from_ddb_attr(values[default_key])
                )
                delta = from_ddb_attr(values[delta_key])
                item[attr] = to_ddb_attr(base + delta)
            elif expr in values:
                item[attr] = copy.deepcopy(values[expr])
            else:
                raise ValueError(f"Unsupported SET rhs expression: {expr}")


@dataclass(frozen=True)
class AlertLockResult:
    """Result of attempting to acquire the idempotent DynamoDB alert lock."""

    acquired: bool
    last_alerted_band: str
    alert_epoch: int
    sns_message_id: str | None
    duplicate_suppressed_count: int


class TripRepository:
    """Single-table DynamoDB repository matching contracts/dynamodb_schema.md."""

    ALERT_LOCK_CONDITION = (
        "attribute_not_exists(last_alerted_band) OR last_alerted_band <> :new_band"
    )

    def __init__(
        self,
        *,
        config: IntegrationConfig | None = None,
        client: Any | None = None,
    ) -> None:
        self._config = config or load_config()
        self._client = client

    @property
    def table_name(self) -> str:
        return self._config.dynamodb_table_name

    def _get_client(self) -> Any:
        if self._client is None:
            import boto3  # Lazy import so offline unit tests require zero AWS packages.

            self._client = boto3.client("dynamodb", region_name=self._config.aws_region)
        return self._client

    @staticmethod
    def _state_key(trip_id: str) -> dict[str, dict[str, Any]]:
        return to_ddb_item({"PK": f"TRIP#{trip_id}", "SK": "STATE"})

    def create_trip(
        self,
        *,
        trip_id: str,
        trip_config: dict[str, Any],
        initial_response: dict[str, Any],
        trace_id: str,
    ) -> None:
        """Persist a new trip STATE item and its initial EVALUATED audit row."""
        client = self._get_client()
        state_item = to_ddb_item(
            {
                "PK": f"TRIP#{trip_id}",
                "SK": "STATE",
                "trip_config": trip_config,
                "latest_response": initial_response,
                "last_alerted_band": "NONE",
                "alert_epoch": 0,
                "sns_message_id": None,
                "duplicate_suppressed_count": 0,
            }
        )
        client.put_item(
            TableName=self.table_name,
            Item=state_item,
            ConditionExpression="attribute_not_exists(PK)",
        )
        initial_audit = initial_response["audit_timeline"][0]
        self.append_audit_event(
            trip_id=trip_id,
            timestamp_ist=initial_audit["timestamp_ist"],
            trace_id=trace_id,
            event=initial_audit["event"],
            band=initial_audit["band"],
            prob=initial_audit["prob"],
            detail=initial_audit["detail"],
        )

    def get_trip_state(self, trip_id: str) -> dict[str, Any] | None:
        """Fetch the STATE item for trip_id, or None if not found."""
        resp = self._get_client().get_item(
            TableName=self.table_name,
            Key=self._state_key(trip_id),
        )
        item = resp.get("Item")
        return from_ddb_item(item) if item else None

    def append_audit_event(
        self,
        *,
        trip_id: str,
        timestamp_ist: str,
        trace_id: str,
        event: str,
        band: str,
        prob: float,
        detail: str,
    ) -> dict[str, Any]:
        """Append an Audit Event Row (SK = EVENT#<iso_timestamp>#<trace_id>)."""
        row = {
            "timestamp_ist": timestamp_ist,
            "event": event,
            "band": band,
            "prob": float(prob),
            "detail": detail,
        }
        ddb_item = to_ddb_item(
            {
                "PK": f"TRIP#{trip_id}",
                "SK": f"EVENT#{timestamp_ist}#{trace_id}",
                "trace_id": trace_id,
                **row,
            }
        )
        self._get_client().put_item(TableName=self.table_name, Item=ddb_item)
        return row

    def get_audit_timeline(self, trip_id: str) -> list[dict[str, Any]]:
        """Return chronological audit timeline entries conforming to TripResponse schema."""
        resp = self._get_client().query(
            TableName=self.table_name,
            KeyConditionExpression="PK = :pk AND begins_with(SK, :sk_prefix)",
            ExpressionAttributeValues=to_ddb_item(
                {":pk": f"TRIP#{trip_id}", ":sk_prefix": "EVENT#"}
            ),
            ScanIndexForward=True,
        )
        timeline: list[dict[str, Any]] = []
        for raw_item in resp.get("Items", []):
            item = from_ddb_item(raw_item)
            timeline.append(
                {
                    "timestamp_ist": item["timestamp_ist"],
                    "event": item["event"],
                    "band": item["band"],
                    "prob": item["prob"],
                    "detail": item["detail"],
                }
            )
        return timeline

    def acquire_alert_lock(
        self,
        trip_id: str,
        new_band: str,
        *,
        trace_id: str | None = None,
        timestamp_ist: str | None = None,
        prob: float | None = None,
        detail: str | None = None,
    ) -> AlertLockResult:
        """Acquire DynamoDB conditional lock before calling Amazon SNS.

        On ConditionalCheckFailedException, increments duplicate_suppressed_count,
        optionally appends a DUPLICATE_SUPPRESSED audit row, and returns acquired=False.
        """
        client = self._get_client()
        try:
            updated = client.update_item(
                TableName=self.table_name,
                Key=self._state_key(trip_id),
                ConditionExpression=self.ALERT_LOCK_CONDITION,
                UpdateExpression=(
                    "SET last_alerted_band = :new_band, "
                    "alert_epoch = if_not_exists(alert_epoch, :zero) + :one"
                ),
                ExpressionAttributeValues=to_ddb_item(
                    {":new_band": new_band, ":zero": 0, ":one": 1}
                ),
                ReturnValues="ALL_NEW",
            )
            attrs = from_ddb_item(updated.get("Attributes", {}))
            return AlertLockResult(
                acquired=True,
                last_alerted_band=str(attrs.get("last_alerted_band", new_band)),
                alert_epoch=int(attrs.get("alert_epoch", 1)),
                sns_message_id=attrs.get("sns_message_id"),
                duplicate_suppressed_count=int(attrs.get("duplicate_suppressed_count", 0)),
            )
        except Exception as exc:
            if not is_conditional_check_failed(exc):
                raise

            suppressed = client.update_item(
                TableName=self.table_name,
                Key=self._state_key(trip_id),
                UpdateExpression=(
                    "SET duplicate_suppressed_count = "
                    "if_not_exists(duplicate_suppressed_count, :zero) + :one"
                ),
                ExpressionAttributeValues=to_ddb_item({":zero": 0, ":one": 1}),
                ReturnValues="ALL_NEW",
            )
            attrs = from_ddb_item(suppressed.get("Attributes", {}))
            if trace_id is not None:
                self.append_audit_event(
                    trip_id=trip_id,
                    timestamp_ist=timestamp_ist or now_ist_iso(),
                    trace_id=trace_id,
                    event="DUPLICATE_SUPPRESSED",
                    band=new_band,
                    prob=0.0 if prob is None else float(prob),
                    detail=detail
                    or "ConditionalCheckFailedException caught; duplicate SNS alert suppressed.",
                )
            return AlertLockResult(
                acquired=False,
                last_alerted_band=str(attrs.get("last_alerted_band", new_band)),
                alert_epoch=int(attrs.get("alert_epoch", 1)),
                sns_message_id=attrs.get("sns_message_id"),
                duplicate_suppressed_count=int(attrs.get("duplicate_suppressed_count", 1)),
            )

    def record_sns_message_id(self, trip_id: str, sns_message_id: str) -> None:
        """Persist sns_message_id onto the trip STATE row after SNS publish succeeds."""
        self._get_client().update_item(
            TableName=self.table_name,
            Key=self._state_key(trip_id),
            UpdateExpression="SET sns_message_id = :msg_id",
            ExpressionAttributeValues=to_ddb_item({":msg_id": sns_message_id}),
        )

    def reset_alert_latch(self, trip_id: str) -> dict[str, Any]:
        """Reset last_alerted_band to NONE when survival_probability >= alert_threshold + 0.10."""
        updated = self._get_client().update_item(
            TableName=self.table_name,
            Key=self._state_key(trip_id),
            UpdateExpression="SET last_alerted_band = :none_band",
            ExpressionAttributeValues=to_ddb_item({":none_band": "NONE"}),
            ReturnValues="ALL_NEW",
        )
        return from_ddb_item(updated.get("Attributes", {}))

    def save_latest_response(self, trip_id: str, latest_response: dict[str, Any]) -> None:
        """Persist the latest schema-validated TripResponse onto the STATE item."""
        self._get_client().update_item(
            TableName=self.table_name,
            Key=self._state_key(trip_id),
            UpdateExpression="SET latest_response = :resp",
            ExpressionAttributeValues=to_ddb_item({":resp": latest_response}),
        )
