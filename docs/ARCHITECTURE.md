# CPathEval 当前架构

代码主线为 `master`，3.8 重构分支为 `codex/product-refactor`。产品围绕教师备课发布、学生练习和复习形成闭环。历史研究路线、引导式活动、项目实训评分和掌握度写入口继续退休；现行自适应使用独立接口与当前公开评测事实，不恢复旧研究 API。

## 业务链路

```mermaid
flowchart LR
  A[教师教材] --> B[解析与 SQL 原文分块]
  B --> C[全文分析与知识审核]
  C --> D[目录与正文草稿]
  D --> E[教师审核发布课程快照]
  E --> F[学生阅读与客观题]
  E --> G[编程练习]
  G --> H[Judge0 worker]
  H --> I[真实作答和提交记录]
  B --> J[显式重建课程检索索引]
  E --> J
  J --> K[RAG-Anything / LightRAG]
  K --> L[AI 学伴与逐字引用复核]
```

## 实现定位

| 现用能力 | 代码依据 |
|---|---|
| API 注册、统一错误与健康状态 | `backend/app/main.py`；运行中的 `/docs` 提供实际 API 合同 |
| 课程、教学班、学生权限 | `api/course_management.py`、`services/course_scope.py` |
| 教材上传、解析、分块及发布 | `api/materials.py`、`services/document_parser.py`、`services/materials.py` |
| 全文分析、知识审核 | `services/book_analysis.py` 的 `create/process_next/review`，局部抽取见 `api/course_extraction.py` |
| 目录、正文生成与人工确认 | `services/course_plans.py`、`services/course_bodies.py`、`services/lesson_content.py`；`services/course_drafts.py` 协调未审核整课草稿、目录副本复用及原子审核 |
| 草稿、审核、发布与历史快照 | `services/curriculum.py` 的 `create/change/apply_publication/student_structure` |
| Markdown 长讲义预览与原子追加 | `markdown_import_contract.py`、`services/markdown_import.py`；前端 `LectureMarkdownImport.tsx` |
| 题库、标准答案、用例与发布验证 | `api/questions.py`、`api/problem_authoring.py`、`services/problem_authoring.py` |
| 正式提交与自测 | `api/routes.py`、`services/judging.py`、`services/execution.py`、`adapters/judge0.py` |
| 学伴、会话重放与引用安全 | `services/chat.py`、`services/tutor_contract.py`、`services/citation_policy.py` |
| 正式知识引擎 | `services/engine_retrieval.py`、`adapters/knowledge_engine.py` |
| 实体关系图与显式构建任务 | `services/engine_graph.py`；只读GraphML、SQL任务及原worker模型队列 |
| 引擎/视觉/学伴调用预算 | `services/engine_budget.py`；SQL原子预留、Token回执、未知费用保留 |
| 显式图片与扫描PDF解析 | `services/vision_parser.py`；pypdfium2渲染、视觉模型识别、SQL来源与机器提取标记 |
| 阅读进度、客观作答、班级统计 | `services/student_learning.py`、`api/questions.py`、`api/teacher.py` |
| 自适应闯关/迭代、难度建议、教师督学 | `services/adaptive_learning.py`、`api/adaptive_learning.py`、`adaptive_contract.py`；`frontend/src/features/adaptive-learning/` |
| 当前题目修订的完整作答汇总 | `services/course_task_facts.py`、`api/student_learning.py`；SQL 聚合替代最近100条推断 |
| 页面及权限路由 | `frontend/src/App.tsx`、`frontend/src/pages/` |

## 数据与异步任务

SQLAlchemy 模型集中在 `backend/app/models.py`。主要数据包括 `courses`、`course_editions`、`course_publications`、`course_documents`、`document_chunks`、`problems`、`test_cases`、`submissions`、`test_results`、`chat_sessions`、`chat_messages`、`course_learning_progress`。客观题、教师任务、正文及课程计划模型也位于同一文件；以类的 `__tablename__` 为准。

