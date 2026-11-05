# CPathEval 3.7 产品与架构全面审计

- 审计对象：`codex/3.6-release` HEAD `7b061b7`（3.6 集成候选版），工作区干净（仅 `output/` 未跟踪）
- 审计方式：逐文件读代码 + 隔离库只读查询（`stage35c1d` 验收快照副本，未写入任何数据库）+ Git 历史与分支状态核对
- 约束：本轮未修改代码、未提交、未推送；未改 `.env`、未改任何数据库、未删分支/worktree
- 说明：文中的"数据实测"来自验收快照（1 门已发布课程、23 节、92 个知识点），不是当前开发库

## 0. 一句话结论

**3.6 已经把最伤体验的三处结构性错误修掉了（学习路径残留、旧演示课混入、学伴"调试式"回答展示），但产品仍处在"骨架正确、内容与数据撑不起来"的阶段：图谱只有 18 条关系、60/92 知识点是孤点，RAG 2.0 与重排默认关闭，AI 的回答经常整轮降级成规则文案。**

### 五个核心判断

1. **产品方向已收敛**：3.6 明确"课程是主入口"，学习路径/项目/旧图谱退为历史功能（`legacy_learning_enabled=False`，`/path`、`/projects` 重定向到 `/courses`）。这个取舍是对的，但退得不彻底（见 D）。
2. **AI 质量的瓶颈不在模型，在"检索是否启用 + 合同失败如何处理"**：默认 `RAG_MODE=dense`、`RAG_RERANKER_ENABLED=false`，且合同违规只修 3 类错误，其余整轮丢弃 → 学生看到通用规则文案。
3. **知识图谱目前没有教学价值**：已发布结构 18 条关系里 17 条是"相关"、仅 1 条先修；60 个知识点无任何关系；57/92 个名称是教材英文原句。
4. **工程复杂度集中在 6 个巨型模块**：`LessonContentEditor.tsx 1573` 行、`course_bodies.py 1260`、`book_analysis.py 1230`、`lesson_content.py 1144`、`BatchLessonWorkspace 1066`、`CurriculumManager 996`。
5. **功能广度已超过内容供给**：客观题题库只有 2 题（快照），项目/审核已无入口；继续加功能只会放大维护成本。

---

## A. 必须保留的核心能力

| # | 能力 | 证据 | 保留理由 |
|---|---|---|---|
| A1 | 课程版本与发布快照（CourseEdition.payload 不可变 + CoursePublication 指向） | `backend/app/models.py:58-83`、`services/curriculum.py` | 全部教学内容、图谱、学生可见范围都建立在它之上 |
| A2 | Judge0 真实评测与提交/幂等/权限 | `services/judging.py`、`adapters/judge0.py` | 平台的客观性来源；评分与证据不可替代 |
| A3 | 课程权限与学生可见范围（learning_knowledge_ids） | `services/course_scope.py:118-138` | 3.6 刚修好"316→92"的口径问题，是学习体验的地基 |
| A4 | AI 回答的"分层展示"（正文 / 依据 / 技术详情） | `frontend/src/components/tutor/TutorReplyView.tsx`、`displayModel.ts` | 3.6-B2 的核心成果，学生不再看到"请检查模型配置" |
| A5 | 引用字面核验（8–400 字连续原文，删除无效引用） | `services/citation_policy.py:17-63` | 防编造出处的底线，不能为了"看起来好"放松 |
| A6 | 输出合同与重试（schema + 截断重试） | `services/tutor_contract.py`、`chat.py:360-434` | 结构化回答、可校验；需要扩展而不是推翻 |
| A7 | 课程知识地图四级层级（课程→章→节→知识点） | `frontend/src/features/knowledge-map/*`、`services/course_knowledge_map.py` | 已替代旧力导向图，是当前唯一有教学形态的图谱视图 |
| A8 | 教师学情使用真实证据（客观题/编程提交/阅读进度分离） | `api/teacher.py`、`learning.states(learning_scope=False)` | 教师判断依据，不能被"简化"掉 |
| A9 | 客观题确定性评分与发布链 | `ObjectiveQuestionBank`、`ObjectivePractice.tsx` | 与编程题互补，评分确定性高（但内容不足，见 B6） |
| A10 | 学伴三入口共享组件 | `Chat.tsx`、`WorkbenchTutor.tsx`、`LessonTutor.tsx` | 3.6-B2 已经统一，回退会重新分裂 |

---

## B. 必须修复的产品问题（按严重度）

