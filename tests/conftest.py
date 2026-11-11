import os
import sys
import tempfile

import pytest

# 测试不打真实网络、不写生产日志、不污染真实用量账本
# （必须在 import 代理模块之前设置）
os.environ["PYTHON_DOTENV_DISABLED"] = "1"
os.environ["ENV_FILE"] = os.path.join(
    tempfile.mkdtemp(prefix="proxy-env-test-"), ".env"
)
os.environ["LOG_TO_FILE"] = "0"
os.environ["PREFLIGHT"] = "0"
os.environ["USAGE_DIR"] = tempfile.mkdtemp(prefix="proxy-usage-test-")
os.environ["SIG_CACHE_FILE"] = os.path.join(
    tempfile.mkdtemp(prefix="proxy-sig-test-"), "sig.jsonl"
)

# 让 tests/ 能 import 到项目根目录下的代理模块
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@pytest.fixture(autouse=True)
def _reset_logging():
    """每个用例结束后强制回到「仅控制台」，避免个别用例的临时文件 handler 泄漏，
    把测试请求写进 logs/proxy.log（曾经污染过真实日志）。"""
    yield
    try:
        import vertex_openai_proxy as vp

        os.environ["LOG_TO_FILE"] = "0"
        vp.setup_logging()
    except Exception:
        pass
