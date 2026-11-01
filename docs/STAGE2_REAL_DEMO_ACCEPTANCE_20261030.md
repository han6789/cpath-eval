# 第二阶段：真实服务演示课程验收（2026-10-30）

本轮只新增隔离演示脚本、测试和本记录；现有业务代码、前端、`.env`、开发数据库及原有未提交文件均保留。未提交、推送或合并。第一阶段的工程修复仍在原工作区中。

## 环境和启动

- 数据库：`D:\CPathEval\outputs\stage2-c-demo-20261030\demo.db`，独立新建并迁移到 `0010`。
- 真实开发数据库仍为 `0008`，本轮未迁移，文件 SHA256 未变。
- 账号、独立随机密码：`outputs/stage2-c-demo-20261030/stage2-demo.private.json`，仅供本机演示，不提交。
- 用户名：教师 `stage2-teacher`，学生 `stage2-student1`、`stage2-student2`。
- 课程：`stage2-c-foundations`，名称“C 语言程序设计 · 真实链路演示课”。
- 课程正式发布版本：`6b0fafe2800141d8bff478f4450a4a63`（第 8 版，前 7 版为逐批图谱审核与题目绑定的真实历史）。

在两个 PowerShell 窗口中分别执行，复用 Miniconda `cpatheval`，不创建 venv：

```powershell
cd D:\CPathEval
.\scripts\run-stage2-demo.ps1 -Service api
```

```powershell
cd D:\CPathEval
.\scripts\run-stage2-demo.ps1 -Service web
```

访问 `http://127.0.0.1:5175`。API 为 `http://127.0.0.1:18092`。API 启动器同时启动现有真实 worker，不要另开第二个 worker。启动器只读隔离标记并检查结构，不执行迁移。普通开发启动仍沿用原 `.env`，不代表已经切到本演示环境。

教师入口：`/teacher?workspace=courses`，更换 `workspace` 为 `materials`、`curriculum`、`graph`、`problems`、`overview` 可进入相应工作区。学生入口：`/courses` → 本课程 → 章节；另有 `/graph`、`/chat`、`/practice`、`/path`、`/report`。

## 课程内容及来源

| 章/节 | 知识点（每节 4 个） | 教师自编练习（每节 3 道） |
|---|---|---|
| 变量、输入与表达式 | 变量与赋值、整数类型、格式化输入输出、算术表达式 | 两数之和、整数乘积、交换输出 |
| 条件判断与边界分类 | 关系比较、逻辑运算、条件分支、边界分类 | 较大的数、整数符号、闰年判断 |
| 循环与累计计算 | while 循环、for 循环、累加器、循环不变式 | 累加到 N、阶乘计算、各位数字之和 |
| 数组与顺序遍历 | 数组下标、顺序遍历、序列聚合、数组边界 | 数组求和、数组最大值、统计偶数 |
| 函数与问题分解 | 函数参数、返回值、辗转相除、分解调试 | 最大公约数、最小公倍数、素数判断 |
| 字符串与指针遍历 | 字符数组、字符串终止符、指针遍历、字符串边界 | 单词长度、统计小写字母、反转单词 |

4 份 Markdown 资料在隔离输出目录的 `materials/` 中：大纲、变量与分支、循环与数组、函数与字符串。均为明确标记的教师自编资料，复用原演示内容并补充概念定义及必要依赖的原文表述。18 道题、参考解和测试用例也是手工编写，不能称为 AI 出题。

实际 AI 产物：6 批知识候选（含章候选）、24 个知识点、9 条必要先修关系、6 节正文、2 次带来源的学伴回答、2 份个性化路线。课程六节目录由教师编排，不能称为完全由 AI 自主设计课程。Embedding 只产生向量；图谱来自另行调用模型抽取、审核和正式发布。

每节正文有目标、讲解、C 示例、易错点、理解检查五类内容和 3 道题/资料入口。演示教师为脚本使用的教师账号，由本轮助手逐批查看提案后调用审核接口，不冒充真实教师人工操作。学生也是自动化演示账号，不能当作真实学生教学实验。

教师审核实际做了修改：第一节 AI 补充程序漏检除数为零，使用现有正文编辑 API 增加输入检查和除零保护，字段标记 `teacher`；逐节补充同节讲解原文定位。原始 AI 提案和生成记录保留。正文代码的 `execution_status` 始终为 `not_run`，未混用参考解评测结果。

## 实际 API 与服务验收

