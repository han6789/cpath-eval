# CPathEval 3.5-C 开发前技术审计

审计日期：2026-11-02。实际分支：`feature/3.5b-workflow-acceptance`；实际 HEAD：`26b218756f324e85c2b3005d43c1ac2e33852c91`，与预期一致。

本报告依据当前代码、调用链和本轮离线测试。历史验收文档不作为功能存在的唯一依据。“已实现”表示代码链路存在，并不表示本轮已完成真实服务验收；“未实现”表示沿当前入口、服务、模型、worker 和前端调用链未找到相应实现。

## 1. 结论

当前系统能够完成**人工选择资料范围 → AI 知识及目录候选 → 教师处置 → 审核发布 → 单节正文提案 → 教师采纳编辑 → 学生阅读、问答与练习**。核心合同、引用校验、权限、版本冲突与教学记录隔离已经存在，不应重写。[C1][C2][C3][C4][T3][T4][T5][T6]

当前还不是“上传整本教材，后台自动遍历全文、合并所有批次、规划完整课程并批量生成正文”的产品。缺少的主要是**覆盖台账、跨批次累积工作区、持久化成课任务和批量正文编排**，并非仅缺前端按钮。[C1][C2][C3][C5]

RAG 是真实 Embedding 接口加 SQL JSON 向量存储、Python 暴力相似度检索。未实现 BM25、混合检索、Reranker 或模型驱动 Query 改写。[R2][R3][R4]

Neo4j 有真实驱动、同步和查询代码，Compose 也接入了初始化同步；但 SQL 才是业务权威数据源，发布不会自动同步 Neo4j。当前本机有效配置为 `graph_backend=sql`，本轮没有连接 Neo4j 检查服务状态。[G1][G2][G3][G4][G5]

因此，前次“小范围抽取、只留一节并生成一节”既包含人工验收范围选择，也暴露了真实产品边界。项目并非硬性只能保存一章或一节，但目前不能把扩大验收范围等同于已经具备整本教材自动成课能力。代码允许课程最多 1000 个节点、3000 条关系和 1000 个正文小节；这些 schema 数量上限不代表能够实际自动生成到该规模，正文还有整份 payload 的 1 MiB 限制。[C5][C6]

## 2. 当前技术架构

```mermaid
flowchart TD
    U[教师上传文件] --> P[同步解析 / 按页或段分块]
    P --> D[(SQL: CourseDocument / DocumentChunk)]
    D --> I[教师触发索引 / 每批16块]
    I --> E[真实 Embedding 接口]
    E --> V[(SQL: DocumentChunk.vector JSON)]

    D --> X[教师选1至8块 / AI抽取]
    X --> L[真实 LLM 接口]
    L --> CE[(SQL: CourseEdition.payload 候选)]
    CE --> A[教师保留 / 合并 / 删除 / 编排]
    A --> PUB[送审 / 审核 / 显式发布]
    PUB --> CP[(SQL: 发布快照 / 当前发布指针)]
    PUB --> SG[(SQL: GraphNode / GraphEdge 投影)]
    SG -. 启动初始化或人工全量同步 .-> N[(Neo4j 可选投影)]
    N -. 配置neo4j时读取 .-> GV[通用图谱API]
    SG --> GV
    CP --> TG[教师课程图谱 / 学生课程结构与正文]

    A --> LG[单节生成: 所选原文 + 草稿知识关系 + 资源]
    D --> LG
    LG --> L
    L --> PR[单节提案校验 / 保存 / 采纳与编辑]
    PR --> CE

    Q[学生问题 / 公开任务摘要] --> RET[权限与版本过滤 / Query Embedding]
    RET --> E
    V --> SIM[Python点积排序 / 阈值 / Top5]
    RET --> SIM
    SIM --> CTX[结构化学习上下文 / RAG来源 / 历史6条]
    SG --> SQLREL[SQL先修闭包 / 学习状态 / 路径上下文]
    SQLREL --> CTX
    CP --> CTX
    CTX --> L
    L --> VAL[输出合同 / 引用原文 / 保存前重验]
    VAL --> CHAT[(SQL: ChatMessage 与 evidence)]

    SG --> PLAN[现有学习路径与准入逻辑]
    W[现有worker] --> J[Judge0评测队列]
    W --> RA[学生路线调整队列]
```

图中两类生成都直接使用教师选中的原文片段，并不先经过向量检索。AI 学伴才走 `retrieve → course_materials → LLM`。SQL 先修图会进入学伴和学生路线上下文，但没有 Neo4j 多跳召回后再检索文档的 GraphRAG 链路。[C1][C3][R5][G6][G7][G8]

## 3. RAG 功能实现矩阵

