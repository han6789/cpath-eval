# CPathEval 3.6-B 第一阶段：全站产品体验审计报告

- 分支：`feature/3.6-product-ux`（基线 `fe6d4cc`，独立 worktree `D:\CPathEval-product`）
- 审计日期：2026-11-04
- 审计方式：真实隔离数据库 + 真实桌面浏览器（Chromium 1194 / Playwright）走查 30+ 页面，辅以全量代码审查
- 证据目录：`backend/outputs/stage36b-audit/`（浏览器截图 27 张、页面全文 JSON、走查脚本、后端/前端运行日志）
- 状态：**审计完成，等待用户确认后进入第二阶段代码改造**

## 0. 审计环境与保护措施

| 项 | 说明 |
|---|---|
| 数据库 | 从 `backend/outputs/stage35c1d-20261103/acceptance.db` 只读复制出 `stage36b-audit/acceptance.db`（6 章/23 节/92 知识点已发布课程、真实学生阅读进度、Judge0 提交与客观题记录）。仅在本副本重置演示账号口令，原库未动 |
| 后端 | 产品分支代码，`uvicorn app.main:app --port 8017`（8016 被 RAG 线占用，未触碰）；`.env` 未修改，通过环境变量注入隔离 DATABASE_URL |
| 前端 | 产品分支代码，`vite --port 5187`（5186 被 RAG 线占用，未触碰），代理 8017 |
| RAG 线保护 | 主工作区 `D:\CPathEval`（`feature/3.6-rag2` + 全部未提交修改）零接触；两线端口互不干扰 |
| 真实性 | 浏览器走查无任何 Mock；AI 学伴问答为真实 Qwen 调用（1 次，失败场景如实记录）；本轮未做 OJ 新提交（判题闭环留待后续阶段验收） |

发现的问题共 **34 项**：严重 4、高 12、中 13、低 5。分类：前端展示 14、交互设计 10、后端接口 4、数据质量 3、功能流程 3（部分问题跨类）。

---

## 1. AI 学伴（重点模块）

### 1.1 【严重·后端接口+前端展示】模型失败时内部错误原样透传给学生
真实走查复现（截图 `17-student-chat-answer.png`，页面全文 `student-chat-text.json`）：学生问「while 和 for 循环的区别」，得到：

> **规则反馈** 当前模型服务未提供可用回答。……检索片段仅提供课程依据，不代表已证实学生薄弱知识。可展开下方课程来源，核对原文后再尝试。
> **模型服务调用失败，本条改用规则反馈；请检查模型配置。**

链路：`backend/app/adapters/llm.py:79` 抛出 `LLMUnavailable("模型服务调用失败，本条改用规则反馈；请检查模型配置。")` → `chat.py:333` `warning = str(exc)` 原样入回复 → 前端 `Chat.tsx:232`/`LessonTutor.tsx:77`/`WorkbenchTutor.tsx:468` 直接渲染 `warning`。
「请检查模型配置」是教师/运维视角的话术，学生既看不懂也无法处理；且模型已配置时这句话是误导（实际是本轮输出超限，见下）。
**注意**：根因之一（`llm.py:17` 默认 `max_output_tokens=1000`，qwen3.8-flash 输出超限 → "incomplete response" → 归因为 provider_unavailable）正是 RAG 线未提交修复的内容（3.6 验收报告已定位）。**产品线不修改 `llm.py`**，该根因归 A 线；产品线负责展示层的错误转译与重试入口。

**改造方案**：前端新建「学伴回复视图」适配层（见 1.5），将 `evidence.model_error.code` 与 `warning` 映射为有限的学生可读提示（如「学伴暂时没能回答这个问题，请重试或换个问法」+ 重试按钮），原始文本仅在 `mode !== "llm"` 时进入折叠的「详情」。

### 1.2 【严重·后端接口】检索状态与提示词拼接进回答正文，随会话持久化
`chat.py:197-199`：`fallback += "\n" + context.course_materials.message`，再加「可展开下方课程来源，核对原文后再尝试。」；`chat.py:324` 把 `hypotheses` 拼成「诊断假设（尚需验证）：…」；`chat.py:325-330` 把「本条为通用知识回答，未引用课程教材。」/「课程资料依据不足，本条不提供教材出处。」追加进 `answer` 文本。这些文本作为消息正文存库、进历史、进流式返回——前端无法区分「回答内容」与「系统拼接的状态行」，学生历史记录里永远带着它们。
**此问题无法只靠前端修复**（拼接发生在后端且入库），需要与 A 线协调接口调整（见 §7 共享文件与接口协调清单）。

