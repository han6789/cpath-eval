# 3.5-C1-A 全文分析与课程知识工作区验收

日期：2026-11-02。基线：`feature/3.5b-workflow-acceptance` / `26b218756f324e85c2b3005d43c1ac2e33852c91`。交付分支：`feature/3.5c1a-fullbook-workspace`。

**PASS：本阶段功能与验收通过。** 已实现全文自动拆批、持久化后台任务、带来源的知识汇总、教师审核和课程规划输入导出。真实模型曾多次产生不合格结果，均保留失败记录并重试；本次不是9次请求一次成功。知识质量仍依赖教师审核，不声称已生成完整课程或全部小节正文。

## 1. DeepTutor参考及架构

**PASS**：先阅读实际源码并形成 [对照设计](STAGE35C1A_DESIGN.md)，再实现。DeepTutor固定提交为 `f7aed0744c36c5afef16a4261c31ebee1208cac2`。主要依据：[BookEngine](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/engine.py)、[Storage](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/storage.py)、[SourceExplorer](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/agents/source_explorer.py)、[SpineSynthesizer](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/agents/spine_synthesizer.py)、[结构模型](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/models.py)。

借鉴“确认提案→来源探索→审核大纲→按章节后台生成”的分阶段门槛、任务持久化和完成项复用。本阶段对应到“资料→全文分析→知识审核→规划准备”。没有移植其多Agent体系、文件存储或正文引擎。其来源探索最多截取96块，不代表全文遍历；本实现另建全部分块清单，不能把检索召回冒充全文分析。

```mermaid
flowchart TD
  UI[教师资料工作台] --> DOC[既有PDF解析与DocumentChunk]
  DOC --> CREATE[创建全文任务及全部资料快照]
  CREATE --> SQL[(SQL: Analysis / Batch / Node / Relation / Call)]
  WORKER[既有worker新增独立成课线程] --> CLAIM[事务领取一批及费用预留]
  SQL --> CLAIM
  CLAIM --> AI[现有LLM适配器: 真实模型]
  AI --> RECEIPT[Token回执与响应检查点]
  RECEIPT --> VALIDATE[结构/覆盖/逐字来源校验]
  VALIDATE --> MERGE[跨批归并及候选关系]
  MERGE --> SQL
  SQL --> REVIEW[教师编辑/合并/舍弃/审核]
  REVIEW --> EXPORT[reviewed规划输入JSON]
  DOC -.保留原链路.-> RAG[既有Embedding/向量检索]
  EXPORT -.后续阶段.-> FORMAL[正式课程规划及SQL/Neo4j审核发布体系]
```

候选知识以SQL行保存，不塞入既有有1MiB限制的课程版本payload。Embedding不充当图谱；本阶段不把未发布候选写入正式SQL图谱或Neo4j。正式规划与全部正文生成没有提前实现。

## 2. 实现与验收矩阵

| 状态 | 能力 | 实际实现与证据 |
|---|---|---|
| PASS | 全文自动分析 | `book_analysis.create/build_input` 遍历所选资料全部块，按8块/8000字符拆批；一任务自动汇总，无须逐批创建。真实68块→9批 |
| PASS | 覆盖及失败透明 | 每块必须有extracted或no_knowledge及原因；缺失覆盖、引文不符、非法层级等整批拒绝，不部分写入。真实失败18次全部入账 |
| PASS | 来源追溯 | 文档hash、chunk ID、页码、定位、连续引文与范围；真实193条来源记录逐条核对，见机器证据 |
| PASS | 跨批知识整合 | 同类型归一化同名自动归并、已知节点复用；章节归属和全部证据保留。语义别名教师显式合并，保护目标教师文本 |
| PASS | 持久化后台任务 | 五张SQL表、事务领取、claim/lease、独立worker线程，无Redis/Celery；完成批次不会再次调用模型 |
| PASS | 暂停、继续、重启 | 暂停停止领取新批，正在调用可安全落盘；真实32/68处暂停、重启API与worker后继续，已成功批次未重跑 |
| PASS | 失败恢复与重试 | 单批入口；固定提示词，显式升级；有界契约修复及不可变节点检查点关系修复；真实多批重试最终9/9成功 |
| PASS | 调用检查点与未知结果 | 响应先保存再聚合；结果未知保留预留、显式确认才重试。进程中断检查点及未知调用路径为test_mock测试，不冒充真实故障注入 |
| PASS | 用量及预算 | 每调用前预留、回执Token与估算分开；未知用量仍计入保守预留。真实总估算含未知预留1.193850元，未超过3元 |
| PASS | 教师审核与门槛 | 节点编辑、合并、关系处置、来源预览、修订冲突保护、先修DAG校验；reviewed后冻结，未审核不能导出规划输入 |
| PASS | 工作台 | LearnHouse风格原工作台新增全文分析；资料/块/批次/节点/关系/失败/来源/合并/费用可见；分页查询，失败重试、暂停、继续均接真实API |
| PASS | 权限及原成果保护 | 真实学生403、旧修订409且输入保留、审核后写入409；未改正式课程、评分、掌握度、学习路径或原题库 |
| NOT_RUN | 正式课程规划及小节正文 | 本阶段只输出审核知识工作区与版本化JSON。32章主题/9节主题不等同于最终课程目录 |
| NOT_RUN | Neo4j新增候选同步 | 有意保留现有正式图谱发布边界，不把候选写入投影；本轮无Neo4j外部新写入验收 |

