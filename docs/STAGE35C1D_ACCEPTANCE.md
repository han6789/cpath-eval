# CPathEval 3.5-C1-D 课程正式发布与学生学习闭环验收

验收日期：2026-11-03。基线 `codex/3.5c1c-batch-lessons / c03f003`。交付分支 `feature/3.5c1d-course-release`，不合并 master。

**结论：核心交付 PASS；外部 Judge0 CE 在最终浏览器提交时段发生连接中断，作为独立外部限制记录，不冒充新提交通过。**

## 1. 隔离环境与保护

| 项 | 实际结果 |
|---|---|
| 验收库 | 从 C1-C 隔离库 `backend/outputs/stage35c1c-20261103/acceptance.db` 只读 backup 到 `backend/outputs/stage35c1d-20261103/acceptance.db` |
| 迁移 | 仅在副本执行 `0014 → 0015`；`schema_status` = ready，integrity_check = ok，foreign_key_check = 0 |
| 原 C1-C 库 | 验收前后 SHA-256 均为 `17ca7023bafa8e09404dc762900c17c521af3aff37b14eb4f13fa4a79b501e83`，未被修改 |
| 开发库 / `.env` | 未连接、未迁移、未改写；开发库与 `.env` SHA-256 已写入 `stage35c1d/evidence.json` |
| 原 worktree / 分支 | 保留 7 个既有 worktree；未 reset/clean/强推；未提交私有库、账号文件或原始模型响应 |
| 学生准备 | 仅在隔离库把既有真实账号 `student`、`student2` 加入课程教学班；未预置成绩、评测或阅读记录 |

本轮新增迁移 `0015_course_body_import`，只给 `course_editions` 增加可空、带索引的 `source_body_id` 审计列，不修改历史表行。该列不做 SQL 外键，以避免 SQLite 整表重建和跨库兼容风险；正文工作区 ID 仍可由应用层追溯。

## 2. course-body.v1 导入正式版本

### 2.1 实际导入统计

| 项目 | 实际结果 |
|---|---:|
| 章节 / 小节 | 6 / 23 |
| 知识点 | 92 |
| 内容块 | 215 |
| 教材引用 | 96 |
| 导入版本 | 第 1 版，`origin=course_body_import`，`source_body_id=436d7a…`，23 条 lesson |
| 载荷大小 | 约 598 KB，小于既有 1 MiB 限制 |
| 导入耗时 | 2.22 s（真实 SQL + 服务端合同校验） |
| 教材 | `Essential_C.pdf`，68 块；真实 Embedding 索引 68 向量，耗时 3.4 s |

完整性复核：23/23 节通过现有 `student_read` 服务可读；每节至少 7 个内容块、2 条引用；92 个知识点各归属且仅归属一节，92 个知识图谱节点齐全；96/96 条引用可定位，0 条无效。

