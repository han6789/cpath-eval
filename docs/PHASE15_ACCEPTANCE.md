# Phase 1.5 真实服务与端到端验收

日期：2026-10-22，Asia/Shanghai。结论：**真实 C 评测、SQL 持久化、自适应路径及浏览器核心闭环通过；Phase 1.5 整体尚不能标为全部通过。** 现有学伴请求上下文/schema约束不满足本次完整要求，Neo4j 认证失败。没有因此重构或改写业务代码。

## 状态总表

| 验收项目 | 状态 | 本轮证据/限制 |
|---|---|---|
| 原有后端隔离套件 | MOCK PASS | 81 passed，18.96s；没有调用真实服务，不计入真实API通过数 |
| 前端组件测试 | MOCK PASS | 12 passed，5文件；jsdom/API mocks |
| TypeScript/Vite构建、Ruff | PASS | 实际执行通过；保留第三方弃用及大chunk提示 |
| Judge0 A正常程序 | PASS | 真实GCC编译运行，Accepted、输出解析、SQL落库 |
| Judge0 B编译错误 | PASS | Compilation Error，编译信息非空，应用状态compile_error |
| Judge0 C逻辑错误 | PASS | Wrong Answer，关联真实题目、测试和p15-a诊断 |
| Judge0 D安全错误处理 | PASS | 对不存在的token只读GET，真实404→JudgeUnavailable；没有执行额外程序或改变证据 |
| 真实超时/资源耗尽试验 | NOT RUN | 未发送耗时/耗资源探针，也未修改现有轮询配置 |
| 后端→独立worker→SQL→路径 | PASS | 真实运行进程、6次提交、6个TestResult、5份有效MasteryEvidence |
| 同代码重复贡献/版本去重 | PASS | duplicate-A仍真实执行，但证据、状态、路径版本不变 |
| SQL图谱实际查询及关系变更 | PASS | 真实HTTP查询及规划读取临时库；关系改变后查询/路径改变，随后恢复夹具关系 |
| Neo4j连接与认证 | FAIL | AuthError / Neo.ClientError.Security.Unauthorized |
| Neo4j只读Cypher、SQL投影一致性 | BLOCKED | 认证失败，未进行写入/同步/迁移；当前graph_backend=sql |
| DeepSeek真实传输及原学伴反馈 | PASS | 现有adapter/service发送真实请求，HTTP200，mode=llm，无降级伪装 |
| 完整上下文的独立结构化adapter探针 | PASS | 第二次真实响应为合法JSON，字段、已知知识ID、真实submission/test引用通过离线校验 |
| 原生学伴自动包含完整上下文 | FAIL | 实际请求没有code、current_path、完整states；仅有weak_knowledge等摘要 |
| 原生学伴强制schema/缺字段拒绝 | FAIL | 应用仅要求非空文本；未实现内容JSON/schema验证，本地模拟反例亦被接受 |
| LLM鉴权失败、超时、无效HTTP JSON及缺响应封装 | MOCK PASS | 仅MockTransport反例，不声称真实provider发生这些错误 |
| 真实provider的401/超时/坏输出故障注入 | NOT RUN | 不额外消费、不更改凭据或恶意请求provider |
| Edge真实浏览器完整闭环 | PASS | 登录→Monaco错误代码→Wrong Answer→持久化→路径→刷新→修正→Accepted；page_errors=[] |
| PostgreSQL/多worker并发、Compose部署 | NOT RUN | 此次使用独立SQLite，不运行容器初始化或迁移 |

失败的内容JSON/schema本地反例明确属于模拟输入下的应用合同检查，不是“真实DeepSeek返回错误JSON”。两次真实模型响应均HTTP200；第二次实际是有效JSON。

## 状态保护与实际配置

