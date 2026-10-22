# Phase 1.6 AI 学伴合同与 Neo4j 真实验收

日期：2026-10-22，Asia/Shanghai。

**结论：AI 学伴合同、真实 DeepSeek 调用和 Neo4j 认证恢复通过；CPathEval 的 Neo4j 业务投影缺失，业务查询与 SQL/Neo4j 一致性未通过。本阶段不能标为全部 PASS。没有自动同步、导入或覆盖图数据。**

恢复说明：本文根据本阶段保留的审计、请求摘要、验收结果与检查记录恢复。下列测试结果属于 Phase 1.6 原验收时点，本次恢复文档没有重新调用外部服务或重新执行测试。

## 1. 状态保护

- 起点 master，已有 Phase 1、1.5 的 15 个跟踪文件修改及多项未跟踪交付物；先检查 status、diff，基线后端 **81 passed**。
- 保留原有修改；本轮在原先已修改文件中只追加 `.env.example`、`config.py`、`frontend/src/types.ts` 和本状态文档的相应内容。其他原有修改文件逐项 SHA256 核对未变。
- 业务测试使用全新临时目录 `cpatheval-phase16-c23955300eb14bdead7a29561c9dd9df`。真实验收库复制自 Phase 1.5 **仅三个合成用户**的独立验收库，验证用户名集合后才复制，没有复制开发学生库，没有 bootstrap、迁移、建表或 seed 导入。
- SQL/Neo4j 比对只通过 SQLite `mode=ro` 读取开发库的图谱目录和映射表，不读取学生业务数据。业务 API、worker 从导入应用之前就指定临时数据库。
- 开发库与 `.env` SHA256 均未变化；Neo4j 配置按字节恢复原文件。[保护结果](phase16/protection.json)
- 未 reset、提交、推送或引入多 Agent / RAG / 图谱迁移。验收 API 和 worker 已停止；用户原有 Neo4j 服务继续运行。[进程收尾](phase16/stopped.json)

## 2. 修改文件与原因

| 文件 | 本轮修改 |
|---|---|
| `backend/app/services/tutor_contract.py`（新增） | 唯一的类型化上下文组装器、上下文 revision、严格输出 schema 和业务引用校验；不改变数据表 |
| `backend/app/services/chat.py` | 原生链路接入统一合同；调用前后核对状态；非法输出明确回退；只保存合规对话，不执行建议 |
| `backend/app/adapters/llm.py` | 可选 JSON object 参数、截断/空 choices/异常响应处理；默认文本接口保留兼容 |
| `backend/app/schemas.py` | ChatInput 增加合同版本、当前代码和可选路径/评测版本绑定 |
| `backend/app/config.py`、`adapters/graph.py`、`.env.example` | 可选 NEO4J_DATABASE，空值沿用用户默认库；图查询显式 READ，默认 SQL 权威不变 |
| `frontend/src/pages/Chat.tsx`、`src/types.ts` | 发送时读取当前用户当前题目草稿、重新读取有效路径；共享版本化请求/响应类型；不改视觉设计 |
| `backend/tests/test_tutor_contract.py`（新增） | 25 个隔离验收用例/参数实例 |
| `frontend/src/test/chat.contract.test.tsx`（新增） | 2 个草稿归属、发送时新鲜度与路径版本测试 |
| `backend/scripts_phase16_acceptance.py`（新增） | 显式真实验收入口、合成数据副本、请求脱敏观察、只读 Cypher 比对、有限调用和重复执行保护 |
| 本文、`PHASE16_AI_AUDIT.md`、`phase16/`、`IMPLEMENTATION_STATUS.md` | 审计、合同、真实请求/结果和未通过项记录 |

原始及修改后的完整链路、数据字段边界见 [学伴审计](PHASE16_AI_AUDIT.md)。完整 JSON Schema 见 [contracts.json](phase16/contracts.json)。

### 原始调用链

前端 Chat 页面发送 session_id / problem_id / message / hint_level → `POST /api/v1/chat` → `services/chat.py::chat` → 组装题目描述、最近提交摘要、弱知识与资源 → `adapters/llm.py::complete` → DeepSeek → 提取非空文本 → 保存 ChatMessage → 前端展示。

原始缺陷：没有当前代码、当前有效路径版本、完整相关知识状态；课程会话可能借用其他题目的评测；没有严格 JSON schema、证据引用归属或调用后的状态复核。

### 修改后的调用链

