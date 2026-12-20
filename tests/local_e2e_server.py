"""Local HTTP API v2.0 + EventBridge + DynamoDB + SNS E2E harness (no AWS needed).

Usage:
    python tests/local_e2e_server.py
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from integration import api_handler, evaluator_handler
from integration.config import IntegrationConfig, load_config
from integration.logging_utils import StructuredLogger, now_ist_iso
from integration.repository import InMemoryDynamoDBClient, TripRepository
from integration.telemetry import WeatherReading


class LocalSNSClient:
    """In-memory SNS fake that counts and records alerts without raw PII."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.published: list[dict[str, Any]] = []
        self.subscriptions: list[dict[str, Any]] = []

    @property
    def publish_count(self) -> int:
        with self._lock:
            return len(self.published)

    def list_subscriptions_by_topic(self, **kwargs: Any) -> dict[str, Any]:  # noqa: ARG002
        with self._lock:
            return {"Subscriptions": list(self.subscriptions)}

    def subscribe(
        self,
        *,
        TopicArn: str,
        Protocol: str,
        Endpoint: str,
        Attributes: dict[str, str] | None = None,
        ReturnSubscriptionArn: bool = False,  # noqa: ARG002
    ) -> dict[str, Any]:
        with self._lock:
            self.subscriptions.append(
                {
                    "TopicArn": TopicArn,
                    "Protocol": Protocol,
                    "Endpoint": Endpoint,
                    "SubscriptionArn": "PendingConfirmation",
                    "Attributes": Attributes or {},
                }
            )
            return {"SubscriptionArn": "PendingConfirmation"}

    def publish(self, **kwargs: Any) -> dict[str, str]:
        with self._lock:
            idx = len(self.published) + 1
            self.published.append(kwargs)
            return {"MessageId": f"local-sns-{idx:04d}"}


class LocalEventBridgeClient:
    """In-memory EventBridge fake translating put_events into lowercase Lambda envelopes."""

    def __init__(
        self,
        *,
        config: IntegrationConfig,
        repository: TripRepository,
        sns_client: LocalSNSClient,
        logger: StructuredLogger,
    ) -> None:
        self._config = config
        self._repository = repository
        self._sns_client = sns_client
        self._logger = logger
        self._lock = threading.Lock()
        self.last_evaluation: dict[str, Any] | None = None

    def put_events(self, *, Entries: list[dict[str, Any]]) -> dict[str, Any]:
        results: list[dict[str, str]] = []
        for entry in Entries:
            event_id = f"eb-{uuid4().hex[:10]}"
            detail_raw = entry["Detail"]
            detail_obj = (
                json.loads(detail_raw) if isinstance(detail_raw, str) else detail_raw
            )
            eb_lambda_event = {
                "version": "0",
                "id": event_id,
                "detail-type": entry["DetailType"],
                "source": entry["Source"],
                "account": "000000000000",
                "time": now_ist_iso(timespec="seconds"),
                "region": self._config.aws_region,
                "resources": [],
                "detail": detail_obj,
            }
            evaluated = evaluator_handler.lambda_handler(
                eb_lambda_event,
                config=self._config,
                repository=self._repository,
                sns_client=self._sns_client,
                logger=self._logger,
            )
            with self._lock:
                self.last_evaluation = evaluated
            results.append({"EventId": event_id})
        return {"FailedEntryCount": 0, "Entries": results}


class LocalE2ERuntime:
    """Wires HTTP API v2.0 -> api_handler -> EventBridge -> evaluator_handler -> real engine."""

    def __init__(
        self,
        *,
        allowed_cors_origin: str | None = None,
        weather_fetcher: Callable[..., WeatherReading] | None = None,
    ) -> None:
        env_cfg = load_config()
        raw_cors = (
            allowed_cors_origin
            if allowed_cors_origin is not None
            else env_cfg.allowed_cors_origin
        )
        clean_cors = raw_cors.strip().rstrip("/") or "http://localhost:5173"
        self.config = IntegrationConfig(
            aws_region="ap-south-1",
            dynamodb_table_name="KohraConnectLocalTable",
            event_bus_name="KohraConnectLocalBus",
            sns_topic_arn="local-sns-topic",
            allowed_cors_origin=clean_cors,
            irctc_api_key=env_cfg.irctc_api_key,
            irctc_api_base_url=env_cfg.irctc_api_base_url,
            enable_live_irctc=env_cfg.enable_live_irctc,
        )
        self.ddb_client = InMemoryDynamoDBClient()
        self.repository = TripRepository(config=self.config, client=self.ddb_client)
        self.sns_client = LocalSNSClient()
        self.logger = StructuredLogger("kohraconnect.local_e2e")
        self.eb_client = LocalEventBridgeClient(
            config=self.config,
            repository=self.repository,
            sns_client=self.sns_client,
            logger=self.logger,
        )
        self.weather_fetcher = weather_fetcher

    def handle_http_request(
        self,
        *,
        method: str,
        raw_path: str,
        raw_query: str = "",
        headers: dict[str, str] | None = None,
        body: str | None = None,
    ) -> dict[str, Any]:
        path_params: dict[str, str] | None = None
        sim_match = re.match(r"^/trips/([^/]+)/simulate$", raw_path)
        trip_match = re.match(r"^/trips/([^/]+)$", raw_path)
        st_match = re.match(r"^/live/station/([^/]+)$", raw_path)
        tr_match = re.match(r"^/live/train/([^/]+)$", raw_path)
        if sim_match:
            path_params = {"trip_id": sim_match.group(1)}
        elif trip_match:
            path_params = {"trip_id": trip_match.group(1)}
        elif st_match:
            path_params = {"code": st_match.group(1)}
        elif tr_match:
            path_params = {"train_no": tr_match.group(1)}

        query_params = (
            {k: v[0] for k, v in parse_qs(raw_query).items() if v}
            if raw_query
            else None
        )

        http_api_v2_event: dict[str, Any] = {
            "version": "2.0",
            "routeKey": f"{method.upper()} {raw_path}",
            "rawPath": raw_path,
            "rawQueryString": raw_query,
            "queryStringParameters": query_params,
            "headers": {k.lower(): v for k, v in (headers or {}).items()},
            "requestContext": {
                "http": {
                    "method": method.upper(),
                    "path": raw_path,
                    "protocol": "HTTP/1.1",
                    "sourceIp": "127.0.0.1",
                },
                "stage": "$default",
            },
            "pathParameters": path_params,
            "body": body,
            "isBase64Encoded": False,
        }

        resp = api_handler.lambda_handler(
            http_api_v2_event,
            config=self.config,
            repository=self.repository,
            eventbridge_client=self.eb_client,
            sns_client=self.sns_client,
            weather_fetcher=self.weather_fetcher,
            logger=self.logger,
        )

        self._print_status_line(method.upper(), raw_path, resp)
        return resp

    def _print_status_line(
        self, method: str, raw_path: str, resp: dict[str, Any]
    ) -> None:
        status_code = resp.get("statusCode", 500)
        trace_id = "-"
        band = "-"
        body_str = resp.get("body") or ""
        if body_str:
            try:
                parsed = json.loads(body_str)
                trace_id = str(parsed.get("trace_id") or "-")
                if isinstance(parsed.get("risk"), dict):
                    band = str(parsed["risk"].get("band") or "-")
                elif self.eb_client.last_evaluation and raw_path.endswith("/simulate"):
                    band = str(
                        self.eb_client.last_evaluation.get("risk", {}).get("band") or "-"
                    )
            except json.JSONDecodeError:
                pass
        print(
            f"[LOCAL-E2E] {method} {raw_path} -> HTTP {status_code} | "
            f"trace_id={trace_id} | band={band} | sns_count={self.sns_client.publish_count}",
            flush=True,
        )


