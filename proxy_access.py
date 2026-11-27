"""Browser and bearer access rules for the OpenAI-facing routes."""

from hmac import compare_digest
from urllib.parse import urlsplit
import re

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette._utils import get_route_path

LOOPBACK_PEERS = frozenset(("127.0.0.1", "::1"))
LOOPBACK_HOSTS = LOOPBACK_PEERS | {"localhost"}


def normalize_origin(value: str) -> str:
    if value == "null":
        return value
    try:
        parts = urlsplit(value)
        host, port = parts.hostname, parts.port
    except ValueError:
        raise ValueError("CORS_ORIGINS 需要合法的 HTTP(S) 来源") from None
    if (
        parts.scheme not in ("http", "https")
        or not host
        or parts.path not in ("", "/")
        or not re.fullmatch(
            r"(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:.]+\])(?::[0-9]+)?", parts.netloc
        )
        or re.search(r"[\s?#]", value)
        or port == 0
    ):
        raise ValueError("CORS_ORIGINS 需要合法的 HTTP(S) 来源")
    authority = f"[{host}]" if ":" in host else host
    if port is not None and port != (443 if parts.scheme == "https" else 80):
        authority += f":{port}"
    return f"{parts.scheme}://{authority}"


def configured_origins(value: str, key: str) -> list[str]:
    origins = [item.strip() for item in value.split(",") if item.strip()]
    if "*" in origins:
        if not key or origins != ["*"]:
            raise ValueError("CORS_ORIGINS=* 只能单独配置，且必须设置 PROXY_API_KEY")
        return origins
    return list(dict.fromkeys(normalize_origin(origin) for origin in origins))


def validate_bind(host: str, key: str) -> None:
    if host.lower() not in LOOPBACK_HOSTS and not key:
        raise ValueError("非本机监听必须先设置 PROXY_API_KEY")


class ProxyAccessMiddleware:
    def __init__(self, app, *, key: str, origins: list[str]):
        self.app = app
        self.key = key.encode("utf-8")
        self.origins = frozenset(origins)

    async def __call__(self, scope, receive, send):
        path = get_route_path(scope) if scope["type"] == "http" else ""
        if path == "/v1" or path.startswith("/v1/"):
            rejection = self.rejection(scope)
            if rejection is not None:
                await rejection(scope, receive, send)
                return
        await self.app(scope, receive, send)

    def rejection(self, scope):
        headers = Headers(scope=scope)
        origin = headers.get("origin")
        host = headers.get("host", "")
        peer = scope.get("client")
        if not self.key and (
            not peer
            or peer[0] not in LOOPBACK_PEERS
            or (
                host
                and not re.fullmatch(
                    r"(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?", host, re.I
                )
            )
        ):
            return self.error(
                403, "模型接口仅允许本机地址，远程访问需要配置 PROXY_API_KEY。"
            )
        if origin is not None:
            same_origin = bool(host) and origin == f"{scope['scheme']}://{host}"
            if not (
                same_origin
                or origin in self.origins
                or ("*" in self.origins and origin != "null")
            ):
                return self.error(403, "浏览器来源未获允许，请检查 CORS_ORIGINS。")
        if self.key:
            scheme, _, token = headers.get("authorization", "").partition(" ")
            if scheme.lower() != "bearer" or not compare_digest(
                token.encode("latin-1"), self.key
            ):
                return self.error(401, "需要有效的 Bearer 凭据。")
        return None

    @staticmethod
    def error(status: int, message: str):
        return JSONResponse(
            status_code=status,
            content={
                "error": {
                    "message": message,
                    "type": (
                        "authentication_error" if status == 401 else "permission_error"
                    ),
                    "code": status,
                }
            },
            headers={"WWW-Authenticate": "Bearer"} if status == 401 else None,
        )