| 能力 | 状态 | 实际实现与边界 | 代码 / 测试证据 |
|---|---|---|---|
| PDF、TXT、MD、PPTX、DOCX 解析 | 已实现 | PDF 用 pypdf 提取文字和书签；PPTX 读取文本与表格；DOCX 有独立解析器。PDF 扫描页只警告需 OCR，没有 OCR 实现。旧 PPT 要求先转换 | [R1]；[T1] 的 PDF、PPTX、TXT 和异常文件测试 |
| 全文件解析、分块 | 已实现，有容量限制 | 遍历文件全部可提取内容；最大 10 MiB、PDF 300 页、最终 300 块。块最长 900 字符、步长 800，较长文本重叠 100 字符，不跨页/幻灯片；并非 token 或语义分块。超过块上限会拒绝，不是静默只保留前 300 块 | [R1]；[T1] `test_txt_real_lines_chapter_and_long_chunk_coverage` |
| 文档、原件和片段持久化 | 已实现 | SQL 保存原件、hash、页码、章节、定位、正文和 JSON 向量；同课程同 hash 去重 | [R2][R8]；[T1] `test_upload_index_publish_retrieve_persistence_and_access` |
| 真实 Embedding / 批量调用 | 已实现 | OpenAI-compatible `/embeddings`，每批 16 条，45 秒超时；校验响应索引、维数、数值并归一化，无模拟回退 | [R3]；[T1] `test_embedding_http_auth_error_and_dimension_validation` |
| 索引版本与失败保护 | 部分 | 用服务地址和模型标识 embedding space；所有批次成功后统一写入，失败不写部分向量、保留旧索引。没有每批持久化检查点，失败重试可能重复已付费批次 | [R3][R8]；[T1] `test_failed_index_persists_extraction_but_not_partial_vectors` |
| 向量检索 | 已实现，基础版 | 从当前可见且索引空间一致的文档加载全部片段，Python 对归一化向量点积排序，默认阈值 0.45、Top5；维数不符的片段跳过。没有向量数据库、ANN 索引或大规模检索分页 | [R2][R4]；[T1] 检索、不可见资料及模型切换测试 |
| BM25 / 词法全文检索 | 未实现 | RAG 没有 BM25 或全文倒排入口。其他目录 API 的 SQL `contains` 搜索不是 BM25 | [R4][R9]；当前测试无此能力的验证 |
| 混合检索 / RRF | 未实现 | 只有单路向量排序，无词法与向量融合 | [R4]；当前测试无融合排序验证 |
| Reranker / MMR / 片段去冗余 | 未实现 | Top5 直接来自相似度排序，没有二次重排、多样性约束或相邻重叠片段去重 | [R4]；当前测试无质量增益验证 |
| Query 改写 | 部分，仅确定性补充 | 问题拼接题干、知识名称、公开评测摘要；小节问答补充小节内容，代码选区和自测摘要也可补充。无基于多轮历史的独立问题改写、HyDE 或多查询扩展 | [R4][R5]；[T1][T2] |
| LLM 上下文与多轮历史 | 已实现 | system 提示与 schema、引用 ID 白名单、结构化上下文 JSON、当前问题。普通上下文取最近 6 条消息，每条截到 1500 字符；历史不是检索 Query 改写输入。多个字段各有限额，但学伴整包没有统一 token 预算器 | [R5][R6]；[T2][T7] |
| 引用和前端来源展示 | 已实现 | 来源带文档/块 ID、页码、locator、excerpt、相似度和版本；模型引用的 chunk 必须在白名单中，quote 必须是原文子串；保存前复查权限、版本和内容。前端区分“回答引用”与“检索到供核对”，可下载原件 | [R4][R5][R6][F1]；[T1] 引用造假参数测试、[T2] 来源撤回与版本测试、[F7] |
| 权限、发布范围、降级 | 已实现 | 课程成员、文档发布、课程资源绑定、索引空间共同过滤；小节学伴再交集当前版本文档范围。无匹配返回 insufficient；Embedding 不可用返回 unavailable，不伪造来源 | [R4][R5]；[T1][T2][T6] |
| 检索质量评测 | 缺少专门基准 | 已有访问控制、引用合法性、失败降级和业务状态不变测试；未找到固定标注问答集上的 Recall@K、MRR、重排增益或大资料延迟基准，不能据合同测试推断实际召回质量 | [T1][T2][T7] 的实际断言范围；[R4] |

对 `backend/app`、`backend/tests`、Python 依赖文件和 `frontend/src`、`package.json` 检索 BM25、hybrid、rerank、query_rewrite、FAISS、pgvector、Qdrant、Chroma、FTS5、tsvector 等关键字均未发现实现；上述“未实现”同时经过 `retrieve` 完整调用链核对，不只依据关键字缺失。

## 4. Neo4j / 知识图谱实现矩阵