导入服务见 [course_bodies.py:1176](../backend/app/services/course_bodies.py#L1176)，请求合同见 [body_contract.py:34](../backend/app/body_contract.py#L34)，版本审计列见 [models.py:72](../backend/app/models.py#L72)。

### 2.2 复用而非重写成课链路

- 直接使用 C1-B confirmed 课程规划和 C1-C 已统一审核的 `CourseBody`，没有重新调用 AI 生成正文。
- 将每个 `BodySection.content` 映射为现有 `Lesson`，通过 [lesson_content.py](../backend/app/services/lesson_content.py) 的 `Lesson`、`GenerationCandidate`、`Citation` 和 `CurriculumV2` 合同重新校验：五类内容块、知识覆盖、逐字引用、关系、资源绑定均走原合同。
- 每个导入 lesson 生成一条 **可审计的导入映射记录**：`prompt_version=course-body-import.v1`、`disposition=adopted`、`reason` 记录正文工作区与规划 ID；它不是一次新的模型调用，不冒充模型原稿。
- 导入 draft 后仍走既有 `submit → review → publish`：教师审核后发布 V1；V1 历史保留。
- 教材作为 student 可见 document 资源绑定进入版本；同时为引用该教材的 lesson 增加 document resource link，使学生在正文中可下载原始 PDF。
- 幂等：同一正文再次导入返回已有版本，不重复创建；如果已有未处理旧草稿则返回 409 让教师先处理。

### 2.3 版本结果

| 版本 | 来源 | 状态 | 内容 |
|---|---|---|---|
| V1 `da95c7b9044842559d8ffb79376e30ce` | 已审核正文导入 | published | 6 章 / 23 节 / 92 知识点 / 215 块 / 96 引用 / 1 个教材绑定 |
| V2 `b1da779ee44f4d81b50db3dbbd8c3e38` | 教师在 V1 上新建 | published（当前学生正式版） | 正文不变；新增真实 Judge0 编程题绑定和第一节 lesson 资源链接；2 个资源绑定 |

V1 的 `source_body_id` 与 V2 的 `base_id` 保留在版本历史中，未覆盖旧版本；课程管理接口报告 23 个小节、23 节正文。发布核对页显示 6 章 / 23 节 / 92 知识点，正文、来源、资源和发布指纹均由服务端重新校验。

## 3. 教师端真实桌面浏览器验收

使用真实教师账号登录隔离 API + Vite，无接口 mock。

| 截图 | 场景 | 结果 |
|---|---|---|
| [01](stage35c1d/01-teacher-reviewed-body.png) | 已审核批量正文、23/23 生成/采纳/验证 | 正文冻结，展示正式课程版本入口 |
| [02](stage35c1d/02-teacher-import-idempotent.png) | 点击导入 | 返回已有第 1 版并已发布，显示 6/23/92/215/96，未重复创建 |
| [03](stage35c1d/03-teacher-imported-version-structure.png) | 打开已导入 V1 | 6 章、23 小节、1 个资源绑定；学生当前正式版仍是 V2，历史版本保留 |
| [04](stage35c1d/04-teacher-current-v2-release.png) | V2 审核与发布检查 | 学生当前可见第 2 版；课程结构、23/23 正文、知识覆盖和来源均显示已核对 |
| [05](stage35c1d/05-teacher-v2-lesson-content.png) | V2 第一节小节内容 | 展示生成记录、学习目标、教材来源、关联资源和正文 |
| [06](stage35c1d/06-teacher-v1-imported-release.png) | V1 发布检查 | 历史版只读，当前指针仍指向 V2 |

**说明**：首次导入由真实教师 API 执行并返回 201；浏览器端再次点击导入用于验证幂等，不把这次点击写成首次创建。真实导入、送审、审核、发布均写入了隔离库。

## 4. 学生端真实学习闭环

真实学生账号从课程中心进入课程，读取当前 V2：

- 课程中心出现“3.5-C1-A · Essential C 全文分析”；课程首页显示 6 章 / 23 小节 / 92 知识点。
- 章节目录显示 23 节；第一小节标记“阅读中/已阅”，其余“尚未开始”。
- 第一节正文可读，包含学习目标、两段讲解、代码示例、易错点、理解检查；学生投影不含 `teacher_notes`、预期输出或生成上下文。
- 教材引用可展开逐字原文；引用旁“下载原资料”实际下载 `Essential_C.pdf`。
- 阅读位置通过真实 `/learning-position` 写入，页面显示“阅读位置已同步”；全部 7 个块确认后，课程首页显示 **1/23 节已阅**。
- AI 学伴以当前小节 + 当前发布版资料为上下文，真实 DeepSeek 返回 LLM 答案，包含 5 条检索来源中的 2 条课程引用；随后完成一次同会话续问，仍为 LLM 模式。
- 编程题“两数之和”已由教师真实 Judge0 验证（3/3 Accepted）并绑定到 V2；真实学生提交记录为 `accepted`、100/100、`judge_mode=judge0`、编译器 GCC 9.2.0。
- 客观题“有符号整数溢出”（单选）与“int 宽度是否固定”（判断）发布到课程题库；真实学生作答记录为 100/100、回答正确。
- 学习报告显示 3 次客观题作答、100% 正确率、知识点掌握度 75%（1 次提交证据）和编程提交历史“全部通过 100”。

| 截图 | 场景 |
|---|---|
| [07](stage35c1d/07-student-course-center.png) | 学生课程中心出现新课程 |
| [08](stage35c1d/08-student-course-home.png) | 课程首页：6 章 / 23 节 / 92 知识点 |
| [09](stage35c1d/09-student-chapters.png) | 23 节目录与真实阅读状态 |
| [10](stage35c1d/10-student-lesson.png) | 正文、代码、易错点、练习资源 |
| [11](stage35c1d/11-student-citation-source.png) | 教材逐字引用与“下载原资料” |
| [12](stage35c1d/12-student-read-progress.png) | 阅读位置同步与已阅标记 |
| [13](stage35c1d/13-student-tutor-rag.png) | AI 学伴 LLM 回答 + 教材引用 |
| [15](stage35c1d/15-student-programming-result.png) | 编程题真实 Judge0 accepted 结果 |
| [17](stage35c1d/17-student-objective-result.png) | 客观题 100 分结果与解析 |
| [18](stage35c1d/18-student-report.png) / [20](stage35c1d/20-student-report-evidence.png) | 学习报告、客观题记录、掌握度与提交历史 |
| [19](stage35c1d/19-student-course-home-progress.png) | 1/23 节已阅的真实课程进度 |

## 5. AI 学伴与外部服务

| 项目 | 实际结果 |
|---|---|
| 教材 Embedding | 真实 SiliconFlow `BAAI/bge-m3`，68 块全部生成向量，3.4 s；无 mock 回退 |
| 课程正文 AI | 0 次新增生成调用；导入只使用 C1-C 已审核正文 |
| AI 学伴 | 3 次 LLM 成功（含 1 次同会话续问），每次 5 条检索来源、2 条课程引用；另有 2 次 `provider_unavailable` 和 2 次 `invalid_course_citation` 规则降级，降级内容保留，未被写成成功 |
| 编程题验证 | 真实 Judge0 C (GCC 9.2.0)，3 个用例 3/3 Accepted |
| 学生编程提交 | 真实 Judge0，accepted 100/100；记录时间 2026-11-03 14:03:13 |
| 最终浏览器提交时段 | `ce.judge0.com` 出现 `ConnectError`/TLS 连接中断；最终页面提交按钮因运行时不可用保持禁用，未产生新提交，也不把已有 accepted 结果冒充为新提交 |
| 客观题 | 服务端确定性判分；3 次真实作答均 100 分 |
| 学习记录 | 阅读位置、客观题作答、Judge0 提交与掌握度证据均来自隔离 SQL，未预置成绩 |

**限制**：最终 UI 提交受外部 Judge0 CE 连接中断影响；15 号截图展示的是 14:03 已真实 accepted 的提交，页面明确提示“当前草稿已修改；下方是旧提交版本的评测结果”。不宣称外部故障期间完成了新的 UI 提交。

## 6. 自动化与构建

| 检查 | 结果 |
|---|---|
| 后端 Pytest 全量 | **PASS：531 passed / 1 warning，286.45 s**（最终代码复跑；见 `stage35c1d/checks.txt`） |
| Ruff | PASS：`python -m ruff check .` |
| 前端 Vitest 全量 | **PASS：42 个文件 / 294 项通过** |
| TypeScript | PASS：`npx tsc -b --pretty false` |
| 生产构建 | PASS：`npm run build`，13.00 s；保留既有大 chunk 提示 |
| 新后端测试 | `tests/test_course_body_import.py`：2 项，覆盖导入统计、幂等、送审/审核/发布、学生读取、未审核拒绝、版本基线 |
| 新前端测试 | 批量正文导入幂等/结果展示 + 学生引用下载原资料 |

测试使用隔离临时 SQLite、注入的外部适配器；真实外部调用结果单独列在第 5 节，不以 test_mock 代替真实服务验收。

## 7. 修改文件

| 文件 | 内容 |
|---|---|
| `backend/app/services/course_bodies.py` | reviewed body → V2 curriculum 导入、教材/正文资源映射、导入审计记录、幂等与版本保护 |
| `backend/app/api/course_bodies.py` / `body_contract.py` | `POST /teacher/course-bodies/{id}/import-edition` 与 `ImportBody` |
| `backend/app/models.py` / `alembic/versions/0015_course_body_import.py` | `course_editions.source_body_id` 审计列与索引 |
| `backend/app/services/curriculum.py` / `api/curriculum.py` | 版本 DTO 暴露 `source_body_id` |
| `frontend/src/pages/teacher/BatchLessonWorkspace.tsx` / `bodyTypes.ts` / `Teacher.tsx` | 导入入口、结果统计、审核发布跳转、版本详情 |
| `frontend/src/pages/teacher/CurriculumManager.tsx` | 导入来源与正文工作区展示 |
| `frontend/src/pages/courses/LessonBlocks.tsx` / `SectionPage.tsx` | 学生引用下载原资料 |
| `frontend/src/test/batch-lessons.test.tsx` / `student-learning.test.tsx` | 新回归 |
| `backend/tests/test_course_body_import.py` | 导入端到端后端测试 |
| `docs/stage35c1d/*` | 脱敏证据、浏览器截图 |

## 8. 停止点与未宣称事项

- 不合并 master；不重做 C1-A/B/C；不重新生成正文；不升级 RAG/GraphRAG；不改评分、掌握度或学习路径算法。
- 未把最终 Judge0 CE 外部中断写成通过；未声称收到新的 UI 编程提交。
- 未预置学生成绩；学生只有本轮真实作答、真实阅读位置和真实提交记录。
- 未做独立 C 教师专家复审、内存安全工具、多编译器全路径压测或部署迁移；隔离库迁移和真实浏览器验收仅覆盖本轮范围。
- 未修改 `.env`、开发库、原 C1-C 验收库或既有历史课程版本。