### 1.3 【高·前端展示】引用与检索片段展示是 RAG 调试风格
`CourseSources.tsx`（学生可见）当前展示：
1. `retrieval.message` 一行（如「检索片段仅提供课程依据……」）；
2. **全部 5 条检索片段**以「检索到的课程片段（供核对）」平铺，无论是否被答案引用；
3. 「课程资源缺口」折叠区（`resource_gaps`，如「模型服务调用失败…」等内部诊断，`materials.py:144` 在检索异常时把 `str(exc)` 直接当 message）；
4. 引用仅有「文档名 · 第 N 页 · 章节」文本 + 「下载原资料」整份下载按钮，无原文定位体验。

**改造方案**：`citations` 与普通 `sources` 分层展示——默认只显示一行「依据教材 2 处引用」的折叠条，点击展开逐条：文档名、页码、原文引用（quote）、可下载原件；未被引用的检索片段与资源缺口默认不渲染（或放入「回答是怎么来的」折叠详情）。保留后端引用核验，纯展示层改动（`CourseSources.tsx` 为 RAG 共享文件，改动方式见 §7）。

### 1.4 【高·前端展示】OJ 学伴面板暴露大量内部概念
`WorkbenchTutor.tsx`（编程工作台侧栏）向学生展示：「独立迁移」「已验证知识卡：{原始资源 ID}」（`GuidanceNote`，616-621 行直接渲染 ID）、「已记录最高提示等级 {n}」、「理解：证据不足」、activity.resource_gaps 逐条、恢复历史 steps 等。信息密度与术语面向开发者而非学生。
**改造方案**：引导式活动状态压缩为一句状态行 + 可展开详情；原始 ID 一律不渲染（显示名称）；保留全部后端契约字段，仅前端不展示。

### 1.5 第二阶段实施要点汇总（AI 学伴）
- 新建 `frontend/src/components/tutor/` 展示适配层组件（TutorReplyView、CitationList、TutorErrorNotice），三个学伴入口（Chat / LessonTutor / WorkbenchTutor）统一复用；
- 回答优先：答案文本 + Markdown/代码渲染（`AnswerText.tsx` 已支持基本代码块）为第一屏唯一主体；
- 「依据教材 / 通用知识补充」用徽标区分（数据源 `course_answer_status`，已在 evidence 中）；
- 错误与重试：前端按 `model_error.code` 映射人话文案 + 重试按钮；不删除、不放松任何后端校验；
- 需要的接口协调项（不自行改动）：见 §7。

---

## 2. 知识图谱

### 2.1 【严重·前端展示+信息架构】学生「知识图谱」页与课程体系脱节，默认视图是旧全局目录的随机 32 节点切片
真实走查复现（截图 `20-student-graph.png`）：学生打开 `/graph`（藏在「更多学习工具」折叠菜单）看到：
- 画布：cose 力导向平铺 32 个节点 —— 来自**旧全局知识库**（316 节点目录）按 ID 顺序取前 32（`routes.py:382` `limit(32)`），既非当前课程、也无层级、也非完整图；
- 页面左侧另有「已发布课程结构」选择器（`CourseStructure.tsx`），选择 Essential C 课程后**只有左侧树变化，画布仍显示旧全局图**——选择器与画布互不联动；
- 学生在真实课程中学习的 92 个知识点（CurriculumNode 体系）与画布里的旧 GraphNode 体系完全是两套数据。

**改造方案（第三阶段核心）**：默认视图改为「课程 → 章 → 节 → 知识点」的层级知识地图，数据用现有 `/courses/{id}/structure` 发布快照（真实 SQL 数据，已含 Chapter/Section/KnowledgePoint 节点与 relations）；旧全局图降级为 legacy 维护视图（教师端已有「旧知识库维护」入口）；局部关系网络作为辅助视图（点击知识点展开先修/相关邻域）；先修关系（实线箭头）与相关关系（虚线）用不同视觉样式——`Graph.tsx:89` 当前把所有边固定标注「先修」是错误标注，必须修正。LessonGraph（小节页三列局部图）方向正确，可升级为通用组件。