API 处理读写与任务入队；`backend/app/worker.py` 运行 Judge0 评测独立循环及正文、目录、教材全文分析、图谱构建的模型任务循环，共五个 SQL worker 通道。继续使用现有 SQL 持久化任务，不新增 Agent、消息队列或数据库。教师审核通过的发布快照控制学生可见内容，草稿不会直接成为学生课程。

模型任务按正文、目录、教材与图谱公平轮询，单队列异常不会阻止其他队列。SIGTERM/SIGINT 后停止领取新任务，等待当前调用排空；Compose 为 worker 留出停止宽限期。Judge0 仍有独立通道。

领取通过数据库条件更新或课程锁后的状态复核决定，同一任务只允许一个当前领取者；正文与教材还限制同一工作区同时运行一项任务。恢复须复核最新状态和租约，新鲜 running 任务不回收。教材、目录和正文仅复用已保存响应的检查点；没有响应的在途调用保留未知结果与费用预留。正文每个代码示例执行前后核对领取身份并续租、保存结果，恢复时按指纹补未完成的示例，已完成失败与历史审核证据保留。暂停阻止领取新 generation，当前 generation 可完成；Judge0 与图谱恢复为终态后，迟到 worker 不得改写该终态，图谱旧 worker 也不得继续发起新的预算预留。

rc.7 的真实 PostgreSQL 双连接专项已在 16.16 通过 32 项，覆盖五通道领取、两任务推进、状态复核、新鲜任务保护、工作区互斥和恢复。题目验证使用 API 的 `BackgroundTasks`，不属于这五个通道；rc.8 为其单独补充 active/租约条件回收、running 结果写入与迟到异常保护。回收按 Validation→Draft 锁序，刷新当前草稿后以其 revision、验证身份和状态解除等待；新报告及新修订不能被旧身份覆盖。外部运行检查、逐例 submit/poll 前后使用短事务检查并续租，失去 running 状态则停止后续调用及结果写入。

外部 preflight 与执行边界使用 `test_mock`，不完成真实模型或 Judge0 调用，不证明生产容量或外部任务 exactly-once；外部调用与结果检查点提交之间仍存在在途未知窗口。题目验证的真实 PostgreSQL 专项由 `-Suite validation` 单独选择，历史 worker 套件不重复记账。复现命令与实际结果入口见[PostgreSQL 验收](POSTGRES_ACCEPTANCE.md)。

迁移 `0017` 添加 `adaptive_learning_plans`，保存学生、课程、发布版、模式、轮次、偏好与 CAS 修订；`0018` 仅增加 `round_started_at`。GET 是无写入的事实投影；切换和升轮由服务器验证。闯关按稳定拓扑顺序推进；迭代三轮分别核对阅读覆盖、进入本轮后的练习，以及至少两题且含难度≥3的深化检查。历史通过与本轮通过分别统计。

学习计划保存后再次核对本次修订和意图；提交后已被另一设备更新时返回 409，不把较新设备的计划冒作本次成功。前端绑定发起时的账户、会话、课程和版本，断网写入不暂停等重连，未知结果与冲突须成功回读后再操作；迟到回执不能降低已知修订或覆盖已切换的正式版缓存。

迁移 `0019` 添加 `lesson_working_drafts`，按作者、课程、版本和小节保存未完成的私人编辑，使用独立 CAS、写入身份及递增修订墓碑。该服务不锁写课程、不改变正文或资源绑定。前端将服务器工作稿与带账户范围的本地副本分别比较，恢复后阻止正文自动保存；显式应用仍复用既有正文双 CAS 与完整校验。只有应用所对应的工作稿修订可被清空，并发新稿保留。契约及验收入口见[小节正文工作稿](LESSON_WORKING_DRAFTS.md)。

