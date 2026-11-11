@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

call tools\script_config.bat "%~1"
if errorlevel 1 exit /b 1

if not "%~2"=="" set "MODEL=%~2"

set "BASE=http://127.0.0.1:%PORT%"

echo ================================================
echo  自测 %BASE%   model=%MODEL%
echo ================================================
echo.

echo [0/3] 预检 GET /healthz
curl --fail-with-body -sS -m 5 -w "  HTTP %%{http_code}  %%{time_total}s\n" "%BASE%/healthz"
if errorlevel 1 (
    echo.
    echo [错误] 连不上 %BASE%
    echo        先启动服务：start_proxy_daemon.bat ^(后台^) 或 start_proxy.bat ^(前台^)
    if not "%NO_PAUSE%"=="1" pause
    exit /b 1
)
echo.

echo [1/3] GET /v1/models
curl --fail-with-body -sS -m 15 -w "\n  HTTP %%{http_code}\n" "%BASE%/v1/models"
if errorlevel 1 exit /b 1
echo.

echo [2/3] POST /v1/chat/completions  (非流式，慢模型可能要几十秒)
curl --fail-with-body -sS -m 180 -w "\n  HTTP %%{http_code}  %%{time_total}s\n" -X POST "%BASE%/v1/chat/completions" ^
  -H "Content-Type: application/json" ^
  -d "{\"model\":\"%MODEL%\",\"messages\":[{\"role\":\"user\",\"content\":\"Reply with exactly: PROXY OK\"}]}"
if errorlevel 1 exit /b 1
echo.

echo [3/3] POST /v1/chat/completions  (流式 SSE)
curl --fail-with-body -sS -N -m 180 -w "\n  HTTP %%{http_code}\n" -X POST "%BASE%/v1/chat/completions" ^
  -H "Content-Type: application/json" ^
  -d "{\"model\":\"%MODEL%\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"Count 1 to 5, one number per line\"}]}"
if errorlevel 1 exit /b 1
echo.
echo === 测试结束 ===
echo 返回 500 且提示「GEMINI_API_KEY 为空 / 服务账号…」时：先跑 .venv\Scripts\python.exe tools\doctor.py 看配置
if not "%NO_PAUSE%"=="1" pause
exit /b 0