### 2.2 【高·交互】教师打开知识图谱默认跳到空的旧演示课程
真实走查复现（截图 `08-teacher-graph.png`）：教师从导航进入 `/teacher/graph`，自动重定向选 `courses.data[0]` =「C 语言程序设计」（legacy，0 个已发布知识点），页面显示「本课程还没有可展示的已发布知识点。请先完成候选审核与课程发布。」——而真正有 92 个知识点的 Essential C 课程排第二。教师第一印象是「图谱是空的」。
**改造方案**：默认课程选择按「有已发布内容的课程优先」排序（或记住上次选择）；当前上下文有课程时优先沿用。

### 2.3 【高·前端展示】教师图谱无章节层级、超 60 节点截断
`CourseKnowledgeGraph.tsx:41` 全课程模式 = grid 平铺前 60 个知识点（92 个截断到 60，仅一行提示），无章/节分组；focus 模式为 breadthfirst。教师端同样缺层级地图。
**改造方案**：默认按章节分组的层级视图（章节卡片 → 小节 → 知识点），关系网络为辅视图。

### 2.4 【中·数据质量】知识点命名质量（数据问题，非展示问题）
真实走查（截图 `105-teacher-essc-graph.png`、`walk2-teacher.json`）：Essential C 课程的相当一部分知识点名称是教材英文原句，如「ill keep running from that」「put break statements after every case」「int strcmp(const char *a, const char *b);」「The break statement will move control outside」。这是 3.5-C1-A 全书抽取的产物（名称=原文定位句），前端无法虚构更好的名称。
**处理原则**：展示层做截断/换行/对齐处理；名称清理属于数据质量问题，单独列为教师可执行的改进项（教师端改名工作流已存在），不在图谱重构中伪造关系或名称。

### 2.5 【低·前端展示】LessonGraph 名称/状态截断
小节局部图节点名截断 8 字符、状态截断 16 字符（`LessonGraph.tsx:230-233`），长名知识点显示破碎。

---

## 3. 教师工作台

### 3.1 【高·交互】「课程编排」打开后是「请选择版本」空态
真实走查复现（截图 `107-teacher-essc-curriculum-edit.png`）：进入 `/teacher/courses/{id}/curriculum`（未带 edition 参数）显示「当前工作区：请选择版本 / 尚未打开版本」——即使课程已有 V2 正式发布版。从教学首页「继续备课」带 edition 参数可绕过，但从 workflow tabs「2 · AI 课程规划与发布」进入即空态。
**改造方案**：有发布版时默认打开发布版；无发布版且有草稿时默认最新草稿；仅多草稿时才要求选择。

### 3.2 【高·交互】课程规划工作区三模式（自动规划/批量正文/编排发布）状态机复杂
`Teacher.tsx:88-93、424-449`：三个子模式用 `hidden` div 常驻挂载 + `analysis/plan/body_plan/editor/section/edition` 六个 URL 参数交叉驱动，`planningStarted` 状态跨 tab 记忆。从「资料审核→进入课程编排」「批量正文→导入完成跳编排」等跨页跳转都依赖参数精确传递，链路脆弱（RAG 线 3.6 验收时也发现过「路径提示混入其他课程」的同类上下文泄漏）。
**改造方案**：第四阶段把三模式拆为清晰的子路由（`/curriculum/plan`、`/curriculum/body`、`/curriculum/arrange`），共享课程/版本上下文；复用现有组件，不重写。

### 3.3 【中·交互】资料工作区侧栏步骤编号混乱
真实走查（`walk2-teacher.json`）：「1 整理教学资料 / 2 全文分析与知识审核 / **补充** 局部原文抽取 / **历史** 审核知识候选 / 3 查看已发布图谱 / 4 继续课程编排」——数字与文字标签混用，与顶部 workflow tabs「1-5」编号又是另一套。
**改造方案**：统一为一条 5 步主线（上传 → 抽取/全书分析 → 候选审核 → 编排发布 → 学情反馈），历史/补充类入口放入「更多」。

### 3.4 【中·交互】重复入口
「其他教学工具」在侧栏折叠菜单与每个工作区底部 details 各出现一次；「题目管理」「知识图谱」在导航、课程卡、workflow tabs 多处重复，无主次。**方案**：收敛为「课程上下文内一组动作」+ 全局导航一层。

### 3.5 【中·交互】错误提示缺少恢复动作
全站 `ErrorBox` 只显示文本（`components.tsx:16`）。部分页面有「重新读取」按钮，多数没有；教师遇到 409/网络错误时只能刷新整页。**方案**：ErrorBox 支持可选 retry 动作，错误文案区分「你现在能做什么」。

