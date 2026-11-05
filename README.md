# CPathEval

**C 语言课程教学与在线编程学习系统 · 3.6.0-rc.1**

教师从教材整理、知识审核和课程发布开始教学；学生按课程继续学习，使用知识地图、AI 学伴、客观题和完整 OJ 编程练习；教师查看真实作答、提交与阅读记录。

3.6 已合并产品体验与 RAG 两条开发线，并停用自适应路线、未经教学校准的掌握度结论、项目审核及旧全局知识库入口。OJ 的题目验证、自测、正式 Judge0 判题、公开/隐藏用例隔离和提交历史完整保留。

当前是集成候选版，工程检查与限定真实流程通过，不冒称独立教师教学质量评审和正式服务器验收已完成。当前交付范围、证据和未验收项见 [3.6 集成验收](docs/RELEASE_36.md)，升级/真实账号/备份恢复见 [部署与运维](docs/DEPLOYMENT_36.md)。后文保留的旧研究功能说明不作为现行产品功能承诺。

SQL 是课程业务与知识地图的权威数据源；Neo4j 不是正式使用的前置依赖。演示资源保留来源与演示标记，不预置学生成绩。

## 技术栈与目录

- 前端：React 19、TypeScript、Vite、Tailwind CSS 4、React Router、TanStack Query、Monaco、Cytoscape.js、ECharts、Lucide。
- 后端：Python 3.11（Miniconda）、FastAPI、Pydantic 2、SQLAlchemy 2、Alembic、Pytest、Ruff。
- 业务存储：SQL（本机 SQLite，可选 PostgreSQL）；图节点、先修关系、学习状态、资料分块与向量持久化在 SQL，Neo4j 为可选投影。任务队列使用业务数据库，无 Redis。
- 外部适配：Judge0 HTTP API、OpenAI 兼容 LLM、独立 Embedding API。未配置或故障均显示真实错误。

```text
CPathEval/
├── backend/
│   ├── app/
│   │   ├── api/             # 版本化 API、教师与作品审核
│   │   ├── services/        # 事务、队列、学习状态和对话
│   │   ├── repositories/    # 资源查询与公开视图
│   │   ├── algorithms/      # 评分、诊断、Beta 更新、先修路径、静态信号
│   │   ├── adapters/        # Judge0 / Neo4j / LLM
│   │   ├── models.py       # 外键、唯一约束和索引
│   │   ├── main.py         # FastAPI
│   │   └── worker.py       # 持久化评测 worker
│   ├── alembic/versions/    # 数据库版本迁移
│   ├── seed/               # 可重复资源编排、验证与导入
│   └── tests/
├── frontend/src/pages/      # 学生与教师页面
├── frontend/e2e/            # 真实浏览器工作流
├── scripts/                 # PowerShell 安装与启动
├── docs/                    # 架构、算法、API、演示、验收与截图
├── compose.yaml
├── environment.yml
└── .env.example
```

## 本地启动（PowerShell + Miniconda）

环境要求：Miniconda，Node.js 22，npm。以下命令从仓库根目录执行；不要使用 Python venv。开发服务仅绑定环回地址。