前端发送时读取本用户本题草稿及最新有效路径 → 版本化 ChatInput → 会话归属检查 → `tutor_contract.build_context` 统一读取 SQL → 带 schema 和本轮引用允许列表的模型请求 → 解析并严格验证 TutorOutput → 核对证据/知识/动作目标/提示级别 → 再读 SQL 比较 revision → 仅保存合规对话 → API 返回与前端展示。

模型没有调用掌握度写入或路径规划执行服务的权限。建议由后续显式业务操作执行，不能自动改变分数、掌握度、先修关系或路径。

## 3. 实际上下文与输出合同

上下文版本为 `tutor-context.v1`，输出版本为 `tutor-feedback.v1`。后端统一类型定义与前端请求/响应类型使用相同版本。

实际上下文包含：

- 当前认证用户与学习会话 ID。
- 当前题目 ID、题目要求、输入/输出说明、关联知识点。
- 当前草稿或本题最新提交代码、来源和 SHA256；没有提交时明确使用 starter。
- 最近评测状态、judge_mode、通过率、更新时间、公开 TestResult 与编译/运行错误摘要。
- 相关知识点的掌握度、观测次数、状态、置信区间、置信方法和阅读完成情况。
- 当前 active 路径 ID、版本、语义签名、相关任务顺序及完成状态。现有路径记录 ID 本身是版本标识，不虚构整数版本。
- SQL 中正式的必要先修关系、相关可用资源、当前提示等级和必要近期历史。
- 缺失题目/评测/路径、代码过期、待评测或服务不可用等明确限制。

范围限制：最多 40 个相关知识、40 个相关任务，超限返回 422；最多 6 条资源，每条摘录最多 1000 字符；最近 6 条对话，每条最多 1500 字符。代码只发送当前版本，最多 30000 字符。隐藏用例的 ID、输入、输出及错误文本不进入合同；公开结果也不发送 stdin、expected_output 或 stdout。

代码哈希不匹配时，旧评测标为 stale_code，不能用于诊断当前代码。显式 expected_path_id / expected_submission_id 与当前状态不一致返回 409。模型调用后再次读取状态，revision 变化则拒绝保存过期反馈；revision 不含对话历史。

### 实际请求脱敏样例

样例来自实际出站 HTTP hook，不是手工构造的预期请求：[第二次请求摘要](phase16/llm-request-2-summary.json)。不保存请求头、密钥或代码正文。

```json
{
  "version": "tutor-context.v1",
  "user_id": "p15-api",
  "session_id": "0a0b9c001f5c44c4a9e9bceb8192a52f",
  "problem_id": "p15-problem-a",
  "code_chars": 106,
  "assessment": {
    "submission_id": "7fface0ddeb64db68ea302aa19996c0f",
    "status": "wrong_answer",
    "judge_mode": "judge0",
    "applicability": "current",
    "public_result_id": "88bfba36f3b847c5b90cf8c5183f7ad8"
  },
  "knowledge": [{"id": "p15-a", "mastery": 0.3, "observations": 4, "knowledge_status": "weak"}],
  "path_version": "d556f2c2fa9a4ec6a4ef19b2f41fec94",
  "hint_level": 1
}
```

上例为便于阅读的摘要；实际请求包含当前代码正文及完整合同字段。本次题目位于先修链根节点，因此必要先修列表为空；隔离测试另用 c 题验证 a→b→c 两条先修关系。当前路径相关项为一个未完成的 a 知识任务，保留后端 position=0，不虚构诊断题。

### 输出 schema 与校验

所有层级 extra=forbid、strict=True。详细字段约束见 [contracts.json](phase16/contracts.json)。

| 字段 | 校验要求 |
|---|---|
| version | 固定为 tutor-feedback.v1 |
| status | hypotheses / insufficient_evidence，必须与假设列表是否为空一致 |
| hypotheses | 最多 3 条；statement、certainty=hypothesis、有限置信度 `0 <= confidence < 1`、非空证据和知识 ID |
| evidence_ids | 仅本次适用评测的公开 TestResult.id，不是 Submission.id 或 MasteryEvidence.id；拒绝其他学生、其他题目、隐藏或过期评测引用 |
| knowledge_ids | 仅本轮上下文真实存在的相关知识；真实存在但不属于当前范围的 ID 也拒绝 |
| feedback | level 与当前提示策略一致；1 级拒绝完整 C 主程序/代码围栏等明显答案披露，包含假设文本中的完整程序 |
| suggested_actions | 仅 review_resource / retry_problem / request_replan，目标必须属于当前允许集合；只返回建议，不执行 |
| 诊断确定性 | 使用 hypothesis 枚举和“尚需验证”展示，拒绝常见确定性诊断措辞；自然语言教学含义仍不能只靠 schema 和正则完全证明 |