### 3.6 【低】Teacher.tsx 457 行巨型分发器，overview 图表逻辑与页面分发耦合，维护性差（第四阶段顺手拆分，不改行为）。

---

## 4. 学生学习空间

### 4.1 【严重·数据口径+前端展示】首页统计混入两套知识体系，口径文案失真
真实走查（`student-texts.json`）：
- 「已观测知识点 2 —— **课程共 316 个知识点**」：316 是旧全局目录（course-c，316 节点）+ 新课程（92 知识点）的合计，文案却说「课程共」；
- 「知识掌握概览」章节条形图混合两套章节体系（「一维与多维数组」「链表」「查找与排序」来自旧目录；「C语言基础：数据类型、变量与表达式」来自 Essential C）；
- 学习路径的「知识复习」任务基于旧目录知识卡（变量声明/算术运算），与新课程学习内容脱节。

**改造方案**：第五阶段把学生端所有统计/路径/图谱默认锚定到「学生当前所在课程」（结构快照口径），legacy 目录不再进入学生端默认视图；文案按实际口径改写。不修改掌握度与路径算法本身。

### 4.2 【高·交互】Legacy 演示课程死卡片排第一
真实走查（`student-texts.json`）：学生课程列表第一张卡是「C 语言程序设计（准备中）— 等待教师发布课程正文」，点「进入课程」是空 legacy 结构，永远不可用；真正能学的 Essential C 排第二。
**方案**：排序按「有已发布正文优先」；演示课程明确标记并排最后（或隐藏）。

### 4.3 【高·交互】编程练习中心空态要求手动选课
真实走查（截图 `201-student-practice-picker.png`）：学生打开 `/practice` 看到「请先选择课程，再搜索题目。」`ProblemPicker.tsx:83` 仅在恰好一门课程时自动选中；该学生有两门课程 → 永远先看到空态。
**方案**：默认选中课程上下文（侧栏当前课程）或学生最近学习的课程；无课程时引导到课程列表。

### 4.4 【高·前端展示】学习报告「提交历史」显示裸 ID
真实走查（`walk3.json`）：「93b496869c514422be6ee0b4982cbd0f →」——`Report.tsx:301-302` 直接渲染 `t.problem_id`，未解析题目标题。**方案**：解析题目名（页面已加载 problems 列表可映射）。

### 4.5 【中·前端展示】统计学术语直出
报告页：「近似置信区间 37% ~ 100%」「区间使用 Beta 后验的正态近似，尚未经过教学效度校准」（`Report.tsx`）。学生对「Beta 后验」无从理解。**方案**：改为「掌握度推断区间（基于少量提交，仅供参考）」，方法学说明放折叠详情。

### 4.6 【中·前端展示】小节页内部状态对学生无意义
- 「缺口（视频）：现有课程资源模型不提供视频，本节暂无视频」——学生无法补充资源，该行无行动价值（`SectionPage.tsx:543-547`）；
- 位置同步冲突提示写「（CAS 冲突）」（`SectionPage.tsx:407`）——内部并发控制术语；
- 学伴提示「模型按实际生成进度返回状态，回答经来源与内容校验后显示」（`LessonTutor.tsx:82`）——实现细节话术。

### 4.7 【低·前端展示】目录序号无空格（「01C语言基础」）等排版小问题（`components/Studio.tsx` LearningOutline）。

### 4.8 【中·交互】客观题练习课程选择器未随 URL 课程参数高亮（需在改造时验证 `ObjectivePractice.tsx:43` 的 select 受控值与 URL 同步）。

---

## 5. 题库与在线判题（初步）

- 客观题四类入口在 `/practice` 页内 tabs，小节侧栏只有一个「本节客观题练习 →」链接，入口层级可再理顺（第五阶段）。
- OJ 题目页 + 学伴面板 + 提交反馈的完整闭环本轮未做真实提交（避免新增 Judge0 费用与时间），留待后续阶段真实验收；页面骨架走查未见 JS 报错或接口异常（全站走查 `problems.json` 记录 0 个页面崩溃/请求失败）。
- `statusLabel` 对 7 种状态有中文映射，个别位置（`Teacher.tsx` 记录列表）存在 `label || key` 英文兜底直出风险。

---

## 6. 视觉与交互统一（第六阶段）

