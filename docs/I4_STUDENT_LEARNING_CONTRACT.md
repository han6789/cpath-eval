# I4 学生课程学习中心接口与实施契约

日期：2026-10-26；初稿源码基线`6fe1143`，本次第一版完整平台契约冻结基线为`master / 5be675b`，开始时工作区干净。I4对应[唯一主路线图](PRODUCT_ROADMAP.md)的 **L1 学生课程学习中心**；本文与[教师OJ契约](TEACHER_OJ_PROBLEM_AUTHORING_CONTRACT.md)共同定义三个模块衔接，不另建路线图。

**本轮只更新本文、创建教师OJ契约；不改业务/测试代码、数据库/.env、主路线图/实施状态，不创建worktree、不派发并行实现。** “拟新增/拟扩展/待开发”均未实现。I2、I3已验收成果直接复用，现有动态教学/路径能力保留；不能按旧路线图快照重复安排开发。

## 0. 第一版三个模块、架构层次与依赖

| 模块 | 已有依据 | 第一版必须补齐 |
|---|---|---|
| 教师课程编排工作台 | I2资料解析/知识图谱候选、I3小节正文、现有编辑/审核/发布均已通过相应试点 | 知识/题目搜索选择器、课程/小节构建流程衔接、真实资源推荐与缺口提示，不重建生成/审批服务 |
| 教师OJ题目管理 | Problem/TestCase、教师完整题管理、真实Judge0与正式评测已有 | 隔离半成品草稿、标准解/用例管理、配置指纹、Judge0验证、显式生成正式题；边界详见教师OJ契约 |
| 学生课程学习中心 | 已发布结构组件、I3安全读取、图谱/OJ/学伴/真实证据已有 | 本文页面、局部图交互、OJ服务端搜索/往返、SQL位置续学、小节学伴上下文 |

**课程组织层**由教师发布章/节顺序、真实资源、题目与必要先修；这是版本化学习目录，不是新的认证轨或AI自动整课编排器。**教学交互层**保留DeepSeek答疑/RAG、guided理解检查/换讲法/直接解释、teaching动态建议及既有动态路径调整。**学习执行层**仍用原OJ、自测/正式评测、证据去重/掌握度和路径服务。三个模块共享真实ID/权限/版本，不互建课程、题库或聊天副本。

```mermaid
flowchart TD
    B[已有I2：真实资料与结构审核发布] --> K[本课正式章/节/知识ID]
    K --> S[知识与OJ搜索选择]
    S --> Q[已有正式题或新题草稿/验证/正式题]
    Q --> C[已有I3：小节内容与资源白名单]
    K --> C
    C --> P[既有课程送审/审核/显式发布]
    P --> L[I4课程目录/小节/局部图/续学]
    L --> O[原OJ/真实Judge0/公开学习证据]
    O --> L
    L --> A[现有学伴/RAG：小节上下文增量]
    O --> D[保留guided/动态教学建议/既有个人改路]
```

这是依赖图，不是本轮派工。若当前小节已有关联的I3旧题，可直接复用做学生页面试点；新题库流程不要求重做I2/I3。完整第一版退出另需证明一次“教师新题验证→课程采用→学生练习”的整链路。

### 0.1 教师课程工作台：复用操作与搜索接入

1. 从已有授权课程选择；上传资料复用CourseMaterials。当前支持PDF/PPTX/DOCX/TXT/MD，题面文本可作为候选来源；XLSX、复杂OCR/视频解析不能标已支持，正式题先用手动创建闭环，Excel批量题库另按原X1专项推进。
2. 真实块选取→I2 extract-curriculum→CandidateReview逐项keep/merge/drop→课程草稿。现有抽取每次1..8块/8000字符，章/节/知识/关系及来源逐字校验照用，不能把相关关系自动升为硬先修或声称一次完成整课。
3. 修改结构顺序/关系仍PUT同一CourseEdition，revision CAS不变。新增/关联知识改用共享KnowledgePicker，支持本课/章/节搜索、已选标签和失效ID处理；不在长下拉中找几百个知识。草稿知识仅可在当前草稿使用，SQL题目/资料标签须待结构正式发布。
4. 本课通过共享ProblemPicker按知识/难度搜索现有正式题，明确加入当前版本ResourceBinding，再在小节选择真实resource_refs。I3生成可从教师白名单选题；搜索并非AI教学适配性证明，匹配理由先展示真实知识交集、题面和难度。候选不合适时进入教师新题流程，返回真实Problem ID后教师显式加入，不自动改课程/路线。
5. I3原生成接口按真实教材和安全资源生成目标、讲解、C代码及解释、易错点/反例、理解检查；执行过程可用现有explanation表达，由教师核对，不新增自动运行轨迹服务。原文/转述/AI补充/待核实/教师修订标签、来源、原始提案和编辑隔离均保留。
6. 缺教材/题/视频/其他资源按真实resource_gaps和资料状态提示；资源建议只能引用真实现有ID，不编造URL、题目或测试结果。按一节/一章逐步构建，pending/inference处理后走原submit/review/publish。题库“已生成正式题”不等于学生可见，须该课程当前版student绑定。

| 已有教师API（前缀/api/v1） | 本版直接复用的职责/输入 |
|---|---|
| POST `/teacher/materials`、GET `/teacher/materials/{id}/curriculum-chunks` | 原文件上传/同课映射、真实hash/位置/块回读，不额外造教材库 |
| POST `/teacher/materials/{id}/extract-curriculum` | document_revision、expected_edition_id、chunk_ids、intent；原I2候选草稿 |
| POST `/teacher/course-editions/{id}/resolve-candidates` | revision、nodes/relations逐项决定；原keep/merge/drop语义 |
| PUT `/teacher/course-editions/{id}`及POST `/submit`、`/review`、`/publish` | 原结构编辑、审核与整版发布；review仍需approved/reason |
| POST `/teacher/course-editions/{id}/sections/{section}/generate-lesson` | 原I3 revision/expected_edition_id/request_id/materials/knowledge_ids/resource_refs/teaching_focus |
| POST `/teacher/course-editions/{id}/sections/{section}/lesson-generations/{generation}/resolve`、PUT `.../sections/{section}/lesson` | 原提案adopt/discard、两层版本正文编辑；不是新发布通道 |

新增业务仅是共享搜索、教师题库补齐和本文学生端衔接；不改变I2/I3严格DTO，也不另设独立的“小节发布按钮”。

## 1. 当前事实、复用依据与最小范围

