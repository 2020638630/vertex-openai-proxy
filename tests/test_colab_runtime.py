import re
import subprocess
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

import provider_control as control
import vertex_openai_proxy as vp
from conftest import local_test_client

BASE = "http://127.0.0.1:4000"
ORIGIN = {"Origin": BASE}
HEALTH, START, STOP, LOGS = ("/local/colab-" + name for name in ("health", "start", "stop", "logs"))


class Tunnel:
    pid = 1234

    def __init__(self, calls):
        self.calls = calls
        self.returncode = None

    def poll(self):
        return self.returncode

    def terminate(self):
        self.calls.append("terminate")
        self.returncode = 0

    def wait(self, timeout):
        self.calls.append("wait")
        return self.returncode


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    runtime = control.ColabRuntime(tmp_path / "qwen_image_cli.py")
    monkeypatch.setattr(runtime, "available", lambda: True)
    monkeypatch.setattr(vp, "COLAB_RUNTIME", runtime)
    return runtime


def test_async_start_conflicts_until_ready_and_stop_cleans_tunnel(runtime, monkeypatch):
    can_launch = threading.Event()
    probing = threading.Event()
    can_finish = threading.Event()
    finished = threading.Event()
    calls = []
    tunnel = Tunnel(calls)
    worker = runtime._start_worker

    def start_worker(cancel):
        try:
            worker(cancel)
        finally:
            finished.set()

    def fake_run(command, **kwargs):
        if "/T" in command:
            assert command[-4:] == ["/PID", str(tunnel.pid), "/T", "/F"]
            tunnel.terminate()
        elif command[3] == "start":
            assert kwargs["timeout"] == 360
            assert can_launch.wait(5)
        else:
            assert command[3:] == ["stop", "--session", "qwen-img"]
            assert tunnel.poll() == 0
            assert runtime.health({"status": "unreachable"})["phase"] == "stopping"
            calls.append("remote-stop")
        return SimpleNamespace(returncode=0)

    def fake_popen(command, **kwargs):
        assert command[3:] == ["tunnel", "--port", "8000"]
        return tunnel

    def model_health():
        probing.set()
        assert can_finish.wait(5)
        return {"status": "ok", "gpu": "NVIDIA L4", "model": "qwen-image-2.1"}

    monkeypatch.setattr(control.subprocess, "run", fake_run)
    monkeypatch.setattr(control.subprocess, "Popen", fake_popen)
    monkeypatch.setattr(runtime, "_start_worker", start_worker)
    monkeypatch.setattr(control, "colab_health", model_health)
    monkeypatch.setattr(vp, "colab_health", lambda: {"status": "unreachable"})
    with local_test_client(vp.app) as client:
        response = client.post(START, headers=ORIGIN)
        assert response.status_code == 202
        assert response.json()["phase"] == "starting"
        assert response.json()["started_at"]
        assert client.post(START, headers=ORIGIN).status_code == 409
        assert client.post(STOP, headers=ORIGIN).status_code == 409
        can_launch.set()
        assert probing.wait(5)
        assert client.get(HEALTH).json()["phase"] == "loading_model"
        assert client.get(HEALTH).json()["tunnel_running"] is True
        can_finish.set()
        assert finished.wait(5)
        response = client.post(START, headers=ORIGIN)
        assert response.status_code == 200
        assert response.json()["phase"] == "ready"
        assert client.post(STOP, headers=ORIGIN).json() == {"status": "stopped"}
        state = client.get(HEALTH).json()
        assert state["phase"] == "idle"
        assert not state["tunnel_running"] and state["started_at"] is None
    assert calls == ["terminate", "wait", "remote-stop"]


@pytest.mark.parametrize("failure", ["start_timeout", "load_timeout", "tunnel_exit"])
def test_start_failures_record_error_and_clean_tunnel(runtime, monkeypatch, failure):
    calls = []
    tunnel = Tunnel(calls)
    if failure == "tunnel_exit":
        tunnel.returncode = 1

    def run(command, **kwargs):
        if "/T" in command:
            tunnel.terminate()
        elif failure == "start_timeout":
            raise subprocess.TimeoutExpired(command, kwargs["timeout"])
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(control.subprocess, "run", run)
    monkeypatch.setattr(control.subprocess, "Popen", lambda *args, **kw: tunnel)
    monkeypatch.setattr(control, "colab_health", lambda: {"status": "loading"})
    if failure == "load_timeout":
        monkeypatch.setattr(runtime, "LOAD_TIMEOUT", 0)
    runtime._start_worker(runtime._cancel)
    state = runtime.health({"status": "unreachable"})
    assert state["phase"] == "error"
    assert state["last_error"]
    assert not state["tunnel_running"]
    if failure == "load_timeout":
        assert calls == ["terminate", "wait"]


def test_lifespan_closes_tunnel_without_releasing_gpu(runtime, monkeypatch):
    calls = []
    tunnel = Tunnel(calls)
    runtime._tunnel = tunnel

    def fake_run(command, **kwargs):
        assert "/T" in command
        tunnel.terminate()

    monkeypatch.setattr(control.subprocess, "run", fake_run)
    with local_test_client(vp.app):
        assert tunnel.poll() is None
    assert tunnel.poll() == 0
    assert runtime._tunnel is None
    assert calls == ["terminate", "wait"]


def test_logs_and_same_origin_protection(runtime, monkeypatch):
    def fake_run(command, **kwargs):
        assert command[3:] == ["logs", "-n", "30"]
        assert kwargs["timeout"] == 10
        return SimpleNamespace(returncode=0, stdout="模型加载中".encode(), stderr=b"")

    monkeypatch.setattr(control.subprocess, "run", fake_run)
    with local_test_client(vp.app) as client:
        assert client.post(START).status_code == 403
        assert client.post(START, headers={"Origin": "https://other.invalid"}).status_code == 403
        assert client.get(LOGS, headers={"Origin": "https://other.invalid"}).status_code == 403
        assert client.get(LOGS).json() == {"logs": "模型加载中"}
    with local_test_client(vp.app, peer="192.0.2.4") as client:
        assert client.get(LOGS).status_code == 403
        assert client.get(HEALTH).status_code == 403
        assert client.post(START, headers=ORIGIN).status_code == 403


def test_console_routes_share_index_and_serve_assets(monkeypatch, tmp_path):
    web = Path(vp.__file__).with_name("web")
    dist = web / "dist"
    with local_test_client(vp.app) as client:
        if (dist / "index.html").is_file():
            index = (dist / "index.html").read_bytes()
            for path in ("/dashboard", "/studio", "/model-settings", "/settings?tab=pricing"):
                assert client.get(path).content == index
            for asset in re.findall(r'["\'](/assets/[^"\']+)["\']', index.decode("utf-8")):
                assert client.get(asset).status_code == 200
        monkeypatch.setattr(vp, "WEB_ROOT", tmp_path)
        for name in ("dashboard.html", "model-settings.html"):
            (tmp_path / name).write_text(name, encoding="utf-8")
        assert client.get("/dashboard").text == "dashboard.html"
        assert client.get("/model-settings").text == "model-settings.html"
        assert client.get("/studio").status_code == 503