| 能力 | 状态 | 实际实现与边界 | 代码 / 测试证据 |
|---|---|---|---|
| Neo4j 真实适配器 | 已实现；本轮真实运行 NOT_RUN | 官方驱动、参数化 Cypher、database 配置、READ 查询模式；连接失败显式报错，不静默切换 SQL | [G1]；[T8] 驱动失败测试、[T7] 自定义 database 测试，均为 test_mock |
| 部署运行入口 | 已实现，可选 | 本机配置当前为 SQL；Compose 给后端配置 Neo4j，初始化容器执行 bootstrap 后调用同步模块。不能从本机 SQL 配置推出所有部署都不用 Neo4j | [G4][G5] |
| 知识权威存储 | SQL | 草稿/审核轨迹/来源在 `CourseEdition.payload`；发布指针在 `CoursePublication`；发布后物化到 `GraphNode/GraphEdge`。Neo4j 是可重建投影，没有承载全部课程 JSON 和审核信息 | [C4][R2][G2]；[T3][T6] |
| SQL → Neo4j 同步 | 部分 | CLI、初始化和教师手动同步存在；按类型全量 MERGE 节点，删除 managed 关系后重建。课程发布及日常业务写入没有自动触发同步 | [G1][G2][G3][G4]；当前测试未覆盖真实增量同步 |
| 同步一致性 / 重试 | 不完整 | 多条自动提交语句，无整批原子切换、版本水位、outbox 或后台补偿；未删除过时节点。查询只核对节点数，不能识别“同 ID 但旧名称、旧边”。查询边也未过滤 managed 标记 | [G1]；[T8] 仅证明连接失败不回退，未证明投影一致性 |
| 图谱一至二跳展示 | 已实现，SQL 扩展 | `/graph?center=...&depth=1/2` 用 SQL 边迭代扩展，最多 60 节点；无中心最多 32。即使配置 Neo4j，也先用 SQL 算节点集合，再向 Neo4j取该集合的节点和边 | [G5]；[T9] 搜索/权限测试，专门的二跳结果断言本轮未找到 |
| Neo4j 原生多跳关系查询 | 未实现 | 没有可变长度路径、最短路径或图遍历 API；适配器只查询给定 ID 集合内的直接边 | [G1][G5] |
| SQL 多跳先修闭包 | 已实现 | 学伴、路线候选、学习路径通过 SQL 先修边递归/迭代求闭包，并校验环；不能据此说“整个项目不支持多跳” | [G6][G7][G8]；[T7][T10][T11] |
| 教师课程图谱 | 已实现，SQL 发布快照 | 读取 `/courses/{course}/structure`，显示发布知识及来源；最多 60 点，局部中心是前端一跳过滤，不走 Neo4j | [F2]；[F8] 图谱祖先来源与节编辑入口测试 |
| 图谱参与教师成课 | 部分 | 正文生成会传选中知识点和草稿中这些知识之间的关系。抽取上下文只含 intent、filename、chunks，没有先查询全图；没有基于 Neo4j 的完整教材课程规划 | [C1][C3]；[T3][T4] |
| 图谱参与 AI 学伴 | 已实现 SQL 先修上下文；无 GraphRAG | 普通任务问答会递归纳入相关先修、掌握状态、资源和路径；小节问答使用发布正文绑定上下文。RAG 文档召回仍为向量检索，不是 Neo4j 多跳召回 | [R5][R6][G6]；[T2][T7] |
| 图谱参与学习路径 | 已实现 SQL 先修约束 | 规则路径、AI 路线候选与准入检查均使用 SQL 先修闭包，未调用 Neo4j；不需要为 3.5-C 重写评分、掌握度或学习路径算法 | [G6][G7][G8]；[T6][T10][T11] |

Neo4j 的“已接入”应表述为**可选查询后端与手动/初始化投影**，不能表述为“与 SQL 实时同步并驱动全部教学业务”。健康检查输出的 `graph_backend` 也是配置值，并未探测 Neo4j 连接或投影版本。[G1][G3][G4][G9]

## 5. AI 智能成课实现矩阵