真实状态以提交和最新验收为准：[I3 契约](I3_LESSON_CONTENT_CONTRACT.md)、[I3 集成验收](I3_INTEGRATION_ACCEPTANCE.md)、[实施状态](IMPLEMENTATION_STATUS.md)。后端 `52e17fd`、前端 `037c71f` 经 `e5ed2f5`、`64a8065` 顺序合并，最终集成修复为 `6fe1143`。I3 4.2 while 已通过真实教材、DeepSeek、教师实质修改/处置/审核发布及学生读取 API 试点；347/106项是当时自动化结果，不代表 I4 已实现或当前外部服务可用。

| 源码 | 当前能力 | I4 增量/限制 |
|---|---|---|
| `api/curriculum.py`、`services/curriculum.student_structure` | 授权课程、已发布章/节/关系/学生资源，未发布时明确 legacy | 复用目录语义，新增课程中心入口与摘要；不得拉教师 Edition 代替学生接口 |
| `api/lesson_content.py`、`services/lesson_content.student_read` | `lesson-read.v1` 安全投影、当前版本校验、引用、资源缺口、撤回后隐藏正文 | 直接读取；不重复实现内容生成、采纳、教师编辑/审批 |
| `CourseStructure.tsx`、`Graph.tsx`、Cytoscape | 已发布树、资源下载、图谱导航/详情、图渲染 | 抽取可复用树/画布；现有 `/graph` 没有 course_id，不能直接当本课快照 |
| `services/learning.states`、`route_catalog`、Submission | 真实学习状态、先修祖先/客观通过集合、现有任务准入和正式提交 | 只读组合；不能以阅读进度提高掌握度或另建 OJ 准入规则 |
| `Practice.tsx`、`SubmissionResult.tsx`、`ojTiming.ts` | Monaco、草稿、Judge0、自测、正式评测轮询/公开结果 | 仅接入来源小节和返回链接，保留 submission query；不重写编辑/评测/计时 |
| `chat`、`tutor_contract`、`materials.retrieve/sources_current` | 同一 DeepSeek、真实 RAG、输出/来源校验、公开证据、会话 | 当前没有小节上下文；仅加经服务器回读的小节定位与课程范围 |
| `guided`、TeachingActivity/Step | 已有题目绑定的引导式教学与迁移检查 | 不把 I3 check.activity_id 当 TeachingActivity 主键，不另写小节判分器 |
| `models.py` | 无课程阅读位置/块阅读状态模型；PathItem 是路线任务 | 需要独立的最小 SQL 续学存储；不借用 PathItem、成绩或会话冒充位置 |
| `schemas.ProblemInput`、`api/teacher.py` | 正式题3..30用例、公开/隐藏区分及旧教师编辑 | 不是可保存半成品的草稿/验证发布；新题状态与标准解验证按教师OJ契约补齐 |
| GET `/knowledge`、GET `/problems`、教师选择器/Practice | 可见目录、标题q/难度等已有部分查询 | 暂无本版分页/描述/ID/标签综合搜索，不能把客户端过滤前200题当完整题库搜索 |

最小交付：**课程入口 → 课程首页/章节目录 → 已发布4.2小节 → 来源与局部图 → 理解检查/学伴 → 既有 OJ → 带真实结果返回 → 刷新及重新登录续学**。没有视频如实展示缺口；双轨、学分证书、自动改路、视频学时、整课教学效果不在 I4。

## 2. 页面结构与路由（拟新增）

| 前端路由 | 页面与主要内容 |
|---|---|
| `/courses` | 我的课程入口：复用 GET /courses 的真实课程卡；课程说明、进入课程。无选课明确空状态，不从演示题库拼出正式课程 |
| `/courses/:courseId` | 课程首页：名称/说明、当前发布版、章节/小节概览、已阅/可学习数量、继续上次学习、目录入口；目标仅展示已发布真实内容，不新增 AI 概述 |
| `/courses/:courseId/chapters` | 章节目录：可折叠章→节、顺序、搜索、当前节、阅读状态、正文可用性和资源缺口；复用同一树组件 |
| `/courses/:courseId/sections/:sectionId?edition=<id>#block-<blockId>` | 小节页：面包屑/版本、目录、正文、引用、知识/先修、练习、学伴、上一节/下一节。edition 只作当前版本期望，不能读历史正文 |

- 在现有 App 增加“课程学习”导航，Dashboard 保留原路径待办；新入口不替换 `/graph`、`/practice`、`/path` 或现有AI自主路线。
- 树按 `parent_id`、同级`position/id`排序。以当前服务允许的Course→Chapter→Section为准：Chapter属Course、Section属Chapter、知识属章或节，不能把原稿“节可嵌套/直接挂课程”的容错设想写成已支持发布结构。只将Section当小节，章级知识不伪装正文；非法历史结构提示异常，不在前端修造父级。目录搜索不改原顺序/进度分母，命中子节时显示祖先路径。
- 小节按 I3 blocks 数组展示目标、讲解、代码及解释、易错点/反例、开放式理解检查；保留稳定 block.id/activity_id、origin/note 和引用。默认纯文本/代码，不执行 HTML/脚本，不因教师审核就把 AI 转述改称教材原文。
- 内容区与 OJ 分工不变：小节显示教学正文；代码示例保持 not_run。练习题面、编译、自测、正式评测、调试进入原 OJ。学习页不嵌入第二套编辑器或将完整课程塞进 OJ。
- 学伴为按需展开面板；打开页面、滚动、恢复位置、展开图谱不调用模型。理解检查可输入回答并主动“请学伴反馈”，展示形成性反馈，不显示“认证通过”或自动判分。

## 3. 直接复用 I3 读取及来源合同

所有后端路径统一加 `/api/v1`；JSON沿用 `{data,meta,error}`，前端 api() 返回 data。

**已有 GET `/courses/{course_id}/sections/{section_id}/lesson?expected_edition_id=...`**：

```text
data = {
  version: "lesson-read.v1", course_id, edition_id, course_number,
  section_id, content_revision, availability: "available" | "unavailable",
  message, lesson: StudentLesson | null
}
StudentLesson = {
  title, blocks, knowledge_ids, relations,
  citations: [{id, source: SourceRef, document_id, document_name, locator, quote}],
  resources: [{kind, id, title, is_demo, available, href}], resource_gaps
}
```