### B1【严重】AI 回答经常整轮降级，学生得到通用规则文案
- **现状**：合同违规只在"正文超长 / 3 类状态错误"时修复重试（`chat.py:363-434`），其余 schema 或业务违规直接丢弃整轮；随后用预生成的 generic fallback（`chat.py:245-269`）。历史会话实测 4 条回答全部是 rules 模式、内容为通用说明（验收快照 `chat_messages`）。
- **影响**：学生问"while 和 for 的区别"得到的是"当前模型服务未提供可用回答……"，而不是知识点答案。
- **修复方向（不改算法）**：① 扩大可修复错误集（缺字段、枚举外的值、引用格式）并允许两轮定向修复；② 合同失败时优先保留"已通过校验的部分"并明确标注"部分依据不足"，而不是整轮丢弃；③ fallback 文案改为面向学生的"这次没有找到足够依据，可以换个问法或先看本节正文"。

### B2【严重】RAG 2.0 与重排默认关闭，实际跑的是纯向量 top-5
- **现状**：`config.py:35` `rag_mode="dense"`、`rag_reranker_enabled=False`；`.env.example:32-33` 同步如此。
- **影响**：说明文档里讲的"混合检索 + 重排"在默认部署中不存在；召回质量完全依赖 0.45 阈值 + top-5，弱相关片段也会被当作依据（`rag2.py:325-329` 无最终相关性门控）。
- **修复方向**：把 `rag2 + reranker` 作为默认，dense 作为降级；补一个"最终相关性门槛 + 拒检"（答不了就说答不了），并在验收里对比开关前后的真实问答集。

### B3【严重】引用"字面命中"被当成"语义支持"
- **现状**：`answer_quality.py:34-36` 明确 `semantic_verification: NOT_RUN`；`citation_policy` 只校验连续原文。
- **影响**：学生看到"参考了 3 处教材依据"，但引文可能只是关键词重合，不支撑结论——这是"看起来严谨、实际误导"。
- **修复方向**：在生成阶段强制"结论-引文同句绑定"（提示已要求但未校验）；增加轻量规则校验（引文必须含结论关键词/主题词），不引入新模型。

### B4【高】知识图谱数据过薄，展示有形态但无教学结论
- **实测（已发布快照）**：92 个知识点、18 条关系（17 SIMILAR_TO + 1 PREREQUISITE_OF）、**60 个孤点**、57 个名称为英文原句（如 `will do integer division`）。
- **影响**：地图只能当目录用；"知识关系"栏大部分为空；教师无法据此判断先修顺序，学生无法据此规划。
- **修复方向**：见 C5（关系审核 + 命名治理），展示层只画"已审核"的边；先修关系不足时明确显示"本课程尚未建立先修关系"，不要用相似关系冒充。

### B5【高】教师主线仍有三条并行备课路径，入口与状态分散
- **现状**：`MaterialsWorkspace`（资料→审核）、`CurriculumManager`（编排发布，996 行）、`CoursePlanningWorkspace`（AI 规划，990 行）、`BatchLessonWorkspace`（批量正文，1066 行）四套工作台并存；`Teacher.tsx` 用 `hidden` div + URL 参数在三个模式间切换。
- **影响**：教师"下一步做什么"仍要靠经验判断；同一门课在不同页面维护不同状态，容易产生"我改的到底是哪一版"。
- **修复方向**：保留四套能力，但收敛为**一条主线三个可折叠步骤**（资料 → 编排 → 发布），AI 规划/批量正文作为"生成辅助"入口；`Teacher.tsx` 改为子路由，消灭 hidden 分发。

### B6【高】内容供给不足，功能空转
- **实测**：客观题 2 题（快照），项目/审核入口已关闭；`/projects` 重定向后仍有死链（`SectionPage.tsx:524`）。
- **影响**：学生点"客观题练习"只有 2 题；课程页里还有指向不存在功能的链接。
- **修复方向**：短期隐藏客观题入口或标注"题库建设中"；清理死链；中期把题库补齐作为教师任务（与课程小节绑定）。

### B7【中】全局异常不记堆栈，线上问题不可诊断
- **现状**：`main.py:117-125` 只记 `type(exc).__name__`，不记 traceback。
- **影响**：老师/学生报"操作失败"时无法定位；3.6 期间已经出现过 KeyError 只能靠复现。
- **修复方向**：`logger.exception` + 错误码回传，前端展示错误码便于反馈。

### B8【中】统一组件能力不足
- `ErrorBox` 无重试动作；`Loading` 文案已统一但无骨架；`Empty` 无引导动作规范。学生/教师在网络抖动时只能刷新整页。

