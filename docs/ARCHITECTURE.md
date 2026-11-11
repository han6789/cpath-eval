# CPathEval 当前架构

代码主线为 `master`。现行产品围绕教师备课发布与学生课程学习；不再提供自动路线规划、引导式活动、项目实训评分或掌握度更新入口。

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
| 题库、标准答案、用例与发布验证 | `api/questions.py`、`api/problem_authoring.py`、`services/problem_validation.py` |
| 正式提交与自测 | `api/routes.py`、`services/judging.py`、`services/execution.py`、`adapters/judge0.py` |
| 学伴、会话重放与引用安全 | `services/chat.py`、`services/tutor_contract.py`、`services/citation_policy.py` |
| 正式知识引擎 | `services/engine_retrieval.py`、`adapters/knowledge_engine.py` |
| 实体关系图与显式构建任务 | `services/engine_graph.py`；只读GraphML、SQL任务及原worker模型队列 |
| 引擎/视觉/学伴调用预算 | `services/engine_budget.py`；SQL原子预留、Token回执、未知费用保留 |
| 显式图片与扫描PDF解析 | `services/vision_parser.py`；pypdfium2渲染、视觉模型识别、SQL来源与机器提取标记 |
| 阅读进度、客观作答、班级统计 | `services/student_learning.py`、`api/questions.py`、`api/teacher.py` |
| 页面及权限路由 | `frontend/src/App.tsx`、`frontend/src/pages/` |

## 数据与异步任务

SQLAlchemy 模型集中在 `backend/app/models.py`。主要数据包括 `courses`、`course_editions`、`course_publications`、`course_documents`、`document_chunks`、`problems`、`test_cases`、`submissions`、`test_results`、`chat_sessions`、`chat_messages`、`course_learning_progress`。客观题、教师任务、正文及课程计划模型也位于同一文件；以类的 `__tablename__` 为准。

API 处理读写与任务入队；`backend/app/worker.py` 分别运行 Judge0 评测循环及全文分析/目录/正文任务循环。继续使用现有 SQL 持久化任务，不新增 Agent、消息队列或数据库。教师审核通过的发布快照控制学生可见内容，草稿不会直接成为学生课程。

整课备课在现有 CoursePlan/CourseBody 的 JSON snapshot 保存 `requirements`、明确的整课生成意图、草稿来源身份与预算根，不增加表或改写历史迁移。原规划 worker 幂等衔接正文生成；`course_drafts.review` 复用两个审核服务并在同一事务提交，不另建发布流程。正文来源身份在未审核目录转为已确认时保持稳定，但目录实际内容或资料变化仍会失效。前端 `CourseDraftWorkspace`、`CourseDraftLesson` 统一阅读修改，目录编辑复用 `PlanEditor`。目录另存事务保留旧稿、复用未变化小节；派生正文工作区按共同预算根汇总所有分支真实费用，复用记录不冒充新模型调用。

SQL 为权限、原文及发布版的唯一权威。Neo4j 适配器只保留为可选图投影兼容能力，不是正式检索前置条件。课程知识图来自审核后的 SQL 数据；引擎索引是可重建派生产物，不能反向覆盖课程业务事实。

2026-11-11新增0016迁移：`engine_budgets`、`engine_calls`、`engine_graph_jobs`及资料`parse_method`。实体图与向量索引按范围隔离；有就绪实体图时使用LightRAG mix，否则明确使用naive。问答记录真实检索路径，模型派生实体关系仅为导航，最终引用仍对应SQL原文。视觉路径是“机器识别/图示描述→SQL片段→引擎”，不是完整上游原生多模态管线。

## 保留兼容的边界

Alembic 历史迁移及冻结的 `migration_schema_v1.py` 不改写。`LearningPath/PathItem/MasteryEvidence/TeachingActivity` 等历史模型保留，避免升级破坏已有库；现用服务仅在历史展示或版本/引用复核时读取有关记录。`legacy_rag_evidence.py` 只核验存储证据，不执行旧检索。

已删除旧生产路由和规划/活动执行服务。旧路线等 API 返回未注册的 404/405；带 `guided=true` 的聊天请求明确返回 410。旧环境变量不能重新启用这些功能。旧前端地址保留必要跳转，指向现行课程流程。

本地使用 SQLite；PostgreSQL 的驱动和迁移配置不等于真实验收。第三方依赖、部署边界及测试状态分别见 [许可证说明](THIRD_PARTY_NOTICES.md)、[使用手册](DEPLOYMENT_36.md)、[实施状态](IMPLEMENTATION_STATUS.md)。