- 开始时master有第一阶段未提交修改，未执行pull/reset/覆盖/提交/推送。
- 第一阶段业务代码、测试与报告全部保留。唯一既有文件变更为向IMPLEMENTATION_STATUS.md追加本轮结果；其余本轮新增文件是验收脚本、报告、脱敏证据与截图。
- 开发库只进行显式SQLite `mode=ro` 的SELECT 1与图谱汇总读取，没有访问正式学生代码或个人信息。
- 开发库前后SHA256：`4d9a5628f8a3338850a131f3f0339ef01efb4e43d42a793d2e0485586081c5b0`；大小1306624，mtime_ns1792666261926649800，均不变。
- 未执行bootstrap、Alembic迁移、seed构建/导入、已有数据库重建或Neo4j同步。
- 验收使用全新临时SQLite，以当前ORM模型创建空表，只手工构造3个合成学生、3个知识点、2条先修关系、3道自编写公开探针题及知识卡。没有复制开发库学生数据，没有预设掌握度、成绩或评测结果。
- 每题仅一个公开测试，以控制公开服务用量；未把此夹具说成通过教师录题接口的正式题库（该接口要求多用例），未声称覆盖真实隐藏多用例验收。

| 服务 | 实际配置/来源 | 本轮连通结果 |
|---|---|---|
| Judge0 | 根目录.env，经Settings读取；https://ce.judge0.com；未配置API Key；language_id=50 | GET /languages HTTP200，确认C (GCC 9.2.0)；真实提交与轮询成功 |
| LLM | 根目录.env；DeepSeek OpenAI-compatible；https://api.deepseek.com/v1；deepseek-chat；Key已配置 | 两次POST /v1/chat/completions均HTTP200 |
| 开发数据库 | 根目录.env；SQLite，相对backend目录的cpatheval.db | 只读SELECT 1通过 |
| 验收数据库 | DATABASE_URL仅在验收子进程中覆盖为新临时文件 | API/worker使用同一新库；未改.env |
| 图谱 | GRAPH_BACKEND=sql | SQL为权威源，规划器直接查询GraphNode/GraphEdge及SQL资源映射 |
| Neo4j | 根目录.env；bolt://localhost:7687；用户/密码已配置 | 端口监听，但真实认证失败；不能把端口监听当成可用 |

开发SQL只读汇总：224个知识点、1102条图关系，其中224条PREREQUISITE_OF，以及284条项目知识映射。Neo4j数据与这些SQL数据的一致性未验证。

启动前未发现8000/5173的应用监听，存在7687的Neo4j服务。验收使用独立端口8015/5185，没有停止或覆盖用户已有服务。实际验收进程如下：

- API：Miniconda cpatheval，`scripts_phase15_acceptance.py api --work <临时目录>`，内部运行真实`uvicorn app.main:app`，127.0.0.1:8015。
- worker：同一Miniconda及临时数据库，`scripts_phase15_acceptance.py worker --work <临时目录>`，内部执行真实`app.worker`入口，只使用现有Judge0适配器。
- 前端：现有Vite配置，由临时启动脚本覆盖本地端口5185及/api代理到8015；不修改仓库Vite配置，不修改外部服务地址。
- 正常开发启动仍为scripts/run-backend.ps1、run-worker.ps1、run-frontend.ps1；本轮没有在默认开发数据库下运行这些脚本。

HTTP观察器只记录时间、路径、状态、耗时和公开探针结果标识，不记录凭据或请求头。未替换真实传输为fake。原始临时日志中的MockTransport反例与真实请求分开归档，requests.jsonl仅保留真实外部请求。

## Judge0与持久化记录

时间为北京时间。程序均为本次自编写的短小公开C探针，不是学生代码。未在应用宿主机编译或执行。

| 测试 | 开始→完成 | 应用submission_id | Judge0 token | 结果 |
|---|---|---|---|---|
| A 正常求和 | 22:11:49→22:12:28 | 18df82c3a0e44edda4ab503ee634a604 | faede479-8a4d-4dc4-a36d-44e93548fc16 | Accepted / accepted，100分 |
| B 明确语法错误 | 22:12:28→22:12:59 | 8a6268e773f54e3d9b668628f0a3deda | dc456c2c-fa21-472d-930a-1b835fb13610 | Compilation Error / compile_error，0分 |
| C 输出常量的逻辑错误 | 22:12:59→22:13:33 | 41f21853f32744718e7c0e84bf9151bc | 85fae8c9-7ff7-4518-a0ed-02a2ed0e9cb6 | Wrong Answer / wrong_answer，0分 |
| 重复A | 22:13:33→22:14:02 | 60097b4fe641452c86c20055fadbf7f5 | 4479ce59-3942-4ee3-aa31-53c633dc1f75 | Accepted，但mastery_updated=false |