课程构建通过 FastAPI ASGI 客户端调用真实路由、认证及依赖；未覆盖依赖、未注入 fake provider。外部请求通过现有适配器发往真实服务。随后另行启动 Uvicorn，用实际 TCP HTTP 重验，49 项检查全部通过。

| 功能 | 实际调用 / 证据 | 结果 |
|---|---|---|
| 账号与课程 | 真实 `/auth/login`；`POST /teacher/course-management` | 1 教师、2 学生、1 课程；只用 SQL 完成无对应 API 的账号预配与入班 |
| 上传与解析 | `POST /teacher/materials`，随后读取原始资料并核对 SHA256 | 4 份原文件，13 个真实分块，源文件下载一致 |
| 向量索引 | `POST /teacher/materials/{id}/index` | 13 个 1024 维向量，模型 `BAAI/bge-m3`；无随机/零向量替代 |
| 知识候选 | `POST /teacher/materials/{id}/extract-curriculum` | 6 批有效结果；知识点和关系都有原文/分块/字符区间 |
| 教师审核与图谱 | `resolve-candidates` → 编辑草稿 → `submit/review/publish` | 24 知识点、9 条先修关系；学生 `/graph` 可读 |
| 课程规划与正文 | `generate-lesson` → `lesson-generations/.../resolve` → 教师修订 → 发布 | 6 节真实模型正文，6 个采纳记录，学生读取均为 available |
| 题目正式发布 | `problem-drafts` → `validate` → 读取报告 → `publish` → 课程绑定 | 18 题参考解均通过真实 Judge0，54 次用例执行 |
| 学生阅读 | 读取 6 节正文与 `PUT .../learning-position` | 两人均有 6 节阅读记录；读取前后掌握度不变 |
| AI 学伴/RAG | `POST /chat` 带已发布小节上下文 | 两人 `mode=llm`、`course_answer_status=used`；分别 2 条/1 条有效课程引用 |
| 学生 OJ | `POST /submissions` → 现有 `process_one` 和真实 Judge0 → 读取结果 | 3 次正式提交、9 次用例执行；`judge_mode=judge0` |
| 学习记录/报告 | `/submissions`、`/learning/report`、知识历史、课程学习状态、教师 overview | 真实记录可读；3 条学习证据，未写入预设成绩/掌握度 |
| 个性化路径 | `/teaching/routes` → 真实模型预览 → `/confirm` → `/learning/path` | 两人各 1 条确认的 AI 路线，目标与已知学习证据不同 |
| 健康与结构 | `/health`、数据库完整性及外键检查 | 代码期望/隔离库当前均为 `0010`，结构就绪 |

学生一：两数之和一次通过，100 分。学生二：数组最大值先错误答案 66.67 分，修正后通过 100 分。两人分别有 4 个已观测知识点，其余知识点仍无真实观测；“读完”不等于“掌握”。分数、证据、报告均由真实提交和现有算法产生。

## 调用和费用

用户批准本轮最多 3 元。只在演示进程覆盖模型 `deepseek-flash`；不改 `.env`。使用非思考模式及现有 JSON 合同，知识抽取额外限定为资料中的四条概念定义；未替换或修补模型返回结果。