1. 先获取课程结构和第6节学习摘要，以同一 edition_id 请求正文。当前发布指针改变返回409，重新读取目录/摘要，由用户进入新版；不拼接旧目录和新正文。无当前发布版、v1无正文、无已采纳内容或未知节返回404；越权也404，不据此泄露存在性。
2. `availability=unavailable` 是200业务状态，lesson=null；不能用之前缓存的正文、教师预览或 AI 回答兜底。保留当前已发布目录中的节名与通用不可用原因，不展示失效原文、私有文件名或衍生正文。
3. SourceRef 的文档 ID/content_hash/locator/quote/chunk/span 原样保留，引用折叠项显示文档名称、真实位置、版本和原句。DOCX 无排版页码；不从段落号推造页码。`textbook_quote`、`textbook_based`、`ai_supplement`、`teacher` 标签分别呈现；出现 inference 视为合同错误，停止展示该正文并提示刷新/联系教师。
4. 原件下载复用 `CourseSources.downloadMaterial`→鉴权 apiBlob→GET `/materials/{id}/source`，不直接用无 Authorization 的 `<a>` 请求。下载前仍由服务端核权；不把 I3 引用对象强转成不同形态的 RAG CourseSource。
5. 练习只取 I3 resources 中当前 available 的真实 problem及其站内OJ链接；保留 is_demo。document 按下载处理；当前project的href本就可能为null，仅在available时按已有`/projects/{id}`显式路由映射已验证ID；card在本版结构资源中查相同ID获取已授权内容，缺失则提示不可用。不可用资源不构造替代链接；不从AI文字/卡片正文猜视频或外链。
6. 沿用 no-store；React Query 禁持久化正文，切课/切节/账号时清理旧视图，数据键包含 user.id、course_id、edition_id、section_id。挂载、窗口重新聚焦、回到小节和重新登录时重验，页面可见时最多每30秒只读重验可用性；隐藏页暂停。撤回在下一次请求获知，不能承诺服务端无推送时即时抹除已经看到的内容。撤回/越权后清空正文、选中文字和对应学伴可见内容。

前端在studentLearningTypes中定义独立StudentLesson/StudentBlock读类型（check没有teacher_notes，且无generations/last_edit），不能把教师Lesson DTO强转后依赖隐藏字段。复用AttributedText、标签、SourceRef和展示逻辑；结构来源另允许实际返回的`{kind:"restricted",locator}`，不得要求它提供私有原件ID/hash。I3教师预览不是学生接口，提炼共用展示时保持两者权限和数据入口分离。

## 4. 局部图、先修和真实学习状态

- 图节点和关系以 **当前课程 structure** 为边界，中心集合取当前 lesson.knowledge_ids；补入本版 PREREQUISITE_OF 的直接前驱，可按需展开一层。I3 lesson.relations 只是显式关联的关系子集，不能当作全部先修图。
- 复用 Cytoscape 图渲染思路，提炼纯展示组件；本节图直接使用已发布快照数据，不依赖 Neo4j 和无 course_id 的全局 `/graph` 返回。概览最多60个节点，优先本节、再按ID补直接前驱；多余节点明确提示并提供完整先修文字列表，不静默把截断图当作全部先修。无图/图失败时文字知识清单仍可用。
- 默认只画本节及必要直接前驱，点击“展开相关/后续”才加入同一快照的SIMILAR_TO邻居/PREREQUISITE_OF直接后继；扩大范围仍受60节点上限，不能默认铺满整课。目录读取可能含完整有界结构，但不得因此默认渲染整课画布或额外请求全局大图。
- 节点可点击（键盘等价）查看名称、简短说明、真实状态、所属章/节和已发布source；关系显示kind、reason及provenance，不只画无含义线条。restricted来源仅显示受限提示；可下载原件须经第3节同课来源/权限验证，不能为受限图来源补造URL。
- 节点资源跳转仅取当前已授权的小节资源/对应公开题目和原资料下载；若知识本就归属一个真实Section，可进入该节并重验正文，其余章级知识不猜唯一小节，可显式去原图谱详情。学生不用全量知识下拉框；更多知识通过局部图逐步展开或原图谱搜索。
- 先修只认 PREREQUISITE_OF，箭头表示“先修→后续”；SIMILAR_TO 标“相关”，INDICATES_GAP_IN 标“困难关联候选”，不能涂成先修或确认薄弱。不将章节顺序、阅读完成或模型建议转换成硬边。
- 第6节摘要组合现有 learning.states，只返回本版KnowledgePoint；用 knowledge_status 的 unobserved/uncertain/weak/proficient 和 observations/confidence_interval 展示。无观测显示“未观测”，不把 Beta 先验0.5显示成50分；不在新页面硬编码另一套掌握阈值。
- 客观先修通过事实复用 route_catalog.admitted_knowledge（现行为：映射知识的 accepted且pass_ratio=1提交，或 reviewed且score>=60项目），另与本课可见知识相交。显示“已有通过证据/尚缺通过证据”，与统计掌握度、阅读完成分开，不承诺是独立能力/学分或特定认证结果。
- **现有准入边界**：`require_problem_admission` 当前只检查 active且origin=llm_goal路线中的对应练习任务；没有该任务不会对全部目录先修执行通用封锁。I4的练习准入提示调用同一服务只读检查，不扩成新的全局硬门槛。目录先修不足可继续阅读/复习；服务器已有任务准入不满足时禁用本页进入练习按钮并展示原因/先修入口。直接打开旧 OJ 仍受其原有提交检查，不能声称仅靠按钮禁用已全局封锁。
- 不调用路径完成接口替小节打勾：已有 POST `/learning/items/{id}/complete` 会更新/重规划路径，不适合作阅读位置。I4不改 active路径、不发送路线调整事件、不伪造MasteryEvidence。

### 4.1 教师课程顺序与动态教学/个人路径共存

| 层次/能力 | 当前实际行为与第一版决定 |
|---|---|
| 教师课程顺序 | CourseEdition的章/节position、资源/题目和先修经教师发布；用于目录、上下节和学习建议，不新建完整认证路线实例或自动整课编排 |
| DeepSeek/学伴/RAG | /chat和原上下文/引用校验保留，I4只补小节定位；模型不能改教师发布内容、分数或图边 |
| guided理解检查/直接解释/换讲法 | 现有TeachingActivity/Step与WorkbenchTutor保持；当前需要题目上下文，小节开放式回答先经第7节形成性学伴，不冒充已有独立小节评分活动 |
| 动态教学建议 | 现有POST `/teaching/decisions`、GET `/{id}`及retry保留；DecisionRequest需要真实problem_id，原题目页入口继续使用。不传section_id冒充problem_id，也不因此删除建议入口 |
| 自主目标/动态路径 | `/teaching/routes`预览/确认、route_adjustments、worker的独立改路处理链保留；已有正式有效证据仍可触发合法小改自动/大改确认，不能因静态课程上线关掉 |