1. **PageTitle eyebrow 风格分裂**：「一起思考 · 自主理解」「CONNECT THE CONCEPTS」「ONE STEP AT A TIME」「COURSE STUDIO / 备课工作台」「PRACTICE MAKES PROGRESS」「教学管理」——中英混用、大小写不一。建议统一为中文小字说明。
2. **样式文件分散**：13+ 个 css（design-system/product/styles/questionBank/workspace/studentLearning/authoringWorkspace/bookAnalysis/materialsWorkspace/batchLessons/coursePlanning/picker/problemAuthoring），同类组件（Panel vs Studio 自制卡片）两端观感不一。建议抽公共 token（间距/圆角/色板/字号）收敛，不引新框架。
3. **加载态文案单一**：全站 Loading 固定「正在加载学习数据…」，与上下文无关。
4. **Empty/Error 组件能力不足**：ErrorBox 无标准 retry；Empty 无插图/引导动作规范。
5. 桌面端为主（1440px 走查正常，无 390px 专项要求）。

---

## 7. 与 RAG 线（A 线）的共享文件与接口协调清单

**必须协调的共享文件**（A 线在主工作区有未提交修改，产品线不得直接改动）：

| 文件 | 冲突点 | 协调方式 |
|---|---|---|
| `frontend/src/CourseSources.tsx` | A 线正在改引用展示 | 产品线以「新建包装组件」或「待 A 线提交后 rebase 再改」两种方式，先出方案不落盘 |
| `frontend/src/components/AnswerText.tsx` | A 线有修改 | 同上 |
| `frontend/src/pages/Chat.tsx` / `LessonTutor.tsx` / `WorkbenchTutor.tsx` / `types.ts` | A 线有修改 | 展示适配层放新文件，共享文件改动最小化并清单化 |
| `backend/app/services/chat.py` / `tutor_contract.py` / `materials.py` / `llm.py` / `adapters/*` | A 线核心改动区 | 产品线**不改**；所需调整以接口提案交付 A 线 |

**需要与 A 线协调的接口调整提案（不自行实施）**：
1. 回答正文与状态文本解耦：`chat.py` 将 `retrieval.message`、hypotheses、「通用/教材依据」标注从拼接文本改为结构化字段（如 `reply.meta.status_lines[]`、`reply.meta.basis: course|general`），历史消息保持兼容读取；
2. `warning` 规范化：`LLMUnavailable` 文案区分「面向学生的主提示」与「技术详情」，前端只展示主提示；
3. `evidence` 瘦身策略：`validated_output`、`model_error`、`model_attempts` 对学生端是否必要下发（前端适配层按 code 映射即可，但字段本身由 A 线定夺）。

**产品线可独立先行**（不碰共享文件）：展示适配层新组件、图谱层级视图、教师工作台、学生空间、视觉统一。

---

## 8. 按严重程度排序的问题总表