每个工作区节点与关系独立存储，单次请求18节点/24关系不会成为整门课程总量上限。原资料导入仍有单文件10MiB、300页、300块限制，超限明确报错；多文档任务可汇总。旧块若单块超过8000字符也明确阻止而不静默跳过。对扫描PDF的OCR不在本阶段新增。

## 3. 真实教材与实际结果

**PASS**：使用[Stanford Nick Parlante《Essential C》](https://cs.stanford.edu/people/nick/compdocs/Essential_C.pdf)，1996年版本。29页、58,507字节，SHA256为 `38cef678043eea0be8dd86eb7bb3222b68694b4c4c321d9e913d466980a4eda8`。通过真实桌面浏览器导入解析，未为本阶段新增Embedding请求。

| 指标 | 实际结果 | 状态/解释 |
|---|---|---|
| 资料 | 1份、29页，解析警告0 | PASS |
| 分块 | 68块、50,812字符（含重叠） | PASS，以解析结果为准 |
| 自动拆批 | 9批，前8批各8块、最后4块 | PASS |
| 已处理/待处理 | 68 / 0 | PASS，处理覆盖率100% |
| 成功批次 | 9/9 | PASS，包含开发期间失败修复及显式重试 |
| 实际引文覆盖 | 60/68块，88.235% | PASS，另8块逐项保存无独立候选原因；不称语义完整率100% |
| 原始候选 | 32章主题、9节主题、105知识点、43关系 | PASS，146节点；都是候选而非直接发布 |
| 自动同名归并 | 0次 | PASS，如实记录；模拟夹具另验证34次归并 |
| 跨批已知节点复用 | 1次 | PASS |
| 教师跨批语义合并 | 4组 | PASS：数组边界、值传递、解引用、取地址；保留全部来源及教师文本 |
| 教师舍弃 | 9个知识候选、25条关系 | PASS，归档保留 |
| 最终保留 | 32章主题、9节主题、92知识点，共133节点；18关系 | PASS：17条相关、1条明确先修 |
| 最终审核 | reviewed，revision=130 | PASS，明确审核后冻结 |
| 来源完整性 | 193条含归档/合并来源均匹配原文范围与页码 | PASS；精确块回定位2处、空白回定位3处，原始模型值保留 |
| 规划输入 | course-knowledge-workspace.v1，133节点/18关系 | PASS，浏览器下载与真实API响应一致 |

课程ID为 `stage35c1a-essential-c`，任务ID为 `52313b25c63a4341ba9331c9e855240c`。隔离演示库为 `backend/outputs/stage35c1a-20261102/acceptance.db`，只在本机保留，不提交数据库、原件、登录凭据或原始模型响应。公开脱敏统计见 [evidence.json](stage35c1a/evidence.json)。

### 知识质量判断

**PASS（经教师处置）**：全量资料能形成同一可审查知识工作区，消除了过去手动挑5块造成的范围瓶颈。模型输出仍不能直接当教学定稿。教师修订了类型尺寸、auto/extern、sizeof、continue、realloc等说明，舍弃了“无Boolean类型”等过时或不适当概括、把数组等同const指针等错误简化，以及缺少必要依赖依据的关系。多数先修候选把操作或阅读顺序误当依赖，最后仅保留1条明确先修。

**NOT_RUN**：知识点召回率没有专家金标准；8块无独立引用说明包含代码续段、邻块已有内容等模型判断，全部可以追溯，但不能据此证明没有遗漏概念。Chapter表示抽取的顶层主题，32个主题粒度偏碎；语义名称统一和课程章数仍应在后续规划阶段由教师确认。本轮只保证资料不被静默跳过、结果可追溯和审核门槛有效。

## 4. 真实API调用与Mock区分

**PASS**：27次真实HTTP模型请求，任务显式选择 `deepseek-flash`，未修改 `.env`。26次有Token回执，1次HTTP400无usage；输入110,130、输出63,241、合计173,371 Token。失败请求也计入费用，不只计算最终9批成功请求。

| 项目 | 数值 | 状态/依据 |
|---|---|---|
| 创建时初始估算 | ¥0.780687 | PASS，非最后费用 |
| 有回执Token估算 | ¥1.089282 | PASS，输入¥3/百万、输出¥12/百万 |
| 无usage保守预留 | ¥0.104568 | PASS，不假定HTTP400免费 |
| 合计估算及预留 | **¥1.193850** | PASS，低于¥3，无须追加费用授权 |
| 提供商实际账单 | 未核验 | NOT_RUN，不将估算称为实际扣费 |
| Embedding / Judge0新调用 | 0 / 0 | NOT_RUN，本阶段无新服务调用需求 |

预算费率是高于[DeepSeek公开价格](https://api-docs.deepseek.com/quick_start/pricing/)的保守人民币预算参数，美元价按10:1系数留余量，不是外汇报价或提供商人民币结算费率。模型可用性另参考[官方更新](https://api-docs.deepseek.com/updates/)。

**FAIL（历史调用，已恢复）**：18次失败调用：`name_without_quote` 6、`invalid_parent` 1、`invalid_relation_endpoint` 3、`provider_http_400` 1、`invalid_source_quote` 6、`coverage_evidence_mismatch` 1。最初5批校验失败；修正英文名称/层级约束、关系修复JSON提示、精确引用回定位与覆盖反馈后，通过显式单批重试最终完成。任务保留提示词历史和各批attempts，失败未伪装为成功。最终9次调用完成各批聚合，合计27次。自动修复有界，耗尽后仍需教师重试，避免无限花费。

**PASS（test_mock，非真实模型表现）**：后端新测试用`test_mock`适配器与临时SQL库，验证17块3批归并成3节点、34次同名合并、全覆盖、并发领取、预算、暂停/重启/检查点、未知调用确认、失败不部分落库、教师合并保护、引用精确恢复、循环拒绝及迁移。前端测试模拟HTTP确认UI行为。没有Mock冒充上述27次真实调用。

## 5. 代码、数据与API清单

| 文件 | 修改内容 |
|---|---|
| [backend/app/models.py](../backend/app/models.py) | 五张任务/候选/调用表，独立于正式课程及学习证据 |
| [backend/alembic/versions/0012_book_analysis.py](../backend/alembic/versions/0012_book_analysis.py) | 0011→0012显式建表，downgrade按依赖顺序撤销新表 |
| [backend/app/book_contract.py](../backend/app/book_contract.py) | 批次输出、覆盖、关系修复、编辑/审核/重试契约 |
| [backend/app/services/book_analysis.py](../backend/app/services/book_analysis.py) | 任务快照、拆批、SQL领取、调用账本、响应恢复、来源验证、聚合、审核与规划输入 |
| [backend/app/api/book_analysis.py](../backend/app/api/book_analysis.py) | 教师任务及分页、控制、重试、修改、合并、审核、原文预览API |
| [backend/app/adapters/llm.py](../backend/app/adapters/llm.py) | 兼容既有调用的usage回执与拒绝输出前响应捕获，保留流式行为 |
| [backend/app/worker.py](../backend/app/worker.py)、[main.py](../backend/app/main.py) | 独立全文分析线程及路由挂载 |
| [backend/tests/test_book_analysis.py](../backend/tests/test_book_analysis.py) | 24项新隔离测试（含参数化） |
| [frontend/src/pages/teacher/BookAnalysisWorkspace.tsx](../frontend/src/pages/teacher/BookAnalysisWorkspace.tsx) | 全文工作区、真实进度、审核、来源、账本及恢复交互 |
| [bookAnalysisTypes.ts](../frontend/src/pages/teacher/bookAnalysisTypes.ts)、[bookAnalysis.css](../frontend/src/pages/teacher/bookAnalysis.css) | 类型、中文状态及工作台样式 |
| [MaterialsWorkspace.tsx](../frontend/src/pages/teacher/MaterialsWorkspace.tsx)、[materialWorkbench.ts](../frontend/src/pages/teacher/materialWorkbench.ts) | 既有资料工作台的全文分析入口及URL状态 |
| [frontend/src/test/book-analysis.test.tsx](../frontend/src/test/book-analysis.test.tsx) | 7项前端行为测试 |
| [backend/scripts_verify_judge0.py](../backend/scripts_verify_judge0.py) | 仅拆分已有逗号import以通过全库Ruff；没有OJ业务行为修改 |
| 本报告、设计、[实施状态](IMPLEMENTATION_STATUS.md)、[证据与6张截图](stage35c1a/) | 文档与验收记录 |

新增API位于 `/api/v1/teacher`：课程下 `book-analyses` 创建/列表；任务详情、`items/{nodes|relations|batches|calls}`分页、pause/resume、`batches/{id}/retry`、节点编辑/合并、关系编辑、review、planning-input、`chunks/{id}`原文预览。具体路径与权限以API源码为准，全部复用现有教师课程访问控制。

## 6. 自动化与桌面验收

| 状态 | 检查 | 实际结果 |
|---|---|---|
| PASS | Miniconda cpatheval，backend：`python -m pytest -o addopts='' -q` | 491 passed，371.90秒；原467+新24，外部服务被测试夹具禁止 |
| PASS | backend：`python -m ruff check .` | 全库通过；仅修正既有Judge0探针import样式 |
| PASS | frontend：`npm test -- --maxWorkers=2` | 40文件、280 passed，49.01秒；原273+新7 |
| PASS | frontend：`npx tsc -b --pretty false` | TypeScript通过 |
| PASS | frontend：`npm run build` | 生产构建通过，13.81秒 |
| PASS | 临时库迁移0011→0012→0011 | 原表行保留，新表与模型一致；未迁移原开发库 |
| PASS | 桌面真实Chrome、1440×1000 | 上传、任务建立、进度/暂停/恢复、失败重试、来源、编辑/合并、关系审核、冲突及导出 |
| PASS | 保护检查 | `.env`及原开发库前后SHA256一致；正式seed图565节点/1102边所有业务字段匹配 |
| NOT_RUN | 390px窄屏、生产服务器部署、PostgreSQL实库及Neo4j外部新写入 | 本轮不要求；浏览器运行Vite开发服务器，生产构建独立检查 |
| NOT_RUN | 真实付费调用中途kill故障注入 | 未为制造未知账单故意中断；对应恢复路径由test_mock覆盖 |

首次并行高负载前端全量有1个既有lesson-content用例触发5000ms超时（279通过）；单文件6/6通过，再以2个worker重跑全量280通过，未修改断言或超时。保留Starlette/httpx弃用和既有前端大chunk构建提示。受控重启API时Vite记录ECONNREFUSED/500，随后稳定请求200；真实旧修订操作409属预期，输入保留；没有未处理业务JavaScript异常。不能把历史重启错误说成从未出现。

### 桌面截图

| 截图 | 内容 |
|---|---|
| [01 上传解析](stage35c1a/stage35c1a-01-upload.png) | 29页资料、68块，无本轮Embedding索引调用 |
| [02 暂停现场](stage35c1a/stage35c1a-02-paused.png) | 32/68、已处理批次与真实账本，重启后继续 |
| [03 跨批合并](stage35c1a/stage35c1a-03-cross-batch-merge.png) | 第2/26页数组边界来源，教师文本保留 |
| [04 审核通过](stage35c1a/stage35c1a-04-reviewed.png) | 92知识点、18关系、冻结状态 |
| [05 关系证据](stage35c1a/stage35c1a-05-reviewed-relation.png) | 保留的先修及原文 |
| [06 最终工作区](stage35c1a/stage35c1a-06-final-workspace.png) | 刷新后恢复持久化审核结果 |

## 7. 保护、遗留与交付边界

**PASS**：仅新建并迁移隔离演示库。`.env` SHA256仍为 `01a0663a53d0c0d31ce4f4cc7aa060e0a1ba6b4ae97719015b2f17434e9617b7`；`backend/cpatheval.db`仍为 `711eeb56222361ae3412c56caca3fe629c9126151db99ed0cc97a72e8d799607`。冻结迁移快照不变，原分支及7个worktree保留。原有未跟踪技术审计文档与output目录不纳入本次提交。

**PASS**：隔离库没有新增CourseEdition、CoursePublication、MasteryEvidence、KnowledgeState、Submission或ObjectiveAttempt记录；正式seed图全字段比对一致。不预置假学生成绩，不执行宿主机C代码。所有批次及调用结束后，已停止本轮成课worker，保留隔离库和浏览器现场供回看。

**NOT_RUN/后续边界**：正式课程规划接入、目录质量优化、整本正文生成、正式图谱发布/Neo4j投影、专家知识召回评估、扫描OCR、大规模多文档性能以及真实外部故障演练。已实现的工作区不依赖新增Redis/Celery或RAG框架，尚未做上述负载与生产部署证明。没有本阶段阻断问题；本阶段完成后停止，等待下一步指令。

Git交付：仅提交并推送当前开发分支，不合并master，不强推。具体提交号及远程推送结果以最终交付消息和Git记录为准。
