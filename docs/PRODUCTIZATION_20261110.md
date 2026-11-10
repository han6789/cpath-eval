# CPathEval 3.6 收尾（2026-11-10）

## 删除前依赖审计

基线：`codex/3.6-release / 4cc7f91`。开始本轮时已有未提交的入口清理/提示改动，先核对以下依赖后继续完成；不把已有删除声称为本轮审计后首次执行。原有 `.openchamber/`、`output/`、`docs/CSCWD_2027_PROJECT_STATUS_FOR_GPT.md` 保留且不纳入提交。

| 待退休代码 | 调用/测试依赖 | 处理 |
|---|---|---|
| `materials.dense_retrieve/dense_ranks` | `materials.retrieve` 分流；旧消融工具；课程资料、发布、学伴测试 | 删除生产排名与分流；安全测试改用显式 `test_mock` 引擎传输，仍运行正式 SQL 权限/来源链路 |
| `services/rag2.py` | materials 分流、chat 图谱投影、历史来源校验、旧消融工具、`test_rag2.py` | 删除检索/图谱扩展/上下文打包；拆出历史 SQL 证据校验与投影，保留旧 DTO |
| `services/rag_lexical.py` | 仅 rag2 与其退休算法测试 | 删除无存活调用的 BM25/RRF/路由实现和对应算法测试 |
| `adapters/reranker.py` | 仅 rag2、旧消融工具及退休适配测试 | 删除；不再携带退休服务配置 |
| 旧消融工具 | `quality_budget`、后续质量工具、费用账本测试依赖其中 Ledger/校验/指标/查询缓存 | 保留共用费用/校验函数；移除旧检索消融入口，禁止工具继续调用退休生产实现 |
| `rag_contract.py`、前端历史 diagnostics | 历史 `ChatMessage.evidence`、三入口来源展示 | 保留严格 DTO、旧引用/版本/图谱事实校验与历史展示；不产生新的 rag2 结果 |
| SQL 数据 | `DocumentChunk.vector`、embedding_space 用于资料就绪/发布审核；课程版、原文、历史会话 | 不删表/列，不迁移历史数据；`migration_schema_v1.py` 不变 |

保留的 `embedding_query` 仍由正式引擎使用；资料上传的 Embedding 与向量完整性审核仍有业务依赖。Neo4j 图适配仍服务历史图工作流，不因退休 rag2 删除。

### 调用点与测试迁移清单

- 正式检索调用点：`app/services/chat.py` 的课程/小节上下文检索，`app/api/materials.py` 的教师 retrieval-preview 与提交结果资料入口，全部通过 `materials.retrieve` 汇合到 `engine_retrieval.retrieve`。
- 历史工作流调用点：`app/services/teaching.py`、`goal_routes.py`、`route_adjustments.py` 也调用同一汇合点，默认仍受 `LEGACY_LEARNING_ENABLED=false` 限制；即使显式启用历史工作流，也不会恢复旧检索。
- 证据复核调用点：上述服务及 `tutor_contract.py`、`guided.py` 继续调用 `sources_current`，历史回读继续走 `validate_history_sources`；`chat._context_json` 与 `materials.sources_current` 改为只读 `legacy_rag_evidence`，不再导入 rag2。
- 已迁移测试：`test_course_rag.py`、`test_curriculum.py`、`test_course_extraction.py`、`test_lesson_tutor.py`。共用 `tests/engine_support.py` 的显式 `test_mock` 引擎传输，不假装真实索引验收；SQL 权限、发布版、片段定位、撤回、历史引用校验仍走生产代码。
- 已删除 `test_rag2.py` 内退休 BM25/RRF/重排/图扩展/上下文预算的实现测试；其中仍有价值的历史证据失效、跨课程上下文隔离、冻结指标核对迁入 `test_legacy_rag_evidence.py`。
- 保留 `test_knowledge_engine.py` 的索引就绪/损坏/维数/并发/原子替换/来源错配测试；新增实际 GET/POST 索引 API 回归，分别改变 SQL 教材正文与课程发布指针，确认旧 key 不再就绪，显式重建后恢复。
- 费用工具存活依赖：`tools/quality_budget.py`、`tools/evaluate_rag36b_quality.py`、`tests/test_evaluation_ledger.py`、`tests/test_answer_quality_evaluation.py` 仍依赖 `evaluate_rag36` 的账本/校验/缓存函数。保留这些函数，旧消融 CLI 在发起外部请求前直接退出。历史 `check_course_rag.py` 是旧研究路径 live 脚本，不作为现行验收入口，本轮不执行。
- 数据依赖：`CourseDocument.original/content_hash/embedding_space`、`DocumentChunk.content/vector`、`CourseEdition`、`CoursePublication`、`ChatMessage.evidence` 全部保留；没有新增 Alembic 迁移，不改冻结的 `migration_schema_v1.py`，不清库或改业务数据。

