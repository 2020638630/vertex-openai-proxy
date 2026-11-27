from fastapi import FastAPI
import pytest

from conftest import local_test_client
from proxy_access import configured_origins, validate_bind
import vertex_openai_proxy as vp


def test_untrusted_browser_does_not_reach_admission(monkeypatch):
    def unexpected(*args):
        pytest.fail("Rejected request reached admission or upstream")

    monkeypatch.setattr(vp.USAGE, "admit", unexpected)
    monkeypatch.setattr(vp, "get_client", unexpected)
    client = local_test_client(vp.app)
    for headers in (
        {"Origin": "https://other.invalid"},
        {"Host": "other.invalid", "Origin": "http://other.invalid"},
        {"Origin": "null"},
    ):
        result = client.post(
            "/v1/chat/completions",
            headers=headers,
            json={"messages": [{"role": "user", "content": "offline"}]},
        )
        assert result.status_code == 403
        assert "access-control-allow-origin" not in result.headers
    assert client.get("/stats", headers={"Host": "other.invalid"}).status_code == 403
    assert client.get("/dashboard").status_code == 200
    assert (
        client.get(
            "/v1/models", headers={"Origin": "http://127.0.0.1:4000"}
        ).status_code
        == 200
    )
    assert (
        local_test_client(vp.app, peer="192.0.2.2").get("/v1/models").status_code == 403
    )


def test_key_preflight_and_cross_origin_errors():
    app = FastAPI()
    vp._install_access_policy(app, "test-key", " https://CHAT.example.org/ ")

    @app.api_route("/v1/{path:path}", methods=["GET", "POST"])
    @app.get("/healthz")
    def endpoint():
        return {"ok": True}

    client = local_test_client(app, peer="192.0.2.2")
    origin = {"Origin": "https://chat.example.org"}
    for path in ("models", "models/id", "chat/completions", "images/generations"):
        response = client.get("/v1/" + path, headers=origin)
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == "Bearer"
        assert response.headers["access-control-allow-origin"] == origin["Origin"]
        assert "test-key" not in response.text
        assert (
            client.get(
                "/v1/" + path, headers={**origin, "Authorization": "Bearer test-key"}
            ).status_code
            == 200
        )
    response = client.options(
        "/v1/chat/completions",
        headers={
            **origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type,x-session-id,x-stainless-lang",
        },
    )
    assert response.status_code == 200
    assert "x-stainless-lang" in response.headers["access-control-allow-headers"]
    assert client.get("/healthz").status_code == 200


def test_access_configuration_checks():
    assert configured_origins(
        "HTTPS://Chat.Example:443/, http://localhost:3000", ""
    ) == ["https://chat.example", "http://localhost:3000"]
    with pytest.raises(ValueError, match="PROXY_API_KEY"):
        configured_origins("*", "")
    with pytest.raises(ValueError):
        configured_origins("https://example.org/path", "key")
    with pytest.raises(ValueError, match="PROXY_API_KEY"):
        validate_bind("0.0.0.0", "")
    validate_bind("0.0.0.0", "key")