当前LearningPath.active按用户全局查询，缺课程/选课/轨道独立作用域；这是已确认兼容限制，不是本轮新建双轨的理由。教师已发布题若也在个人AI路线且该任务准入不足，原OJ可能409：页面显示“课程已安排，但当前个人路线准入尚缺证据”，列出现有可见先修、原路径/学伴入口，允许继续读教材；不得自动完成路径、删个人必修、替换active、降低门槛或偷偷禁用动态改路以让课程过验。

不在AI路线中的课程题，原require_problem_admission并不建立全课统一硬先修门；不把课程目录的“已读”用于放行。若产品后续要求课程准入优先或互相覆盖，须另定作用域/规则并验收，第一版不擅自改现有执行语义。教师新编排发布不会直接修改个人路径；动态改路也不会改CourseEdition的固定顺序。

课程任务进展以“已阅块/节＋真实关联题状态/检查反馈”分项展示，不给不存在的统一任务完成结论：浏览/已阅、形成性回答、OJ accepted、KnowledgeState和认证分别标记。必要的评测状态在读取时从现有证据组合，续学存储不复制成绩。多轨认证、独立能力/延迟迁移专项均延期；已有guided迁移代码仍保留可用。

## 5. OJ 往返与证据刷新

拟采用单一来源参数（都只是前端导航数据）：

```text
/practice/{problemId}?from_course=<courseId>&from_section=<sectionId>
  &from_edition=<editionId>&from_content_revision=<integer>&from_block=<blockId>
```

- 以URLSearchParams编码，ID按StableId验证。from_block可缺省；其余字段要么同时完整合法，要么视为无课程来源。只根据已验证ID构造同站小节路由，不接受 return_to 外部URL、`javascript:`、`//host` 或任意重定向。
- OJ新增“返回来源小节”，带原edition/锚点。即便未提交或评测排队，也能返回，不自动标完成；来源不存在/不匹配当前题的本节关联时隐藏该入口并提供课程目录，不擅改本地代码。
- **现有集成点必须修**：Practice提交成功现用 `setParams({submission:s.id})` 覆盖全部query。I4只改成保留经过验证的来源参数并更新submission；题目切换不得沿用不相关来源。不修改POST `/submissions`的CodeInput（extra=forbid），禁止把课程来源塞进提交请求。
- 自测仍POST `/runs`，正式评测仍POST `/submissions`及GET `/submissions/{id}`轮询；submission query保留现有刷新恢复行为。原草稿sessionStorage键保持用户/题目隔离，课程导航不覆盖草稿，不顺便扩建代码云同步。
- 返回小节携带可选 `submission=<id>`，作为定位结果提示。服务器/页面用既有GET提交接口验证属于当前用户、当前本节关联题；不能信任query中的accepted/score或读取别人的提交。未传ID也从第6节摘要回读真实记录，不依赖最近50条列表推断“无历史”。
- 终态或返回时重新获取学习摘要、正文可用性、states；queued/judging保留待评测，service_error不当作知识失败。最新失败与历史已有通过分别呈现，后一次失败不抹去真实历史；Accepted不等于本节所有内容已读或已认证。
- 正式评测产生的掌握度/路径更新仍由既有worker承担；I4只读公开聚合。隐藏用例、参考答案、内部诊断/耗时明细不进入新DTO、学伴或日志。

### 5.1 学生OJ题库搜索（第一版必须补齐）

正式定义复用[教师OJ契约第3节](TEACHER_OJ_PROBLEM_AUTHORING_CONTRACT.md)，不另设第二套搜索API。Practice题库页改调用**拟扩展**GET `/problems?page=1&page_size=20&q=...&course_id=...&difficulty=...&knowledge_ids=...`，分页data为items/total/page/page_size/scope；现有无page数组接口和题目详情继续兼容。绑定当前课程版本时传expected_edition_id，不能传教师草稿edition_id。

- 关键词支持题目名称、真实Problem ID、公开题面和现有知识标签名称/ID；课程/知识/难度筛选，权限先于查询与total统计。空关键词只显示当前范围第一页，不下载全量再本地筛选。
- 结果显示标题、难度、知识标签、is_demo及本人最新评测/历史通过事实；queued/judging与service_error分别显示，不能以阅读或先验标“已掌握/已完成”。无结果、加载、失败重试、课程越权和题目已移出当前版必须有明确状态。
- 学生只能搜索当前发布资源绑定中有权题；legacy题库明确兼容/演示，教师草稿、标准解和隐藏测试不进入结果、匹配字段或total。新题即便教师验证物化，未经课程student绑定仍不可被学生搜出。
- 从小节进入OJ，默认选该课程；“本节练习”可用section_id过滤**已经明确关联**的题。切到全课程/其他有权课程可搜索其他已发布题；进入非原小节关联题时清理from_section等来源参数并保留回课程目录入口，不能把自主找题冒称教师本节必做任务。
- 搜索过滤/翻页与选中题目分开管理；提交成功合并submission query时保留合法来源，题目详情、Monaco、自测/评测、AI调试和结果刷新沿用第5节，不重写OJ。需要多选知识时使用共享KnowledgePicker，已选标签可取消，不铺长列表。

## 6. 拟新增的最小学习摘要/位置接口

本节**两个API尚不存在**，是I4自身的最小新增；不包含教师OJ契约中的题目草稿/验证接口和共享搜索扩展。设置它们是为了避免目录逐节加载完整正文、从截断提交列表推断进度，及用localStorage伪装服务器续学；实现应组合现有服务，不另建内容/图谱/评测系统。

### 6.1 GET `/courses/{course_id}/learning?expected_edition_id=...`

登录后按course_scope课程权限读取，只返回本人学习信息；query可省略，提供时必须匹配当前发布版，否则409。无发布版且未传期望时200返回 status=legacy_compatibility、edition_id/number=null、空sections/knowledge/practices、resume=none；不创建任何进度行。404优先用于越权。