| 能力 | 状态 | 实际实现与边界 | 代码 / 测试证据 |
|---|---|---|---|
| 单批知识、章节与关系抽取 | 已实现 | 每请求 1–8 块、最多 8000 字符；最多 18 个候选节点、24 条关系；引文、名称、层级和端点校验后才保存候选 | [C1][C2]；[T3][T5] |
| 全文自动分批抽取 | 未实现 | 文件可以全量解析，但抽取只处理请求显式选择的 chunks，无遍历全文调度、覆盖率或逐批状态表 | [R1][C1][C2][C7]；[F3] 测试仅证明单批预算和请求参数 |
| 同批重放与并发收敛 | 已实现结果去重 | event_key 包含文档 hash、块集合、intent 和基线 fingerprint；已有结果可复用，最终并发收敛为同一候选。未在调用模型前持久化领取任务；并发测试明确断言模型调用两次、只保存一个草稿，因此结果去重不能保证只付费一次 | [C1]；[T5] `test_concurrent_extraction_converges_to_one_candidate` |
| 候选合并与人工审核 | 已实现，有限范围 | NFKC、大小写和空白归一化后的同类型同名匹配；教师可 keep/merge/drop，完整提交所有节点和关系决定，重映射端点并去重。无语义去重、别名聚类或自动合并 | [C1] `normalize`、匹配与 `resolve`；[T3][T5][F4] |
| 跨批次累积合并 | 部分基础，缺少流水线 | 合并对象来自基线节点；若前批已发布，后批可匹配该发布基线。多个未发布批次却各自从“当前发布版/旧目录”创建兄弟草稿，不累积到同一工作区；单份 payload 仅有一个 `extraction` trace 对象 | [C1] `base_snapshot`、`previous`、`data['extraction']`；[T5] 验证的是重复批次，不是全文多批聚合 |
| AI 课程目录 | 部分 | `intent=outline` 与知识抽取共用模型和合同，可产出 Chapter/Section/KnowledgePoint。纯章节目次没有知识点会被拒绝。无独立全书目录汇总、学时/目标约束、多批整体规划服务 | [C1][C2][C7]；[T5] `test_outline_without_knowledge_point_is_rejected_without_draft` |
| 教师编排、审核、发布、历史 | 已实现 | 版本与来源 fingerprint、草稿修订、审核和显式发布、旧记录保留；发布更新 SQL 图谱与资源映射。不是 AI 生成后自动发布 | [C4][G2]；[T6][F5] |
| 单节结构化正文生成 | 已实现 | 输入选中的 1–2 份材料，合计 ≤8 块/8000 字符、1–10 个知识点、关联资源与关系；单次输出 ≤18 块，要求目标/讲解/代码/易错/检查类型；来源、资源和推断标记受合同约束 | [C3][C6]；[T4] 生成到学生阅读及坏输出测试 |
| 正文首轮基线 | 有明确门槛 | 必须先有审核发布版，且草稿基于当前发布版；首次导入资料并不能直接跳过结构发布生成整课正文。现有前端已说明此门槛 | [C3] `_head`；[F6] |
| 批量小节正文 | 未实现 | API 一次一个 section，前端一次一个选中小节；无章节/课程批量入口、自动材料选择或进度汇总 | [C3][C8][F6]；[T4][F6] 仅覆盖单节 |
| 成功生成记录持久化 | 已实现 | 模型、prompt_version、输入材料、request_id、请求 fingerprint、候选和采纳/舍弃状态存进课程 JSON；同 request_id 成功后可回读，避免盲目重放 | [C3][C6]；[T4][F6][F9] |
| 成课任务持久化 | 未实现 | 模型成功返回且通过复核后才追加记录；没有成课 job/task 表、queued/running/failed 生命周期、worker领取或中间结果检查点。模型失败不会留下可恢复的成课任务 | [C3][C8][J1]；[T4] 失败不保存提案的测试 |
| 暂停、恢复、取消和失败重试 | 未实现任务级能力 | 浏览器 sessionStorage 保留输入；网络未知结果按 request_id 回读。它们不等于后台任务暂停恢复。服务端失败后需要人工重新发起请求，无持久化失败批次及限次重试策略 | [F3][F6][F9][C3]；[F4][F5][F9] |
| 并发正文生成 | 有冲突保护，缺少编排 | 生成前后核对整份 payload、全局 revision、发布基线和材料。不同小节同时生成也可能在首个提交后让另一请求 409；不能直接 Promise.all 批量调用并假设结果都能保存 | [C3] 616–801 行；[T4] 来源变化测试；跨小节并发成功/成本测试缺失 |
| 持久化任务的可复用基础 | 已有其他业务实现 | 学生 `RouteProposal/RouteAdjustment` 有 SQL 状态、事件去重、失败与显式重试；worker 单独处理路线调整。题目验证也有 lease 字段。它们不是已实现的教师成课队列 | [J1][J2][J3]；[T10][T11] |
| 成本与 token 账本 | 未实现 | LLM 适配器仅返回字符串，未保存 provider usage、人民币预算或逐次费用；Embedding 也仅返回向量。token 上限不能替代付费预算 | [J4][R3]；当前测试不证明费用可控 |

## 6. 已有 API、模型、服务与前端暴露

以下路径均省略 `/api/v1`，不是拟新增接口。