| # | 严重度 | 类别 | 问题 | 涉及文件 |
|---|---|---|---|---|
| 1 | 严重 | 后端接口+前端展示 | 模型失败内部错误原样透传学生 | chat.py, llm.py(A线), Chat/LessonTutor/WorkbenchTutor |
| 2 | 严重 | 后端接口 | 检索状态/诊断文本拼接进回答正文并入库 | chat.py（A 线协调） |
| 3 | 严重 | 前端展示+信息架构 | 学生图谱=旧全局目录随机 32 节点切片，与课程体系脱钩 | Graph.tsx, routes.py:382, CourseStructure.tsx |
| 4 | 严重 | 数据口径+前端展示 | 学生首页统计混两套知识体系，「课程共 316」文案失真 | Dashboard.tsx, /learning/states |
| 5 | 高 | 交互 | 教师图谱默认跳空 legacy 课程 | App.tsx(TeacherPage), Teacher.tsx, navigation.ts |
| 6 | 高 | 前端展示 | 引用/检索片段 RAG 调试风格，无页码定位体验 | CourseSources.tsx |
| 7 | 高 | 前端展示 | OJ 学伴暴露内部概念与原始 ID | WorkbenchTutor.tsx |
| 8 | 高 | 前端展示 | 教师图谱无章节层级、60 节点截断 | CourseKnowledgeGraph.tsx |
| 9 | 高 | 交互 | 课程编排打开默认「请选择版本」空态 | Teacher.tsx, CurriculumManager.tsx |
| 10 | 高 | 交互 | 编排三模式 hidden-div 状态机脆弱 | Teacher.tsx |
| 11 | 高 | 交互 | legacy 演示课程死卡片排学生课程首位 | Courses.tsx/LearningCourseCard.tsx + 排序 API |
| 12 | 高 | 交互 | 练习中心多课程时强制手动选课空态 | ProblemPicker.tsx:83 |
| 13 | 高 | 前端展示 | 学习报告提交历史显示裸题目 ID | Report.tsx:301 |
| 14 | 高 | 前端展示 | 学生图谱边类型全部误标「先修」，无先修/相关视觉区分 | Graph.tsx:89 |
| 15 | 高 | 交互 | 客观题课程选择器与 URL 参数不同步（待验证） | ObjectivePractice.tsx |
| 16 | 中 | 数据质量 | 知识点名称为教材英文原句 | C1-A 抽取产物；教师改名工作流 |
| 17 | 中 | 交互 | 资料工作区步骤编号混乱 | MaterialsWorkspace.tsx |
| 18 | 中 | 交互 | 重复入口无主次 | Teacher.tsx, layouts |
| 19 | 中 | 交互 | ErrorBox 无恢复动作 | components.tsx |
| 20 | 中 | 前端展示 | 报告页 Beta 后验等统计术语直出 | Report.tsx |
| 21 | 中 | 前端展示 | 小节页「缺口（视频）」对学生无行动价值 | SectionPage.tsx |
| 22 | 中 | 前端展示 | 「CAS 冲突」术语直出 | SectionPage.tsx:407 |
| 23 | 中 | 前端展示 | 学伴流式开关/校验话术暴露实现细节 | Chat.tsx:235, LessonTutor.tsx:82 |
| 24 | 中 | 交互 | 切课/切题需新建会话的报错体验 | Chat.tsx + chat.py 422 |
| 25 | 中 | 交互 | 学生图谱入口藏折叠菜单，与首页入口分裂 | StudentLayout.tsx |
| 26 | 中 | 前端展示 | eyebrow 中英混杂风格分裂 | 各 PageTitle |
| 27 | 中 | 前端展示 | 13+ css 文件分散，两端组件观感不一 | styles/*.css |
| 28 | 中 | 交互 | Loading 文案单一 | components.tsx |
| 29 | 中 | 前端展示 | statusLabel 英文兜底直出风险 | Teacher.tsx 等 |
| 30 | 低 | 前端展示 | LessonGraph 名称/状态截断破碎 | LessonGraph.tsx |
| 31 | 低 | 前端展示 | 目录序号无空格 | Studio.tsx |
| 32 | 低 | 代码质量 | Teacher.tsx 巨型分发器 | Teacher.tsx |
| 33 | 低 | 前端展示 | WorkbenchTutor resource_gaps 直出 | WorkbenchTutor.tsx:319 |
| 34 | 低 | 交互 | 客观题四类入口层级不清 | Practice.tsx/SectionPage.tsx |

---

## 9. 本轮未完成 / 留待后续阶段验收的事项

1. OJ 题目页真实提交 → Judge0 反馈 → 学伴分析闭环（本轮未产生新提交）；
2. AI 学伴「回答成功」场景的展示（本轮真实调用因 A 线已定位的 max_tokens 根因失败，展示改造后需在 A 线修复落地后复验成功路径）；
3. 客观题选择器同步问题 #15 的复现验证；
4. 教师端「上传 → 抽取 → 审核 → 发布」写操作全流程（本轮只读走查，避免污染验收库）；
5. 知识点名称清理（数据质量项，属教师审核工作流范畴）。

---

## 10. 下一阶段计划（待确认）

1. **第二阶段（AI 学伴交互重构）**：新建展示适配层组件（不动 RAG 共享文件），错误转译+重试、引用折叠+页码定位、课程/通用知识区分；同时输出 §7 接口提案交 A 线；
2. **第三阶段（知识图谱重构）**：层级知识地图（课程→章→节→知识点）+ 局部关系网络辅视图 + 详情侧栏 + 搜索筛选 + 关系样式区分；教师/学生两端统一；
3. **第四阶段（教师工作台）**：课程编排默认版本、子路由化、步骤编号统一、错误恢复动作；
4. **第五阶段（学生空间）**：课程卡排序、练习默认选课、统计口径锚定课程、报告裸 ID/术语修复；
5. **第六阶段（视觉统一）**：设计 token 收敛、组件规范、eyebrow/Loading/Empty/Error 统一。

每阶段完成后运行 Pytest / Ruff / Vitest / tsc / 生产构建 + 真实浏览器验收，独立提交。

**等待用户确认本审计报告后开始第二阶段代码改造。**