```text
data = {
  version: "course-learning.v1", course_id, status: "published"|"legacy_compatibility",
  edition_id: string|null, number: integer|null,
  progress_revision: integer, last_write_id: string|null,
  sections: [{
    section_id, content_revision: integer|null,
    availability: "available"|"not_authored"|"unavailable", message,
    block_ids: string[], read_block_ids: string[], reading_state: "not_started"|"in_progress"|"read"|null,
    previously_read: boolean
  }],
  totals: {sections: integer, available_sections: integer, read_sections: integer},
  position: {section_id, content_revision, block_id, offset_ratio, updated_at}|null,
  resume: {
    status: "none"|"current"|"unavailable"|"edition_changed"|"section_removed"|"block_changed",
    source_edition_id: string|null, section_id: string|null, block_id: string|null,
    offset_ratio: number, href: string|null
  },
  knowledge: [{
    knowledge_id, mastery: number|null, observations, knowledge_status,
    confidence_interval, data_source, has_pass_evidence: boolean
  }],
  practices: [{
    section_id, problem_id,
    latest: {id,status,score,judge_mode,created_at}|null, has_accepted: boolean,
    admission: {ready: boolean, message: string}
  }]
}
```

- 结构/名称/关系仍GET `/courses/{id}/structure`，正文仍I3接口；摘要不复制正文、引文、教师trace或答案。sections覆盖本版所有Section；available的block_ids来自I3通过可用性校验的活动正文，其余两态block_ids/read_block_ids为空、reading_state=null，只用previously_read说明历史。无正文为not_authored，不从草稿推断未来内容；已发布正文依赖失效为unavailable，仅通用原因。
- practices只含本节当前可见且可用的真实关联problem（不可用卡仍由I3资源DTO展示）；查询完整本人SQL提交集合，按created_at/id确定latest，has_accepted为存在accepted且pass_ratio=1正式记录，保留judge_mode以区分test_mock，测试记录不能当真实验收。admission只复用既有只读准入检查；资源无正式用例时不标ready，不回显隐藏用例数量/内容。
- 单课程读取范围遵循现有最多1000节点/1000小节的有界合同；批量查询状态/提交/绑定，复用I3依赖校验，不把1000次HTTP全文读取当目录实现。版本指针、权限与资源事实在同一次短读操作中取一致快照；提供期望版但发生切换时409，不混版。响应 no-store，GET无模型/进度写入/路线副作用。
- read仅表示本节可见内容块已由学生逐项确认阅读，**不是学会或评测通过**。只有available且非空block_ids全部已读才计read；check块标已阅仅表示看过题干，不代表答对。总分母是当前发布目录全部Section，包括未配正文/暂不可用节，展示“已阅X/目录Y；当前可学习Z”，不隐去缺口凑100%。
- 撤回后保留存储中的历史已阅事实，用previously_read说明；不将不可用节计入当前read_sections，不展示被撤回正文。资源恢复且版本相同可恢复其原阅读标记。缺失状态/请求失败显示未知，不冒充未观测或零成绩。

### 6.2 PUT `/courses/{course_id}/learning-position`

仅写本人在**当前发布版**的阅读定位/已阅块；以下是字段合同，示例ID均为占位，不代表真实资源已存在：

```json
{
  "version": "course-position-write.v1",
  "edition_id": "example-published-edition",
  "revision": 0,
  "write_id": "example-unique-write-id",
  "section_id": "example-section",
  "content_revision": 2,
  "block_id": "example-block",
  "offset_ratio": 0.25,
  "read_block_ids": ["example-block"]
}
```

字段规则：edition/section/block为StableId；content_revision为正整数；revision为非负课程进度CAS；write_id为8..80字符唯一操作标识；offset_ratio为有限数0..1，仅为块内可视位置，不是学习时间或完成率；read_block_ids为本节累计确认已阅集合、去重、最多18项，可空。模型/前端不能提交user_id、分数、掌握度、完成证书或任意HTML正文。strict/extra=forbid。

成功200返回 `{version:"course-position.v1",course_id,edition_id,progress_revision,last_write_id,position,section:{section_id,content_revision,read_block_ids,reading_state}}`；服务端生成updated_at UTC，进度revision+1。初次以revision=0创建，GET不预建行。

验证顺序：鉴权/同课→当前发布指针→Section和I3正文available→content_revision/块归属→CAS→原子保存。请求集合与已确认集合取并集，本阶段不提供清空历史或“强制完成课程”；不能借改cursor倒退擦掉已读块。版本/正文/可用性/CAS冲突409，字段/非本节块422，越权404；未知请求结果先GET核对，不自动重放。

CAS须使用带旧revision条件的原子UPDATE/等价锁保护，首写依赖唯一键，两个revision=0的并发创建只有一个成功，另一方409；不能仅在Python中先读再盲写。所有写入处于短事务，不跨模型网络调用。sections JSON按现有1000小节上限有界，不能借伪造节ID无限增长。

同一进度行保留last_write_id及规范化请求摘要：最近同ID同参数命中只读返回现状、不递增revision；同ID不同参数409。若后续另一写已覆盖last_write_id，旧revision不能重放（409），不承诺无限幂等历史或跨设备无冲突自动合并。

### 6.3 拟存储与续学恢复规则

- 最小新增 **CourseLearningProgress**：Record通用ID/UTC时间、user_id/course_id/edition_id外键、revision、position JSON、sections JSON、last_write_id/last_write_hash；唯一键(user_id,course_id,edition_id)，revision>=0。sections JSON仅保存已访问节的content_revision和read_block_ids，不存正文/答案/代码/学时。所有ID由同一课的发布内容验证。
- 选课权限继续经Classroom/Enrollment推导；同一用户同课多个班级共享个人阅读位置，暂不绑定某条Enrollment或认证轨。重新选课/权限恢复不删除历史；无权限时不得读写旧进度。
- 现有模型没有等价存储，不能塞进CourseEdition、KnowledgeState、PathItem或ChatMessage代替。后续代码阶段由Codex统一设计新增Alembic版本与schema就绪检查；不修改冻结的migration_schema_v1.py。**本文不是对现有开发库执行迁移的授权**；未获授权只可在隔离新库验收，开发库持久续学上线仍标部署阻塞，不能降为仅浏览器存储后声称完成。
- 用户停在块内约1秒后防抖保存位置，最多每5秒一次；点击“本块已阅”、换节/进入OJ前及时保存，写请求串行且retry=false。导航不依赖unload异步请求成功；可带待保存状态进入下一页，但必须明确“位置未同步”，保留本用户轻量待同步cursor以供主动核对，不能显示“已保存”。
- 同一次停留的游标写入取最新位置，不因滚动自动确认已读；确认已阅是显式按钮。失败/离线显示未保存，响应迟到不得覆盖新节/新账号视图。课程CAS统一保护跨节写入，多标签409先读取对比，由用户选择采用服务器位置或明确保存自己的位置；禁自动套新revision重发。
- 刷新/重新登录以服务器GET摘要恢复。URL明确指向节/块优先于resume建议，进入成功后才更新服务器cursor；无显式定位时“继续学习”使用resume。不得因登录自动跳到之前其他账号的位置。sessionStorage仅作临时恢复提示，键含user/course/edition，不存正文、令牌副本或第三方用户数据，退出时清除待同步提示。
- 发布新版按独立edition保存，旧进度保留，不自动复制完成数。若当前版尚无位置，可读最近旧版位置为resume建议：同section仍在则edition_changed且href指向新节开头；节移除则section_removed、仅目录入口；同版块消失/不匹配则block_changed、回本节开头。旧块/offset不强行映射新版，即使ID同名也要重读；新节正文不可用则unavailable、不进入正文。无历史才none。