```powershell
cd D:\CPathEval
conda create -n cpatheval python=3.11 pip -y
conda activate cpatheval
python -m pip install -r backend/requirements.lock.txt
python -m pip install -e './backend[dev]' --no-deps
cd frontend
npm ci
cd ..
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

**已有 `.env` 时不要覆盖。** 编辑根目录 `.env`，设置至少12位的 `DEMO_PASSWORD`。本次本机已创建 `cpatheval` 环境并初始化本地 `.env`，可直接运行下面的初始化和三个启动脚本。

```dotenv
DATABASE_URL=sqlite:///./cpatheval.db
GRAPH_BACKEND=sql
ALLOW_DEMO_ACCOUNTS=true
DEMO_PASSWORD=你选择的本地演示密码
JUDGE0_URL=https://ce.judge0.com
```

`JUDGE0_URL` 留空仍可浏览资源、编写代码、规划路径和获取规则提示；提交会明确返回服务未配置，不会执行本机代码。配置上述公开 CE 地址时，自行提交的代码与用例会发送到该服务，公共排队延迟不由本系统控制；正式使用应改为自托管地址。

已有项目升级只执行 `cd backend; python -m alembic upgrade head`，不要重新运行 bootstrap 或种子导入。本机 3.6 已升级到 0015；升级前已备份并核对原有记录。其他部署应先备份，再执行 Alembic，不复制验收数据库。

以下初始化命令仅用于全新部署：

```powershell
cd backend
python -m app.bootstrap
python -m seed.build
cd ..
```

在**三个终端**分别执行，或用激活环境后的等价命令：

```powershell
# 终端1：API
.\scripts\run-backend.ps1
# 终端2：评测 worker（必须运行，否则提交保持排队）
.\scripts\run-worker.ps1
# 终端3：网页
.\scripts\run-frontend.ps1
```

- 网页：http://127.0.0.1:5173
- API / OpenAPI：http://127.0.0.1:8000/docs
- 健康信息：http://127.0.0.1:8000/api/v1/health

也可运行 `scripts/setup.ps1` 自动创建/复用 Miniconda 环境和安装依赖，然后手动配置 `.env` 和初始化。不要在项目工作目录外启动后端，因为 SQLite 数据路径相对 `backend/`。

## 演示账户与密码

| 用户名 | 角色 |
|---|---|
| student | 演示学生 |
| student2 | 第二位演示学生，用于权限隔离和不同路径比较 |
| teacher | 演示班教师 |
| admin | 管理员 |

**本次本机演示密码：`请使用本机 .env 中的密码`**。此值仅用于本机初始化的四个账户；新部署密码以自己设置的 `DEMO_PASSWORD` 为准，仓库不含真实服务密钥。

密码以随机盐 PBKDF2-SHA256 哈希存储。登录后到“账户与运行信息”修改，所有旧会话立即失效。重新导入 seed 不重置密码；改变 `.env` 中 DEMO_PASSWORD 只影响尚未创建的演示账户。正式部署设置 `ALLOW_DEMO_ACCOUNTS=false` 并使用真实用户/班级管理流程；本版未包含公开注册或学校 SSO。

## PostgreSQL / Neo4j 与 Docker Compose

先让 Docker Desktop 的 Linux 引擎处于运行状态。在 `.env` 设置非空 `POSTGRES_PASSWORD` 与所需 Judge0、Embedding、LLM 参数；正式部署关闭演示账号。PostgreSQL 密码将进入连接 URL，建议只使用随机字母数字、`-`、`_`，或正确 URL 编码。

```powershell
# 已运行本地服务时先 Ctrl+C 停止，释放 8000/5173 端口。
docker compose config --quiet
docker compose up --build -d
docker compose logs -f init api worker
```

Compose 默认等待 PostgreSQL 健康 → Alembic 迁移 → API/worker/web 启动；不导入演示资源，不依赖 Neo4j。宿主端口仅绑定127.0.0.1，数据保存在命名卷；不要使用 `down -v` 清理已有教学数据。

如果只使用数据库容器、本地运行 Python：

```powershell
docker compose up -d postgres
# Neo4j 仅为旧投影兼容选项，另配密码后显式使用 legacy-graph profile。
# 编辑 .env：
# DATABASE_URL=postgresql+psycopg://cpatheval:密码@localhost:5432/cpatheval
# GRAPH_BACKEND=neo4j
# NEO4J_URI=bolt://localhost:7687
# NEO4J_USER=neo4j
# NEO4J_PASSWORD=自己的密码
cd backend
python -m app.bootstrap
python -m app.adapters.graph
```

SQL 图投影是显式开发选项，界面页脚与健康信息均有标记。选择 Neo4j 后查询失败不会静默回退。教师修改图谱或资源后，通过图谱管理的“同步到 Neo4j”按钮同步，或者运行上述命令。当前图谱管理以单个 C 课程为范围，跨课程图谱权限和自动增量同步待扩展。

## Judge0 配置与验证

```dotenv
JUDGE0_URL=https://你的Judge0服务地址
JUDGE0_API_KEY=
JUDGE0_AUTH_HEADER=X-Auth-Token
JUDGE0_LANGUAGE_ID=50
JUDGE0_POLL_INTERVAL=1
JUDGE0_POLL_LIMIT=60
```

按服务的 `/languages` 查询配置 C 编译器 ID。若使用其他网关，可调整认证头；需要额外 RapidAPI host 头的网关暂不支持，应使用自托管/直接 API 或扩展适配器。实现依据 [Judge0 CE 官方 API](https://ce.judge0.com/docs)。服务支持多个 API 版本，请以实际语言列表为准。

逐用例创建 token 并轮询，base64 处理文本输入输出，限制执行时间、内存、文件大小并禁用网络。编译/运行/超时分别持久化，服务错误不计分、不更新掌握度。不会通过 subprocess 在应用宿主机执行提交代码。worker 应与 API 同时运行；开发 SQLite 只运行一个 worker，PostgreSQL 支持跳过锁定行领取任务。

真实外部验证（仅发送脚本内三份自编写公开探针，不运行本机编译器）：

```powershell
cd backend
python scripts_verify_judge0.py --url https://ce.judge0.com
```

默认评分100%来自功能测试。API 可以配置功能正确性、效率和有限的静态规范/质量指标权重；后两项仅是可解释代理，不是编译器级语义或内存安全分析。对指针/链表/资源管理的实现要求有明确的人工复核说明。

## 编程工作台：自测与正式提交

- 进入任一编程练习，在“自定义输入（stdin）”填写数据或填入公开样例，点击“运行自测”。仅调用 Judge0 执行这一份输入，显示 stdout、stderr、编译信息、执行状态及执行耗时；没有标准答案比对，不计分、不生成正式提交记录、不更新掌握度或路径。自测结果只保留在当前页面，输出较长时明确标记截断。
- 确认后点击“正式提交”，仍由原 worker 执行公开/隐藏测试和正式证据更新。页面显示排队/评测状态、已完成用例数及等待时间，草稿可以继续编辑；评测使用提交时的代码。进度读取失败时可点击“重新获取评测进度”。
- 当前课程仅支持 **C**。API 根据当前 Judge0 实例的语言信息核对 `JUDGE0_LANGUAGE_ID`，工作台显示实际编译器；发现 Python/C++ 等不匹配配置会阻止自测和正式提交，并提示管理员修正。worker 在执行正式提交前再次校验，配置错误不会变成学生的错误成绩。不根据程序文本自动切换语言。
- 已有环境只需重启 API 和 worker、刷新前端，**不需要数据库迁移或改动 `.env`**。API 新增 `GET /api/v1/judge/runtime` 和 `POST /api/v1/runs`，自测请求为 `{problem_id, code, stdin, language:"c"}`；正式提交仍为 `/api/v1/submissions`，不接收自定义测试输入或客户端编译器 ID。

自测直接等待 Judge0 返回，不依赖正式评测 worker；远端排队或超时会明确反馈，不转到宿主机执行。每个 API 进程限制同一用户一次自测、最多8个并发自测，并限制短时间重复请求。正式评测仍需启动原有 worker。

正式评测耗时定位：`cpatheval.oj_timing` 日志按提交ID记录 API 入队/响应、创建至worker认领、语言核对、Judge0流水线、结果保存、掌握度/路径计算和最终提交。成功结果的 `feedback.timing` 保存最终提交前的聚合快照；最终 commit 的实测耗时只写日志，避免为了保存计时再写一次数据库。日志不包含代码、Judge0 token 或隐藏用例内容/ID。

worker 默认同时保持最多3个正式用例在途，继续逐一保存每个 token/结果，全部结果完成后才按原规则评分与更新掌握度。可用可选配置 `JUDGE0_INFLIGHT_TESTS=1` 恢复串行、取值1至4；无需修改现有 `.env`。任务数、用例内容和资源限制不变。进度结果查询改为固定2次SQL查询，前端保留1.2秒轮询，没有新增交互。

浏览器 Performance 的 `oj.submit`、`oj.poll`、`oj.render` measure 记录提交往返、实际轮询间隔和收到最终结果至DOM提交的延迟，采用有界缓存且不记录代码或输入输出。Judge0记录HTTP往返、轮询休眠、CPU/运行wall time及远端created→finished聚合时间；无法独立测出编译耗时，缺失字段保留未知。远端各用例时间会重叠，流水线与数据库计时也有包含关系，不能直接相加；跨进程时间差需时钟同步。[本轮单次实测与限制](docs/IMPLEMENTATION_STATUS.md)。

### Linux 自托管 Judge0

部署目录为服务器 `/opt/cpatheval-judge0/judge0-v1.13.1`，使用官方 CE 1.13.1 和 `deploy/judge0/compose.yaml`。API 仅绑定 `127.0.0.1:2358`；PostgreSQL 和 Redis 不发布端口。配置包含独立随机数据库密码、API token、单 worker、容器资源上限及禁止评测代码联网。`filter_parameter_logging.rb` 屏蔽代码、测试输入/期望输出与凭据，并关闭 SQL debug 日志。特权 API/worker 是官方沙箱要求，不能视为和其他业务完全隔离。

服务器启动、状态和日志（不会清理持久化卷）：

```bash
cd /opt/cpatheval-judge0/judge0-v1.13.1
docker compose -f compose.yaml up -d
docker compose -f compose.yaml ps
docker compose -f compose.yaml logs --tail=100 -f server workers
```

本机先保持 SSH 隧道运行，再启动原有后端、worker 和前端。隧道只监听本机回环地址，核验 `~/.ssh/known_hosts`，交互输入 SSH 密码且不保存；仅部署辅助脚本依赖 Paramiko，不改变应用评测依赖。

```powershell
cd D:\CPathEval
conda run -n cpatheval python -m pip install -r scripts/requirements-judge0-tunnel.txt
.\scripts\run-judge0-tunnel.ps1
# 另开终端启动各服务
.\scripts\run-backend.ps1
.\scripts\run-worker.ps1
.\scripts\run-frontend.ps1
```

本机 `.env` 使用 `JUDGE0_URL=http://127.0.0.1:12358`、`JUDGE0_AUTH_HEADER=X-Auth-Token`、`JUDGE0_LANGUAGE_ID=50` 和私密 token。HTTP 仅在两端回环地址传输，跨公网段由 SSH 加密。隧道退出会导致评测服务不可用，必须保持该终端运行；不自动降级到 mock。更换配置后须重启 API 和 worker。历史 Judge0 配置仅保存在本机被忽略的 `backend/outputs/cloud-judge0/previous-judge0.json`，不要上传。

