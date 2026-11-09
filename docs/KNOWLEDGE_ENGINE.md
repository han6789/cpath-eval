# 正式知识链路：RAG-Anything 知识引擎

## 1. 定位与单一事实来源

产品保持三层，不新增多 Agent、不重建 Neo4j、不恢复掌握度预测：

1. **教学产品层**：现有教师/学生界面，课程、题目、进度、会话与发布 API。
2. **业务与安全层**：课程/版本/资料权限、发布快照、教师审核、原文引用核验、任务状态与预算。
3. **知识引擎层**：RAG-Anything 1.4.4 + LightRAG 1.4.9.9，负责教材索引、实体/关系抽取、混合检索与问答上下文。

**SQL 是唯一权威**：`CourseDocument` / `DocumentChunk` 保存原文与稳定业务 ID；引擎索引是由资料与
课程发布版构建、可丢弃并重建的派生产物。每个引擎 chunk 以业务 `chunk_id` 作为 `file_path`，
检索结果映射回 `DocumentChunk`，沿用既有逐字引用校验（`citation_policy`）与 `sources_current` 复核。

## 2. 代码边界

| 模块 | 职责 |
|---|---|
| `app/adapters/knowledge_engine.py` | 引擎传输：构造 RAG-Anything/LightRAG、真实 LLM/Embedding 适配、`build_index`/`query_index`、就绪标记。无静默假回退，失败抛 `EngineUnavailable`。 |
| `app/services/engine_retrieval.py` | 单一正式检索：按调用者可见文档集计算 scope key、构建/复用隔离索引、结构化检索并映射回 SQL chunk。 |
| `app/services/materials.py` | `retrieve()` 在 `KNOWLEDGE_ENGINE_ENABLED=true` 时走引擎；否则保留旧 dense/rag2 作为回滚回退（待验收后清理）。 |
| `app/api/materials.py` | `POST /teacher/courses/{id}/knowledge-index`：教师备课时显式构建本课程学生/教师索引。 |

## 3. 隔离发生在模型调用之前

- 索引按 `(course_id, edition_id, 可见文档 id:content_hash 集合, engine_space)` 计算 scope key，
  工作目录即 `KNOWLEDGE_ENGINE_DIR/<key>`。
- **学生索引**只由当前发布版中 `visibility=student` 且已发布、已索引的资料构建（`student_documents`）；
  教师私有资料、隐藏测试、标准答案、个人成绩不进入学生索引。
- 发布/撤回改变可见文档集 → scope key 改变 → 旧索引不再被查询；`sources_current` 再做防御性复核。
- 构建采用临时目录 + 原子 `os.replace` + `_ready.json` 标记，失败不产生半成品索引、不污染旧发布版。

## 4. 启用配置（不改 .env 即可验收）

进程环境变量（部署/验收配置）：

```
KNOWLEDGE_ENGINE_ENABLED=true
KNOWLEDGE_ENGINE_DIR=<隔离索引目录>
KNOWLEDGE_ENGINE_MAX_ASYNC=4
KNOWLEDGE_ENGINE_CHUNK_TOP_K=6
KNOWLEDGE_ENGINE_TIMEOUT_SECONDS=180
EMBEDDING_DIM=1024            # 与 EMBEDDING_MODEL 一致（bge-m3=1024）
LLM_BASE_URL / LLM_API_KEY / LLM_MODEL   # 文本模型，OpenAI 兼容
EMBEDDING_BASE_URL / EMBEDDING_API_KEY / EMBEDDING_MODEL
```

代码默认 `KNOWLEDGE_ENGINE_ENABLED=false`，使既有 623 项回归在旧路径上保持绿色；交付部署与验收
环境显式置 `true`，此时检索只走引擎一条链路。验收通过后的清理阶段（R5）将翻转默认并删除旧
dense/rag2/rag_lexical 生产入口及其纯实现细节测试。

## 5. 已验证格式矩阵（首版）

