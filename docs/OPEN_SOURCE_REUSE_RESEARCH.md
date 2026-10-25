# CPathEval 开源技术复用调研与选型依据

日期：2026-10-24。对应 [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md)；本文提出选型建议，不修改路线图、不表示已经集成。

2026-10-25 接入边界补记：原调研、版本/许可快照和 NOT RUN 原型结果按原日期保留，本轮不重新检索、安装或选型。开发库已到 0008，I0/I1 已实现，I2 有已提交部分；下文旧基线不代表当前部署状态，以主路线图第 1 节为准。因产品改为小节学习中心、双轨独立状态并后置完整 Excel 导入，调整的是集成阶段与业务边界，见第 7 节补记；候选库结论不变。

## 1. 结论和证据边界

优先复用**内容解析、来源定位、表格导入、复习算法、图布局**这些边界清晰的能力。保留本项目的正式评测、证据去重、权限、教学输出合同和路线执行器。当前不值得用完整 GraphRAG、记忆平台或 LMS 替换已经贯通的业务系统。

本轮阅读 `master/f1eaeac` 加现有未提交源码：Python 3.11.17 / FastAPI / SQLAlchemy 2 / Pydantic 2，React 19 / Vite 6 / Cytoscape 3.33，Node 22.23.2。检查 Git 状态、迁移、模型、服务和相关前端；SQLite 仅 `mode=ro`、`query_only` 查询课程资源聚合。没有安装候选项目、执行其代码、下载模型权重、迁移数据库或调用 Judge0/DeepSeek/Embedding。公开源码片段及包元数据缓存放在系统临时目录，不进入仓库。

GitHub API 限流后使用公开 Git 源引用、固定提交源码、发布页、官方文档和 PyPI/npm 元数据交叉核对。第 8 节列出源码快照；“兼容”仅指声明和代码层面，所有接入原型及性能/教学收益均**未运行验证**。发布版本与主分支分别记录，不将源码声明版本当成已发布版本；不按 Star 数排序。

### CPathEval 实际接入边界

| 模块/迭代 | 当前真实实现和限制 | 可复用位置 |
|---|---|---|
| I0 可用基线 | 当前库为 0006，代码有 0007；引导式活动表未部署。`main.health` 的 SELECT 1 不能检查版本兼容 | 现有 Alembic / SQLAlchemy 足够，不需要部署框架 |
| 文档、I1/I2 | `document_parser.parse_document`：pypdf 文字 PDF、python-pptx、TXT/MD；900 字左右分块，真实页/幻灯片/行；10MB/300 块上限。无 OCR、复杂阅读顺序和 XLSX 导入 | 保留轻量解析入口，增加可选解析适配器，输出仍回到 CourseDocument/DocumentChunk |
| 图谱、I1/I2/G1 | GraphNode/GraphEdge＋资源映射；无候选抽取/审核发布版本。`Neo4jGraph.sync` 重建受管关系，教学和路线仍直接读 SQL | 抽取只产候选；SQL 仍权威；图投影同步不交给抽取框架 |
| RAG 已有 | `materials.retrieve` 在课程/发布/embedding_space 过滤后，对 SQL JSON 向量全量点积，门槛后取前 5；`sources_current` 校验版本和原文。无混合召回、rerank、专门查询改写 | 替换召回/排序局部实现，保留 Retrieval/Source 和权限、引用校验 |
| 教学已实现 | `chat._chat` → `tutor_contract.build_context/validate_output` → `guided`；代码版本、公开评测、理解检查、提示和迁移登记已关联；教学对话不写正式掌握证据 | 借鉴策略和离线评估，不另建聊天系统 |
| 学习状态/I5 | `learning.apply_evidence` 去重；`assessment.update_mastery` 以题目通过率更新 Beta，同题最多 5 份证据；`guided.observe_assessment` 单独记录辅助/迁移 | 保留正式计算；知识追踪实验和复习状态另设旁路 |
| I3/I4 路线/日程 | `goal_routes.confirm/persist_route` 与 `route_adjustments.execute` 已有版本化落地和风险确认；阶段/顺序不等于日历。缺教师认证轨、时间预算和日周安排 | 保留教学策略和路线执行器；求解器仅处理排期可行性 |
| I4 图展示 | `Graph.tsx` 已用 Cytoscape cose，知识中心一/二跳；OJ 主要通过知识链接跳转，尚无同屏题目多中心图 | 直接复用渲染和查询，再选布局插件 |
| I5/I6 | 形成性记录不是长期复习；尚无复习到期、有效学时、学分、证书制度与模型 | 复习算法可以借库，认证规则必须由产品/机构定义 |

本轮只读确认：1 课、224 知识点、22 题、52 项目；上传文档/分块均为 0。因而“RAG 已有代码”和“正式课程内容充分”必须分开评价。模型/图谱框架不能弥补资源覆盖不足。

## 2. 完整对比表

推荐方式固定为：**A 直接集成库/API**（经原型通过后）；**B 借鉴部分实现**；**C 只参考设计**；**D 当前不建议引入**。难度按本项目适配估计，含持续维护成本；收益均为待验证预期。