`deploy/judge0/configure.py` 仅用于尚未设置认证的官方配置，生成秘密后将拒绝再次覆盖；不得对运行中的数据库盲目重新生成密码。官方发布说明：[Judge0 CE 1.13.1](https://github.com/judge0/judge0/releases/tag/v1.13.1)。

## LLM 配置

```dotenv
LLM_BASE_URL=https://你的兼容接口/v1
LLM_MODEL=你选择的模型名
LLM_API_KEY=你的密钥
```

地址需包含服务要求的 `/v1` 前缀，应用追加 `/chat/completions`。重启后端后调用学伴，成功消息标记“模型辅助反馈”。统一上下文包含当前代码、公开评测、知识状态、SQL先修、有效路径、检索课程片段及最近6条对话，不包含隐藏测试。模型输出受独立 schema、引用与提示层级校验；失败明确标为规则反馈。LLM 不能修改客观分数、掌握度或绕过路径规划器。

## 课程资料 RAG 与学伴

Embedding 独立于 DeepSeek 聊天接口。在根目录 `.env` 配置，密钥不会发送到前端：

```dotenv
EMBEDDING_BASE_URL=https://api.siliconflow.cn/v1
EMBEDDING_MODEL=BAAI/bge-m3
EMBEDDING_API_KEY=你的硅基流动密钥
RAG_MIN_SIMILARITY=0.45
```

1. 激活已有 Miniconda 环境后安装新增依赖：`cd backend; python -m pip install -r requirements.lock.txt`，然后运行 `python -m alembic upgrade head`。重启 API，按原命令启动 worker 与前端。
2. 教师登录 → 教师管理 → 课程资料：选择课程、可选关联知识，导入 PDF/PPTX/DOCX/TXT/MD。“仅导入解析，用于候选构图”保存私有原件与片段，不调用 Embedding；“导入并建立索引”会调用 Embedding。索引失败时保留解析结果，可重试；相同文件与当前模型的有效索引会复用。资料公开与课程学生绑定仍须分别按[I2契约](docs/I2_IMPLEMENTATION_CONTRACT.md#95-资料公开与跨课程映射沿用两层发布补服务端成员校验)核对和审核。
3. 所属课程学生在现有 AI 学伴选择题目后提问。系统按问题、当前题目、公开评测和先修知识检索，回答展示可展开的真实来源原文，并支持下载原资料。刷新后可从历史会话回读相同引用。
4. 代码评测结果页点击“查找本题课程资料”可检索复习依据，并进入原学伴。有效 Judge0 结果仍通过原 worker 更新掌握度与路径；看资料、聊天和模型建议都不增加掌握度。

解析限制：单份 10MB、最多300页/幻灯片与300分块；旧 `.ppt` 需另存为 `.pptx`，扫描 PDF 需先 OCR。PDF 保留页码与可用书签章节，PPTX 保留幻灯片序号/标题，TXT/MD 使用真实行号；DOCX 保留主正文标题、段落和表格顺序、代码换行/制表符，以段落/表格行定位，不提供排版页码或图片/OCR。DOCX 解压最多80MB/2000文件项，复杂版式及修订需教师核对；[I2原件样本](test_materials/i2/README.md)含详细限制。缺少适用资料、知识映射或练习时显示资源缺口。低相关性、服务错误、未发布资料及不同向量模型的旧索引不能冒充有效来源。

向量持久化在 SQL，使用归一化向量余弦检索、默认 Top5 和可调相关性门槛，适合当前课程规模；大规模语料的专用向量索引、OCR 与旧 PPT 转换尚未实现。模型/服务地址改变后应重新建立索引，不混用不同向量空间。

可选真实自测（产生外部调用，仅在临时库创建人工测试数据，结束后销毁；不要放入普通测试）：

```powershell
cd backend
python -m tools.check_course_rag --live --with-judge
```

## 测试与真实验收

```powershell
conda activate cpatheval
cd backend
python -m seed.build
python -m pytest
python -m ruff check app seed tests
cd ../frontend
npm test
npm run build
npm audit
```

后端40项测试已通过，覆盖认证/班级边界/隐藏用例、数据/DAG、客观评分、重复提交、掌握度、先修/目标/负荷规划、Judge0/LLM格式与异常、项目审核、事务失败回滚、迁移升降级。前端4项组件交互测试已通过。外部调用在单元测试使用显式 test_mock，不能代替真实评测结果。

运行网页、API、worker 后进行浏览器验收：

```powershell
cd frontend
npx playwright install chromium
# 本机浏览器下载 TLS 出错时可使用已经安装的 Edge：
$env:E2E_BROWSER_CHANNEL='msedge'
$env:E2E_PASSWORD='你的DEMO_PASSWORD'
$env:E2E_REAL_JUDGE='1'
npm run e2e
```

不设置 `E2E_REAL_JUDGE=1` 时，真实外部评测测试明确跳过，其他页面使用实际本地 API。真实网页评测会提交正确和错误代码，等待外部服务逐例完成；测试总超时10分钟。最终浏览器结果和真实服务验收以 [实施进度](docs/IMPLEMENTATION_STATUS.md) 为准。截图在 `docs/screenshots/`。Monaco 和图表已按需裁剪，但编辑器仍是较大的懒加载包，构建会保留大小提醒。

## 端到端演示与研究边界

按照 [完整演示指南](docs/DEMO_GUIDE.md) 操作“生成路径 → 提交两数之和 → 真实四例评测 → 查看诊断与报告 → 路径动态更新 → 分级提示 → 教师班级分析”。项目另有提交作品和教师分项审核闭环。

算法是独立、可替换的可解释基线：Beta(1,1)先验，每次不同代码最多2单位证据，同一题最多5份不同版本计入；先修阈值0.6，路径权重为薄弱覆盖.35、准备度.25、目标.20、难度.15、多样性.05，认知负荷为硬限制。详见 [算法设计](docs/ALGORITHM_DESIGN.md)。

当前限制：课程复习卡和先修关系需要教师复核；知识状态和诊断置信度尚未校准；暂不含知识追踪模型比较、SSO、用户/班级创建界面、正式教学实验与生产监控。教师作品审核不能冒充自动项目执行。正式部署还需验证 PostgreSQL/Neo4j/自托管 Judge0、HTTPS反代、备份与恢复和服务容量。

更多文档：[架构](docs/ARCHITECTURE.md)、[数据模型](docs/DATABASE_SCHEMA.md)、[API](docs/API.md)、[测试计划](docs/TEST_PLAN.md)、[开发计划](PLANS.md)。Gitee 主分支为 master，遵守 AGENTS.md，不进行 force push，不提交 `.env`、密钥或 `.workbuddy/`。

## 3.6 检索与学伴运行开关

默认 `RAG_MODE=dense` 保留原始向量检索。启用增量链路时，在**隔离数据库**的后端进程环境中设置：

```powershell
$env:RAG_MODE='rag2'
$env:RAG_RERANKER_ENABLED='true'
$env:RAG_GRAPH_ENABLED='true'
```

这些变量不要求改写 `.env`。BM25 与 Dense 经 RRF 融合，再调用配置的 BGE Reranker；图谱仅在关联问题和当前小节路由中扩展，Neo4j 5.15 可用，SQL 发布版仍负责权限和事实复核。Reranker 默认复用同源 Embedding 服务凭据，异源服务须单独配置 `RAG_RERANKER_BASE_URL` / `RAG_RERANKER_API_KEY`。服务不可用时显示真实降级原因。切回 `RAG_MODE=dense` 并重启后端即可回退检索，引用容错政策独立于检索模式。

普通问答和小节学伴默认 `CHAT_MAX_OUTPUT_TOKENS=4096`、`CHAT_TIMEOUT_SECONDS=60`。发生长度截断、空回答或不完整流时，最多重新生成一次，预算最多 8192 Token；服务超时、认证错误和限流不会自动连续重试。正文容量为 16000 字符，不会按旧的 2000 字符阈值丢弃完整回答。达到最终上限仍会明确提示，不能保证无限长度的回答。引导式 OJ 保留原提示等级和约束。

正文允许转述。引文只对空白排版差异进行原文对齐；不能对应的引文不会进入已核验来源卡片，回答仍展示并标明未核验。原文匹配不代表回答的所有推论都已被教材证明。

真实评测须使用已有累计账本和独立实验目录，例如在 `backend/` 执行：

```powershell
conda run -n cpatheval python tools/evaluate_rag36.py --database outputs/stage36-20261103/acceptance.db --output outputs/stage36-new-run --ledger outputs/stage36-20261103/evaluation/cost-ledger.json --run-id qwen-new-run --external --answers
```

该命令可能产生费用，执行前检查共享账本余额及是否已有进程在运行，并选择未用过的输出目录和run-id。每题只请求一次真实Embedding并让四组共用，证据预算为4500字符，词法通道使用有限C中英术语扩展。实验目录保存独立代码指纹、问题、真实生成输入和预算；已完成缓存不会重复调用，改动代码/模型/预算须使用新目录和独立run-id。账本跨目录累计、操作加锁，失败无回执时保留费用预留。连续两次模型失败停止付费评测。不得通过新建目录重置预算，也不得删除旧实验锁和缓存来覆盖历史结果。

隔离演示库的账号口令需与本机 `DEMO_PASSWORD` 一致；历史副本可能保留旧哈希，不能从日志查找口令。本轮只在已备份的隔离库对齐演示账号，不改原开发库。验收资料、截图与费用记录见阶段报告。

3.6-B为普通课程/小节问答加入`teaching-answer.v1`回答规范，`CHAT_ANSWER_QUALITY_ENABLED=false`进程变量可单独关闭；不影响`RAG_MODE=dense`的检索回退，也不将生成规范当作语义验证。当前质量仍BLOCKED，教师复核入口和真实DeepSeek对照见 [3.6-B专项报告](docs/STAGE36B_ACCEPTANCE.md)。DeepSeek验收只使用进程覆盖，没有改写`.env`。

<details>
<summary>历史研究功能说明（3.6 默认停用）</summary>

## 持续引导式 OJ 教学（MVP）

本版在原 OJ 学伴内保存引导式教学活动。首次启用先在 Miniconda `cpatheval` 环境中执行：

```powershell
cd D:\CPathEval\backend
python -m alembic upgrade head
```

`0007` 只增加教学活动与步骤表，不重建数据库，也不修改已有成绩或掌握度。随后按原方式启动后端、worker 和前端；不要重新 bootstrap 或导入种子。

进入“编程练习 → 累加到 N”，提交或自测后点击“AI 分析”，也可主动提问。学伴按真实上下文选择直接解释、引导提问、分级提示、补学或理解检查；“没理解，换种讲法”请求新的解释，回答会继续当前活动。刷新后可恢复活动和历史反馈。

教学对话不计分、不更新掌握度或直接改路。有效正式评测仍走原 Judge0 → 掌握证据 → 路径流程，并附已记录帮助及形成性活动摘要。“理解检查通过 + 当前题通过”不会自动变成“独立迁移通过”；迁移须登记另一道真实、未尝试、满足先修的练习，再取得未记录站内帮助的有效正式评测。资源或先修不满足时明确显示原因。

新功能隔离测试：`python -m pytest tests/test_guided_activities.py`。真实浏览器用例 `frontend/e2e/guided-teaching.spec.ts` 默认跳过，须显式设置 `E2E_GUIDED_REAL=1` 并预先准备独立测试库和账号；不能指向正式学生数据。

</details>