### B9【中】"已退休"功能的残留入口与死代码
- `navigation.ts:13-15` 仍有 projects/reviews/legacy-graph；`Teacher.tsx:147` 统一重定向；`Path.tsx`、`Projects.tsx`、`GoalRoutePlanner.tsx`、`RouteAdjustments.tsx`、`TeachingAdvice.tsx`、`LegacyKnowledgeGraph.tsx` 已无生产引用（仅测试或彼此引用）。

---

## C. 建议重构的模块（不推倒重写）

| # | 模块 | 现状 | 重构方式 |
|---|---|---|---|
| C1 | `chat.py`（约 450 行单文件编排） | 检索、合同、降级、持久化、流式全在一处 | 拆为 `tutor/orchestrator.py`（流程）、`tutor/retrieval_bridge.py`（检索适配）、`tutor/contract_runner.py`（模型+修复）、`tutor/persistence.py`（落库）；对外接口不变 |
| C2 | `course_bodies.py`(1260) / `book_analysis.py`(1230) / `lesson_content.py`(1144) | 队列、外调、校验、事务、DTO 混合 | 每个拆为「应用服务 + 校验器 + 序列化」三层，先抽纯函数与 schema，不动业务规则 |
| C3 | `LessonContentEditor.tsx`(1573) | 查询、mutation、编辑器、预览同组件 | 拆 `useLessonDraft` hooks + `BlockEditor`/`BlockPreview`/`PublishBar` 子组件 |
| C4 | API 层互相引用 | `api/routes.py:44` 被 14 个路由当工具库；`api/project_work.py:15-16` 引用其他路由权限函数 | 抽 `api/_http.py`（ok/err/分页）与 `services/access.py`（权限），路由只做装配 |
| C5 | 图谱数据治理（不是重建） | 名称、别名、关系审核缺工作流 | 教师端「知识点整理」：批量改名、合并同义、确认/驳回 AI 提出的先修与相关关系；只展示审核通过的边 |
| C6 | `Teacher.tsx` 分发器 | 400+ 行按 tab 分发 + 三模式 hidden | 改子路由 `/teacher/:course/curriculum/{plan,body,arrange}`，共享课程/版本上下文 |
| C7 | 任务执行双轨 | 初始路线用 BackgroundTasks（`api/teaching.py:109`），调整路线用 worker | 统一走 worker 队列；外部调用与事务边界分离（`goal_routes.py:261-291` 已有反例） |

---

## D. 建议关闭 / 删除

> 原则：先摘入口 → 观察一个版本 → 再删代码；模型与 Alembic 迁移永久保留，历史数据不删。

### 立即关闭入口（已基本完成，需补齐残留）
| 功能 | 处置 | 依据 |
|---|---|---|
| 学习路径（Path/GoalRoutePlanner/RouteAdjustments） | 关闭 | `legacy_learning_enabled=False`，`/path` 重定向；`/learning/path` 返回 null |
| 实践项目 / 项目审核（Projects/ProjectReviews/ProjectWork） | 关闭 | 无入口；`Teacher.tsx:147` 重定向；`/projects` 重定向 |
| 旧知识库维护（legacy-graph/GraphManager） | 关闭 | 无生产入口；写口仍硬编码 `course-c`（`api/teacher.py:519`） |

### 建议删除（无生产引用）
- `frontend/src/pages/Path.tsx`、`Projects.tsx`、`GoalRoutePlanner.tsx`、`RouteAdjustments.tsx`、`TeachingAdvice.tsx`、`LegacyKnowledgeGraph.tsx`
- `frontend/src/pages/teacher/GraphManager.tsx`、`ResourceManager.tsx`、`ProjectReviews.tsx`
- `navigation.ts` 中的 projects/reviews/legacy-graph 三项
- `SectionPage.tsx:524` 的 `/projects` 死链
- 对应测试文件（保留覆盖新能力的测试，删除只测死代码的）

### 保留但降级
- `Resource`（旧知识卡）：学伴仍读取（`tutor_contract.py:797`），不能删；改为"兼容读取"，不再新增。
- Neo4j：退出默认部署，保留可选开关与适配器；移除"图数据库驱动教学"的叙述。
- 客观题（ObjectiveQuestionBank）：保留，但题库不足时在 UI 标注，避免空转。

---

## E. 前后端架构调整方案