`app/algorithms/adaptive.py` 是独立于数据库和外部服务的纯函数模块。每知识点在81个能力网格上更新名义贝叶斯后验，保留90%模型区间；教师难度、猜测率、21日半衰均为未校准策略参数。SQL层只传当前修订标量结果：同题每日首答、间隔重试降权、相同代码去重、多知识标签分摊；不将答案、源码、私有解析或隐藏用例传入模型。候选题按目标成功率、预测信息和新题覆盖排序。流程、能力估计、纠错支持与到期复习分别处理，统一由 `next_action` 供首页、路线及学习上下文使用。

长讲义导入不增加表：只读预览按 `#` 章、`##` 节解析，代码围栏及更深标题留在讲解块，要求显式安排本版知识点。应用在课程锁下刷新草稿并复核修订、完整输入指纹、映射、引用及容量，构建追加结果后一次提交，课程修订只递增一次。已有目录、正文和资源保留；预览或失败不写部分内容。前端将导入输入纳入离开和发布保护，应用复用正文写入的未知结果回读通道。来源与接口见[长讲义导入](MARKDOWN_IMPORT.md)。

教师概览复用请求内课程元数据，汇总证据覆盖、需支持与复习学生、课程内容缺口，并返回现有编辑/补题/学生记录入口。旧 `learner_knowledge_states` 仅作历史兼容；当前自适应不读它做决策，不写推断掌握度。详细参数和未验收边界见 [重构报告](PRODUCT_REFACTOR_REPORT.md)。

整课备课在现有 CoursePlan/CourseBody 的 JSON snapshot 保存 `requirements`、明确的整课生成意图、草稿来源身份与预算根，不增加表或改写历史迁移。原规划 worker 幂等衔接正文生成；`course_drafts.review` 复用两个审核服务并在同一事务提交，不另建发布流程。正文来源身份在未审核目录转为已确认时保持稳定，但目录实际内容或资料变化仍会失效。前端 `CourseDraftWorkspace`、`CourseDraftLesson` 统一阅读修改，目录编辑复用 `PlanEditor`。目录另存事务保留旧稿、复用未变化小节；派生正文工作区按共同预算根汇总所有分支真实费用，复用记录不冒充新模型调用。

SQL 为权限、原文及发布版的唯一权威。Neo4j 适配器只保留为可选图投影兼容能力，不是正式检索前置条件。课程知识图来自审核后的 SQL 数据；引擎索引是可重建派生产物，不能反向覆盖课程业务事实。

2026-11-11新增0016迁移：`engine_budgets`、`engine_calls`、`engine_graph_jobs`及资料`parse_method`。实体图与向量索引按范围隔离；有就绪实体图时使用LightRAG mix，否则明确使用naive。问答记录真实检索路径，模型派生实体关系仅为导航，最终引用仍对应SQL原文。视觉路径是“机器识别/图示描述→SQL片段→引擎”，不是完整上游原生多模态管线。

## 保留兼容的边界

Alembic 历史迁移及冻结的 `migration_schema_v1.py` 不改写。`LearningPath/PathItem/MasteryEvidence/TeachingActivity` 等历史模型保留，避免升级破坏已有库；现用服务仅在历史展示或版本/引用复核时读取有关记录。`legacy_rag_evidence.py` 只核验存储证据，不执行旧检索。

已删除旧生产路由和规划/活动执行服务。旧路线等 API 返回未注册的 404/405；带 `guided=true` 的聊天请求明确返回 410。旧环境变量不能重新启用这些功能。旧前端地址保留必要跳转，指向现行课程流程。

本地默认使用 SQLite。rc.6 已用独立 PostgreSQL 16 容器完成完整迁移、旧行保留及自适应/工作稿的有界双连接竞争验收；普通测试继续限制为临时 SQLite，独立入口不会放宽其连接保护。运行方式及明确未覆盖的生产压力、恢复范围见[PostgreSQL 验收](POSTGRES_ACCEPTANCE.md)。第三方依赖、部署边界及测试状态分别见 [许可证说明](THIRD_PARTY_NOTICES.md)、[使用手册](DEPLOYMENT_36.md)、[实施状态](IMPLEMENTATION_STATUS.md)。