| 资料类型 | 状态 | 说明 |
|---|---|---|
| TXT / MD | 支持 | 既有有界解析，保留行号/章节定位 |
| DOCX 文字/代码/表格 | 支持 | 主正文顺序，单元格以 ` | ` 分隔，代码换行缩进保留；`page=null`，按段落/表格行定位 |
| PPTX 文字/表格 | 支持 | 按幻灯片定位 |
| PDF 文字层 | 支持 | 真实页码；扫描页给出警告 |
| 扫描 PDF / 教材图示 OCR | **首版范围外** | 用户 2026-11-09 决定不做；不宣称多模态 OCR |
| 图片理解（视觉模型） | **首版范围外** | 用户决定不做；引擎 `enable_image_processing=false` |

授权样本：`test_materials/i2/C_Programming_Loops_Chapter.docx`（158 块，含代码与比较表）与
`C_Programming_Syllabus.docx`（78 块）。样本无图示，图示能力不在首版已验证范围。

## 6. 部署

```bash
cd backend
python -m pip install -r requirements.lock.txt -r requirements-engine.lock.txt
# 配置环境变量（见第 4 节）后：
alembic upgrade head
uvicorn app.main:app --host 0.0.0.0 --port 8000
python -m app.worker
```

引擎索引目录 `KNOWLEDGE_ENGINE_DIR` 应放在持久卷；首次部署或更换 Embedding/文本模型后需重建索引
（`engine_space` 变化会自动使旧索引失效）。教师上传资料 → 建立索引 → 发布课程后，调用
`POST /teacher/courses/{id}/knowledge-index` 构建学生索引。

## 7. 备份与恢复

- **权威数据**：SQL 数据库（课程、版本、资料原文 `CourseDocument.original`、片段、题目、提交、学习记录、
  会话）。按既有备份策略备份数据库与 `alembic_version`。
- **派生索引**：`KNOWLEDGE_ENGINE_DIR` 可整体备份，也可丢弃后由 SQL 原文重建（不丢业务数据）。
- **恢复顺序**：恢复 SQL → `alembic upgrade head` → 启动 API/worker → 对已发布课程重建引擎索引 →
  用 `retrieval-preview` 核对来源可定位。重启后 worker 的持久化 SQL 任务队列（书稿分析/规划/正文）
  自动续跑；引擎索引构建为显式备课步骤，重启后按需重新触发，就绪标记保证幂等复用。

## 8. 阻塞与未决（如实记录）

- **索引性能（已优化，2026-11-09 实测）**：根因经基准定位为 LightRAG **逐块 LLM 实体抽取**——
  推理文本模型每次抽取调用平均 34–58 秒（20 块累计 LLM 648s、整段 496.5s），而 bge-m3 Embedding
  每次仅 0.5–0.7s，并非瓶颈，也非分块过小。现将**默认索引改为纯向量快速建索引**（直接 upsert
  `full_docs/text_chunks/chunks_vdb`，跳过逐块 LLM 抽取），检索默认 `naive`（一次 Embedding，无 LLM
  关键词调用）。实测 20 块建索引 **2.3s**、检索 **0.6s**（较含图谱抽取提速约 200×）。教学图谱本就在 SQL
  由教师审核，引擎自动实体只是派生候选；`build_index(graph=True)` 保留为可选后台步骤，供 R2 知识候选
  抽取与 `mix` 图谱检索使用。整本教材索引由此可行；首次建索引仍为显式备课步骤、幂等复用。
- **MinerU / 图示 OCR：首版范围外（用户 2026-11-09 决定不做）**：首版只交付教材**文字、代码、表格**；
  扫描 PDF、教材图示 OCR、图片理解均不宣称支持，UI 不得展示相应能力。教材解析继续用既有有界、保位置
  解析器（DOCX/PPTX/PDF 文字层/TXT/MD）。不再将 MinerU/torch/视觉模型列为待解锁阻塞；如未来需要图示，
  另行立项并核对许可证与模型权重条款。
- **旧链路清理（R5）**：dense/rag2/rag_lexical 仍作为回滚回退保留，待完整真实验收通过后删除并翻转默认。
- **知识抽取统一（R2）**：`book_analysis`/`course_extraction` 尚未改为复用引擎实体/关系候选，仍走既有
  抽取合同；列为后续阶段。