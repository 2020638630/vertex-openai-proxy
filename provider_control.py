"""Local routing switches and the Colab tunnel health probe."""

import json
import os
import subprocess
import sys
import threading
from pathlib import Path

import httpx

from local_settings import write_json_atomic


class ProviderStateError(Exception):
    pass


class ProviderSwitches:
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.Lock()

    def disabled(self) -> set[str]:
        try:
            names = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return set()
        except (OSError, ValueError) as exc:
            raise ProviderStateError from exc
        if not isinstance(names, list) or any(not isinstance(n, str) for n in names):
            raise ProviderStateError
        return set(names)

    def set_enabled(self, name: str, enabled: bool) -> None:
        with self.lock:
            disabled = self.disabled()
            if enabled:
                disabled.discard(name)
            else:
                disabled.add(name)
            write_json_atomic(self.path, sorted(disabled))


class ColabRuntime:
    """Call the external CLI for the one configured image session."""

    def __init__(self, cli: Path):
        self.cli = cli
        self._stop_lock = threading.Lock()

    def available(self) -> bool:
        return os.name == "nt" and self.cli.is_file()

    def stop(self) -> str:
        if not self.available():
            return "unavailable"
        if not self._stop_lock.acquire(blocking=False):
            return "busy"
        try:
            # The CLI needs the Windows/WSL environment, not the proxy's API keys.
            allowed_env = {
                "PATH",
                "PATHEXT",
                "SYSTEMROOT",
                "WINDIR",
                "USERPROFILE",
                "LOCALAPPDATA",
                "TEMP",
                "TMP",
                "COLAB_WSL_DISTRO",
            }
            result = subprocess.run(
                [sys.executable, "-I", str(self.cli), "stop", "--session", "qwen-img"],
                cwd=self.cli.parent,
                env={k: v for k, v in os.environ.items() if k.upper() in allowed_env},
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=60,
                check=False,
            )
            return "stopped" if result.returncode == 0 else "failed"
        except subprocess.TimeoutExpired:
            return "timeout"
        except OSError:
            return "failed"
        finally:
            self._stop_lock.release()


def colab_health() -> dict:
    # This operation cannot contact an address supplied by the browser or config.
    try:
        with httpx.Client(timeout=2.0, trust_env=False) as client:
            response = client.get("http://127.0.0.1:8000/health")
        response.raise_for_status()
        data = response.json()
    except (httpx.ConnectError, httpx.TimeoutException):
        return {"status": "unreachable"}
    except (httpx.HTTPError, ValueError):
        return {"status": "error"}
    if not isinstance(data, dict) or data.get("status") not in ("ok", "loading"):
        return {"status": "error"}
    return {"status": data["status"]}