def make_handler(runtime: LocalE2ERuntime) -> type[BaseHTTPRequestHandler]:
    """Bind a ThreadingHTTPServer handler class to a LocalE2ERuntime instance."""

    class _LocalE2EHandler(BaseHTTPRequestHandler):
        def _dispatch(self, method: str) -> None:
            parsed = urlsplit(self.path)
            content_len = int(self.headers.get("Content-Length") or 0)
            body_text = (
                self.rfile.read(content_len).decode("utf-8", errors="replace")
                if content_len > 0
                else None
            )
            req_headers = {k: v for k, v in self.headers.items()}
            lambda_resp = runtime.handle_http_request(
                method=method,
                raw_path=parsed.path,
                raw_query=parsed.query,
                headers=req_headers,
                body=body_text,
            )

            status_code = int(lambda_resp.get("statusCode", 500))
            self.send_response(status_code)
            for hk, hv in (lambda_resp.get("headers") or {}).items():
                self.send_header(hk, hv)
            self.end_headers()
            body_out = lambda_resp.get("body") or ""
            if body_out and method != "HEAD":
                self.wfile.write(body_out.encode("utf-8"))

        def do_OPTIONS(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler convention
            self._dispatch("OPTIONS")

        def do_GET(self) -> None:  # noqa: N802
            self._dispatch("GET")

        def do_POST(self) -> None:  # noqa: N802
            self._dispatch("POST")

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            # Suppress raw BaseHTTPRequestHandler logs; _print_status_line emits concise status.
            return

    return _LocalE2EHandler


def resolve_bind_address(
    environ: Mapping[str, str] | None = None,
) -> tuple[str, int]:
    """Resolve bind host and port: 0.0.0.0 when PORT is set, else 127.0.0.1 locally."""
    env = os.environ if environ is None else environ
    port_set = "PORT" in env and bool(env["PORT"].strip())
    if port_set:
        port = int(env.get("PORT", "8787"))
        default_host = "0.0.0.0"
    else:
        port = int(env.get("LOCAL_E2E_PORT") or env.get("PORT", "8787"))
        default_host = "127.0.0.1"
    host = (env.get("LOCAL_E2E_HOST") or default_host).strip() or default_host
    return host, port


def start_server(
    host: str | None = None,
    port: int | None = None,
    allowed_cors_origin: str | None = None,
    weather_fetcher: Callable[..., WeatherReading] | None = None,
) -> tuple[ThreadingHTTPServer, LocalE2ERuntime]:
    """Start ThreadingHTTPServer bound to LocalE2ERuntime."""
    default_host, default_port = resolve_bind_address()
    bind_host = host if host is not None else default_host
    bind_port = port if port is not None else default_port
    cors_raw = (
        allowed_cors_origin
        if allowed_cors_origin is not None
        else os.environ.get("ALLOWED_CORS_ORIGIN", "http://localhost:5173")
    )
    cors_origin = cors_raw.strip().rstrip("/") or "http://localhost:5173"
    runtime = LocalE2ERuntime(
        allowed_cors_origin=cors_origin,
        weather_fetcher=weather_fetcher,
    )
    server = ThreadingHTTPServer((bind_host, bind_port), make_handler(runtime))
    return server, runtime


def main() -> int:
    host, port = resolve_bind_address()
    server, runtime = start_server(host=host, port=port)
    print(
        f"KohraConnect local E2E server listening on http://{host}:{port} "
        f"(CORS={runtime.config.allowed_cors_origin})",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down local E2E server...", flush=True)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