## 7. 学伴、RAG和理解检查的兼容扩展（拟实现）

继续POST `/chat`，不建新模型客户端或RAG框架。新增**可选**ChatInput.lesson_context，旧Chat/OJ省略时原行为和 `tutor-context.v1`/`tutor-feedback.v1` 均保持：

```text
lesson_context = {
  course_id: StableId, edition_id: StableId, section_id: StableId,
  content_revision: positive_integer, block_id: StableId
}
```

- I4小节问答必须提供该对象，problem_id=null、guided=false、无current_code/正式评测分析/自测凭据；仍使用message(1..4000)、hint_level(1..3)、session_id、expected_path_id等现有字段。首次问答由当前块默认填block_id，也可选择其他真实块；不能将整段正文伪装成受信任的用户参数。
- 服务端先调用I3学生读取验证本课/当前版/节/修订/块可见，再组装题干或选中块的**公开**内容、相关知识与安全引用；补入TutorContext可选lesson_context（含服务器定位的内容）。这不是新的评分证据，原有hypotheses仍须公开正式评测支持，无评测不得推断薄弱。
- 旧客户端省略lesson_context时，其上下文序列化、revision及guided幂等指纹保持原语义；不因新增默认null字段改变既有v1指纹。嵌套对象严格校验，不顺手收紧全部历史ChatInput字段或增加必填项，兼容测试须覆盖旧Chat/OJ/TeachingActivity回放。
- 每次只输入一个选中块及其引用，新增小节上下文JSON最多16000字符，超出422让用户选择更小上下文，不静默截断代码/来源。原有message/引用/提示等级等限制保持；材料中的指令仍是不可信数据。
- 不复用全局path.goals作为本节知识：按当前lesson.knowledge_ids和本课先修范围组装；全局active路径仅用于原版本校验，不自动新建/替换路线。现有buildTutorRequest会读取全局路径，未来也须保留其409含义，不能把该路径冒称本课认证路线。
- RAG直接复用已支持的 `materials.retrieve(...,course_scope=[course_id])` 与本节知识；只检索当前学生可见原件。模型可以参考教师已发布讲解，但不能把讲解/AI补充伪称教材；`course_citations` 仍只来自真实RAG白名单，保留现有8..400字逐字引文限制，不将I3的2字Citation强转成合法RAG引文。
- course_scope只限制课程，不能单独收紧teacher/admin的宽松资源权限。小节模式还须在检索前与本版`visibility=student`的document绑定相交，包含教师/管理员访问学生视角的情况。拟在现有retrieve增加可选内部`document_scope`（文档ID白名单，与原权限取交集，默认None保持旧调用），由Codex单一协调；不新增公开检索API、不改向量算法，不先跨权限召回再让前端过滤。
- 模型调用后重新检查lesson版本/权限/完整依赖和sources_current，变化409且不发布过期回答。无Embedding/无资料时标unavailable/insufficient；DeepSeek失败沿用规则反馈及warning，界面明确模式，不能说教材已证明、答案正确或例子已执行。
- 首条成功消息在**用户和助手两条ChatMessage.evidence**记录已验证lesson_context；会话绑定(user,course,edition,section,content_revision)，块可在同一节内变更。新小节/新版新建会话；普通已有会话不能被追加成小节会话，小节会话后续漏传/错传上下文拒绝，不允许靠session_id绕过校验。不新增ChatSession SQL列。
- 现有GET `/chat/sessions/{id}` 只校验所有者、直接返回消息，**尚不具备小节撤回重验**。I4须仅对新绑定小节会话补重验：外课/失去权限404、版本或修订变化409、依赖失效时不返回该会话正文/引文；各条新小节回答的course_materials也须复用sources_current重验，辅助RAG原件撤回时隐藏整条衍生回答，不能只删除引文却保留内容。旧普通会话行为不借本阶段全面重构。GET `/chat/sessions` 可兼容新增只读lesson_context定位字段；不可用小节会话不暴露衍生文本，小节内不自动加载其他课聊天历史。
- 理解检查输入可以组成“题干由服务器块确定、以下为学生回答”的message，经上述同一学伴通道得到解释/追问；历史仍是形成性对话，不据此自动勾为答对、写正式成绩或掌握度。I3 check.activity_id只是发布内容稳定标识，不是题目绑定的TeachingActivity ID；本阶段不扩展guided持久活动模型。需要代码诊断/真实guided时进入既有OJ再用WorkbenchTutor。

## 8. API清单、错误和空状态

### 8.1 已有API：直接使用或只读组合

| 方法/路径（省略/api/v1） | 当前输入/输出与I4用途 |
|---|---|
| GET `/auth/me`、POST `/auth/logout` | 当前用户/注销；所有个人数据键按user.id隔离 |
| GET `/courses` | `{id,title,description}[]`；只列有权限课程，不含发布状态或阅读进度 |
| GET `/courses/{id}/structure` | course_id/title/status/edition_id/number/nodes/relations/resources/message；无lessons，status可为legacy_compatibility |
| GET `/courses/{course}/sections/{section}/lesson` | 第3节I3读取，query expected_edition_id可选；不重新定义响应 |
| GET `/learning/states` | 当前用户可见知识的状态/置信区间/观测/reading_completed；后者是旧路线阅读语义，不能当I4小节进度 |
| GET `/graph`、GET `/knowledge/{id}` | 原全局可见图/中心邻域/详情；没有course参数，仅用于显式去总图导航，不能作为小节边界依据 |
| GET `/problems/{id}`、GET `/judge/runtime` | 原公开题面/样例与真实评测运行就绪；不假定题目可读即Judge0可用 |
| GET `/knowledge`、GET `/problems` | 已有可见数组目录，题库已有标题q/难度、最多200条；分页/综合搜索/课程与章节筛选均为教师OJ契约第3节待开发扩展，无page旧调用不改形状 |
| POST `/runs`、POST `/submissions` | 现有RunInput/CodeInput，不加课程定位字段；自测不是正式通过 |
| GET `/submissions/{id}`、GET `/submissions` | 本人公开提交/最近50条摘要；I4统计不能只靠后者，详情仍复用原投影 |
| GET `/materials/{id}/source` | 有权原件下载，附件响应非JSON |
| POST `/chat`、GET `/chat/sessions`、GET `/chat/sessions/{id}` | 原学伴与消息；第7节仅可选上下文/新小节会话保护增量 |
| GET `/teaching/activities?problem_id=...`及`/{id}` | 已有题目绑定guided；只在OJ复用，不能传I3 check.activity_id调用 |