真实Judge0提交HTTP201，轮询HTTP200，观察到In Queue→终态3/4/6。正常输出`5\n`、错误输出`0\n`、stderr及compile_output均通过当前适配器解码；语法错误的compile_output非空，没有被误判为普通答案错误。完整公开结果、执行时间和内存见evidence.json。

只读请求不存在的合法UUID token返回真实HTTP404，现有适配器明确抛出JudgeUnavailable。此检查不产生新执行任务，前后数据库提交、证据、状态和路径完全相同。

API学生p15-api的实际状态演进：

| 事件后 | Beta/观测 | 有效路径版本 | 说明 |
|---|---|---|---|
| A通过 | (3,1)，1次，均值0.75 | 09eb2ccec4834614b85b025d3b3cbf43 | a达到当前准备阈值，b诊断进入路径 |
| B编译失败 | (3,3)，2次，均值0.5 | 38d67bb099f0482b93bc423abaea2c37 | 编译失败作为当前算法的失败证据；状态及解释改变 |
| C逻辑失败 | (3,5)，3次，均值0.375 | d4b1379b0a544d2c81139c34ef97c3cc | 进一步补学/资源缺口提示 |
| 重复A | 仍(3,5)，3次 | 同上 | 保留第4条提交，但仍只有3份有效证据，未产生相同新版本 |

每步均比较HTTP GET路径与数据库PathItem的完整items/id；重复A还比较状态、MasteryEvidence、完整路径及全部历史版本，均保持不变。没有用手工写入KnowledgeState代替评测。

本项目没有独立LearningEvent表；实际关联由Submission、TestResult、MasteryEvidence.submission_id、KnowledgeState、PathItem.submission_id及路径trigger承担。本轮验证这些现有记录的关联，未虚构独立事件实现。

## LLM真实调用及不足

用户单独批准最多2次、每次max_tokens=1000的现有账户调用。实际仅调用2次，没有充值或修改provider/model配置：

| 调用 | 时间 | 类型 | 实际用量 |
|---|---|---|---|
| 1 | 22:17:33→22:17:36 | 原chat服务→现有complete适配器→真实DeepSeek | prompt470 / completion313 |
| 2 | 22:17:36→22:17:40 | 现有complete适配器，完整隔离上下文JSON探针 | prompt2333 / completion560 |

合计输入2803、输出873、总3676 tokens。实际计费金额未查询或估算。第一条持久化ChatSession为062e6f5101b74b3bbbe0aa666b39b902，引用真实错误提交3c7a6d5b4cd44b80b17e3e9cd5462cbb及测试40db22516af641a8b3057411df7021fe，mode=llm、warning=null。

第一次使用现有chat服务函数（同HTTP路由调用的实现，不是浏览器发起聊天），真实请求体字段观察确认：problem、submission_id、status、pass_ratio、diagnostics、weak_knowledge、resources、hint_level。**没有当前code、current_path或完整states**；弱知识摘要中包含部分当前状态，不应夸大成完整上下文。返回为普通中文反馈，符合原实现，但没有本次要求的结构化schema保证。

第二次在验收调用器内构造完整上下文：题目、合成当前代码及摘要、刚才真实Wrong Answer结果、知识点、真实持久化状态、当前路径。模型返回合法JSON，引用正确题目、提交及真实测试编号；假设关联提供上下文中存在的a/b/c，并对未观测b/c明确表示证据不足，未声称已证明其薄弱。校验允许已提供的上下文知识白名单，并要求包含题目映射a；没有机械要求输出只能逐字包含单一知识ID。对同一保存响应做离线复核通过，未追加第三次调用。

**这仅证明模型与适配器可以返回和解析结构化结果，不能证明产品已实现schema合同。** 原生服务没有JSON内容解析、必填字段校验、知识ID白名单和引用一致性校验。局部MockTransport测试中，HTTP401/超时/坏HTTP JSON/缺choices等会抛明确LLMUnavailable；但`content="not json"`和`content="{}"`仍作为非空文本接受。本轮记录此缺陷，没有补写功能。