### 删除后的生产边界

- 删除 `services/rag2.py`、`services/rag_lexical.py`、`adapters/reranker.py` 和 `materials.dense_retrieve/dense_ranks`；代码、`.env.example`、Compose 均默认正式引擎。
- `KNOWLEDGE_ENGINE_ENABLED=false` 明确返回不可用；旧 `RAG_MODE` 无法恢复旧检索。保留的 `rag2.v1` 名称只为历史 DTO/展示/只读校验，不产生新 rag2 结果。
- 安装脚本/后端 Dockerfile 补齐两套依赖的安装顺序，镜像包含账户与备份工具；Compose 补齐共享持久化索引目录。仅静态核对，未声称镜像构建、干净安装或容器卷权限已实测。

## 界面与文档

- 资料上传、资料索引、发布/撤回后，使所选课程 `knowledge-index` 缓存失效；课程编排回读/写入/发布后同样刷新。面板每 15 秒只读刷新，并在窗口重新聚焦时核对，覆盖其他页面或会话发生的变化。
- 资料库和课程发布检查页均显示学生/教师索引状态；任一为 missing/stale 时提示“课程检索索引需要更新”，等待发布时给出两层发布说明。只有用户显式点击才构建，不自动触发费用。
- “均已就绪”只依赖重新读取的两类索引真实状态，不能复用上一次构建成功文案掩盖后续变更。前端测试覆盖学生范围与教师范围分别变化、提示出现、显式构建和就绪后提示消失。
- [交付与使用手册](DEPLOYMENT_36.md) 合并部署、升级、启停、备份恢复、教师与学生快速上手和已知边界；README 只保留现行入口和本地检查。知识引擎文档删除旧回退/默认关闭说明并修正“换文本模型也需重建”的旧表述。历史演示明确标记为历史，不再作为当前操作指令。

## 本地回归

- 首轮清理后 Pytest：630 passed；Ruff 通过；前端 329 passed / 48 文件；build 通过。新增发布页展示与变更回归后，最终全量 Pytest **632 passed，410.35s**。数量变化包含退休算法测试删除与业务安全测试迁移，没有跳过原有业务回归来伪造通过。
- 最终前端：330 passed / 48 文件；TypeScript + Vite build 通过。
- Ruff：`python -m ruff check app seed tests tools` 通过；`docker compose config --quiet` 通过；`scripts/setup.ps1` PowerShell AST 语法检查通过。
- 保留已存在的测试替身重复 key/空查询数据提示和构建大 chunk 警告，未扩展到无关界面清理。
- 所有普通 Pytest 使用隔离临时 SQLite 与禁止网络夹具；`test_mock` 故障/引擎文件不代替真实服务验收。没有重建业务库、业务种子导入、安装依赖、浏览器走查或真实外部提交。

## 外部未验收与预算

- 固定 30 题仍只有助手预审，独立教师语义正确性/逐结论引用支持性签署未完成。
- 两套依赖的干净环境安装、完整依赖闭包、Linux 镜像构建未验收；MinerU/OCR 不在首版范围，上游依赖缺项如实保留。依赖/模型/权重/教材与再分发许可证完整核对未完成。
- 真实认证失败、超时、断网及恢复的完整故障演练未完成；个别历史失败与本地测试不能替代。
- PostgreSQL 迁移/并发/备份恢复、正式 HTTPS 服务器与目标班级容量验收未完成。
- 本轮明确不重跑从零浏览器验收、固定 30 题、真实 Judge0 提交或备份恢复演练。没有把历史 SQLite 或浏览器记录重新计为本轮通过。
- 新增付费评测/真实模型调用为 0；原账本保守累计 4.619 / 5 元、余额约 0.381 元保持原口径，非提供商账单。