| 业务 | 已有 API / 模型 / 服务 | 当前前端与复用判断 |
|---|---|---|
| 资料与检索 | `POST /teacher/materials`、`POST /teacher/materials/{id}/index`、`PUT /teacher/materials/{id}`、`GET /materials/{id}/source`、`POST /teacher/courses/{course}/retrieval-preview`；CourseDocument/DocumentChunk；document_parser/materials/embedding | 上传、索引、可见性和检索试用已有 UI，`MaterialProcessing.tsx` 已调用 retrieval-preview；不要重复建设。[R1][R2][R3][R8][F10] |
| 抽取审核 | `GET /teacher/materials/{id}/curriculum-chunks`、`POST .../extract-curriculum`、`POST /teacher/course-editions/{id}/resolve-candidates`；CourseEdition.payload.extraction | CourseExtraction、CandidateReview 已覆盖单批选取与人工处置；真正缺少全文任务和聚合模型。[C1][C2][C7][F3][F4] |
| 课程版本 | `/teacher/courses/{course}/editions`、`/teacher/course-editions/{id}` 及 submit/review/publish；CourseEdition/Publication/Review | CurriculumManager 已有编排、来源、资源关联、送审发布和冲突回读。[C4][F5] |
| 正文 | `POST .../sections/{section}/generate-lesson`、`.../lesson-generations/{id}/resolve`、`PUT .../lesson`、`POST .../teacher-lesson`、`GET /courses/{course}/sections/{section}/lesson` | LessonContentEditor 已支持 AI 提案、人工创建/修改、采纳舍弃、历史和未知结果回读；缺少批量编排而非单节编辑器。[C8][F6][F9] |
| 图谱 | `/graph`、`/teacher/graph/sync`、`/courses/{course}/structure`；SQL GraphNode/Edge、Neo4jGraph | 通用学生图谱已有深度选择；教师课程图谱只展示发布快照的一跳局部视图；旧 GraphManager 已有 Neo4j 同步按钮，但不在课程主图谱内。[G1][G3][G5][F2][F11] |
| 学伴与路径 | `/chat`、`/chat/stream`，已有会话/消息、路径、学习证据与路线提案模型 | 复用已有权限、引用校验、先修闭包和学习证据边界；本轮不更改算法。[R5][R6][G6][G7][J1] |

**后端已有但当前主界面没有完整展示的能力**：`GET /teacher/curriculum/schema` 暴露 ontology、v2 正文和生成合同，但未找到前端调用；适合后续配置校验，不是一个隐藏的自动成课引擎。通用图谱 API 支持二跳，而教师课程图谱主界面只使用发布快照的一跳过滤；如确有需求，可以复用查询能力。生成记录保存 prompt_version 和输入 fingerprint 等较细追溯数据，前端主要展示模型、时间、request_id、输入块数和候选正文，并未展示全部审计字段。[C4][C6][F2][F6][F11]

**需要真正新增的能力**：全文覆盖与分批计划、批次结果累积与去重审核、基于全量结果的整体目录规划、按节材料分配、持久化成课 job/task、批量正文生成、检查点与失败恢复、费用预算；BM25/混合/Reranker/模型 Query 改写；Neo4j 自动同步及原生多跳查询。这些不能通过调整界面文案交付。[C1][C3][R4][G1][J1][J4]

## 7. 技术债与风险

这里的 P0 表示进入“整本教材自动成课”前应处理的阻断项，不表示本轮已复现线上故障。静态推断与已跑测试明确区分。

| 优先级 | 技术债 / 风险 | 代码依据与现有验证范围 | 对 3.5-C 的影响 |
|---|---|---|---|
| P0 | 抽取没有跨批次工作区 | `base_snapshot` 永远读取发布基线；每请求生成独立候选，单个 extraction trace。[C1]；[T5] 只证明同一批次去重 | 直接循环现有端点不会自动得到完整教材草稿，可能产生大量兄弟草稿；必须先设计聚合语义 |
| P0 | 成课无任务检查点及预占幂等 | 调用模型前不持久化 task claim，生成记录仅成功后写入。[C1][C3]；[T5] 并发用例实际断言两次模型调用、一个候选草稿 | 网络中断、进程退出及并发可能重复付费；不能承诺暂停恢复 |
| P0 | 课程 JSON 容量与全局写冲突 | v2 payload 1 MiB、每节最多 8 次生成、候选上限 128 KiB；整份 fingerprint/revision CAS。[C3][C5][C6] | 全书正文与历史可能先于 schema 数量上限触及容量；并行生成会冲突。最小方案先按课程串行，新增任务产物独立存储并预估大小 |
| P0 | 无费用硬预算 | LLM/Embedding 适配器丢弃 usage，缺少任务费用账本。[J4][R3] | 放开全文调用前必须先做估算、预算预留、逐次记账和停机条件；超 3 元不能仅靠人工观察 |
| P1 | 资料覆盖受硬限制 | 10 MiB、300 页、300 块；PDF 无 OCR/版面与代码结构恢复，章节主要依赖书签。[R1]；[T1] 证明文本页与扫描页警告 | 较长教材可能完全无法上传；应明确拆分策略与跨文件覆盖，不可只提高页数限制而忽略块数和成本 |
| P1 | 检索线性扫描与单路召回 | 一次加载全部可见文档向量，Python O(N×维数)；Top5 无重排/去重。[R4] | 资料增多有延迟、内存与关键词召回风险；尚无性能和质量基准，不能声称已发生具体退化 |
| P1 | 多轮检索指代与统一 token 预算缺失 | 检索 Query 不含历史改写；上下文使用字段截断和条数限制。[R4][R5][R6] | “它和上一节有什么区别”等问题可能召回不足；需标注问答集验证后决定是否引入改写 |
| P1 | Neo4j 投影可能滞后、半更新 | 发布只更新 SQL；同步全量分语句执行，先删 managed 关系；仅按节点数检查一致性。[G1][G2] | Neo4j 模式下可能看到旧属性/关系或阶段性缺边。当前 SQL 模式不受该投影影响，但不能以此宣称双库一致 |
| P1 | 同步权限和范围仍带旧课程假设 | 同步入口检查固定 `course-c` 权限，实际同步全库图谱。[G3][G1] | 扩展多课程/多教师前应定义管理权限和投影作用域；这是静态范围不匹配，未执行越权实验 |
| P1 | 去重与全局课程质量验证不足 | 仅同类型归一化同名匹配，名称必须能对应原文；没有跨批次语义合并或整体目标覆盖测试。[C1][T3][T5] | 可能同义重复、跨章重复或遗漏，需要可审阅的别名/冲突候选和章节覆盖指标 |
| P2 | 测试偏重合同正确性 | 已有大量隔离集成测试，但真实模型语义质量、真实 Neo4j 一致性、全文中断恢复、RAG 指标未被这些用例验证 | 不可将本轮离线全绿当作真实整本教材效果验收 |