| CPathEval 模块 | 当前问题 | 候选项目及链接 | 许可证 | 可复用能力/接入边界 | 难度 | 预期收益 | 推荐方式 |
|---|---|---|---|---|---|---|---|
| I0 数据库就绪 | 连接正常不等于 schema 就绪 | [Alembic](https://github.com/sqlalchemy/alembic)（已有） | MIT | `MigrationContext.get_current_heads` 对比 `ScriptDirectory.get_heads`，不隐式迁移 | 低 | 避免缺表后才失败 | A，继续使用 |
| I2 教材/PPT 解析 | 扫描页、表格、版面/阅读顺序缺失 | [Docling](https://github.com/docling-project/docling) | MIT；模型另核验 | `DocumentConverter`＋可配置 PDF/OCR pipeline，输出结构、表格、来源位置；保留原轻量路径 | 中 | 扩充真实可用教材，减少教师手工清洗 | A，可选适配器，Top 1 |
| I2 XLSX 题库 | 没有表格导入，不应自己解析 Office XML | [openpyxl 官方源码](https://foss.heptapod.net/openpyxl/openpyxl)；GitHub 备选 [python-calamine](https://github.com/dimastbk/python-calamine) | 均 MIT | openpyxl 只读单元格/公式类型/坐标；calamine 支持多格式读取，适合大表备选 | 低/中 | 教师批量录题、逐格定位错误 | A，先 openpyxl，Top 3 |
| I2 解析替代方案 | 重型模型与授权成本 | [Marker](https://github.com/datalab-to/marker) | 当前代码 Apache-2.0；权重为修改版 OpenRAIL-M | PdfConverter、结构化输出；2.0 使用 Surya 推理服务，非轻量 pypdf 替代品 | 高 | 复杂 OCR 的备选 | D，当前优先 Docling |
| I2 AI 候选图谱 | 缺带原文定位的知识/关系抽取 | [LangExtract](https://github.com/google/langextract) | Apache-2.0 | `extract` / `Resolver.align` / `Extraction.char_interval`、分块与示例；仅生成审核候选 | 中 | 减少来源定位和候选核对成本 | B 先借鉴定位与批处理，验证后可 A，Top 2 |
| I2/G1 图抽取与图检索 | 需要本体约束/多跳取证，但尚未发布本体 | [Neo4j GraphRAG Python](https://github.com/neo4j/neo4j-graphrag-python) | Apache-2.0；部分 PSF-2.0 | `EntityRelationExtractor`、`SimpleKGPipeline`、HybridRetriever；默认 KG writer 不符合教师候选边界 | 高；驱动冲突 | 后期图召回和受约束抽取参考 | B；当前不整包安装 |
| 已有 RAG / GraphRAG | 关联检索可增强，但不需要第二套图谱权威 | [LightRAG](https://github.com/HKUDS/LightRAG) | MIT | local/global/hybrid/mix、实体关系合并、来源追踪；其实体图是检索图，不是经审核先修图 | 高 | 大语料跨文档关联潜力 | C；不替换现有 RAG/SQL |
| 多模态 RAG | 当前主要是 C 教材文本和代码，不是多模态平台 | [RAG-Anything](https://github.com/HKUDS/RAG-Anything) | MIT；解析器/模型另授权 | 多模态上下文、Parser 适配；引入 LightRAG、MinerU 和可选外部转换工具 | 高 | 图表密集教材未来可能受益 | D；先验证解析单点 |
| 已有 RAG 混合检索 | C 符号、函数名和精确错误信息可能漏召回 | [BM25S](https://github.com/xhluca/bm25s) | MIT | `BM25.index/retrieve/save/load`，与向量召回做 RRF 合并；同一 chunk_id，课程级索引 | 中 | 改善关键词与语义互补 | A，有教材和基准集后再接 |
| RAG 精排 | 前 5 片段可能不够相关 | [FlashRank](https://github.com/PrithivirajDamodaran/FlashRank) | Apache-2.0；模型另核验 | ONNX `Ranker.rerank(RerankRequest)`，仅重排已授权候选 | 中 | 减少无关上下文 | A，候选；先验证中文/C 语料及模型，不默认启用 |
| 向量存储 | JSON 全量比较不适合未来大规模语料 | [pgvector](https://github.com/pgvector/pgvector) | PostgreSQL License | PostgreSQL 向量距离/HNSW/IVFFlat；复用 SQL 权限和资料版本 | 中，需 PostgreSQL 部署 | 降低大语料查询成本 | A，规模触发；当前 SQLite 不迁移 |
| I4 局部图 | 力导向布局不突出先修方向 | [cytoscape-dagre](https://github.com/cytoscape/cytoscape.js-dagre) | MIT | 现有 Cytoscape 上注册 dagre，`rankDir` 分层，不重建渲染系统 | 低 | 学生更容易读依赖顺序 | A，Top 5；保留 cose 切换 |
| 学习状态研究 | Beta 未校准，不能直接代表独立能力 | [pyBKT](https://github.com/CAHLR/pyBKT) | MIT | `Model.fit/predict/evaluate/crossvalidate`，离线基线 | 中/高 | 可解释 KT 与校准对比 | B，研究旁路；不替换线上证据机制 |
| 学习状态研究 | 缺多模型科研基线 | [pyKT](https://github.com/pykt-team/pykt-toolkit) | MIT | `init_model/load_model` 及 DKT/AKT 等实验管线 | 高；训练和数据成本 | 科研对照与消融 | C，先有合适序列与样本，非在线推荐引擎 |
| 引导式教学/I5 | 需要更好地记录理解、辅助与延迟复习 | [DeepTutor](https://github.com/HKUDS/DeepTutor) | Apache-2.0 | `parse_teaching_updates`、`RetentionScheduler.replay` 的证据来源/重放设计 | 中 | 教学策略与复习记录设计参考 | B；不复制其完整运行系统 |
| 引导式教学 | 策略质量需要教学评估 | [EduChat](https://github.com/ECNU-ICALK/EduChat) | 代码宣称 Apache-2.0，但研究用途限制及数据/模型授权需分别确认 | 教学策略与演示场景；`predict` 是模型演示，不是可直接嵌入的教学状态服务 | 高 | 教师评价量表与提问方式 | C；不导入模型/数据/提示资产 |
| I5 间隔复习 | 没有到期时间、稳定性与复习日志 | [py-FSRS](https://github.com/open-spaced-repetition/py-fsrs) | MIT | `Scheduler.review_card`、Card/ReviewLog 序列化；复习状态独立于 Beta | 低算法/中业务 | 避免自写遗忘曲线和排期数学 | A，Top 4；不可把题目通过率直接换成记忆评分 |
| I5 长期记忆 | 缺有来源、可更正的长期摘要 | [Graphiti](https://github.com/getzep/graphiti) | Apache-2.0 | episode、时间与 group 范围、事实更新设计；会另建实体/边和索引 | 高 | 长期事实时效性参考 | C，不让其维护正式课程先修/掌握事实 |
| I5 长期记忆 | 自动摘要容易把对话推断变事实 | [Mem0](https://github.com/mem0ai/mem0) | Apache-2.0 | scoped `add/search`、历史/更新/删除；独立 embedding、向量与 SQLite 历史存储 | 中/高 | 偏好记忆的设计参考 | C，当前 SQL 活动摘要更可控 |
| I4 日周计划 | LLM 给顺序不保证时间预算/截止可行 | [OR-Tools](https://github.com/google/or-tools) | Apache-2.0 | CP-SAT `CpModel/CpSolver`、可选 interval、NoOverlap；只求排期 | 中 | 处理真正存在的时间约束，减少手写组合逻辑 | A，有时长/时间窗后引入；不决定教学目标 |
| I4/I5 定时触发 | 需要到期扫描，不能重复执行 | [APScheduler](https://github.com/agronholm/apscheduler) | MIT | 稳定 3.x cron/interval；专用调度进程只投递现有 SQL 事件 | 中 | 少写时间触发细节 | A，可选；简单 SQL due 扫描够用时保留 |
| I1/I3/I6 课程管理 | 缺正式课程组织、教师模板与资格制度 | [LearnHouse](https://github.com/learnhouse/learnhouse) | AGPL-3.0 | CourseChapter/ChapterActivity、课程归属、原子排序、形成性/评分活动分离 | 高若整合，低若参考 | 减少教师工作台设计试错 | C，自主实现本项目小范围流程 |
| 教学/RAG 可靠性 | 现有单元合同测试不覆盖多次真实模型策略漂移 | [Promptfoo](https://github.com/promptfoo/promptfoo) | MIT 核心；其他目录另核验 | JSON/自定义 Python/JS 断言、场景批量比较、成本/延迟记录 | 中，仅开发工具 | 补多情境教学质量回归，不替代 pytest | A 可选离线工具；不进入学生运行链 |
| G1 SQL→图同步 | 缺发布版本、outbox、对账；不是缺图数据库 SDK | [Neo4j Python Driver](https://github.com/neo4j/neo4j-python-driver)（已有） | Apache-2.0 | 事务、参数化批次、失败重试；SQL outbox 由本项目维护 | 低 SDK/中一致性 | 保持权威与历史可追溯 | A 保留；不为同步引入 GraphRAG/新消息平台 |
| I6 学时/学分/证书 | 缺有效活动口径、认定规则和授权方 | 暂无应直接整合的通用项目；LearnHouse 仅作设计对照 | 不适用 | 先定义制度、证据快照、签发/撤销，再评估互认格式 | 高业务 | 避免漂亮证书掩盖能力证据缺口 | C；库不能赋予学分效力 |

openpyxl 是明确例外：官方源码托管在 Heptapod，不在 GitHub；不应为了“GitHub 项目”而推荐停更多年的镜像。python-calamine 已核对源码与 Windows CPython 3.11 wheel，但列坐标、空行和公式策略仍须适配，不是教师题库工作流本身。

## 3. 深入核查：API、兼容性和已知问题

### 内容、抽取和图检索

- **Docling**：检查 `document_converter.py`、`standard_pdf_pipeline.py`、PPTX backend、pipeline_options 及依赖。当前 `docling` 是元包，依赖同版本 `docling-slim[standard]`；slim 基础安装不等于有 PDF/OCR。Python ≥3.10 与本项目兼容，完整 PDF/OCR 依赖模型、运行库和缓存，宜放教师导入的受控 worker，不在 API 请求内加载。现有 pypdf/python-pptx 不必全替换。官方 [OCR 文档](https://github.com/docling-project/docling/blob/53c11a20a5dd6ac0d85fe88cc257ca3b4b3a72d4/docs/concepts/OCR.md)表明引擎和语言需显式配置；[阅读顺序 #3773](https://github.com/docling-project/docling/issues/3773) 与[表格区域文字丢失 #3473](https://github.com/docling-project/docling/issues/3473)是必须纳入样本的历史问题，不能据 Issue 直接断言新版本仍失败或已修复。
- **LangExtract**：`Extraction` 保存字符区间和匹配状态，`Resolver.align` 允许 fuzzy/lesser 匹配，**有区间不等于精确证据**。[中文定位 #289](https://github.com/google/langextract/issues/289)仍列为 Open；[空值不能定位 #565](https://github.com/google/langextract/issues/565)已关闭并关联修复，提醒发行包与 HEAD 可能不同。至少另验 `source[start:end] == extraction_text`；未匹配/近似匹配应标为待人工定位。定位只针对解析后的文本，不能证明 OCR 没抄错，更不能证明先修因果正确。
- **DeepSeek 适配**：LangExtract 的 OpenAI provider 支持 `base_url`、JSON mode，但非 GPT model_id 不应依赖自动路由。优先用其 `BaseLanguageModel.infer` 适配本项目 `adapters.llm.complete`，保持统一超时、预算与错误语义；另一方案是明确指定 OpenAI provider。并未实测 DeepSeek 兼容。全包会额外带 google-genai、cloud-storage、pandas 等；先比较“借定位实现”与“整个库”的维护成本，避免重复模型客户端。
- **Neo4j GraphRAG**：`SimpleKGPipeline.run_async` 默认使用 Neo4jWriter，可传自定义 `KGWriter`；候选抽取可借组件，但不能默认直接发布到正式图。当前 1.22.0/所查 HEAD 要求 `neo4j>=6.3.1,<7`，与本项目 `>=5.25,<6` 无交集；`experimental` KG pipeline 与 schema 在 [CHANGELOG](https://github.com/neo4j/neo4j-graphrag-python/blob/6265f046e1578854d1f2ecaec6e781ffed3f8ede/CHANGELOG.md)中持续调整。不能宣称装包即可兼容；选旧版本也需逐版核验，不靠放宽现有锁定解决。
- **LightRAG / RAG-Anything**：已读 `extract_entities`、`merge_nodes_and_edges`、`QueryParam`、`ainsert_custom_kg` 和 parser。LightRAG 能接自定义图并非绝对不能适配，但要桥接文档生命周期、课程权限、source ID 和教师审核，代价超过当前单点需求。其[删除/来源重建讨论 #3659](https://github.com/HKUDS/LightRAG/issues/3659)说明多存储一致性本身有维护成本。RAG-Anything 所查源码依赖 `lightrag-hku<1.5`，而 LightRAG 最新发布 1.5.7、HEAD 声明 1.5.8；另依赖 MinerU，Office 路径涉及 LibreOffice。不能把两者最新版直接拼装，也不能把自动实体关系当必要先修。
- **BM25S / FlashRank / pgvector**：BM25S 可以持久化索引，但中文分词、`scanf/%d/<=` 等代码符号需专门保留；不能沿用英文停用词/词干化，也不能对未授权课程全局召回后再裁剪。RRF 合并不能继续复用“余弦 ≥0.45”作为融合分数门槛。FlashRank 的默认初始化会下载模型，使用 ONNX；中文模型、许可与截断需单验。pgvector 仅在 PostgreSQL 上可用，未来 ANN 过滤后的召回也需评测；均不是当前零教材索引的首要瓶颈。

### 教学、学习状态、记忆和调度

- **py-FSRS**：`review_card(card, rating, review_datetime, review_duration)` 返回新 Card 和 ReviewLog；支持字典/JSON。基础运行只需 typing-extensions，optimizer 才需要 torch 等。要求 UTC；默认 `enable_fuzzing=True`，可重放比较须关闭或记录随机结果。Card 默认时间戳 ID 不能直接取代本项目用户/资源唯一键。它处理记忆复习，不证明编程迁移能力；不能把一次 Accepted 自动映射为 Easy，也不能把聊天理解判断当正式复习通过。尤其不能只订阅 MasteryEvidence：同题同代码和五份上限会抑制新证据，跨天真实复测应关联新的 Submission 与复习会话、独立去重，仍不重复贡献 Beta；即时重试则不能冒充延迟检索。独立迁移仍需另一道适用题。
- **pyBKT / pyKT**：前者有学习、猜测、失误、遗忘建模及训练/交叉验证入口；C++/OpenMP 构建失败有纯 Python 回退，部署性能与路径需显式记录。pyKT 是 PyTorch 多模型实验工具，不是即插即用的教学决策 API；PyPI 包停在 2022 的 0.0.38，但仓库仍有更新，两者不能混用。需先确定“一次作答”的编码、多知识映射、编译失败及辅助通过口径，再以按学生划分/时间外推、校准和迁移表现比较；不能只比 AUC 或把高预测正确率解释成能力达标。
- **DeepTutor / EduChat**：DeepTutor 的 `parse_teaching_updates/apply_teaching_updates` 可参考证据边界；其 scheduler 明确是未校准为 FSRS 的指数遗忘基线。CPathEval 已有相近 guided 状态，借鉴时只补来源、失效和事件重放。EduChat 的 `demo.predict` 直接加载模型进行教学演示，不提供本项目的 Judge0/活动/权限闭环；代码、模型和数据不能用同一个许可证概括。README 存在代码 Apache 宣称与研究用途限制并列情况，本轮不将其资产认定可直接商用复用。
- **Graphiti / Mem0**：分别检查 `Graphiti.add_episode/_resolve_request_scope` 与 `Memory.add/search`、存储初始化。前者维护自己的 episode、实体、关系和 group，后者另设向量/embedding 与 SQLite 历史；用户隔离依赖正确作用域参数，并不认识本项目课程/评测授权。可以参考有效时间、纠错、删除和来源设计；当前以 SQL 教学摘要扩展更小，不需要再引入自动“事实”写入系统。
- **OR-Tools ≠ APScheduler**：CP-SAT 解决“哪些任务何时可排”的约束优化，APScheduler 解决“何时调用扫描函数”。前者需要真实时长、时间窗和明确目标函数；必须有求解时限与不可行/超时回退，LLM 仍决定教学意图。后者稳定版为 3.11.3；所查主分支为 4.0 重写路线，[官方版本历史](https://github.com/agronholm/apscheduler/blob/bdaceb12792f104f25798dee2850d45f9e7d83f8/docs/versionhistory.rst)仍警示预发布不用于生产。[3.x FAQ](https://apscheduler.readthedocs.io/en/3.x/faq.html)明确禁止多进程共享 job store；不能在每个 Uvicorn worker 启一个调度器。
- **LearnHouse / Promptfoo**：前者 `create_chapter/reorder_chapters_and_activities` 的归属检查、锁和顺序更新值得参考，但 async SQLModel/完整组织体系与现有同步 SQLAlchemy 边界不同，且 AGPL 代码不默认复制。后者当前要求 Node ≥22.22，本机 22.23.2 满足；可用 Python 断言调用现有合同，不再用 JS 重写同一业务校验。其 [SECURITY.md](https://github.com/promptfoo/promptfoo/blob/c0b88a324175c60019cc80de1b2e32b4c849d4c3/SECURITY.md)明确自定义代码不沙箱化，只运行可信评估配置、隔离账号，不接收学生上传的评估脚本；LLM 评分也不能证明真实学习效果。

## 4. 按本项目实际价值排序的 Top 5

排序兼顾教师建设效率、教学收益潜力、适配成本和前置依赖；不是要求按排名立即安装所有库。

| 排名 | 技术 | 为什么值得优先复用 | 成本/实施位置 |
|---|---|---|---|
| 1 | Docling 可选解析 | 直接解决现有扫描页/表格/来源结构缺口，影响教材能否真正成为教学依据 | 中；I2 的受控解析 worker，先真实样本比较 |
| 2 | LangExtract 的抽取与定位组件 | 对应“上传→候选→教师核对”的主要新增工程，来源定位可减少审核盲区 | 中；I1 发布合同后在 I2 原型，中文定位不达标则保留轻量自研合同 |
| 3 | openpyxl | 题库导入的成熟、低依赖基础，优先于让 LLM 猜 Excel 结构；保留行列与公式类型 | 低；I2 固定模板/列映射；calamine 是规模和旧格式备选 |
| 4 | py-FSRS | 避免自写和维护复习数学，独立于现有 Beta 和教学策略，科研可比较 | 中业务；I5，先定义复习证据、冷启动与重复事件策略 |
| 5 | cytoscape-dagre | 与现有渲染器相容，少量增量改善先修链可读性，无新后端系统 | 低；I4 局部图可提前到 I1 范围校验后 |

下一梯队是 BM25S、可信配置的 Promptfoo、条件成熟后的 OR-Tools。FlashRank、pgvector 由召回/延迟数据触发；大型 GraphRAG、记忆平台和完整 LMS 不列近期安装清单。

## 5. Top 3 的具体接入与最小验证

以下均为**后续原型方案，NOT RUN**。门槛是建议验收标准，不是本轮测得结果；正式选型前由教师确认样本和可接受计算预算。

### 5.1 Docling：保留旧入口，增强困难材料

- **接入位置**：`services/document_parser.py:parse_document` 后增加结构化解析适配边界；`api/materials.upload` 保留原件、内容 hash 与课程权限，困难材料入现有风格的 SQL 任务；转换结果仍写 CourseDocument/DocumentChunk。表格、标题、代码块先保留结构/位置，再生成展示及索引文本，不只取 Markdown 丢掉 provenance。来源元数据确需扩展时另走增量迁移，不修改冻结快照。
- **最小样本**：教师授权的一章材料，12 个代表页/幻灯片，包含原生 PDF、中文扫描、跨列/跨页表格、C 代码和 PPTX。同一资料比较现有 parser 与固定 Docling 版本，人工标注知识名、关键代码符号、表格行列和来源页。
- **测量/成功**：记录漏段数、阅读顺序、表格关键单元格准确率、原文定位、教师清理分钟数、冷/热耗时及峰值内存。拟采用的引文来源定位必须全部正确；教师核对后可用内容不低于旧流程，并至少减少一种现有无法处理的材料类型。拟发布的代码块关键符号须人工核对，不合格块不成为正式教学依据。
- **失败/退出**：只有漂亮 Markdown、页码对应错误、中文代码符号静默变形、表格错误无法发现，或在预先约定资源预算内无质量改善，则不替换原路径；保留 pypdf/python-pptx，按文档提示需人工处理。OCR 不可用不得用空文本或另一引擎冒充成功。

### 5.2 LangExtract：只生成有依据的审核候选

- **接入位置**：新候选抽取服务消费解析后的已定位段落，使用 DeepSeek 现有 `complete` 的适配器；不改学生 `/chat` 或教学输出合同。输出映射为课程候选，保存文档版本、段落/页位置、char span、原文、匹配状态和抽取配置。正式审核仍由 `teacher.py` / 图谱发布服务核验节点、关系、环和权限；不调用 Neo4j 默认 writer。
- **最小样本**：同章约 20 段中文/C 混合文本，由教师标注约 30 条知识/资源关联和明确提到的关系；加入重复名称、否定先修、不同课程同名词、换行/全角符号、未出现的虚构词及源版本失效。与“现有 complete＋Pydantic＋逐字引用校验”的轻量基线比较，不能假设新库一定更省。
- **测量/成功**：精确文本跨度命中、候选准确/漏抽、重复合并、有效关系方向、教师接受/修改/驳回和总审核分钟数、调用次数/实际费用。所有标为精确来源的候选必须满足非空区间及逐字回读；错误/越权/过期项全部拦截，未审核项对学生不可见。保留方案还应在相同标注质量下减少教师劳动或定位实现维护量。
- **失败/退出**：中文近似定位被当精确、凭“相关”自动生成必要先修、为了适配引入第二套客户端/权限/图存储而无收益，或教师核对时间不降，则仅借鉴数据结构和重放用例，继续现有模型适配器与严格合同。来源正确不能代替教师判断关系真假。

### 5.3 openpyxl：确定性读表，业务校验留在后端

- **接入位置**：I2 导入候选服务读 `load_workbook(read_only=True, data_only=False, keep_links=False)`，逐行记录工作表和单元格；导入预览复用 ResourceManager。复用现有 ProblemInput/教师题目保存校验，但原子发布、版本和导入幂等需要新增业务流程，不能直接循环调用已提交的逐题保存接口导致半批发布。
- **最小样本**：正常模板、列名不同、空行/合并表头、中文多行代码、重复题目、未知知识 ID、公式/缓存值、缺测试、超限 ZIP 和教师私有答案混入等 10 类文件。文件仅解析为隔离候选，不运行 Excel 宏，不在主机执行代码。
- **测量/成功**：题面/代码字符串、数值、公开/隐藏测试标记与列坐标准确；每个错误可定位到表格单元格，重复导入不重复建题；缺有效测试或知识映射不得发布；学生 RAG 和原件下载不能读到私有答案/隐藏测试。`data_only` 不计算公式，不能把陈旧缓存值当已计算事实。
- **失败/退出**：错列后仍发布、批处理中途留下部分正式题、重复覆盖已有评测题，或答案进入学生索引，则导入工作流不验收，不能归咎于 Excel 解析库。旧 `.xls`/`.xlsb` 如确有需求再比较 calamine；先限定 XLSX 不新增整套 Office 转换器。

I5 的额外小验证：py-FSRS 在固定 UTC 时刻和关闭 fuzzing 下重放同一组复习事件，序列化恢复与连续执行相同；本项目自行去重、区分辅助完成/独立延迟检索，Beta/成绩/路径保持不变。只证明调度可用，教学收益还需延迟保持和迁移实验。

## 6. 哪些保留，哪些逐步替换

**保留作为业务核心**：Judge0 异步评测与正式用例；MasteryEvidence 去重和 Beta 基线；tutor_contract/teaching_contract 的权限、公开证据及引用校验；guided 的活动/版本/形成性边界；goal_routes 与 route_adjustments 的预览、先修、版本确认和统一执行；SQL 的课程权威及现有 React/Cytoscape 页面。

**适合局部增强/替换**：困难文档的纯文字解析路径→可选 Docling；Excel XML 处理→成熟解析库；RAG 纯向量排序→有数据证明有效的 BM25S/RRF/精排；cose 的先修视图→dagre；未来自写遗忘曲线→py-FSRS；时间分配组合逻辑→需要时使用 CP-SAT。每项保持现有业务合同，保留旧实现供比较和回退。

**仍需本项目实现，不能指望引库补齐**：课程范围和共享知识授权、候选审核/发布版本、受保护答案、教师认证轨与自主轨协调、项目审核证据与改路事件桥接、图同步 outbox 和对账、有效学时/资格/证书规则。这些是 CPathEval 的产品语义，不是通用算法缺失。

**不替换**：不要用 LightRAG/Graphiti 的自动实体边代替先修权威，不用 Mem0 对话事实代替正式证据，不用 pyKT 输出直接发证，不用 APScheduler 取代 SQL 事件幂等，也不部署完整 DeepTutor/EduChat/LearnHouse 来替换当前系统。

## 7. 对路线图的必要调整建议（未改原文件）

以下建议表保留为 2026-10-24 的历史映射；旧 I3–I6 不再作为当前派工编号。2026-10-25 的集成安排如下，实施优先级统一由主路线图维护：

- I0/I1 与 schema 就绪复用现有成果，不重复建设。I2 先审阅已提交的 `course_extraction`、候选 UI 和测试，再按真实材料缺口比较轻量基线与 Docling/LangExtract；两库不是启动 I2 的强依赖。
- C1 小节内容生成继续使用现有 DeepSeek/RAG 与审核发布系统，保存原文、AI 补充、推测和教师修订的来源/版本；L1 课程目录、小节页与进度在现有 React/Cytoscape 中增量开发。LearnHouse 仍仅作设计参考，不引入整套 LMS。
- openpyxl 的确定性解析、列定位和私有答案隔离结论不变，完整 XLSX 题库改归 X1；按真实题库需求提前，避免阻塞 I2 单章资料闭环。原第 4、5 节写作 I2 的 Excel 原型对应此专项，不表示已经接入。
- R1 可共享任务执行器和证据，但教师认证轨、自主轨分别管理状态、完成条件与认证结果；原“统一执行”不应解释成合并两轨权威状态。D1 复用已有 teaching/guided/goal_routes/adjustments，模型不能改教师规则；无需新增 Agent 或路线框架。
- dagre 的局部布局原型可接 L1，不依赖 Neo4j 或日历；py-FSRS 对应 V1，OR-Tools/APScheduler 的条件性评估归 T1，G1 仍使用 SQL outbox＋官方驱动，A1 仍等待证据与机构规则。三种编程工具的开发协作不改变产品运行时架构。

本轮未重验下面的上游维护/依赖声明，具体集成时仍须固定版本并复核；原调研表不因本补记转为已实现或真实验收通过。

| 迭代 | 建议调整 | 保留的依赖/验收边界 |
|---|---|---|
| I0 | 先复用 Alembic API 做 schema 就绪；把少量教学情境/来源回读样本作为后续变更的共同基线，Promptfoo 可选 | 不为选型执行迁移；现有缺表问题先解决，不增加独立评估平台阶段 |
| I1→I2 | 发布/候选/课程范围合同仍先行；与此同时用脱离正式库的短原型比较 Docling、LangExtract 与轻量基线 | 原型可并行，不允许未审核抽取直接进入正式图；先一章，不先批量导整课 |
| I2 | 增加明确的 XLSX 列映射和私有答案隔离验收；模板用 openpyxl，OCR 按需加载 | 教师测试与关系审核不能由模型省略；不必先做 GraphRAG |
| I3 | 继续统一路线执行；先统一 OJ/项目/形成性事件的类型和来源，再接更多决策输入 | 不重写 planner；普通准入、独立能力和认证资格分别定义 |
| I4 | 将局部图＋dagre 的小切片提前到课程范围校验完成后；日周计划先做时间字段/预算和 SQL 到期扫描，再按复杂度决定 OR-Tools/APScheduler | 布局不必等待日历或 Neo4j；时间触发、约束排期和教学策略三者分开 |
| I5 | 独立/辅助/延迟检查的事件定义先于 FSRS；小复习原型可在日周 UI 完成前运行，正式排期后接 I4 | FSRS 不要求迁移向量库或知识追踪算法；长期摘要先 SQL，暂不装 Graphiti/Mem0 |
| G1 | 保持 SQL outbox＋官方驱动，独立于教材抽取和向量检索 | Neo4j GraphRAG 驱动冲突不应迫使当前项目升级；投影可用后再评估受控图检索 |
| I6 | 保持后置；先能力档案与规则版本，再谈互认/签发工具 | 等级、学时、学分不由任意第三方库或 LLM 自动认定 |

RAG 调整顺序建议为：**真实资料/权限/来源 → 人工标注检索集 → BM25S 混合对比 → 需要时精排 → 规模触发存储优化 → 确有跨资料多跳问题才评估 GraphRAG**。不同时更换解析、分块、向量库和聊天后端，以免无法归因收益。

## 8. 可复核源码与维护快照

下列代码链接固定到本轮查询的提交。日期是该 HEAD 提交的作者日期，不等于发布日期、合并日期或服务可用证明；发行版以发布页和包元数据为准。源码 API 与依赖也需在实际选定的发行 tag 再核对一次。

| 项目 | 快照/维护信号 | 本轮实际检查的关键源码与兼容性依据 |
|---|---|---|
| Docling | HEAD 2026-10-23；发行 2.142.1，2026-10-23 | [DocumentConverter](https://github.com/docling-project/docling/blob/53c11a20a5dd6ac0d85fe88cc257ca3b4b3a72d4/docling/document_converter.py)、[元包依赖](https://github.com/docling-project/docling/blob/53c11a20a5dd6ac0d85fe88cc257ca3b4b3a72d4/packages/docling/pyproject.toml)、[发布](https://github.com/docling-project/docling/releases)；Python ≥3.10，MIT |
| LangExtract | HEAD 2026-10-17；发行 1.7.1，2026-10-08 | [Resolver](https://github.com/google/langextract/blob/3a68580f0aede0e96a2e1e03daa2a5f4011e4fcd/langextract/resolver.py)、[模型接口](https://github.com/google/langextract/blob/3a68580f0aede0e96a2e1e03daa2a5f4011e4fcd/langextract/core/base_model.py)、[依赖](https://github.com/google/langextract/blob/3a68580f0aede0e96a2e1e03daa2a5f4011e4fcd/pyproject.toml)；Python ≥3.10 |
| openpyxl / calamine | openpyxl 3.1.5，2024-06-28，发行节奏较慢；calamine HEAD 2026-10-24，发行 0.9.0 | 实读 openpyxl 3.1.5 wheel 的 reader/excel.py、_read_only.py、xml/functions.py、LICENCE（只取源码，hash 与 PyPI 匹配）；[官方 API 源码](https://openpyxl.readthedocs.io/en/stable/_modules/openpyxl/reader/excel.html)；[calamine 类型接口](https://github.com/dimastbk/python-calamine/blob/5cb8808cfd45f3b9d2f3696bad4339ee3eb5d9b6/python/python_calamine/_python_calamine.pyi)，0.9.0 要求 Python ≥3.11，有 Win CPython 3.11 wheel |
| py-FSRS | HEAD/发行 6.3.2，2026-08-09；小型纯 Python 运行核心 | [review_card](https://github.com/open-spaced-repetition/py-fsrs/blob/9446cb06605c597a063aeee49f7d188d42e34dc2/fsrs/scheduler.py)、[依赖](https://github.com/open-spaced-repetition/py-fsrs/blob/9446cb06605c597a063aeee49f7d188d42e34dc2/pyproject.toml)；Python ≥3.10，MIT |
| cytoscape-dagre | HEAD 2026-07-27；发行 4.0.1，2026-08-28 | [布局实现](https://github.com/cytoscape/cytoscape.js-dagre/blob/6e8d4373d3b6c6034182ae32cd4a5ce633b04a7e/src/layout.mjs)、[package](https://github.com/cytoscape/cytoscape.js-dagre/blob/6e8d4373d3b6c6034182ae32cd4a5ce633b04a7e/package.json)；peer Cytoscape ^3.2.22，覆盖现有 3.33；需验证 Vite 打包 |
| BM25S / FlashRank | BM25S HEAD 2026-10-23，发行 0.3.15；FlashRank 源码声明 0.2.9 | [BM25](https://github.com/xhluca/bm25s/blob/e43fc5c5d38ff408d29c28fbee319f941a8729dc/bm25s/__init__.py)、[分词](https://github.com/xhluca/bm25s/blob/e43fc5c5d38ff408d29c28fbee319f941a8729dc/bm25s/tokenization.py)；构建稀疏索引需核对 indexing/scipy extra。[Ranker](https://github.com/PrithivirajDamodaran/FlashRank/blob/11f7a40d625f2de047c371c81c6f477386c18bb1/flashrank/Ranker.py)有下载/ONNX 依赖；FlashRank 近期维护强度未充分确认，不提高到 Top 5 |
| Neo4j GraphRAG | HEAD 2026-10-24；发行 1.22.0，2026-10-01；experimental 持续变化 | [KG pipeline](https://github.com/neo4j/neo4j-graphrag-python/blob/6265f046e1578854d1f2ecaec6e781ffed3f8ede/src/neo4j_graphrag/experimental/pipeline/kg_builder.py)、[依赖](https://github.com/neo4j/neo4j-graphrag-python/blob/6265f046e1578854d1f2ecaec6e781ffed3f8ede/pyproject.toml)、[LICENSE](https://github.com/neo4j/neo4j-graphrag-python/blob/6265f046e1578854d1f2ecaec6e781ffed3f8ede/LICENSE.txt)；驱动 ≥6.3.1 与本项目冲突 |
| LightRAG / RAG-Anything | HEAD 分别 2026-10-14 / 10-21；发布分别 1.5.7 / 1.4.3；活跃不代表组合兼容 | [抽取/合并](https://github.com/HKUDS/LightRAG/blob/aaebfe1bb8d55deb6a4304d357a3bf4c92fcd40a/lightrag/operate.py)、[RA 依赖](https://github.com/HKUDS/RAG-Anything/blob/afb67c43d391b1b1008a6fee9f020a232067b9e5/pyproject.toml)、[解析器](https://github.com/HKUDS/RAG-Anything/blob/afb67c43d391b1b1008a6fee9f020a232067b9e5/raganything/parser.py) |
| Marker | HEAD 2026-10-22，源码声明 2.0.0 | [PdfConverter](https://github.com/datalab-to/marker/blob/6d40b01930dd45f4fc3b014f2ede8fb0d8cb6b81/marker/converters/pdf.py)、[依赖](https://github.com/datalab-to/marker/blob/6d40b01930dd45f4fc3b014f2ede8fb0d8cb6b81/pyproject.toml)；torch ≥2.7、transformers ≥5.12.1、Surya；不能套用老版本 GPL 宣传判断当前代码许可，模型另计 |
| pyBKT / pyKT | HEAD 分别 2026-10-22 / 10-18；pyBKT PyPI 1.4.3、HEAD 声明 1.5.0；pyKT PyPI 0.0.38 停在 2022 | [BKT Model](https://github.com/CAHLR/pyBKT/blob/9bfeb31c09ea63c5962afc06b3935b5eefb4029e/source-py/pyBKT/models/Model.py)、[构建回退](https://github.com/CAHLR/pyBKT/blob/9bfeb31c09ea63c5962afc06b3935b5eefb4029e/setup.py)、[KT 初始化](https://github.com/pykt-team/pykt-toolkit/blob/ccbaf37b07e3e7ff7b2415475b2faacb967d54ea/pykt/models/init_model.py)、[复现 Issue #261](https://github.com/pykt-team/pykt-toolkit/issues/261)；两者所查 LICENSE 均 MIT |
| DeepTutor / EduChat | HEAD 分别 2026-10-19 / 2025-07-18；后者代码更新节奏较低 | [教学更新](https://github.com/HKUDS/DeepTutor/blob/a31d82624c27d75f4e771d4fcb78dce16470b383/deeptutor/learning/teaching.py)、[复习](https://github.com/HKUDS/DeepTutor/blob/a31d82624c27d75f4e771d4fcb78dce16470b383/deeptutor/learning/scheduler.py)、[EduChat predict](https://github.com/ECNU-ICALK/EduChat/blob/fa30b6d5632c9364c67ba3ed726acfecc3f62eb7/demo/educhat-r1_web_demo.py)、[授权限制声明](https://github.com/ECNU-ICALK/EduChat/blob/fa30b6d5632c9364c67ba3ed726acfecc3f62eb7/README.md) |
| Graphiti / Mem0 | HEAD 分别 2026-10-24 / 10-20；发布分别 0.31.2 / 2.2.1 | [Graphiti 作用域/episode](https://github.com/getzep/graphiti/blob/8ce6d633bdcd3d178b3a47bc25b105dce106a754/graphiti_core/graphiti.py)、[Mem0 存储/接口](https://github.com/mem0ai/mem0/blob/2c81af3bbe27d9bccb09c772d583df9e9be72ee5/mem0/memory/main.py)；都有额外 LLM/存储生命周期，需独立授权审计 |
| OR-Tools / APScheduler | OR-Tools stable HEAD 2026-09-17、PyPI 9.15.6755；APScheduler 主分支 HEAD 2026-10-13，稳定发行 3.11.3 | [CP-SAT Python](https://github.com/google/or-tools/blob/100f66e6242ab8bf8d32feb8f3bf086db66ae2b5/ortools/sat/python/cp_model.py)、[APScheduler 迁移说明](https://github.com/agronholm/apscheduler/blob/bdaceb12792f104f25798dee2850d45f9e7d83f8/docs/migration.rst)；OR-Tools 有 Win/Python3.11 wheel，依赖 NumPy ≥2.0.2、protobuf 6.33.x 等，整体依赖解算未实测 |
| LearnHouse / Promptfoo | HEAD 分别 2026-10-23 / 10-23；Promptfoo npm 0.125.0；两者活跃但接入角色不同 | [章节/活动服务](https://github.com/learnhouse/learnhouse/blob/4e2324a426a4df543dd265a25518f2cb599f41c2/apps/api/src/services/courses/chapters.py)、[AGPL](https://github.com/learnhouse/learnhouse/blob/4e2324a426a4df543dd265a25518f2cb599f41c2/LICENSE)、[断言实现](https://github.com/promptfoo/promptfoo/blob/c0b88a324175c60019cc80de1b2e32b4c849d4c3/src/assertions/javascript.ts)、[Node 约束](https://github.com/promptfoo/promptfoo/blob/c0b88a324175c60019cc80de1b2e32b4c849d4c3/package.json) |
| pgvector / 已有驱动与迁移工具 | 仅作为成熟存储/底层 API 对照，不提出本轮升级 | [pgvector 向量实现](https://github.com/pgvector/pgvector/blob/master/src/vector.c)、[索引与过滤说明](https://github.com/pgvector/pgvector#filtering)、[Alembic 版本 API](https://github.com/sqlalchemy/alembic/blob/main/alembic/runtime/migration.py)、[Neo4j 事务 API](https://neo4j.com/docs/python-manual/current/transactions/)；须按未来目标 PostgreSQL/驱动版本另做部署验证 |

维护判断不能只看最新提交：Docling/LangExtract 有近期问题修复但仍需材料实测；pyKT 研究代码活跃但发布包陈旧；APScheduler 稳定版和开发版不能混看；openpyxl 发布较慢但固定格式 API 仍适用。本轮没有评估所有传递依赖漏洞，也没有验证 Windows/Linux 的真实安装与负载，不给“零风险”结论。

许可证取舍以具体提交的 LICENSE、文件头及模型/数据许可分别核验。CPathEval 根目录未发现项目 LICENSE；直接复制代码前需明确自身分发方式与兼容性，保留原声明，尤其不默认合入 AGPL 资产。原型通过后再固定发行版本和依赖锁，不使用浮动 main 或 `@latest` 作为生产选型。

本轮交付仅此文档。下一步建议从 I0/I1 的就绪与发布边界开始，在 I2 用同一真实章节完成前三项短原型；没有原型数据前，不把任何候选写成“已接入”或“教学效果已提升”。