调用前后比较分数、所有提交、有效证据、状态、路径及历史版本，完全不变；只新增聊天记录。模型没有评分或掌握度写接口。没有将隐藏用例的输入、期望值或实际输出发往模型；夹具全部为公开探针。

## 图谱实际查询

SQL是权威数据源。当前graph_backend=sql，/graph和/knowledge直接读取SQL；规划器的先修关系查询也直接来自SQL GraphEdge。即使选择Neo4j，现有规划器也没有直接调用Neo4j，应明确区分展示投影与规划权威。

独立p15-graph学生经真实HTTP登录，查询/graph?center=p15-c&depth=2、/knowledge/p15-c，并规划c。随后只在临时库删除b→c，重新查询和规划：相关关系消失，c成为无需该先修的前沿，任务和路径版本发生变化。之后恢复同一临时夹具关系，没有写入现有开发图谱或Neo4j。前后完整响应见evidence.json.graph_live_api。

Neo4j真实driver连接返回AuthError，错误码Neo.ClientError.Security.Unauthorized。没有尝试其他密码，没有同步、删除或改造投影。节点/先修/项目映射的只读Cypher及与SQL的一致性比较标为BLOCKED。

## 浏览器闭环

使用新建、隔离的无头Edge进程，加载实际Vite/API服务；没有page.route、API响应替换或数据库掌握度写入。

1. 通过登录表单进入p15-browser，选择目标c，初始路径a0e478dabd214912b17f3a30988264a3。
2. 通过Monaco和页面按钮提交逻辑错误代码，真实提交3c7a6d5b4cd44b80b17e3e9cd5462cbb返回Wrong Answer。
3. SQL中创建有效证据，a变为Beta(1,3)、均值0.25、1次观测；有效路径变为2b9180c1df0347c7aa2cb2e40a44179f。
4. 页面显示新理由；任务标题与API数组一致。刷新后再次GET得到相同保存版本及完整items。
5. 在Monaco修正并提交，真实提交b166a9f41f214114b031d04dfb15d0bc返回Accepted/100分。
6. a变为Beta(3,3)、均值0.5、2次观测；路径保存为c9cc933d064b4eccb96168c536b14f17。浏览器结果/API/数据库逐一核对一致，page_errors=[]。

一次失败加一次通过不足以达到0.6准备阈值，**所以本轮没有强行解锁b或要求任务必须按预设顺序变化**。由于最小夹具只有一道a题且通过题被排除，新路径诚实报告RESOURCE_GAP。正式题库补题、重复练习策略或掌握算法校准不在此次范围内。

浏览器截图与日志：

- [真实错误结果](phase15/browser-wrong.png)
- [错误后的实际路径](phase15/browser-path-after-wrong.png)
- [修正后的真实通过结果](phase15/browser-correct.png)
- [结构化记录、完整版本及持久化核对](phase15/evidence.json)
- [仅真实外部请求的脱敏时间/HTTP/状态日志](phase15/requests.jsonl)

## 后续建议及复现边界

先明确并补齐学伴的结构化反馈合同、完整必要上下文及失败校验；继续保持客观评分/掌握度只由业务证据更新。Neo4j需要修复当前认证后再执行只读一致性验收；当前SQL模式可独立工作。单用例探针不替代正式多用例、隐藏数据防泄露、并发、长时间运行及部署验收。

本轮新增backend/scripts_phase15_acceptance.py与frontend/e2e/phase15-live.mjs作为显式验收工具，普通pytest/Vitest不会触发真实调用。初始化动作拒绝已存在数据库，工作目录限定为专用临时目录；LLM动作要求单独显式授权参数且最多两次真实completion。**不要对同一目录再次执行verify或浏览器脚本来复现“新学生”条件，也不要未经再次确认重复付费LLM动作。** 应新建独立环境，并保持现有服务配置与费用限制。

临时数据库保留在本机Temp的cpatheval-phase15-4vj3vjrd目录，便于本机复核；其中测试口令与会话不复制进报告。验收结束停止本次启动的8015 API、独立worker及5185 Vite，保留用户原有Neo4j与其他进程。没有新增RAG、迁移图数据库或扩展业务功能。