保留现有安全边界：草稿和 AI 候选不直接进入学生课程；阅读与聊天不冒充正式掌握证据；隐藏测试不进入上下文；发布及来源撤回复查不能为了批处理而删除。[T1][T2][T3][T6][T7][T10][T11]

## 8. 3.5-C 最小改造方案与实施顺序

建议把首个目标限定为：**在现有限额内，覆盖选定教材全部可提取片段，汇总到一个可审核的课程工作区，按已审核小节批量生成可追溯正文，并能在中断后继续**。整书遍历不等于单次把整书塞进 LLM；先复用现有解析、合同、审核和单节生成能力。

### 8.1 实施顺序

| 顺序 | 最小改造 | 复用点 / 必须新增的内容 | 完成判据 |
|---|---|---|---|
| 1 | 固定覆盖与预算合同 | 复用 DocumentChunk.position、hash 和 locator；新增教材文件集合、总页/总块/空白页/已覆盖块清单、分批计划、token/费用估算与预算预留。任务分批满足现有 8 块/8000 字符限制；支持按章节拆分多文件 | 计划中每块恰好归属明确批次或有排除理由；预估超过 3 元先停止等待授权，预算不足不发下一次请求 |
| 2 | 新建成课 job/task 持久化层 | 借鉴 RouteAdjustment 的 SQL 去重、状态 CAS、worker、失败历史；新增教师任务及子任务表/结果存储，固定文档/发布基线/模型/prompt/输入 fingerprint。queued、running、succeeded、failed、paused 等状态，lease 和检查点；先支持课程内单写入者 | 请求前先持久化领取；进程退出后能识别未完成项；已成功任务不重新调用。超时无法确认 provider 是否完成时保留 uncertain，不声称远端恰好执行一次 |
| 3 | 全文抽取与一个累积工作区 | 将现有抽取的“请求模型、验证候选”与“从发布版创建草稿”作小范围拆分；每批结果独立保存，聚合写入同一工作区并保留每批来源。复用 keep/merge/drop 与严格引文校验，扩展为全批次来源与别名/冲突列表 | 不再通过发布每批来累积；N 个批次结果均可追溯，失败批次可单独重试，教师可审核跨批重复项 |
| 4 | 整体目录规划与结构确认 | 输入压缩的全批候选摘要、章节覆盖和教师教学目标，复用现有节点/关系 schema 与编排器；显式输出遗漏、重复和分节依据。保留教师调整与现有结构审核发布门槛 | 全文候选都有课程归属或排除理由；先形成结构发布基线，再创建正文草稿，复用当前 `_head` 合同，避免大范围修改首轮流程 |
| 5 | 按节分配来源并批量生成正文 | 新增批量编排器和按节材料选择计划，复用 `_context`、输出映射、来源复核、提案/采纳流程；同课程默认串行。任务输出与过程记录独立存储，先计算现有 1 MiB 发布 payload 容量；若目标教材超限，再作受控的正文存储扩展，不盲目放宽上限 | 一节失败不丢其他成功结果；每节显示状态/材料覆盖/引用/费用；暂停后不领取新任务，当前外部请求完成后保存；恢复从未完成节继续 |
| 6 | 在已有教师工作台加任务面板 | 复用资料、候选审核、课程编排和正文编辑界面；新增阶段进度、覆盖台账、失败原因、暂停/恢复/明确重试与预算展示；保留显式审核发布 | 刷新或换浏览器后从服务器恢复真实任务；浏览器本地输入恢复与后台任务状态分别说明 |
| 7 | 整本资料验收与回归 | 新增覆盖、跨批合并、断电/超时、重试去重、预算停止、并发修订、部分成功、资料撤回测试；复用现有学生阅读/RAG/评测/路径回归 | 离线全流程通过后，另行按预算真实验收；分别记录 Mock 与真实 AI/Embedding/Judge0/Neo4j 结果，报告全书总页数、覆盖页/块数、规划小节数、成功正文数和引用数 |