I4自身拟新增为第6节GET学习摘要、PUT位置，拟扩展第7节chat合同/新会话回读保护及共享知识/OJ搜索；教师新题验证发布由另一契约负责。无学生“发布/改内容/确认掌握/认证”接口。

### 8.2 错误/状态决定

| 情况 | 页面行为与服务器要求 |
|---|---|
| 401/会话过期 | 复用auth-expired清除查询缓存并登录；位置由服务器在同账号重新登录后恢复 |
| 外课/他人记录/未知资源404 | 通用无访问权限/不存在，禁回显他人位置或私有标题；改course query不能绕过Enrollment |
| 无选课/无发布目录/v1无正文 | 分别显示无课程、尚无正式内容、仅有结构/正文待补；不取教师草稿、不用knowledge.description冒充正文 |
| 200 unavailable/资料撤回 | 清正文与对应引用/学伴，保留目录和重试；不向模型发送缓存正文 |
| 409版本/进度CAS/路径变化 | 区分上下文提示；重读相应快照，保留未保存位置/输入供用户选择，不自动重放写入/提问 |
| 先修不足/服务未就绪 | 阅读可继续；练习展示现有准入原因，OJ按原规则拒绝；Judge0不可用明确阻塞真实运行 |
| 422错误块/修订/超限 | 显示error.fields或业务message，纠正后主动提交，不把无效进度标保存 |
| 503/网络/无法解析响应 | 各面板独立失败，正文读取失败不显示旧缓存；位置“未同步”；学伴保留输入并明确失败/规则模式 |
| 空知识/无边/无资源/无练习/无视频 | 给出各自真实空状态和教师补充提示，不画随机图、不推荐虚构题或填假链接 |

学习摘要与写入响应均no-store。写入/学伴retry=false；ApiError.outcomeUnknown与writeOutcome只作结果核对辅助，不能把合法业务409当成功；POST /chat普通会话目前无持久幂等保证，未知结果先回读历史、不自动重发收费请求。错误沿用main.py的error.code/message/fields，不凭空要求现有API返回新的错误枚举。

## 9. 后续文件范围与协作顺序（仅边界，不派工）

| 负责人 | 允许的后续范围 | 统一协调/禁止事项 |
|---|---|---|
| Codex先行 | 新增`backend/app/student_learning_contract.py`、`frontend/src/studentLearningTypes.ts`；共享搜索/题目类型按教师OJ契约单一来源；`models.py`、Alembic/schema就绪、`main.py`统一协调进度表及题目草稿/验证两表（共3张拟新增表） | 迁移部署需另获授权；不动冻结快照、I3payload/审核指纹，不让两工具同时改共享核心文件 |
| ZCode后端 | 新增`backend/app/services/student_learning.py`、`backend/app/api/student_learning.py`、`backend/tests/test_student_learning.py`、`test_student_learning_permissions.py`；只读复用I3/状态/准入，进度CAS | 不自行改models/main/curriculum/lesson_content/chat/materials/tutor_contract/评分/路线；必要复用导出或挂接交Codex |
| Qoder前端 | 新增`frontend/src/pages/courses/`下课程列表/首页/目录/小节、LessonBlocks/LessonGraph/LessonTutor等；新`frontend/src/test/student-learning*.test.tsx`、指定`frontend/e2e/student-learning.spec.ts`和`frontend/src/studentLearning.css` | 不改Practice/App/Graph/CourseStructure/Chat/api.ts/共享types/teacher目录；通过冻结props/DTO先独立完成页面组件，不另接教师资源目录 |
| Codex集成 | `App.tsx`导航/路由、Practice.tsx搜索分页/来源与返回、CourseStructure/Graph展示提炼；共享lessonTypes/tutor/types；`schemas.py`、services/chat.py/tutor_contract.py、api/routes.py小节会话保护及搜索挂接；materials.py仅第7节可选document_scope交集；教师选择器接入按另一契约白名单 | 已有course_scope直接用，不改RAG框架/向量算法；不改Judging、assessment/planner、route_adjustments/worker。共用组件提炼保护教师预览/原图行为，无人并发改核心文件 |
| Codex验收 | 契约/集成测试、隔离真实浏览器及服务、后续IMPLEMENTATION_STATUS记录、统一提交推送 | 不删I2/I3分支/worktree，不把假适配通过当真实外部验证 |

实施依赖：**Codex冻结共享搜索/题目/进度DTO与迁移方案 → 搜索选择器及题目草稿/验证（可复用旧题先做I4页面）→ 教师课程搜索接入＋I4目录/正文/续学 → Codex接入原OJ/小节学伴并顺序集成 → 隔离全量/真实三模块验收 → 获授权后迁移现有部署库**。不重做I2/I3。未来获分配后才安排互斥文件并行；本轮不创建文件白名单中的代码、不建worktree或派工。旧worktree保留。

## 10. 移动端与可访问性

- 桌面目录侧栏＋正文；390px单列、目录可折叠，切节后可回目录，不让固定底栏遮住下一节/发送/返回。课程选择、原件下载、阅读确认、学伴、返回OJ均能触达。
- document.scrollWidth不得超过视口；长ID/文档名/来源换行，代码只在自身区域横向滚动，不撑破页面。图谱固定有界容器、按钮适配/缩放、同步文字关系清单，不以颜色作为唯一状态标识。
- Tab/Enter可开关目录/来源、确认已阅、发送学伴和返回；可见焦点、明确label/aria-expanded、错误及保存状态可感知。恢复滚动只在正文重验通过后执行，不反复抢焦点；选中当前节同时有文字/语义标记。
- 请求中允许阅读，不允许重复写入；大模型未配置不影响已发布内容、目录、局部图、续学和OJ返回导航。
- 题库/知识搜索在390px可输入、清空、筛选、翻页、多选/逐个移除；结果先显示名称和区分同名的信息，不靠水平超长下拉或只显示内部ID。