- LLM：20 次真实请求，包括 7 次抽取、7 次正文、2 次学伴、4 次目标解释/路线规划。前两类各有一次输出被现有合同拒绝，未保存为有效提案，调整范围或教师提示后重新真实调用。
- 用量：输入 83,405 tokens，输出 17,689 tokens，共 101,094 tokens。
- 费用按未缓存输入 2 元/百万、输出 8 元/百万的保守峰值费率估算 **0.308322 元**，低于 3 元；这不是服务商账单金额。缓存/时段优惠未用于低估成本。[DeepSeek 官方价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
- Embedding：8 次真实请求，4 次文档索引、2 次学伴检索、2 次路径检索；`BAAI/bge-m3` 价格表标为免费，使用的不是 Pro 型号。[SiliconFlow 价格](https://siliconflow.cn/pricing)
- Judge0：63 次真实提交任务，54 次教师参考解用例、9 次学生用例，编译器 `C (GCC 9.2.0)`、language_id=50。另有编译器检查和轮询。一次 `/languages/50` 连接失败，保留草稿和通过的验证后恢复发布；未降级为 mock 或宿主机执行。
- `provider-calls.private.json` 保存状态、用量、模型原始输出及 Judge0 token 哈希，不保存认证头/密钥或 Judge0 私有用例正文。账本采用预留最坏费用、超限拒绝及进程文件锁，API 与 worker 同进程共享账本。流式响应会先缓冲完成再转发，这是演示费用审计工具的限制。

## 脚本和重复运行

新增文件：

- `backend/tools/build_stage2_demo.py`：隔离初始化及分阶段真实 API 构建，阶段状态写在私有标记中。
- `backend/tools/stage2_demo_content.py`、`stage2_demo_inputs.py`：明确标记的手工输入。原有未跟踪的 `seed/product_demo.py` 等文件未改写。
- `backend/tools/stage2_demo_runtime.py`：真实 HTTP 费用保护与审计，仅用于本隔离环境。
- `backend/tools/serve_stage2_demo.py`、`scripts/run-stage2-demo.ps1`：隔离服务启动。
- `backend/tools/verify_stage2_http.py`：本机真实 HTTP 复验，不调用付费模型。
- `backend/tests/test_stage2_demo_guard.py`：5 项 `test_mock` 单元检查，只验证预算与隔离防护，不计为真实服务验收。

在 `backend/` 中运行 `python -B tools/build_stage2_demo.py <phase>`。阶段依次为：

1. `prepare`：创建账户/课程/入班并上传、解析、真实索引。
2. 对 `--index 0` 到 `5` 逐次 `extract`；阅读生成的 `extraction-N.json` 后再 `review`，每批审核发布。
3. `problems`：逐题真实校验、发布、绑定。
4. 对每节 `generate`；阅读 `lesson-proposal-N.json` 后再 `adopt`。
5. `repair_intro`、`review_sources`：本次人工审核的明确修订；`publish_lessons` 正式发布。
6. `students`、`paths`、`verify`：真实学习操作和读取验收。

不要盲目 `review/adopt` 未检查的新模型输出。模型输出不确定，脚本不以手工补写冒充 AI 成功。新目录/新课程需重新评估调用授权与预算。

本轮把完整流程在同一隔离数据库重复执行，除正常登录的 `auth_sessions` 外，**36 张业务表逐表行数与数据哈希完全一致**；无额外 LLM/Embedding 请求、无额外费用。见 `idempotency.json`。

```powershell
cd D:\CPathEval\backend
conda run -n cpatheval python -B tools/verify_stage2_http.py
```

主要证据位于隔离输出目录：`acceptance.json`、`http-acceptance.json`、`api-checks.jsonl`、`idempotency.json`、`extraction-*.json`、`lesson-proposal-*.json`、`problem-validation-*.json`、`student*-tutor.json`、`student*-submission-*.json`、`student*-report.json`、`student*-path.json`、`teacher-overview.json`。数据库/私有标记/输出不提交。

## 工程检查及尚未完成事项

- 完整 Pytest：422 passed，1 条已有 Starlette/httpx 弃用警告。
- Ruff：`ruff check app tests seed tools` 通过。扩大到整个 `backend/` 的 `ruff check .` 时，现有脚本 `scripts_verify_judge0.py:3` 存在 E401；本轮保留原文件，未宣称整个目录 Ruff 全绿。
- 前端测试：33 文件、215 项通过，存在已有 React key/query 测试警告。
- 前端 TypeScript + Vite build：通过，存在已有大 bundle 提示。
- Playwright 浏览器抽查：真实登录学生账号，课程列表/第 8 版课程首页/6 节阅读进度/学习报告可见；独立教师会话显示 1 门已发布课程、4 份已索引资料、2 位学生、3 次真实提交和 2 次通过。截图在隔离目录 `output/playwright/`。未声称逐题完成全套浏览器端到端操作。
- `git diff --check`：通过；新文件使用 LF。
- 初始 42 个已修改文件、29 个未跟踪文件逐一 SHA256 核对无变化；`.env`、开发数据库哈希未变，其余 6 个 worktree 仍干净。HEAD、分支和暂存区未被本轮更改。

尚未开展：前端大规模改造、视频/正式教材内容、全课程 18 题的两人全部作答、真实班级的学习实验。演示只验证两人各至少一道练习的真实通过；不把 6 节阅读记录称为全课知识掌握。登录页仍沿用旧演示账号提示，请使用本记录中的 stage2 账号和私有标记中的密码；浏览器另观察到 favicon 404。Judge0 曾有短暂网络失败，现场演示仍依赖外部服务。

原 `docs/IMPLEMENTATION_STATUS.md` 属于本轮开始前的已有修改，为逐字保护而保持原样；本文件单独记录本轮外部服务验收与剩余问题。本轮到此为止，不进入下一阶段。