以上为后续开发设计，本轮**未创建任务表、未迁移数据库、未实现新 API**。新增表未来应走独立 Alembic 迁移并先在隔离库验证，冻结初始迁移快照不动。

### 8.2 RAG 与 Neo4j 的后续优先级

1. 先建立含 C 语言符号、代码、概念和多轮指代的固定检索评测集，测当前向量检索的 Recall@5、引用正确率、延迟与失败率；这是判断下一步改造价值的依据。[R4][T1]
2. 如词法召回存在缺口，新增本地 BM25 与向量候选融合，统一沿用当前权限、发布版本和引用校验；再评估 Reranker。Query 改写只对确有指代问题的会话启用，并纳入预算。不必为首轮批量成课同时替换向量存储、引入多个付费模型。
3. 如果 3.5-C 确实要求 Neo4j 模式生产可用，先增加 SQL 发布事务内的同步事件、后台重试、投影版本水位及健康状态；处理同步权限、作用域和过时节点，再增加有业务需求的原生多跳查询。不要让未同步的 Neo4j 投影成为当前 SQL 教学闭环的强制依赖。[G1][G2][G3]
4. 只有评测证明有收益后，再实施“图多跳候选 → 文档检索 → 重排 → LLM”的 GraphRAG；继续保留来源和课程权限边界。现有 SQL 先修闭包与学习路径算法无需重写。[G6][G7][G8]

## 9. 本轮验证、保护与未运行事项

| 项目 | 结果 | 证据与说明 |
|---|---|---|
| Git 基线、状态、远程、worktree | PASS | HEAD/分支符合预期；origin 为 `git@gitee.com:wushuanghan/cpath-eval.git`；7 个既有 worktree 保留。开始时仅有未跟踪 `output/`，未读取其业务数据、未修改或删除 |
| 后端选定离线测试 | PASS | 15 个测试文件，199 项通过，退出码 0；明确排除 3 个 Alembic 迁移测试。不是本轮全量 Pytest 结果 |
| 前端选定 Vitest | PASS | 8 个测试文件、54 项通过，退出码 0；使用前端请求 mock。不是桌面浏览器或真实 API 验收 |
| 测试隔离 | PASS | `tests/conftest.py` 在导入应用前禁用 .env 配置，将全局数据库设为临时 SQLite；连接守卫禁止开发库；普通测试禁止真实 HTTP 和 socket 连接。只通过 metadata 在临时库建表，未运行 Alembic upgrade/downgrade。[T0] |
| Ruff / TypeScript / 生产构建 / 全量测试 | NOT_RUN | 本轮仅审计并新增报告，未改业务代码；未把上轮结果冒充本轮执行 |
| 真实 LLM / Embedding / Judge0 / Neo4j 调用 | NOT_RUN | 本轮外部服务调用为 0，无付费调用；没有运行应用 worker、索引端点或容器初始化 |
| 桌面浏览器、截图与生成效果复测 | NOT_RUN | 本轮代码审计未操作浏览器，未上传新教材，未生成新小节；不据离线测试断言真实模型输出质量 |
| 数据库 / .env / Git 写操作 | PASS | 未迁移或连接原开发库，未修改 .env、分支、remote、worktree、已有修改；未提交、未推送。仅新增本报告 |

后端有一条 Starlette TestClient 对 httpx 的弃用警告，未引起测试失败；它不构成 RAG 或成课逻辑通过/失败的证据。

实际命令（在 `backend/`，Miniconda `cpatheval` Python）：

```powershell
python -m pytest -q tests/test_course_rag.py tests/test_i2_rag_fallback.py tests/test_lesson_tutor.py tests/test_tutor_contract.py tests/test_course_extraction.py tests/test_extraction_with_lessons.py tests/test_i2_contract_decisions.py tests/test_lesson_content.py tests/test_lesson_publication.py tests/test_curriculum.py tests/test_goal_routes.py tests/test_route_adjustments.py tests/test_api.py tests/test_catalog_search.py tests/test_adapters_and_transactions.py --deselect=tests/test_adapters_and_transactions.py::test_migrations_upgrade_downgrade_and_metadata --deselect=tests/test_curriculum.py::test_schema_0006_0007_head_preserves_rows_and_readiness --deselect=tests/test_goal_routes.py::test_upgrade_preserves_completed_legacy_path --basetemp="$env:TEMP\cpatheval-stage35c-audit-20261102"
```