非法 JSON、缺字段、类型/范围错误和非法引用不保存为有效诊断；返回 mode=rules、warning、固定错误码，validated_output=null，不保存原始非法输出或包含输入值的异常。

真实合规输出为 1 条假设，confidence=0.9，引用上述公开 TestResult 和 p15-a；feedback.level=1，建议 review_resource 和 retry_problem 的目标均在允许集合。反馈指出应检查求和题使用的运算符，并保留“可能导致错误”的语气。[完整合规结果](phase16/retry-live-result.json)

DeepSeek 使用 JSON object 模式；服务器仍独立验证 schema 与业务引用，不能把 JSON 模式或 HTTP 200 等同于验收通过。[DeepSeek 官方说明](https://api-docs.deepseek.com/guides/json_mode/)

## 4. 真实 DeepSeek 与持久化

配置：现有 `https://api.deepseek.com/v1`，模型 `deepseek-chat`，使用根 `.env` 现有凭据；未更换 provider、模型、密钥或充值。

| 调用 | 实际时间（Asia/Shanghai） | HTTP | Tokens（输入/输出/总计） | 业务结果 |
|---|---|---|---|---|
| 首次 | 22:51:46 请求，22:51:47 返回 | 200 | 1521 / 311 / 1832 | **FAIL**：合同拒绝，明确 mode=rules，validated_output=null，未误报成功 |
| 追加复核（用户单独授权） | 22:56:19 请求，22:56:21 返回 | 200 | 1717 / 197 / 1914 | **PASS**：原生服务与出站观察器均通过 schema/引用校验，mode=llm |

两次均 max_tokens=1000，共 508 输出 tokens、3746 总 tokens；没有第三次调用。原始机器时间保留于 JSON，为带时区的 UTC 记录。

首次没有细分拒绝码，且未留存非法原文，无法追溯到底是哪一字段被拒绝，不能断言模型具体犯了某种引用错误。随后补充证据/动作目标的精确说明、本轮允许列表和脱敏固定错误码，没有放宽业务断言。首次失败保留：[请求](phase16/llm-request-summary.json)、[HTTP 摘要](phase16/llm-response-summary.json)、[规则回退结果](phase16/live-result.json)。

真实调用链验证：

1. 合成程序经 `POST /submissions` → 实际独立 worker → 真实 Judge0 → Wrong Answer，保存公开 TestResult、MasteryEvidence、知识状态和新路径。
2. 原生 `POST /chat` 读取该真实持久化状态，不以独立模型探针代替产品链路。
3. 观察实际出站请求，确认当前代码、题目、真实评测、状态与路径已进入模型请求；真实响应通过独立校验。[HTTP 与校验摘要](phase16/llm-response-2-summary.json)
4. ChatMessage 保存的 evidence 与 `GET /chat/sessions/{id}` 返回完全一致。
5. 学伴调用前后，KnowledgeState / MasteryEvidence / LearningPath / PathItem 全表快照一致；模型没有修改客观分数、掌握度或路径。
6. 最终代码离线复核该真实响应，引用仍有效，context_revision 与权威状态一致。这是离线再校验，不是新的真实模型调用。[最终复核](phase16/final-contract-revalidation.json)

测试记录：

| 对象 | ID |
|---|---|
| Submission | `7fface0ddeb64db68ea302aa19996c0f` |
| 公开 TestResult | `88bfba36f3b847c5b90cf8c5183f7ad8` |
| MasteryEvidence | `080668abc8d2434b8c0d48ee068b2467` |
| 路径版本 | `d556f2c2fa9a4ec6a4ef19b2f41fec94` |
| 成功会话 | `0a0b9c001f5c44c4a9e9bceb8192a52f` |

全部记录属于合成验收用户。

## 5. Neo4j 认证诊断及恢复

| 配置项 | 实际结果 |
|---|---|
| URI / 用户 / 认证 | `bolt://localhost:7687` / neo4j / native basic；密码已配置，不展示 |
| 服务 | Windows neo4j 服务，`C:\Neo4j\neo4j-community-5.15.0`，以 LocalSystem 运行；不是 README 中的 Compose 实例 |
| 配置来源 | backend 工作目录下 Settings 依次读取 ../.env、.env，进程环境优先；backend/.env 不存在，无进程密码覆盖，根 .env 与实际有效值一致 |
| 数据库 / 驱动 | home database=neo4j；SHOW DATABASES 返回 neo4j、system 均 online；Python driver=5.28.8 |
| 初始错误 | AuthError / Neo.ClientError.Security.Unauthorized；已到达服务，不是未启动、端口不可达或库名错误 |
| 原因 | 项目现有凭据与该 Windows 实例的认证记录不一致；未猜测旧密码或试探默认密码 |

用户明确授权密码恢复后，按 [Neo4j 官方流程](https://neo4j.com/docs/operations-manual/current/authentication-authorization/password-and-user-recovery/) 以 UAC 提权执行：备份配置 → 停服务 → 临时禁用认证且仅监听 127.0.0.1、关闭 HTTP/HTTPS → 在 system 库以参数化 ALTER USER 将密码恢复为项目现有配置 → 停服务并按字节还原配置 → 重启。脚本 finally 负责恢复配置。

只修改已获授权的认证记录；没有删除系统库、图数据库或认证文件，没有导入图数据。

实际结果：verify_connectivity PASS；`RETURN 1 AS ok` 得到 1；SHOW DATABASES 成功；不带认证连接再次被 Unauthorized 拒绝，证明没有遗留免认证状态。`.env` 未修改，原配置按字节一致。[恢复记录](phase16/recovery-result.json)

## 6. 真实 Cypher 与 SQL 一致性

所有查询通过项目 Neo4jGraph.driver 的 READ session 执行，额外调用项目 Neo4jGraph.query 检验原生业务行为。未调用 sync() 或 adapter 模块的写入入口。

| 检查 | 状态 | 实际结果 |
|---|---|---|
| 连接、只读 Cypher、SHOW DATABASES | PASS | 查询真实执行并有有效返回 |
| 已知知识节点 | FAIL | 用 SQL 已知知识 ID 查询 :Entity 返回 0；项目 query 明确报投影未同步，没有回退冒充 Neo4j 成功 |
| 必要先修关系 | FAIL | :Entity 的 PREREQUISITE_OF 返回 0，SQL 有正式关系 |
| 练习、项目映射 | FAIL | TESTS / COVERS 返回 0；SQL 映射表分别有 44 / 284 条 |
| 2–4 跳先修路径 | FAIL | 真实查询为空，不能验证 SQL 已存在先修链的 Neo4j 投影 |
| SQL/Neo4j 一致性 | FAIL | SQL 565 节点（含 224 知识点）、1102 条边均缺少对应稳定 ID/边 |
| 重复/同步状态 | FAIL | :Entity 有 5 个节点但 id 全为空；有效稳定 ID 重复数 0、关系重复数 0，不存在可验收的 CPathEval 投影 |
| 图谱写同步/批量修复 | NOT RUN | 本阶段禁止自动导入或覆盖 |

实例还存在 EntityNode 等标签，其结构统计见 [完整只读结果](phase16/graph-result.json)。未导出其名称、描述或业务正文，未擅自当作 CPathEval。跨所有标签的 id 匹配、EntityNode.uid 匹配均为 0；关系类型只有 RELATED_TO / RELATED，没有必要先修关系。

**架构事实**：GRAPH_BACKEND=sql。SQL 是权威目录及规划数据源，规划器读取 SQL；Neo4j 是可选投影。修复密码不代表规划器已使用 Neo4j，也不能为了让查询通过而生成虚假节点或任意多跳路径。

## 7. 自动化测试与状态

| 项目 | 状态 | 实际结果 |
|---|---|---|
| AI 学伴隔离合同测试 | MOCK PASS | 25 passed，真实应用 API/临时 SQLite + test_mock Judge0/模型响应，含错误拒绝、跨用户/隐藏引用、过期/并发版本与写隔离 |
| 原有后端及新增测试 | MOCK PASS | **106 passed**，原有 81 项全部通过，32.26 秒；普通测试禁用 .env 外部服务并阻止开发库连接 |
| 前端隔离测试 | MOCK PASS | **14 passed / 6 files**，含 2 项发送时草稿/新路径测试 |
| 真实 DeepSeek 原生学伴 | PASS | 首次 FAIL 保留，追加授权后的最终实现真实通过；MOCK 不计为真实通过 |
| 本轮真实 Judge0/实际 API+worker+隔离 SQL | PASS | 1 次合成逻辑错误评测，真实 Wrong Answer，经既有业务更新状态后供学伴使用，没有直接改写掌握度 |
| Neo4j 认证/基础查询 | PASS | 密码恢复后真实连接、查询及恢复认证均核实 |
| Neo4j 业务查询/一致性 | FAIL | 投影缺失，详见上一节 |
| Ruff | PASS | app、tests、Phase 1.5/1.6 验收脚本通过 |
| TypeScript / Vite | PASS | npm run build 中 tsc -b 与实际构建通过；仍有原有大 chunk 提示 |
| 本轮浏览器端到端 | NOT RUN | Phase 1.5 有真实浏览器记录，本轮不把旧记录计为新学伴浏览器验收 |
| 真实模型故障注入 | NOT RUN | 超时/401/异常内容由隔离测试验证，不对真实服务进行资源滥用或错误凭据试探 |

机器汇总：[checks.json](phase16/checks.json)。

关键输入 → 预期 → 实际：

| 测试 | 输入 | 预期与实际 |
|---|---|---|
| A–D | 当前用户 a 题、当前草稿、test_mock Wrong Answer、有效路径、合法模型输出 | 出站上下文含代码、公开结果、观测状态和版本；合法输出通过，业务表不变 |
| E | 缺字段、非法 JSON、NaN/越界/字符串置信度、未知/非当前知识、其他学生或隐藏 TestResult、错误层级/动作/额外字段 | 均 rules + 明确 warning，validated_output=null |
| F | 超时、401、非 JSON 外层、空 choices、finish_reason=length | 不误报 llm，适配器保留原文本调用兼容性 |
| G | 合法输出提出后续建议 | 只存 ChatMessage，不改知识状态/证据/路径/评分；真实调用验证相同边界 |
| H | 过期 expected_path_id / expected_submission_id、草稿改动、调用中评测或路径变化 | 过期版本/调用中变化返回 409；旧代码或 pending 不能提供有效诊断引用 |
| 先修与隐私 | c 题、SQL a→b→c、隐藏用例唯一标记、其他用户草稿 | 只传必要先修和本用户草稿，隐藏标记不进入请求，课程会话不借其他题目评测 |
| I | 全部原有测试 | 81 项保留通过，最终总计 106 |

## 8. 运行与复核命令

普通测试无需真实服务，不产生模型费用：

```powershell
conda activate cpatheval
cd D:\CPathEval\backend
python -m pytest -q -o addopts=''
python -m ruff check app tests scripts_phase15_acceptance.py scripts_phase16_acceptance.py
cd D:\CPathEval\frontend
npm test
npm run build
```

隔离运行入口（原验收进程已停止）：

```powershell
conda activate cpatheval
cd D:\CPathEval\backend
$work = (Get-Content "$env:TEMP\cpatheval-phase16-location.txt").Trim()
python scripts_phase16_acceptance.py api --work $work
# 另一终端，同一 Miniconda 环境与工作目录
python scripts_phase16_acceptance.py worker --work $work
# 只读图谱复核，不重导入、不调用模型
python scripts_phase16_acceptance.py graph --work $work
```

真实模型验收使用显式批准参数；结果文件和出站计数阻止同一目录重复收费。不能为重新跑通而删除历史记录。本工具依赖 Phase 1.5 合成 fixture，缺失时应停止，不回退复制开发学生数据库。

正常项目启动仍见 README：backend 执行 `python -m uvicorn app.main:app --host 127.0.0.1 --port 8000`，另一终端 `python -m app.worker`；frontend 执行 `npm run dev`。本阶段未使用默认开发库进程执行验收评测，也不需要 bootstrap 或迁移。

## 9. 风险与下一步

1. Neo4j 缺少匹配业务投影，本阶段只恢复认证并报告差异。下一步先确认目标实例/数据库；确需投影时，单独审核 SQL→Neo4j 同步范围与现有数据保护后授权，不直接执行写同步。
2. 原生学伴真实验收只覆盖一个合成逻辑错误场景、1 级提示。3 级真实教学质量、新学伴完整浏览器流程、长代码 token 预算及并发尚未验证。
3. 自由文本的提示力度和诊断教学效度不能只靠 schema、范围及正则证明；置信度未进行教学实验校准，不用于自动更新掌握度。
4. 无当前公开评测证据时返回证据不足，不泄露隐藏用例换取更具体诊断；模型建议仍由学生显式操作与既有服务验证执行。
5. 调用前后 revision 检查不是覆盖多进程所有极端并发的分布式事务保证；测试覆盖了请求期间评测完成和新路径生成。

本阶段两个代码/认证缺口已修复并实际验证；**Neo4j 业务数据验收仍 FAIL，不能宣称完整图谱集成完成，也不自动进入下一阶段。**