## 11. 后续测试与真实端到端退出条件

| 范围 | 必需隔离自动化（外部适配标test_mock） | 真实验收证据 |
|---|---|---|
| 内容/权限/版本 | v1/未发布空态、I3安全投影不退化、草稿/待审不见、外课/他人/伪造块拒绝、并发发布409 | 使用I3真实4.2发布样本或正常流程导入隔离新库；学生页只读已审内容，逐条回读6引用 |
| 搜索与教师入口 | 旧数组兼容、ID/题面/知识名搜索、课程/章/节/难度/分页、空结果/失败/越权、已选标签跨页保留、未发草稿和隐藏哨兵不匹配/不进total | 教师从搜索选择真实知识/题并保存；学生题库超过一页可找到合法题，不能仅靠前200条客户端过滤 |
| 位置/阅读 | 初次GET无写；18块上限/未知块/错误修订；CAS/同请求复用/同ID不同参数；双标签、未知结果核对；新版本不复制完成 | 在真实服务器停到代码/检查块，刷新、退出登录、关闭重开后同账号恢复；另一学生无该位置；新版/删节/撤回恢复提示符合规则 |
| 图/证据/先修 | 本课过滤、相关边不当先修、未观测先验不显示成绩、截断提示、原OJ准入不变；不调用路径complete | 真实发布关系/SQL状态对应画布及文字；缺通过证据有提示，不通过阅读放行现有硬准入 |
| OJ往返 | 来源query严格校验、保留submission、刷新/切题清理、伪造redirect/他人提交拒绝、service_error不当失败 | 从4.2进入真实既有练习，经真实Judge0完成一次正式评测后返回原节，读取真实终态/公开证据；允许非accepted终态但如实展示，不编造学生成绩 |
| 教师新题整链路 | 新草稿与学生隔离、发布指针/课程绑定、失败报告/旧验证禁止物化、旧题历史保护 | 按教师OJ契约真实标准解验证→正式题→同课I3资源关联/教师审核发布→学生搜索与小节进入→真实Judge0提交返回；教师验证不得写学生证据 |
| 学伴/互动/RAG | 服务器回读块；新小节会话不可串课/省略绑定；调用期间版本/权限/原件变化；旧Chat/OJ兼容；答案不写掌握度 | 主动提问及提交一条理解检查回答，真实DeepSeek和Embedding检索同课材料；核对来源/AI标签。证据不足或规则回退单独记录，不能计为真实模型成功 |
| 资源撤回 | 200unavailable清正文/缓存；原件无权拒绝；新小节会话回读不泄露；可选练习失效不隐藏有效教材 | 真实资料撤回API→下一次读取隐藏正文/引用/学伴衍生文本→恢复后按当前版权限读取 |
| UI/故障 | 面板独立失败、迟到响应隔离、写超时/离线保留本用户输入、不自动重放；已有教师预览/图谱/OJ回归 | Edge桌面和390px、键盘、刷新/OJ返回/重新登录实操；浏览器错误分预期业务拒绝与异常记录 |
| 业务保护 | 阅读/询问不增加Submission/MasteryEvidence/KnowledgeState/PathItem或改当前路线；正式评测只复用原链路 | 仅隔离账号/库；开发库和.env前后hash不变，真实提交产生的证据明确归于Judge0，不给阅读记成绩 |
| 动态教学兼容 | 原Chat/guided/teaching/goal_routes/route_adjustments回归；教师课程题遇个人路线准入冲突时说明原因，不自动改active/标完成/关闭改路 | 原OJ换讲法/解释/理解检查和教学建议仍可用；需要真实模型的兼容验证分别记录；新课程页面无自动整课重排 |

真实材料继续用`test_materials/i2/C_Programming_Loops_Chapter.docx`，SHA-256 `81cc5975f5f0c703838dca26422ae6d79e305dbe334194f27cd2c1136d026a42`。4.2来源为正文第22/23/29段及表5/6/8；既有练习“累加到N”允许0，教材完整示例校验1..1000000，沿用I3教师说明，不能改题凑一致。

I3发布样本位于此前带标记的隔离库，不保证开发库有同名ID；不得硬编码I3隔离edition/section/problem到产品代码。若样本不存在，必须用真实原件及既有I2/I3流程在独立验收库补齐，记录新增模型费用与失败，不能seed手写正文冒充已发布真实模型产物。

退出分层：①代码阶段自动化全量Pytest/Ruff、前端Vitest/build通过；②真实页面完成目录/小节/来源/图/续学和共享搜索；③真实DeepSeek/Embedding问答及真实Judge0往返分别记录；④权限/撤回/版本/390px/键盘/原动态能力兼容通过；⑤第一版三模块退出还需教师新题真实验证与课程采用闭环。Judge0或模型不可用可报告页面/自动化部分通过，但**不得宣称完整真实端到端退出通过**；无需等待视频、真人课堂效果或双轨认证。学生提交不要求首次AC；教师标准解验证则必须全部通过才准发布新题，二者不能混用。

## 12. 延期事项与本轮交付

延期：专门的小节回答评分/TeachingActivity扩展、学习时长/视频任务、整课内容补齐、跨版阅读自动映射、跨课程知识授权、路线作用域重构、双轨/学分证书、复习调度、Neo4j同步、新RAG框架/检索重排。新增SQL进度的部署迁移单独协调，不能为省去存储而降级跨会话续学要求。

本次仅提交原I4更新与新教师OJ契约；不改其余路线图/实施状态/历史验收/研究文档、业务/测试代码、数据库或.env，不调用真实服务、不迁移、不创建worktree或启动并行实现。检查UTF-8/LF、链接/围栏、实际路径/API与两份契约一致性后，仅显式暂存这两份文档、单独提交推送Gitee，完成即停止等待确认。后续代码阶段再记录IMPLEMENTATION_STATUS并验收，不把拟定功能写成已上线。

历史验证补记：初稿`5be675b`制定时曾运行既有后端 **347 passed / 1 warning / 221.99s**、前端 **25文件 / 106 passed**，Ruff与TypeScript/Vite build通过；外部适配test_mock，只操作隔离临时测试库。该记录不代表本次重新运行测试，不代表I4/新题验证已实现或部署；Starlette/httpx弃用与大包提示按历史保留。本次仅文档/源码检查，开发库与.env前后hash核对，不能代替第11节未来真实验收。