实际命令（在 `frontend/`）：

```powershell
npm test -- src/test/course-rag.test.tsx src/test/course-extraction.test.tsx src/test/candidate-review.test.tsx src/test/curriculum.test.tsx src/test/lesson-content.test.tsx src/test/lesson-content-recovery.test.tsx src/test/authoring-workspace.test.tsx src/test/materials-workspace.test.tsx
```

原始输出保留于本机 `%TEMP%\cpatheval-stage35c-audit-pytest-20261102.log` 和 `%TEMP%\cpatheval-stage35c-audit-vitest-20261102.log`。Pytest 配置已有 `addopts=-q`，与命令 `-q` 叠加后尾部无统计行；三行进度分别为 72、72、55 个通过标记，合计 199，进程退出码为 0。

测试证据中的真实文件解析、SQL 临时数据库和合同逻辑可直接验证；模型、向量服务和 Neo4j 驱动均使用注入 fake/MockTransport。不能将 test_mock 结果记作真实服务成功。

## 10. 代码与测试证据索引

以下链接指向本轮审计基线代码。行号是定位入口；矩阵中命名的测试函数可在对应文件内继续查找。

[R1]: ../backend/app/services/document_parser.py#L16
[R2]: ../backend/app/models.py#L58
[R3]: ../backend/app/adapters/embedding.py#L13
[R4]: ../backend/app/services/materials.py#L74
[R5]: ../backend/app/services/chat.py#L101
[R6]: ../backend/app/services/tutor_contract.py#L360
[R8]: ../backend/app/api/materials.py#L81
[R9]: ../backend/app/services/catalog_search.py
[G1]: ../backend/app/adapters/graph.py#L11
[G2]: ../backend/app/services/curriculum.py#L433
[G3]: ../backend/app/api/teacher.py#L584
[G4]: ../compose.yaml#L16
[G5]: ../backend/app/api/routes.py#L343
[G6]: ../backend/app/services/course_scope.py#L134
[G7]: ../backend/app/services/route_catalog.py#L142
[G8]: ../backend/app/algorithms/planner.py#L27
[G9]: ../backend/app/main.py#L142
[C1]: ../backend/app/services/course_extraction.py#L46
[C2]: ../backend/app/extraction_contract.py#L8
[C3]: ../backend/app/services/lesson_content.py#L616
[C4]: ../backend/app/api/curriculum.py#L25
[C5]: ../backend/app/course_contract.py#L112
[C6]: ../backend/app/lesson_contract.py#L247
[C7]: ../backend/app/api/course_extraction.py#L14
[C8]: ../backend/app/api/lesson_content.py#L14
[J1]: ../backend/app/worker.py#L11
[J2]: ../backend/app/models.py#L399
[J3]: ../backend/app/services/route_adjustments.py#L374
[J4]: ../backend/app/adapters/llm.py#L11
[F1]: ../frontend/src/CourseSources.tsx#L16
[F2]: ../frontend/src/pages/teacher/CourseKnowledgeGraph.tsx#L25
[F3]: ../frontend/src/test/course-extraction.test.tsx#L73
[F4]: ../frontend/src/test/candidate-review.test.tsx#L81
[F5]: ../frontend/src/test/curriculum.test.tsx#L159
[F6]: ../frontend/src/pages/teacher/LessonContentEditor.tsx#L379
[F7]: ../frontend/src/test/course-rag.test.tsx#L120
[F8]: ../frontend/src/test/materials-workspace.test.tsx#L383
[F9]: ../frontend/src/test/lesson-content-recovery.test.tsx#L265
[F10]: ../frontend/src/pages/teacher/MaterialProcessing.tsx#L33
[F11]: ../frontend/src/pages/Graph.tsx#L49
[T0]: ../backend/tests/conftest.py#L9
[T1]: ../backend/tests/test_course_rag.py#L97
[T2]: ../backend/tests/test_lesson_tutor.py#L380
[T3]: ../backend/tests/test_course_extraction.py#L152
[T4]: ../backend/tests/test_lesson_content.py#L329
[T5]: ../backend/tests/test_i2_contract_decisions.py#L356
[T6]: ../backend/tests/test_curriculum.py#L78
[T7]: ../backend/tests/test_tutor_contract.py#L138
[T8]: ../backend/tests/test_adapters_and_transactions.py#L35
[T9]: ../backend/tests/test_api.py#L180
[T10]: ../backend/tests/test_goal_routes.py#L269
[T11]: ../backend/tests/test_route_adjustments.py#L71

审计完成后停止；后续开发、迁移、付费验证、提交或推送均未执行。