### E1 后端分层（不引框架）
```
api/            仅装配：依赖注入、参数校验、调用服务、统一响应
  _http.py      ok()/err()/分页（替换 routes.py 被当工具库的现状）
services/       业务编排（chat 拆为 tutor/ 子包）
  access.py     权限（course_ids/require_*），供 api 与 service 共用
adapters/       外部系统（llm/embedding/reranker/judge0/graph）
algorithms/     纯函数（planner/assessment 保留但不再是产品主路径）
contracts/      输出/课程/正文合同（现有 *_contract.py 归拢，不改 schema）
```
- 统一异常：`services` 抛领域异常（含 code/retryable），`main.py` 映射响应并 `logger.exception`。
- 统一任务边界：所有长任务入队 worker；请求进程只做入队与状态查询。
- Neo4j 变为可选投影，SQL 快照是唯一权威（保持现状，明确写进架构说明）。

### E2 前端分层
```
app/            壳、导航、路由（Teacher 改子路由）
features/       领域组件（knowledge-map、tutor、question-bank…）
pages/          页面，只做数据获取 + 组合
components/     通用 UI（Panel/Empty/Error/Loading/Badge）
```
- 删除 `hidden` 分发；用子路由承载四套工作台。
- 统一 `useQuery` key 规范与错误边界；`ErrorBox` 支持 retry。
- 视觉 token 收敛到 `design-system.css`（间距/圆角/字号/状态色），不引新 UI 框架。

### E3 数据与治理
- 知识点命名与关系审核是**产品能力**，不是脚本：教师端可编辑、可合并、可驳回；发布快照记录审核人。
- 图谱展示规则：先修（实线箭头）/ 相关（虚线）/ 未审核关系（不画）；孤点在"未建立关系"分区列出，避免误以为图坏了。

---

## F. 按优先级的后续路线

### P0 — 稳定与正确（1 周，先让"能用"成立）
1. **打开 RAG2 + 重排为默认**（dense 降级），补最终相关性门槛与拒检；用 30 条真实问题做开关前后对比（这是回答质量的第一杠杆）。
2. **合同失败不再整轮丢弃**：扩大可修复错误集，保留可用部分并标注不足；fallback 改为学生语言。
3. **清理死链与死入口**：SectionPage `/projects`、navigation 三项、Path/Projects/TeachingAdvice/LegacyKnowledgeGraph 删除。
4. **全局异常记堆栈 + 错误码**（main.py），前端展示错误码。
5. 客观题入口在题库不足时标注或隐藏。

### P1 — 教学价值（2 周）
6. **知识点命名治理**：教师端批量改名 + 同义合并，覆盖当前 57 个英文原句名称。
7. **先修关系审核**：把"1 条先修"补到能支撑章内顺序（至少覆盖每章的核心链路），审核后上图。
8. **学伴引用语义校验**：结论-引文绑定检查（规则级，不上新模型）。
9. 课程页与首页的"下一步"统一入口（继续阅读 / 做练习 / 问学伴三选一），不再出现死链。

### P2 — 架构（3–4 周）
10. `chat.py` 拆四块；`api/_http + services/access` 解耦路由互引。
11. 三个千行服务拆分层；`LessonContentEditor` 拆 hooks + 子组件。
12. `Teacher.tsx` 改子路由，四套工作台共享课程/版本上下文。

### P3 — 体验统一（持续）
13. 设计 token 收敛、Empty/Error/Loading 统一（含重试）、表格与图表密度规范。
14. 性能：已修（schema 检查每引擎一次）；下一步是列表接口分页与前端查询去重。

---

## 附：关键证据索引

| 事实 | 证据 |
|---|---|
| 146 个端点 / 17 个 api 模块 / 408 个后端测试 | `grep` 统计（本轮实测） |
| RAG 默认 dense、重排关闭 | `backend/app/config.py:35-43`、`.env.example:32-33` |
| 合同重试仅覆盖 3 类错误 | `backend/app/services/chat.py:363-434` |
| 引用仅字面核验 | `backend/app/services/citation_policy.py:17-63`、`answer_quality.py:34-36` |
| 图谱 18 关系 / 60 孤点 / 57 英文名 | 验收快照只读查询（本轮实测） |
| 旧链关闭 | `config.py:49-51`、`App.tsx:123-124`、`routes.py:462-465` |
| 巨型模块 | `wc -l`：1573 / 1260 / 1230 / 1144 / 1066 / 996 |
| 死代码无生产引用 | 引用搜索（本轮实测，见 D） |
| 全局异常不记堆栈 | `backend/app/main.py:117-125` |
