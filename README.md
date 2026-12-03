# vertex-openai-proxy

[![CI](https://github.com/2020638630/vertex-openai-proxy/actions/workflows/ci.yml/badge.svg)](https://github.com/2020638630/vertex-openai-proxy/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

本地 **OpenAI 兼容网关**：把标准 `/v1/chat/completions` 请求经官方 `google-genai` SDK 转发到 **Vertex AI**（Gemini），让只支持 OpenAI 协议的本地 Agent（如 ZCode）可以直接用 Vertex 额度。

也支持 OpenAI 兼容聊天通道和 [Colab Qwen-Image 生图](#colab-qwen-image-生图)。
本机看板提供用量统计、模型和价格配置、全局限额，以及独立的 Colab 生图工作台。

> **定位**：个人自用项目，围绕「本地可控 + 成本可观测」打磨 —— 密钥不出本机、出站脱敏、
> 每次调用花了多少可查。欢迎参考和借鉴，但不承诺生产可用性。

```
ZCode ──OpenAI 协议──▶ 127.0.0.1:4000 ──google-genai──▶ Vertex AI (Gemini)
                          ▲ 脱敏 / 工具映射 / 重试
```

## 为什么需要它

- 客户端只认 OpenAI 协议，而 Vertex 用的是 `generateContent` / `functionCall` 那套结构
- API Key（Express 模式）不能直接打 Bearer 端点（会 401），必须走 `genai.Client(vertexai=True, api_key=...)`
- 顺带做了一层出站脱敏，避免把密钥、口令、隐私发给第三方模型

## 快速开始

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

copy .env.example .env      # 然后填 GEMINI_API_KEY 或配置服务账号
.\.venv\Scripts\python.exe vertex_openai_proxy.py
```

或双击 `start_proxy.bat`（先跑一遍启动前体检：依赖 / `.env` / 鉴权 / 端口）。自测：`test_proxy.bat`。

体检单独跑也行，排查「服务起来了但每个请求都 500」时第一步就看它：

```powershell
.\.venv\Scripts\python.exe tools/doctor.py          # 端口取 .env 的 PROXY_PORT
.\.venv\Scripts\python.exe tools/doctor.py --port 4001
```

退出码 `0` = 可以启动（可能带告警），`1` = 有致命问题（缺依赖、凭证路径不存在、鉴权配置矛盾）。

端口优先级：**`.env` 的 `PROXY_PORT` 优先**（代理加载 `.env` 时 override，脚本与该值对齐，
传参不一致时会提示并改用 `.env` 的值）；`.env` 没写时依次用 命令行参数 > 环境变量 `PROXY_PORT` > `4000`。

### 推荐：后台模式启动（`start_proxy_daemon.bat`）

```bat
start_proxy_daemon.bat      :: 后台启动，窗口可关
stop_proxy.bat              :: 核验本项目进程身份后停止（端口默认取 .env 的 PROXY_PORT，也可传参：stop_proxy.bat 4001）
```

**为什么需要它**：Windows 控制台的「快速编辑模式」下，只要你在窗口里**用鼠标框选文字**，
控制台就会暂停输出，正在写 stdout 的进程会被阻塞 —— 表现为**端口还在监听、但所有 HTTP 请求超时**，
日志也停在某一刻不再增长。前台模式跑代理很容易踩到（选个文字就"假死"）。

后台模式把 stdout/stderr 重定向到 `logs\console.out.log` / `logs\console.err.log`，
进程脱离控制台，关窗口、误按 Ctrl+S、框选文字都不再影响服务。

> 出错时先看 `logs\console.err.log`（控制台输出与异常栈），再看 `logs\proxy.log`（应用日志）。

客户端侧填：

| 项 | 值 |
| --- | --- |
| Base URL | `http://127.0.0.1:4000/v1` |
| API 格式 | Chat Completions |
| API Key | 设置了 `PROXY_API_KEY` 就填该值。本机使用且未设置时可填占位值 |
| 模型 | `gemini-4-carbon` / `gemini-4-argon` / `gemini-4-neon` / `gemini-4-hydrogen` / `gemini-3.8-flash` / `gemini-2.5-pro` |

默认只接受本机客户端调用 `/v1/*`，并拒绝未经允许的跨站浏览器来源。看板与
`/stats` 仅限本机访问。跨站网页版客户端需在 `CORS_ORIGINS` 填写来源，例如
`http://localhost:3000`。使用 Docker、WSL 或局域网转发时，若代理看到的是非回环
对端，需设置独立的 `PROXY_API_KEY`，并让客户端发送 `Authorization: Bearer <值>`。
启用后，聊天、生图与模型列表都要求该凭据。健康探测可用开放的 `GET /healthz`。
监听非回环地址必须设置 Key，跨不可信网络传输时应由可信入口提供 HTTPS。
若模型接口因来源未获允许而拒绝请求，`proxy-access` 警告会区分普通请求与
OPTIONS 预检。同一来源每分钟最多一条。公网网页访问本机还可能受浏览器策略限制，
本项目尚未验证各浏览器的实际行为。

### 模型名称校验

聊天请求使用无法识别的短名或通道前缀时，代理直接返回 HTTP 404，并在有相近
匹配时给出最多三个建议。这类请求不进入额度检查，也不提交给上游。已配置模型
可通过 `GET /v1/models` 查看。

已有别名（如 `gemini-2.0-flash` 和 `deepseek-v4.1-flash-maas`）照常归一。
已配置的兼容通道继续支持 `provider/model` 动态模型名。Vertex 的
`publishers/.../models/...` 和 `projects/.../locations/.../...` 完整资源名
按原值传给 SDK，由上游检查访问权限和实际可用性。

如需使用目录外的 Vertex 短名，可在 `.env` 的 `VERTEX_EXTRA_MODELS` 补充，
以逗号分隔。原有 `DEFAULT_MODEL` 配置仍生效。`UNKNOWN_MODEL_FALLBACK=1`
可恢复旧版的未知名称向 Vertex 转发行为。

### DeepSeek-V4.1-Flash（Vertex MaaS）

使用短名 `deepseek-v4.1-flash-maas`，或在模型列表选择完整名称
`vertex-maas/deepseek-ai/deepseek-v4.1-flash-maas`。两者归一到完整名称，
经 Google `global/endpoints/openapi/chat/completions` 调用，账本的 `provider` 为 `vertex-maas`。
`DeepSeek-V4.1-Flash`（大写且没有 `-maas` 后缀）仍匹配原有 AMD 通道。

无需新增 Key：本通道复用 `.env` 中的 `GEMINI_API_KEY`，用 `x-goog-api-key` 请求头鉴权，
项目取 `GOOGLE_CLOUD_PROJECT`。Key 与项目支持热读取；这里的 API Key 用法已在本机账号实测，
不保证其他账号具有同样的模型访问权限。Gemini 仍使用原有原生通道。

2026-11-12 核对的 [Google Cloud 价格](https://cloud.google.com/model-garden/partner-models/pricing?hl=en)：
每百万 token 输入 **$0.30**、输出 **$1.20**、缓存命中输入 **$0.03**。
该模型已配置独立价格，不使用 AMD/NVIDIA 的本地零价记录，也不预扣 Google Cloud 赠金。
实际抵扣以 Cloud Billing 为准。

模型处于 Preview，[官方模型说明](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/maas/deepseek/deepseek-v41-flash)
目前承诺端点至少可用至 2026-11-28，可能延长。通用兼容通道支持流式及工具历史透传；
项目代码不为该模型执行 Gemini 格式转换。

2026-11-12 经本地网关实测：流式文本约 2.53 秒、流式 `add_numbers(17, 25)` 工具调用约
1.90 秒、回传工具结果后非流式回答 `42` 约 1.05 秒。三次均为 HTTP 200，流式收到
`[DONE]`，并返回 usage；延迟仅为本次小请求的测量值。

### Gemini 4 Carbon（Vertex）

客户端填写 `gemini-4-carbon`，走 Vertex 原生通道，已登记到 `/v1/models`。
截至 2026-11-12，官方支持 `global`，本项目按该区域的 Standard PayGo 标准价估算：
输入 **$4**、缓存命中输入 **$0.20**、输出（含思考）**$20** / 百万 token。
缓存价单独配置为 `cached_in`，覆盖全局缓存折扣。

单价来源：[Google Cloud 价格表](https://cloud.google.com/model-garden/pricing)。
截至 2026-11-30 的促销以净支出返还额度形式实现，本地估算**不预扣促销返还或账户赠金**；
实际可抵扣范围、余额和最终费用以 Cloud Billing 为准。该价格仅对应 Global Standard，
使用非 Global、Priority 或 Batch 时须另行核对价格。

2026-11-12 经本地代理 → Vertex Global 实测：非流式文本返回 `OK`；流式文本正常返回并以
`[DONE]` 结束；流式生成 `add_numbers(17, 25)` 工具调用，回传结果后非流式回答 `42`，
验证了工具历史签名还原。工具生成与回传各约 4 秒；首次流式文本因 TLS 重试耗时约 70 秒，
不作为正常响应速度参考。

本次实测 SDK 为 `google-genai==2.31.0`，未升级依赖；上述基础请求通过，
不代表已支持官方新版 SDK 的长输出续传等新功能。模型规格见
[官方说明](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/4-carbon)。

2026-11-27 已同步补齐 Gemini 4 全系模型至 `/v1/models` 与 `prices.json`（均为 Vertex Global Standard 美元 / 百万 token，思考 token 计入输出）：
- `gemini-4-carbon` / `gemini-4-argon`：输入 **$4.00** / 输出 **$20.00** / 缓存命中 **$0.20**
- `gemini-4-neon`：输入 **$3.00** / 输出 **$15.00** / 缓存命中 **$0.15**
- `gemini-4-hydrogen`：输入 **$1.50** / 输出 **$7.50** / 缓存命中 **$0.075**

## 鉴权模式

`.env` 里 `VERTEX_AUTH` 控制，默认 `auto`：

| 模式 | 触发条件 | 配额池 |
| --- | --- | --- |
| `api_key` | 只配了 `GEMINI_API_KEY` | Express 共享池（小，易 429） |
| `service_account` | 配了 `VERTEX_SA_JSON` + `GOOGLE_CLOUD_PROJECT` + `GOOGLE_CLOUD_LOCATION` | 项目配额（大） |

服务账号模式需要该账号有 `roles/aiplatform.user`，密钥文件不要入库（已在 `.gitignore`）。

## 多 provider：通用 OpenAI 兼容通道

除了 Vertex Gemini，还能把请求转发到**任何 OpenAI 兼容服务**：DeepSeek / 智谱 GLM / xAI Grok /
OpenAI / 本地 Ollama / 自建中转站。一个实现覆盖全部，配置驱动，新增一家不用改代码。

配置文件 `providers.json`（改完无需重启）：

```json
{
  "ollama":   { "base_url": "http://127.0.0.1:11434/v1", "api_key_env": "", "models": ["qwen2.5:7b"] },
  "deepseek": { "base_url": "https://api.deepseek.com/v1", "api_key_env": "DEEPSEEK_API_KEY",
                "models": ["deepseek-chat", "deepseek-reasoner"] }
}
```

### 预置的 provider

| provider | base_url | Key 环境变量 | 备注 |
| --- | --- | --- | --- |
| `ollama` | `http://127.0.0.1:11434/v1` | （无需） | 本地，成本 0 |
| `deepseek` | `https://api.deepseek.com/v1` | `DEEPSEEK_API_KEY` | 已实测 |
| `glm` | `https://open.bigmodel.cn/api/paas/v4` | `GLM_API_KEY` | 智谱，有免费档 |
| `siliconflow` | `https://api.siliconflow.cn/v1` | `SILICONFLOW_API_KEY` | 注册送额度 |
| `groq` | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` | 免费额度 |
| `grok` | `https://api.x.ai/v1` | `XAI_API_KEY` | 需充值 |
| `openai` | `https://api.openai.com/v1` | `OPENAI_API_KEY` | 需充值 |
| `openrouter` | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` | 一个 key 多家，有 `:free` |
| `relay` | 自填 | `RELAY_API_KEY` | 自建中转，空则跳过 |

通道缺少 `base_url` 时不参与路由。Key 留空时不发送相应的鉴权头，适用于无鉴权的本地上游。

### 路由规则

| 写法 | 结果 |
| --- | --- |
| `ollama/qwen2.5:7b` | 前缀命中 → provider=ollama，上游只收 `qwen2.5:7b` |
| `deepseek-flash` | 短名命中 deepseek 的 `models` 列表 → 走兼容通道 |
| `gemini-3.8-flash` | 已知 Vertex 模型 → 走 Vertex 原生通道 |
| `relay/任意名字` | 中转站，模型名原样透传 |
| `gemini-4-agron` | 未识别的短名 → 本地 404，并提示可能想用的模型 |

### provider 级代理配置

| 字段 | 取值 | 作用 |
| --- | --- | --- |
| `proxy` | `false` | 强制直连。国内站点（如 `developer.amd.com.cn`）走 Clash 反而更慢，加上它就绕开代理 |
| `proxy` | `"http://127.0.0.1:1080"` | 指定这条通道专用的代理，覆盖 `.env` 的 `VERTEX_PROXY` |
| 不写 | — | 默认：本地地址直连，其余走 `VERTEX_PROXY` |

通用 OpenAI 兼容通道的 key 存在 `.env` 里：改完**下一次请求就生效**（按 mtime 重读，不用重启）。显式清空 key 会立即停用该值，不会回退到进程里的旧 key。端口、日志和限额等启动时读取的配置需要重启。

### Google AI Studio（原生通道，非兼容层）

`aistudio/*` 虽然写在 `providers.json` 里，但**不走上面的通用兼容通道**，而是由代理用
原生 `generateContent` 转发（`api_key` 鉴权，`GOOGLE_AI_STUDIO_KEY`）。

原因：AI Studio 的 OpenAI 兼容层要求回传 `functionCall` 的 `thought_signature`，
而 OpenAI 协议里没有这个字段 —— ZCode 回传工具历史时必丢，多轮工具调用会 400：

```
400 INVALID_ARGUMENT: Function call is missing a thought_signature in functionCall parts.
```

改走原生通道后，签名缓存按**后端隔离**（Vertex 签发的签名不能喂给 AI Studio），
多轮工具调用实测正常：`gemini-3.1-flash-lite` 2.9s→2.2s、`gemini-3.1-pro-preview` 9.2s→2.6s。

### 本地优先：Ollama

```powershell
ollama serve                        # 默认 11434
curl http://127.0.0.1:4000/v1/models  # 会列出 ollama/qwen2.5:7b 等
```

`/v1/models` 对**核实过**的模型还会附带 `context_window` / `max_output_tokens`，
客户端可用来预填上下文长度；未核实的模型（如 `gemini-4-argon`）不编造这两个字段。

本地模型**不走代理**（代码里对 `127.0.0.1` 自动跳过 `VERTEX_PROXY`），成本为 0
（`prices.json` 里配成 0，`/stats` 会显示 $0）。

实测（qwen2.5:7b，本机 CPU）：非流式 9.9s、流式 3.3s、工具调用 2.1s。

### Colab Qwen-Image 生图

向代理的 `POST /v1/images/generations` 发送 `model` 和 `prompt`。
模型可写 `qwen-image-2.1` 或 `colab-image/qwen-image-2.1`，后者会出现在 `GET /v1/models`。
默认生成一张 1024×1024 图片，30 步、随机种子（`seed=-1`），响应为 `b64_json`。

首次使用时，在同级 `Google-Colab` 目录运行 `python qwen_image_cli.py auth` 完成授权。
在 Windows 上打开 [生图工作台](http://127.0.0.1:4000/studio)，点击 **一键启动 Colab**。
页面会显示申请 L4（超时 360 秒）、建立端口 8000 隧道和加载模型（超时 420 秒）的进度，也可展开查看最近日志。
服务就绪后会自动展示 **Colab 剩余点数、实时消耗速率与预估可用时长**，提交提示词即可生图；画廊在当前浏览器的 IndexedDB 内保存最近 50 张图片和参数。

如需临时分享给他人体验生图，可在本机 `/studio` 左侧点击 **生成临时分享链接**（托管同级 `Google-Colab/share_studio.py`）：通过异步排队中转 + 随机 Basic Auth 密码 + HTTP/2 Cloudflare 临时隧道对外仅开放专属中文生图页，与 4000 网关的聊天、看板、配置及 Colab 启停完全隔离，支持设置本次最大生图张数与一键撤销。

也可在终端运行 `python qwen_image_cli.py start`，再运行
`python qwen_image_cli.py tunnel --port 8000` 保持手动转发。

上游启用鉴权时，在代理的 `.env` 填入 `COLAB_IMAGE_API_KEY`，与上游的 Bearer 密钥一致。
代理直连本地转发端口，读取超时为 300 秒。无法连接时返回 503，读取超时时返回 502。

启动代理后，在联调脚本所在目录运行：

```powershell
python test_qwen_image_local.py --url http://127.0.0.1:4000 --prompt "测试通过本地网关生图"
```

代理在转发前按脱敏配置处理提示词。账本保留模型、耗时和 HTTP 状态，生图按零
token、零代理费用记账，并计入请求和频率限额。Colab 资源费用由外部服务管理。

### 本机模型与服务管理

从本机打开 [模型与服务](http://127.0.0.1:4000/model-settings)，可以查看模型、暂停或恢复兼容通道。
通道开关保存在 `data/provider-switches.json`，立即生效，重启后保留。暂停只影响代理接收的新请求。

在生图工作台点击 **释放 GPU** 并确认时，代理先清理托管隧道，再调用
`python qwen_image_cli.py stop --session qwen-img` 释放远端 GPU。
关闭代理会清理托管隧道。要停止远端 Colab 计费，请先释放 GPU。
模型管理操作仅接受本机同源请求。

同一页面可修改兼容通道的**上游模型列表**和模型发现结果（写入 `providers.json`）。
通道连接地址、密钥和 Vertex 原生模型目录继续由原配置维护。
普通兼容通道仍支持带通道前缀的动态模型名。新请求按完整模型 ID 记账，
短名和带前缀的请求共享价格，历史账本的模型名保留原样。

**模型价格**按每百万 token 填写，支持美元及价目表中配置了汇率的币种。
通过页面保存后，`prices.json` 更新（配置了 `PRICES_FILE` 时使用该路径），
看板按新价格重算历史估算，今日全局估算消费和消费限额也立即使用新价格。
实际扣费以提供商账单为准。生图通道与明确的 `:free` 模型仍按零代理费用记账。

**全局用量限额**支持预警或拦截模式、RPM、每日请求数、总 token、未缓存
输入 token、美元消费和硬熔断倍率。保存后立即生效，既有账本和准入状态保留。
页面保存的限额存于 `data/budget-settings.json`，重启时优先于 `.env` 的对应项。
删除这个本地文件后重启即可恢复 `.env` 管理。

### usage 字段归一

各家命名不同，统一映射后才算得准账：

| 来源 | 输入 | 输出 | 缓存命中 |
| --- | --- | --- | --- |
| OpenAI 风格 | `prompt_tokens` | `completion_tokens` | `prompt_tokens_details.cached_tokens` |
| DeepSeek | `prompt_tokens` | `completion_tokens` | `prompt_cache_hit_tokens` |
| Anthropic 风格 | `input_tokens` | `output_tokens` | `cache_read_input_tokens` |

## Claude（AnthropicVertex）

`model` 以 `claude-` 开头时走独立分支，用官方 `anthropic[vertex]` SDK 转发，消息/工具双向转换由 `claude_adapter.py` 负责。

| 项 | 值 |
| --- | --- |
| 区域 | **只能是 `global`**（`us-east5` / `us-central1` / `europe-west1` 实测全部 404） |
| 凭证 | 复用 `VERTEX_SA_JSON`（服务账号 JSON） |
| 已确认存在的模型 ID | `claude-sonnet-4-5@20250929`、`claude-opus-4-5@20251101`、`claude-haiku-4-5@20251001` |
| 本项目不可用 | `claude-3-7-sonnet@20250219`、`claude-3-5-sonnet-v2@20241022`、`claude-3-5-haiku@20241022`（404） |

### 实测记录（2026-10-17）

**结论：代码侧已就绪，当前项目无法调用，卡在配额「0 到 0」锁死。**

1. 三个模型都存在，但配额为 0，调用返回：

   ```
   429 Quota exceeded for aiplatform.googleapis.com/global_online_prediction_requests_per_base_model
   with base model: anthropic-claude-sonnet-4-5.
   Please submit a quota increase request.
   ```

2. 到控制台 `IAM 和管理 → 配额` 尝试自助提额（指标 `online_prediction_requests_per_base_model`，
   base model `anthropic-claude-*`）时，**无法提交**：

   > 请输入 0 到 0 之间的新配额值，根据您的服务使用记录目前不符合条件

   即：新账号没有产生付费使用记录前，自助提额表单被锁死在 0~0。

3. 与 `us-east5` 等区域无关（这些区域本身就是 404），也与服务账号权限无关（Gemini 同凭证正常）。

**后续怎么恢复**：等账号积累了实际计费使用记录后再去同一页面尝试提额；一旦配额 > 0，
`claude-*` 无需改任何代码即可使用。在此之前该分支只会返回带中文提示的 502，不影响 Gemini。

可用环境变量：`CLAUDE_REGION`（默认 `global`）、`CLAUDE_PROJECT`（默认同 `GOOGLE_CLOUD_PROJECT`）。

## 主要能力

- **消息映射**：`system` → `system_instruction`；`assistant` → `model`；连续同角色合并；`function_response` 强制独立成 turn（否则上游 400）
- **工具调用**：`tools` / `tool_choice` 双向映射，支持并行调用；`thought_signature` 按 `tool_call_id` 缓存并在回传时还原（3.8-flash / 4-argon 强制要求）
- **服务端工具代执行**：模型调用 `Google:web_search` 时由网关内部用 `google_search` 执行并把结果回灌，客户端无感知（`SERVER_TOOL_BRIDGE=1`）
- **图片输入**：`image_url` / `input_image` / `image` 三种块写法都认；`data:` base64、**本地路径**、`file://`、`http(s)` 均可。本地路径由代理读成字节再传（Vertex 不认本地路径），单图上限 20 MB
- **出站脱敏**（`sanitizer.py`）：按规则检测密钥、令牌、私钥、连接串口令、邮箱、手机号、
  身份证、通过 Luhn 校验的银行卡。聊天扫描消息文本和消息里的工具调用参数，生图扫描提示词。
  工具定义、图片内容、姓名、地址和依赖业务上下文的隐私不在规则保障范围内。
- **流式**：SSE 逐帧输出，占位符跨 chunk 也能还原
- **健壮性**：429/5xx 指数退避重试；硬错误以 HTTP 502 + JSON 返回；模型名归一化与别名改写

## 配置

配置在 `.env`，逐项说明见 `.env.example`。API Key 支持热更新；端口、日志和限额等启动时读取的配置需要重启。

常用：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PROXY_HOST` | `127.0.0.1` | 监听地址，监听非回环地址需同时配置代理 Key |
| `PROXY_API_KEY` | 空 | 设置后 `/v1/*` 要求 Bearer，包括模型列表 |
| `CORS_ORIGINS` | 空 | 允许跨域访问的 HTTP(S) 来源，逗号分隔 |
| `VERTEX_EXTRA_MODELS` | 空 | 额外允许的 Vertex 模型短名，逗号分隔 |
| `UNKNOWN_MODEL_FALLBACK` | 0 | 设为 1 时恢复未知模型转发到 Vertex 的旧行为 |
| `SANITIZE_ENABLED` | 1 | 脱敏总开关 |
| `SANITIZE_NETWORK` | 0 | 是否连 IP 一起脱（写代码时建议关） |
| `SERVER_TOOL_BRIDGE` | 1 | 服务端工具代执行 |
| `BRIDGE_SEARCH_MODEL` | gemini-2.5-flash | 桥接搜索固定用的快模型 |
| `RETRY_MAX_ATTEMPTS` | 3（示例配置为 4） | 最大尝试次数，含首次请求 |
| `THINKING_BUDGET` | 空 | 思考预算；2.5-flash 可设 0，2.5-pro 最小 128 |

## 用量与限额

每次请求都会记一行到 `data/usage/YYYY-MM-DD.jsonl`（保留 14 天，`data/` 已忽略）：

```json
{"ts":"22:04:46","model":"gemini-3.8-flash","provider":"gemini","in":7,"out":2,"ms":4196,"ok":true,"tools":0}
```

- 通过限额守卫的客户端请求结束时记一行（正常、上游失败、断流或取消）；被限额守卫/Pydantic提前拒绝的请求不记入账本。重启会从当天文件重建计数，不会清零
- 启动时读回当天账本，所以重启不影响当日累计

### 限额与「软着陆」

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `RPM_LIMIT` | 30 | 60 秒滑动窗口，超了**立即** 429（60 秒后恢复） |
| **`DAILY_COST_LIMIT`** | **25** | **主口径：当日估算花费（美元）**，`0` = 关闭 |
| `DAILY_UNCACHED_LIMIT` | 5,000,000 | 只算未命中缓存的输入 token（防单日反复重传） |
| `DAILY_TOKEN_LIMIT` | 10,000,000 | 兜底：in + out 总 token（防死循环） |
| `DAILY_REQ_LIMIT` | 500 | 每日请求数 |
| `LIMIT_HARD_MULTIPLIER` | 3 | 花费/token 任一超上限 N 倍时强制熔断；`0` = 关闭 |
| `LIMIT_MODE` | `block` | `warn` 只记日志不拦；`block` 启用软着陆 |
| `SESSION_MAX_ADMISSIONS` | 1024 | 当前预算日的会话准入容量；满额返回 503，不淘汰已准入会话 |

**为什么主口径是「钱」而不是「token」**：同一个 token 数量在不同模型上价格差几十倍。
实测同一天 4520 万 token：

```
deepseek/deepseek-flash（$0.30/M，命中 96%）  →  $6.27
gemini-4-argon         （$4.00/M）            →  约 $180
```

按 token 卡阈值必然两头不讨好：便宜模型没花多少就被拦，贵模型没拦住钱已经烧掉。
花费按 `prices.json` 的单价实时累计（`_apply()` 里增量算，不重算账本）。

**软着陆**：额度用完后**不会掐断正在跑的会话**，只写 `[额度预警]`；
尚未准入的会话返回 429。每个会话独立登记，A/B 交替请求不会覆盖彼此的资格，
被拒请求也不会因立即重试而变成已准入会话。预算检查与登记在同一把锁内完成。
例外：花费或 token 超过 `LIMIT_HARD_MULTIPLIER` 倍时强制熔断，防 Agent 死循环一夜烧穿。
RPM 与硬熔断对已准入会话同样有效。准入意味着通过本地请求检查，上游失败或取消不撤销已有资格。

### 会话标识与生命周期

- 客户端可随每次请求发送 `X-Session-ID`，值为 1～256 个无空格的可见 ASCII 字符。
  同一真实会话使用同一个 ID，不同会话必须使用不同 ID；**不要在 provider 全局固定配置同一个 ID**。
  显式 ID 跨模型保持同一准入资格，切换工具或 developer 指令不会改变它。
- 未提供 ID 时，用规范化模型（含 provider/backend）与首条非空 user 内容推定身份。
  这是兼容性回退：相同模型、相同开场的两个真实会话可能合并，裁剪/改写首条消息可能分裂身份。
  没有可靠首条用户消息时按单次请求处理，不建立续聊资格。不能把这种回退当成严格的真实会话隔离。
- 身份只保留进程内 HMAC，不存原始 ID、首条正文或 Authorization。
  当前本地网关采用一个共享主体作用域；会话 ID 是客户端提供的关联键，**不提供鉴权或租户安全隔离**。
  诊断中的 `session_source` 为 `explicit` / `inferred` / `request_only`；账本也记录来源，关闭详细诊断仍保留此标记。
- 已准入资格在当前预算日内保留，不按 TTL/LRU 淘汰。容量满时拒绝新资格（503），不影响已有会话；
  被拒请求不占槽。`/stats` 的 `today.session_admission` 提供数量、容量和生命周期，不列出身份。
- 跨天清空准入资格，下一请求按新预算日重新判断；RPM 的 60 秒窗口跨午夜保留。
  **进程重启清空准入资格，但恢复当天用量**：重启时若已超限，旧会话也需重新准入并可能被拒。
  不从历史账本、诊断指纹或客户端历史长度反推资格。跨午夜完成的在途请求仍沿用现有完成日记账口径，
  不因结算而建立次日资格。

当前预算与准入管理适用于单进程部署；并发准入会串行核验已知累计用量，但不预留未知的上游 token/费用，
所以已在途的请求可能让累计值越过阈值。多 worker 部署或严格费用预留需要共享事务管理，当前不提供此保证。

**成本口径的已知边界**：价格取自 `prices.json`，模型没配价时该次调用按 $0 计入
（`/stats` 的 `missing_prices` 会列出来提示你补）；OpenRouter 的 `:free` 模型直接记 0。

### 估算花费

单价放在根目录 `prices.json`（美元 / 百万 token），**改完不用重启**，`/stats` 每次现读：

```json
{ "gemini-4-argon": { "in": 4.0, "out": 20.0 },
  "gemini-3.8-flash": { "in": 0.75, "out": 3.75 } }
```

默认值取自作者本机结算账号的价目表导出（**Default 计费模式**，不含 1/3 年节省计划折扣）。
各家官方报价币种不同：智谱、硅基流动用人民币，用 `"currency": "CNY"` 标注，
加载时按 `_fx` 里的汇率统一折算成美元再计算；OpenRouter 的 `:free` 模型按后缀自动记为 0，无需逐条登记。
注意两点：**长上下文档**（如 2.5 Pro >200k token）单价更高，这里只取标准档；
`Claude` 不在该价目表内，故未配置，用到时会出现在 `missing_prices` 里。

#### 缓存折扣（为什么账单比"标价×token"低很多）

Gemini 的**隐式上下文缓存默认开启**，命中部分按输入价的 **10%** 计费（`_cache_discount: 0.9`）。
Agent 场景每轮都会重发几乎相同的前缀（system prompt + 工具定义 + 已读文件），命中率往往很高。

- 响应 `usage_metadata` 里的 `cachedContentTokenCount` 就是命中量，本代理已记录为账本里的 `cache` 字段
- `/stats` 同时给出「缓存命中率」，费用按 `未命中×全价 + 命中×一折 + 输出×全价` 计算
- 门槛：Gemini 4 / 3 系列 4,096 token，**3.8 Flash 6,144**，2 系列 2,048

实测（同一段 9,307 token 前缀连发两次）：第二次 `cache=4081`，命中 44%。
Agent 真实负载因前缀更稳定，命中率通常更高。

- `_note` 会原样显示在 `/stats` 页面底部，用来提醒"这是示例价"
- 没配价格的模型不会编造金额，会列在 `/stats` 的 `missing_prices` 里
- 价格同时用于成本展示与 `DAILY_COST_LIMIT` 拦截；未配价格的模型无法提供有效的成本限额保护

### 计数口径与完整性边界

账本的 `requests` 是已记录的**客户端请求数**，不是实际发往上游的 HTTP 调用次数。
`tools` 是本请求中已观察到的模型工具调用数量，不代表客户端已执行或执行成功。
兼容通道流式调用按 choice 与工具 index 去重，稳定 ID 作为缺少 index 时的关联依据；
同一调用的名称或参数分片、重复帧不会重复计数。失败或断连保留中断前已观察到的数量，
没有可识别 index 或 ID 的片段不推算为新调用；历史漏计记录不回填。
服务端搜索和桥接生成的已知用量按模型合并到同一行。没有用量报告的重试不会另记一行，
也不会推算其 token。代理的费用是估算值，实际扣费以供应商账单为准。

Gemini 与 OpenAI 兼容流按**同一次上游调用内的累计快照**合并原始字段：没有 usage 的帧
不覆盖，缺字段保留前值，明确的 `0` 会覆盖；既不逐帧求和，也不取历史最大值。
Gemini 合并后再计算包含思考的输出（`candidates + thoughts`，并用已知的 `total - prompt`
补足）。OpenAI 的 `completion_tokens` 本身包含推理 token，不再重复加思考。
失败/取消时仍保留已经观察到的输入、输出与缓存，未知用量不会推算或回填。

新账本行的可选 `observation` 使用 `schema_version=1` 与进程 `epoch` 分界，提供 `request_id`、`stream`、`usage_present`、`cache_reported`、
`usage_fields`、`usage_invalid`、`usage_complete` 与 `usage_scope`：

- `usage_present=false` 表示没有拿到上游 usage；`cache_reported=false` 表示缓存未报告，**不能解释为未命中**。
  原有数值列为了旧工具兼容仍可能是 `0`，须结合这些标记判断；明确缓存 `0` 才是上游报告的零值。
- `usage_complete` 表示请求成功、所观察的调用具备所需的输入/输出用量，且无已知覆盖缺口。
  单次调用或完整覆盖的桥接都可为 `true`。失败、无效用量、重试覆盖缺口与
  Claude 适配器边界标为 `false`。该标记不代表缓存字段和价格齐全。
- `single_upstream`：单次调用；`retried_final_only`：发生过重试，只观察最终可取得的调用。
- `bridge_aggregate`：桥接各轮生成、搜索和代码执行在拿到用量后分别封存，按实际模型合计。
  每个客户端请求仍只写一条账本，失败或断连时保留已观测的用量。单调用缓存指标排除这类记录。
  旧账本的 `bridge_last_observed_only` 和 `bridge_initial_only` 仍分别表示只观察到最后一次生成和初始流。
- 桥接的 `usage` 保留最终生成的用量，整条链路的已知合计见 `proxy_usage` 和账本。
  `PROXY_USAGE_ENABLED=0` 可隐藏响应扩展字段。实际用量覆盖完整时才标记完整。
  费用按各模型单价估算，桥接计入后可能更早触发日消费限额。搜索 grounding 的额外费用
  未计入。Gemini 上报的 `tool_use_prompt_token_count` 单独写入 `observation.usage_extra`，
  桥接另用 `usage_extra_by_model` 保留各模型已报告的合计。缺字段不覆盖，同一调用的显式零值
  会覆盖前值。这两个诊断字段不参与计费、限额、缓存统计或客户端 `usage`。
- `claude_adapter_terminal_only`：保留现有 Claude 适配器的输入/输出口径；只在终态得到用量，
  中断前适配器未提供的 token 无法保留。Claude 原生缓存读取/创建 token 不纳入本轮计费映射，`cache_reported=false`。

新增字段不影响旧账本加载。历史记录缺少这些字段时应视为“报告情况未知”，不会给旧数据补造完整性或缓存命中结论。

`/stats` 的 `today`、各个 `daily` 行及 `total` 新增 `cache_observation`：

- `hit` / `zero`：上游明确报告的缓存正值 / 零值请求数；`unreported`：明确未报告；
  `unknown`：旧账本或缺少报告标记；`invalid`：已知无效用量或不合理缓存值。
  这些计数只描述已观察到的字段，不把零值归因为 TTL、门槛或前缀变化。
- `sampled_requests`、`sampled_input_tokens`、`sampled_cached_tokens` 与 `token_hit_ratio`：
  只统计成功、`single_upstream`、完整且明确报告输入与缓存的请求；输入为零、失败、重试、桥接、
  未报告和旧数据不进入分母。没有合格样本时比例为 `null`，面板显示 `—`；这是样本比例，不是全部请求的估计值。
- `signature_cache`：`observed_requests` 是具备签名观测的请求数，`lookups` / `hits` / `misses`
  是历史工具调用原始 part 的查找次数；`degraded_calls` 是缺失后被改写为文本的历史调用数，
  `evictions` 是本请求保存原始 part 时触发的逐出数。重复回放同一条缺失历史会逐请求计数，
  不代表独立事故数；这些事件也不能单独证明缓存未命中的原因。仅记录数量，不记录签名或工具参数。

原有 `cache_hit_ratio`、缓存 token、费用及限额口径保留以兼容旧客户端；它们可能包含报告情况未知的旧数据，
不能替代上述完整样本统计。控制台缓存卡片优先展示新口径及样本覆盖情况。

### 查看用量

```
GET /stats                 今日 + 近 7 日，JSON
GET /stats?format=html     服务端拼的简易一屏页面
GET /stats?session=<ref>   按匿名会话引用筛选
GET /stats?session=unattributed  历史／无法归属的记录
GET /dashboard             网关用量看板
GET /healthz               存活探针 + 当前限额模式
```

控制台顶部的「会话筛选」支持全部、明确 ID 会话、推定会话及历史／无法归属。
费用、token、请求、缓存、趋势、模型分布与错误记录联动；**额度水位和限流状态始终是全局数据**。
切换期间清空前一个筛选的数据；同一筛选刷新失败时才保留其旧数据，并明确标注。

`/stats` 的 `scope` 标明当前筛选，`sessions` 始终列出查询天数内的所有可归属会话，
包括匿名 `ref`、来源、首次/末次记录时间、请求数和模型列表；`unattributed_requests` 是窗口内无法归属数量。
筛选后的数据在 `today` / `daily` / `total` / `errors` / `missing_prices`；
`global_today` 保留实际预算检查使用的全局快照，`global_missing_prices` 是全局查询范围内的缺价模型。
统计费用按当前价格重算，可能与预算中累计的估算费用不同，筛选不会改变任何额度、RPM 或准入资格。

新请求在账本 `observation.session_ref` 中保存 `s1.<启动周期>.<匿名摘要>`，关闭详细诊断仍会保存。
明确 ID 在同一次运行内跨模型归为同组，推定身份仍按模型区分；重启后，同一客户端 ID 形成新的统计组。
**旧记录没有引用时不补造会话归属**，也不根据正文或日志猜测迁移；它们在「历史／无法归属」中保留。
统计引用不是原始客户端 ID，也不能用于恢复或取得会话准入资格。
`skipped_records` 和 `read_errors` 分别报告无法解析的记录数及读取失败的日期，页面会提示统计覆盖不完整。

## 工具恢复

### 聊天请求自动恢复

试用时，在 `.env` 中设置以下两个开关并重启代理，客户端保持原来的
Chat Completions 地址和模型 ID。对只需要单轮过滤的场景，可以仅打开第二项。
两个开关均默认关闭，把它们改回 `0` 后重启即可退出试用。

```dotenv
TOOL_RECOVERY_AUTO_ENABLED=1
TOOL_RECOVERY_SUPPRESS_ENABLED=1
```

`TOOL_RECOVERY_AUTO_ENABLED=1` 可单独开启聊天请求中的自动建议实验。它检查
`/v1/chat/completions` 历史末尾配对的单个函数调用和结果。当前只识别
`read_image` 读取 `.java` 时明确返回的不支持格式错误，且本轮须声明唯一的
`read` 文本工具、接受同一 `file_path`。符合条件时，在原工具结果后追加固定的
阅读建议，并记录带请求 ID 的 `tool_recovery_hint`。客户端继续负责权限检查和
工具执行。开关默认关闭，也可独立于建议 API 使用。

`TOOL_RECOVERY_SUPPRESS_ENABLED=1` 开启独立的单轮工具过滤实验。请求历史末尾
出现两个连续失败的工具批次时，代理先确认替代工具仍符合条件，再从这一次的
工具列表移除误用工具，保留全部历史结果。一个批次最多识别 16 个调用，所有结果
须按不同的调用 ID 一一配对，且全部属于同一工具、同一种明确格式错误，才计为
一次失败。不同文件路径可以计为同类错误。成功结果、其他工具或新指令会打断序列，
第三个及以后的连续失败批次恢复原工具列表。重放同一份历史得到相同结果。首条规则
沿用上述源码误读判定，开关默认关闭。命中时日志记录 `tool_recovery_suppressed`，
同一请求无需再追加恢复建议。

实测使用 DSH 和原始 `deepseek-v4.1-flash-maas`。`read_image` 连续两次读取
Java 文件失败后，代理仅在下一次上游请求中移除该工具，候选从 34 个降到 33 个。
模型随后用 `read` 成功读取文件，之后的请求恢复 34 个工具。并行失败批次已经用
真实会话工具轨迹和模拟上游做过离线回放，真实模型验证覆盖的是连续单调用失败。
排查时，在 `logs/proxy.log` 中用 `request_id` 对照 `tool_recovery_suppressed`
和 `request_shape`，可以核对过滤命中及该请求的工具数量。

### 显式建议 API

Harness 可在工具调用失败后主动向代理请求建议。在代理环境设置
`TOOL_RECOVERY_ENABLED=1` 并重启即可启用。接口沿用 `/v1` 的 Bearer、本机访问
和 Origin 规则。默认关闭时，通过访问检查的请求会收到 `404`。

`POST /v1/tool-recovery/advice` 接受 UTF-8 JSON，请求体上限 8 KiB。超限返回
`413`，格式、重复键或字段无效返回 `400`。例如，Harness 发现图像读取工具
无法处理 Java 源码，并有一个已授权的文本读取工具，可以发送：

```json
{
  "version": 1,
  "failed_tool_id": "f1",
  "error_kind": "capability_mismatch",
  "expected_capability": "read_text",
  "same_failure_count": 1,
  "candidates": [{"id": "c1", "capability": "read_text"}]
}
```

```json
{"version":1,"action":"use_tool","reason":"unique_read_candidate","candidate_id":"c1"}
```

每次请求使用临时短 ID，仅允许 ASCII 字母、数字、短横线和下划线，长度为
1–32 字符。候选最多 16 项，候选 ID 唯一。只读能力支持 `read_text`、
`read_image`、`list_files`、`search_text`。`expected_capability` 可省略或为
`null`；候选可标记为 `other`，该值不参与替代匹配。Harness 按同工具、
同语义参数、同错误类别计数，`same_failure_count` 是包含本次的整数 1–100。
语义参数变化时重新计数。只有确认本次调用为可安全重试的只读操作时才发送
`safe_read_retry: true`，省略时默认为 `false`。

规则按错误类别决定。同一类别内从上到下选择适用条件：

| 错误类别 | 条件 | `action` | `reason` |
| --- | --- | --- | --- |
| `permission_denied` | 任意 | `pause` | `permission_denied` |
| `capability_mismatch` | 排除失败工具后，恰有一个候选符合期望的只读能力 | `use_tool` | `unique_read_candidate` |
| `capability_mismatch` | 有多个候选匹配 | `abstain` | `ambiguous_read_candidates` |
| `capability_mismatch` | 无匹配且同项失败至少两次 | `pause` | `repeated_deterministic_failure` |
| `capability_mismatch` | 其余 | `abstain` | `no_read_candidate` |
| `invalid_arguments` / `not_found` | 同项失败至少两次 | `pause` | `repeated_deterministic_failure` |
| `invalid_arguments` / `not_found` | 首次失败 | `abstain` | `first_deterministic_failure` |
| `transient` | 未确认可安全重试 | `pause` | `unsafe_retry` |
| `transient` | 确认可安全重试且已失败多次 | `pause` | `retry_budget_exhausted` |
| `transient` | 确认可安全重试且为首次失败 | `retry_later` | `first_safe_read_retry` |
| `unknown` | 任意 | `abstain` | `unknown_error` |

仅 `use_tool` 响应带 `candidate_id`。Harness 从当前已授权工具构造候选，
执行前重新检查权限和参数，并自行决定退避等待。请求字段仅限上述 schema。
路径、实参、提示词、原始报错、工具输出和来源会话数据应留在客户端。
代理只计算建议，无工具执行、调用改写或恢复保证。接口不调用模型，
不使用模型用量账本或 RPM 限额，不保存建议请求，也不收集反馈或训练数据。
两种合成事件的映射示例见 `tests/test_tool_recovery.py`。

## 任务卡体检（MCP 工具）

`tools/criteria_mcp.py` 是一个 stdio MCP 服务，**让会话自己调用**：写任务卡/需求文档时
先体检一遍，把"会导致理解分歧的表述"挑出来，再发给模型执行。

| 工具 | 成本 | 作用 |
| --- | --- | --- |
| `lint_prompt` | **0** | 规则检查：模糊词（适当/尽量/美观…）、缺禁止项、缺验收标准 |
| `review_criteria` | 约 $0.002 | 走本地代理做歧义分析，每条给「解读A / 解读B / 隐患 / 建议改写」 |
| `get_usage` | **0** | 今日花费与限额水位，跑重活前先看一眼 |

安装与配置（ZCode 等客户端的 MCP 配置里加一段）：

```powershell
pip install mcp
```

```json
{
  "mcpServers": {
    "prompt-criteria": {
      "command": "python",
      "args": ["tools/criteria_mcp.py"],
      "env": {
        "PROXY_BASE": "http://127.0.0.1:4000",
        "CRITERIA_MODEL": "deepseek/deepseek-flash"
      }
    }
  }
}
```

**设计约束**（有意为之）：

- 全部经本地代理转发 → 自动计入账本、受限额保护，不另开一条计费链路
- **只输出建议，不改用户原文** —— 代理不替用户改写意图，改不改由人决定
- 默认 `deepseek-flash`（$0.002/次）；需要更强判断力时把 `CRITERIA_MODEL` 换成
  `gemini-4-argon`（约 $0.1/次）

## 本机控制台

在仓库根目录执行一次前端构建：

```powershell
npm --prefix frontend ci
npm run build
```

构建产物位于 `web/dist/`。之后启动 Python 代理即可访问，不需要运行 Node 服务：

- [用量看板](http://127.0.0.1:4000/dashboard)提供请求、估算费用、Token、缓存、全局水位、会话筛选和 60 秒自动刷新。
- [生图工作台](http://127.0.0.1:4000/studio)提供 Colab 启停、点数与预估时长、日志、临时外网分享、图片生成和本地画廊。
- [模型与服务](http://127.0.0.1:4000/model-settings)提供兼容通道、模型价格、全局限额和 Vertex 原生模型四个标签页。

缺少构建产物时，用量看板和模型页加载旧版页面，工作台提示执行构建。
如果启动代理后才首次构建，请重启代理。

用量看板将 `requests > 0` 的日期绘制为有调用，`alive` 为真且请求数为 0 的日期绘制为零调用。
其余日期标记为无数据，折线在这些日期断开。心跳记录位于 `data/usage/YYYY-MM-DD.alive`，不计入用量统计。

## 日志

写入 `logs/proxy.log`（UTF-8），按大小自动切分，**磁盘占用封顶**：

```
LOG_MAX_MB=5      单文件上限
LOG_BACKUPS=5     保留份数
→ proxy.log / proxy.log.1 … .5，总计约 30 MB
```

日志同时打到控制台；启动时会打印实际文件路径。`logs/` 已在 `.gitignore` 中。

`USAGE_DIAGNOSTICS=1` 默认启用本轮真实使用观察；设 `0` 可关闭请求形状诊断。
`request_shape` 与 `request_usage` 使用同一个服务端生成的请求 ID，记录在上述轮转日志中，
沿用 `LOG_TO_FILE`、`LOG_MAX_MB` 和 `LOG_BACKUPS` 的磁盘限制，不另建无上限诊断文件。
账本只增加小型完整性标记、会话来源与匿名统计引用，不写入完整历史的指纹数组。

诊断基于脱敏后的入站消息，不改变上游请求：记录 stream、固定白名单客户端类别、消息角色数与 JSON 字符长度、
系统/developer 与工具定义的 HMAC、工具数量、推定会话关联 HMAC，以及与上一条同会话请求的公共消息前缀长度/首处分歧索引。
客户端类别只由 UA 的已知标记归类（含 DeepSeekHarness），无法辨认时标为 `other` 或通用 SDK，
不保存原始 UA、用户自定义会话头、Authorization、消息正文或工具参数。

HMAC 使用每进程随机密钥（不保存），同进程稳定，重启后不可比较；日志 `epoch` 标识这个边界。
路由诊断复用准入层的身份摘要并按模型分开比较前缀，`session_source` 标明显式、推定或请求级来源。
未提供显式 ID 时，相同模型的同文任务/并行会话可能碰到一起，裁剪/改写首条 user 会断开关联，
不能当作客户端真实会话 ID。诊断缓存进程内最多保留 128 个会话（与准入资格登记独立），每会话最多比较前 512 条消息，淘汰后首次观察不做前缀结论；
超出上限会显式标记 `prefix_truncated`。并发同会话比较的是摘要观察顺序，不是完成顺序。
这些摘要用于之后区分“请求前缀变化”和“上游缺字段”，当前不据此推断缓存差的原因。


字段格式：`时间 级别 模块 内容`，其中模块区分 `vertex-proxy`（业务）、`uvicorn.access`（访问）、`httpx`（上游请求）。

## 测试

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m black --check .
.\.venv\Scripts\python.exe -m pip check
```

测试隔离真实 `.env`、日志、签名缓存和用量账本，不调用上游模型。Windows 下另有批处理与进程身份校验测试。

用例覆盖历史踩过的坑：并行工具合并、`function_response` 不合并、`thought_signature` 回传与
**缺签名降级**、服务端工具桥接、429 重试、硬错误 HTTP 化、脱敏往返、流式拆包、
额度软着陆与按花费限额、`max_tokens` 截断、图片块（base64 / 本地路径 / `input_image`）、
`/v1/models` 能力元数据。

## 常见报错对照

| 客户端看到的现象 | 真正原因 | 处理 |
| --- | --- | --- |
| 连接被拒绝 / 无法连接 127.0.0.1:4000 | **本代理没启动** | 双击 `start_proxy.bat`，或 `python vertex_openai_proxy.py` |
| 启动脚本报「进程启动后立刻退出」，或 `console.err.log` 里有 `ModuleNotFoundError` | 依赖没装到当前这个 Python 上 | 双击 `setup.bat`（或 `python -m pip install -r requirements.txt`） |
| 启动脚本报「服务账号 JSON 不存在」 | `.env` 的 `VERTEX_SA_JSON` 指向的文件不在了（换机器 / 移动过项目） | 把 JSON 放回去，或改 `VERTEX_AUTH=auto` 回落 API Key |
| 体检说端口被占用但 `/healthz` 没响应 | 别的程序占了 4000，或上一个代理进程僵住 | `stop_proxy.bat` 收尾；或换端口（`.env` 的 `PROXY_PORT`） |
| `[网络不可达] Clash/VPN 的代理端口 127.0.0.1:7897 连不上` | Clash / VPN 没开，或换了端口 | 开 Clash；改 `.env` 的 `VERTEX_PROXY` |
| `[网络不可达] 本机连不上 Google` | 没联网，或未配代理且被墙 | 检查网络；配 `VERTEX_PROXY` |
| `本机到 Google 的连接不通或被打断` | 节点抖动、TLS 被重置 | 代理已自动重试过，换节点或稍后重发 |
| `429 RESOURCE_EXHAUSTED` | 配额/速率用尽 | 等 30~60 秒；或改用 flash；Claude 需先申请配额 |
| `missing a thought_signature` | 签名缓存缺失或对应记录已淘汰 | 新建对话；或改用 2.5 系列 |
| `404 NOT_FOUND ... publishers/.../models/X` | 模型 ID 不存在或区域不对 | Gemini 用 `location=global`；Claude 也仅 global |
| `maxOutputTokens ... supported range is from 1 to 65537` | 客户端把 `max_tokens` 按"上下文长度"填超了（如 128000） | 代理已按 `MODEL_META` 自动截断并记 WARNING；建议客户端也改到 65536 以内 |
| `max_tokens and max_completion_tokens cannot both be set` | 客户端同时发了这两个字段 | 代理已去重（保留 `max_tokens`）；无需处理 |
| `Function call is missing a thought_signature`（aistudio/*） | 走了 OpenAI 兼容层 | 已改为原生通道，**重启代理后生效** |
| 模型说「看不到图片，只能看到路径」 | 图片块没转成上游输入（旧版本把本地路径当 `file_data` 直传，Vertex 不认） | 已支持本地路径读成 `inline_data`；看日志有没有 `含 N 个图片块` 判断是客户端没发还是代理没转 |
| 模型把工具调用写成文本（`call:default_api:Bash{...}`） | 历史里的 `functionCall` 缺 `thought_signature`，模型降级 | 已降级为文本兜底；但历史仍"脏"，**新建对话**可彻底恢复 |
| 某轮突然 `cached=0`、花费翻几倍 | 前缀被改写：换模型 / 客户端裁剪长历史 | 换模型后第一轮必然全价；长会话注意上下文裁剪 |

> 网络类错误现在会**先预检再决定要不要重试**：代理端口不通、DNS 失败这类直接返回，
> 不会让你干等 30 秒。链路抖动（超时/连接被重置）才走 5s→10s→20s 重试。

## 已知限制

- 图片支持 `data:` base64 / 本地路径 / `file://` / `http(s)`（远程只做透传，未实测）；**视频与 PDF 未支持**
- `response_format` 只支持 `json_object`，不支持严格 `json_schema`
- 工具签名缓存保存在 `data/sig-cache.jsonl`，默认容量 2000，可通过 `SIG_CACHE_MAX` 调整；
  内存读取会刷新 LRU，读写与压缩由同一把锁串行保护。重启恢复最近持久化的记录，
  追加日志包含实际逐出记录，启动流式重放，压缩时按当前内存 LRU 顺序保存；
  两次压缩之间的纯读取顺序不会逐次落盘，但已持久化的逐出成员不会因旧的追加顺序而恢复。
  缓存缺失时有文本降级处理，可先查看 `/stats` 的签名缺失、降级与逐出计数，必要时新建对话
- 单用户设计，没有并发/多租户隔离

## 安全

`.env`、服务账号 JSON、`Temp/` 均已在 `.gitignore` 中排除。提交前请确认：

```powershell
git status --short
```

不要把真实 Key 贴进 issue、聊天或截图。
