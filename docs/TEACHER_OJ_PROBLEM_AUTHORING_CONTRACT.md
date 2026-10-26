# 教师 OJ 题目管理、验证发布与共享搜索契约

修订日期：2026-10-26；源码基线：`master / 5be675b`，主工作区干净。本文与 [I4契约](I4_STUDENT_LEARNING_CONTRACT.md) 共同冻结第一版三个模块的接入边界；[主路线图](PRODUCT_ROADMAP.md) 仍是唯一总体路线图。本轮只新增本文、更新原I4文档；不实现API/页面、不改测试代码/数据库/.env、不创建worktree或派工。

**标记约定：已有=当前代码；待开发=本次冻结的增量；待核实=没有本轮真实运行证据；延期=第一版不新增。** 下述草稿状态、分页参数和验证发布API均待开发，不能当作已有接口使用。

## 1. 核实结果与最小交付

依据：[实施记录](IMPLEMENTATION_STATUS.md)、[I2契约](I2_IMPLEMENTATION_CONTRACT.md)、[I3契约](I3_LESSON_CONTENT_CONTRACT.md)、[I3真实验收](I3_INTEGRATION_ACCEPTANCE.md)、[开源复用研究](OPEN_SOURCE_REUSE_RESEARCH.md)。I2/I3已验收能力不重建；历史库版本、候选状态和旧路线图快照不能替代最新提交。新库/真实服务的当前健康均未在本轮运行验证。

| 现有源码 | 可以直接复用 | 已确认的缺口/约束 |
|---|---|---|
| `models.Problem/TestCase/ProblemKnowledge` | 题面、限制、难度、公开/隐藏测试、权重和知识映射 | Problem无草稿/发布状态、无reference_code；TestCase无position/样例解释；没有题目标准解验证表 |
| `schemas.ProblemInput/TestInput` | 完整正式题结构校验 | 题目需1..30知识、3..30测试，至少1公开和1隐藏；不能保存未填完表单 |
| `api/teacher.py` 的GET/POST/PUT problems | 教师课程管理权限、私有测试读取、正式题落库/映射 | 保存直接写Problem/TestCase，并非草稿；无验证发布流程；PUT全量删建测试，已有提交/已发布引用时禁止原位编辑 |
| `api/routes.py` GET /problems | 有权题目、标题q、difficulty查询 | 最多200条、数组响应，无分页/ID/题面/知识标签搜索；Practice还在浏览器本地过滤 |
| GET /knowledge、GraphManager、ResourceManager | 可见知识目录、图管理及关联表单 | GET无搜索/分页；多个教师表单全量多选；GraphManager写入仍有course-c历史限制 |
| `api/curriculum.py` resource-catalog | 同课资源元数据、真实ID、revision | 最多每类型1000条，无搜索分页；不能把长catalog直接渲染成OJ选择器 |
| `adapters/judge0.py`、execution、judging | 核对C编译器、submit/poll、实际输出比对、CPU/内存限制、正式证据链 | /runs没有expected_output，不适合验证整题；正式Submission处理会产生掌握度/路径副作用，禁止拿教师标准解走此链路 |
| `repositories/catalog.problem_public`、judging公开投影 | 学生只见公开样例/结果；隐藏用例过滤 | 不得把teacher GET中的tests或新reference_code扩散到普通DTO/RAG |
| I2/I3与课程发布 | 教师处理候选、真实来源、选择已有题ID、整版审核发布 | I3只能引用教师输入的资源白名单；没有全题库自动推荐/自动生成正式题服务 |

当前ProblemInput：标题<=200、题面<=10000、输入/输出说明各<=2000、starter_code<=30000、difficulty=1..5、time_limit>0且<=10秒、memory_limit=16000..256000（沿用Judge0的KB单位，默认128000）；权重只允许现有四维、非负且和为1。每测试stdin/expected_output各<=20000、weight>0且<=100，测试知识标签必须属于题目标签。沿用这些正式边界，不借草稿放宽评测配置。

现有保存逻辑会将空测试knowledge_ids继承为题目knowledge_ids；后续验证快照与正式物化必须使用同一规范化规则，避免验证报告和实际失败诊断标签不一致。

第一版闭环为：**搜索已有题 → 没有合适题时新建私有草稿 → 教师维护公开/隐藏测试与标准解 → 真实Judge0验证 → 显式生成正式题 → 通过现有课程审核发布学生绑定 → 学生搜索/小节练习/真实评测 → 返回小节**。验证的是标准解对给定测试集/配置的一致性，不证明题意绝对正确、测试覆盖充分或所有学生解答正确。

## 2. 三模块职责与发布语义

- **课程编排**继续用CourseEdition/Review/Publication：I2资料候选、I3内容提案与教师审核。章节/小节顺序、先修、知识/题目/教材绑定均由教师发布；不把保存题目等同课程发布。
- **题目编写**只补齐隔离草稿、用例编辑、标准解验证、正式题物化。正式运行仍用原Problem/TestCase/Judge0；不新建评分器、OJ或运行时Multi-Agent。
- **学生中心**按I4读取当前发布结构/I3安全正文，进入原Practice。阅读、课程任务进展、正式评测通过、统计掌握度和认证是不同事实。
- “题目发布”在新编写流程中表示验证通过、生成不可变正式Problem ID；**学生可见还要求当前课程版的student绑定**。正式题已生成但未被当前版采用，教师可搜索选择，学生不能发现。没有独立Problem.published字段，不在文档中假定已有。
- 既有未发布课程的legacy资源可见规则保留并明确演示/兼容状态，不冒充审核发布；新平台学习中心不以legacy数据构建正式课程。新题草稿不入Problem，所以即便legacy按Problem枚举也不会泄露草稿。
- 新编写状态和旧题来源标记分开。老题显示 `legacy_unverified`（缺标准解验证记录），不回填“Judge0验证已通过”，不禁用I3已采用的旧演示题。既有source_type/is_demo保留。

## 3. 共享知识点与OJ搜索合同（待开发，I4直接引用）

本节是两份契约的**唯一搜索参数/分页定义**。优先扩展现有GET /knowledge、GET /problems，查询/权限逻辑放同一服务；不另造“智能题库”。所有路径加 `/api/v1`。

### 3.1 兼容和分页

- **未传page**：保留现有数组响应；GET /problems的q仍仅标题子串、difficulty仍原语义、最多200条；GET /knowledge仍原可见数组。旧Chat/OJ/图谱调用不被无提示改形状。
- **传page**：启用新分页合同。page>=1，page_size默认20、范围1..100；新筛选参数只在分页模式使用，单传page_size或新筛选却没有page返回422，不静默忽略。第一版新搜索UI一律显式page=1，不能继续依赖旧数组接口全量加载。
- q默认空、去首尾空白、最长100；单个关键词按字面子串匹配，ASCII不区分大小写，中文按子串；转义SQL通配符，参数绑定，不执行正则/用户SQL。空q给当前范围第一页；筛选条件AND，多选knowledge_ids内部ANY；去重后最多30个知识ID。
- 排序固定为q恰好命中ID优先，其余按name/title、id；分页总数先鉴权再统计、JOIN去重。改变关键词/课程/章/节/难度后回第1页，禁止把分页视为稳定内容版本。
- q、course_id、chapter_id、section_id、edition_id、重复query参数 `knowledge_ids=<id>` 或 `ids=<id>` 用URLSearchParams编码。ids用于已选项精确回读（最多100、不扩大权限），不用于加载全库。章/节筛选只在各接口下文明示支持时生效，不能把知识搜索参数直接套给题库。
- 公布版搜索可传`expected_edition_id`（须course_id），不匹配当前发布指针409；它不是教师draft的edition_id参数。教师显式draft范围须edition_id/expected_revision同时给出，并与expected_edition_id互斥；学生不能指定教师版。分页翻页若scope版本变化回第1页提示更新，不拼接混版结果。

分页data形态（不是meta；现有api.ts不透传meta）：

```text
{
  items: [...], total: integer, page: integer, page_size: integer,
  scope: {course_id: string|null, edition_id: string|null, edition_revision: integer|null}
}
```

跨课程汇总时scope各定位字段可null，结果每行仍有真实course_id；教师上下文选择器必须先选一门授权课程。total=0是空结果，网络失败/越权不是“无知识点/无题目”。明确无权限course/edition404，非法参数422，传过期期望revision409。新搜索响应no-store，用户切换清缓存，结果迟到不能替换另一课程结果。

### 3.2 GET /knowledge分页扩展

参数：page/page_size/q/course_id、chapter_id、section_id、可选ids。教师**当前草稿选择**另可传edition_id及expected_revision（同时提供），须属于同课且可管理；学生不能借此读草稿，传教师版参数403。

- q匹配KnowledgePoint的name、id或现有description。课程范围先取course_scope授权；学生只查该课当前发布成员（legacy单独标识）；教师未传edition时也按该课已发布/legacy成员，不把所有全局知识当本课。
- 传教师edition时直接在该版payload的KnowledgePoint上查询，再分页；不要求新草稿节点已落SQL，不创建正式节点。过滤Chapter/Section使用本版稳定ID及parent_id，不用同名章的字符串猜归属；章下知识在章筛选可见，小节筛选只含本节后代，不把章级知识自动分给所有节。
- chapter_id/section_id须带course_id并存在于选定快照；二者同时提供须匹配归属，否则422。没有已发布目录的legacy无可靠章/节ID时不提供这些筛选，说明范围缺失，不伪造ID。
- 每项：`{id,name,description_excerpt,course_id,chapter_id,chapter_name,section_id,section_name,persisted,is_demo}`；摘要最多200字符，未知归属null。persisted表示已有同ID的真实SQL KnowledgePoint；不代表已审核。
- 课程草稿内选择允许本版节点ID；**题目/资料等SQL外键关联只允许本课已发布/legacy范围内且persisted的ID**。草稿新节点先通过I2课程审核发布，不能仅凭同名在ProblemKnowledge里造映射。写入时复用并收紧实际同课校验，搜索结果不是写入授权。
- 同名节点用课程/章/节与说明区分，保存真实ID。已选标签跨页保留、可逐个移除；ID回读无结果显示“已失效/无权限”，阻止保存并由教师明确处理，不偷偷删掉已有映射。

### 3.3 GET /problems分页扩展：教师与学生公用正式题查询

参数：page/page_size/q、difficulty(1..5)、course_id、重复knowledge_ids、section_id；教师课程草稿资源选择可用edition_id/expected_revision，与上节同样鉴权。可选ids回读正式题ID。**此接口只查询Problem，不把私有题草稿混入学生/公共DTO**。

- q匹配标题、Problem.id、公开题面description或关联知识点名称/ID，不匹配hidden stdin/expected_output、标准解、私有验证日志。学生至少能按题名/ID/题面/知识标签搜索，不再只在前200题内浏览器过滤。
- section_id须course_id，含义为“当前选定课程版已明确关联该节的题”，从v2该节lesson.resource_links与课程student资源绑定核对；不是“碰巧同知识点”。只有v1或该节无正文关联时结果可为空并说明原因。
- 为小节寻找**尚未关联**的候选题，使用course_id＋knowledge_ids，不加section_id；添加后必须先存ResourceBinding并满足真实知识映射，再由I3编辑/生成选择。AI只从教师最多12个真实resource_refs白名单择取，不做全库自动收费推荐。
- 学生集合须先经过当前版student绑定和既有course_scope过滤，再关键词/分页/total；未发布课程沿用legacy时明确标记，不称正式课程。教师可查可管理课程的正式题，包括已生成而尚未课程绑定的题；不能跨教师课程查询。
- 分页items：原题的 `id,course_id,title,difficulty,is_demo`、description_excerpt(<=200)、knowledge_ids、knowledge_tags(`id,name`)；`publication_scope=published|teacher_only|legacy_compatibility`、`authoring_verification=passed_at_publish|legacy_unverified`。这些是拟派生字段，不是Problem现有列；passed_at_publish不承诺当前Judge0在线。
- 学生行另外给本人 `latest_submission_id/latest_status`（可null）、`has_accepted`（历史accepted且pass_ratio=1），从全量本人SQL记录按created_at/id确定，不从最近50条截断推算。保留演示/test_mock说明，不以阅读、最新失败或统计掌握度推定题目已通过。教师行不返回任意学生成绩。
- 验证用例/标准解从不进该响应，详情仍走既有GET /problems/{id}公开投影。被移出当前版的题不再被学生搜索到，知道ID也应由原资源权限拒绝，历史提交自身的读取规则另行保留。

### 3.4 私有草稿状态搜索及组件覆盖

GET /teacher/problem-drafts（第7节新增）复用同一page/page_size/q/difficulty/course_id/knowledge_ids；支持status枚举第5节。q查标题/草稿ID/已生成Problem ID/公开题面/知识名，不查标准解或隐藏数据。section_id不在此接口虚构归属；新题与小节的权威关联仍在课程编排。

| 优先覆盖页面 | 替换方式与边界 |
|---|---|
| CurriculumManager：知识节点/关系端点、资源知识映射 | KnowledgePicker按当前edition/revision搜索；正文所需结构仍可读完整有界payload，但选择器不一次铺开 |
| LessonContentEditor：生成知识/正文知识、关联题 | KnowledgePicker＋ProblemPicker；保留I3的知识1..10/资源0..12与白名单校验、已选标签 |
| ResourceManager/新题目表单、项目关联题 | 同课知识搜索；题目表单改私有draft流程，项目只换选择器，不改作品审核 |
| CourseMaterials：上传/资源知识关联 | 同课已发布/legacy知识搜索，保留I2映射与撤回例外，不用分页搜索放宽权限 |
| GraphManager：节点编辑选择、关系两端 | 搜索替超长select；写操作仍走现有保护及course-c历史边界，不趁机新建跨课程图谱编辑器 |
| Practice：学生题库 | 服务端分页/关键词/课程/知识/难度，保留题目详情、原OJ与来源query |

共享组件为拟新增KnowledgePicker、ProblemPicker及已选标签；300ms防抖、请求键含用户/作用域/参数、加载/重试/空态/越权可辨，键盘可选/取消，390px可操作。已选结果不因换页消失，不用默认渲染几百个option解决搜索。高级语义搜索/虚拟列表/专门性能工程延期；现有全局图谱探索不被禁用。

## 4. 教师页面与草稿内容（待开发）

在现有教师工作台“题目管理”下使用两个搜索页签：**正式题库**（GET /problems分页）与**编写草稿**（GET /teacher/problem-drafts）。正式题可查看私有管理详情、复制成新版、选择加入当前课程；不能直接覆盖已有提交/发布引用的题。无匹配题时保留课程/知识选择，显式“新建题目”。

草稿编辑分区：题面与约束、公开样例及解释、评分/运行配置、知识标签、教师私有标准解、完整测试列表、验证结果、发布/放入课程。公开预览只用正式公开字段，不显示标准解和隐藏测试。

```text
DraftContent = {
  title, description, input_description, output_description,
  constraints_text, starter_code, reference_code,
  difficulty, time_limit, memory_limit, weights, knowledge_ids,
  tests: [{id, stdin, expected_output, hidden, weight, knowledge_ids, explanation}]
}
```

- 以上是拟新增私有草稿体，不可原样发给现有ProblemInput。course_id在创建时固定；每用例id为草稿内StableId，tests数组是唯一顺序权威。可以增删/上下移动，公开/隐藏显式切换并确认；不是当前服务已提供单用例CRUD。
- 新草稿初值：文本/标准解为空、starter_code沿用公开C骨架、difficulty=1、time_limit=2、memory_limit=128000、weights={correctness:1.0}、knowledge_ids/tests为空；“保存草稿”不等于已验证。表单显示草稿/待验证是上述状态的UI说明，不假设Problem已有这些枚举列。
- 草稿允许题面/标准解未完成、knowledge_ids为空、0..30测试；保存校验类型/上限/同课已给ID，不要求满足完整正式结构。验证/发布须完整且通过原ProblemInput规则，参考C实现非空<=30000。禁止把reference_code塞进公开starter_code。
- description/输入输出/代码/难度/运行限制和测试文本沿用第1节边界。constraints_text<=2000、每测试explanation<=1000；草稿规范JSON上限2MiB，超限422；编译到正式description后的总长度仍<=10000，不静默截断。
- constraints_text及**公开样例**explanation在发布时确定性拼入公开description的“数据约束/公开样例N说明”段落，隐藏解释不拼入。不给Problem/TestCase加一组平行显示字段；公开样例原输入输出仍来自现有hidden=false TestCase。
- 标准解、隐藏数据/解释仅在教师私有管理通道与服务端验证使用，不进入学生详情、学习资料索引、RAG、学伴、模型提示或普通日志。样例解释由教师手写；第一版不新增AI生成隐藏用例/标准解服务。
- 所属课是Problem.course_id，知识为ProblemKnowledge。**Problem没有section/route外键**；小节关联通过CourseEdition.resources＋I3.lesson.resource_links，路线仍引用真实Problem.id。新题发布后回到课程编排显式关联，不自动改学生active路径或向所有小节广播。
- 从正式题复制创建草稿保留base_problem_id和来源标记，原题/测试/提交全保留。旧题没有标准解时显示缺失，教师另填；不能从隐藏输出“猜出已验证标准解”。

## 5. 状态、SQL边界与兼容性（全部待实现）

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> validating: 校验结构并提交Judge0验证
    validating --> validated: 全部真实测试通过且快照未变
    validating --> validation_failed: 代码或输出不通过
    validating --> draft: 服务失败/中断，保留失败记录
    validation_failed --> draft: 编辑
    validation_failed --> validating: 主动重新验证
    validated --> draft: 任意内容修改使原验证失效
    validated --> validating: 主动重验当前配置
    validated --> published: 显式发布，原子生成Problem
    published --> [*]: 只读；编辑请复制新草稿
```

- 草稿枚举：draft/validating/validated/validation_failed/published。没有独立“已审核课程”状态，学生可见由第2节课程发布决定。验证中禁止修改；服务错误不假装学生答案错误，不误置validated。
- Draft.revision定义为**内容修订号**：创建0，每次PUT内容成功+1；验证认领/报告回写/发布只改变status和指针，不另加内容revision。状态改变仍须SQL条件更新/锁保护；验证报告input_revision和内容指纹必须同时匹配，不能仅靠相同revision覆盖另一活动报告。前端轮询报告后GET草稿核对真实状态再发布。
- 新验证允许从draft/validation_failed/validated发起，原子切为validating并将last_validation_id指向本次；并发验证中/published拒绝。发布只接受当前last_validation_id的passed报告且草稿status=validated，不能从历史中挑一个已过期或已被后续失败取代的passed报告放行。
- 最小新增 **ProblemDraft**：Record、course_id、created_by、revision、status、content JSON、base_problem_id?、published_problem_id?（唯一）、published_case_map JSON、last_validation_id?、create_request_id/create_hash；创建者/request唯一约束。published_case_map是服务器私有的草稿用例→正式TestCase对应表，不进学生DTO。created_by是归因，读写仍由现有可管理课程决定，不增加陌生协作权限。
- 最小新增 **ProblemValidation**：Record、draft_id、requested_by、request_id/request_hash、input_revision、input_fingerprint、runtime_fingerprint、status、lease_until、results JSON、error_code；(draft_id,request_id)唯一。status=queued/running/passed/failed/service_error/stale；只存验证报告，不写Submission/TestResult/MasteryEvidence/TeachingActivity。
- 内容规范摘要覆盖题面、公开约束/说明、初始/参考代码、知识映射、测试顺序/输入/预期/隐藏/权重/标签及验证policy版本；runtime摘要覆盖Judge0实例标识hash、C language_id/实际compiler、与执行有关的配置，不保存或回传认证密钥。任意内容改动均回draft并清除当前通过指针，旧报告只读保留。
- 不增加Problem生命周期列，不回写旧题验证状态。published草稿不可编辑；即便旧题还没有提交，第一版新流程也用新Problem ID保护可追溯性。旧protect_resource、已有Submission禁止改题继续有效。
- tests排序在草稿中完成。最低成本发布实现：一次生成所需数量的随机唯一TestCase ID，先按ID排序，再与草稿tests顺序一一配对，并保存私有published_case_map；从而已有按TestCase.id排序的样例/评测保持教师确定的顺序，无需新增position列或改评测循环。ID不编码可猜的隐藏用例序号；旧TestCase ID完全不改，正式题不重排，顺序变化须新题版。
- 新表及I4进度由Codex统一分配后续Alembic版本，不预占具体revision号、不改冻结migration_schema_v1.py；开发库部署迁移须另获授权。本轮无迁移，也不以JSON临时文件代替生产草稿存储。
- **旧写API的明确切换**：现有POST /teacher/problems、PUT /teacher/problems/{id}仍是当前真实接口，但没有验证门槛。新流程上线时，原始直写入口返回409提示使用草稿/验证/发布，不能默默返回另一种DTO，也不能保留一个绕过验证的新题入口。先迁移ResourceManager题目分支和契约测试再切换；旧GET/正式评测/题目ID/历史课程不变，项目管理写API不受此切换影响。
- 提取/复用现有ProblemInput、知识映射及sync_resource_node的持久化逻辑；**不能直接调用带commit的save_problem后再另存published状态**。物化Problem/TestCase/ProblemKnowledge、资源图节点与草稿published指针必须在同一短事务/课程锁中提交，失败全部回滚。
- 当前validate_knowledge_ids只校验全局存在/类型，不能声称旧teacher保存已强制同课。新草稿/发布须使用course_scope本课成员＋真实SQL节点再校验，测试标签为题目标签子集；跨课选择422。GraphManager历史course-c写边界保留并标注，通用多课知识新增仍走I2审核，不顺带放宽原写口。

## 6. 真实Judge0验证的最小服务（待开发）

1. 结构不完整先422，不发网络；鉴权、draft revision/CAS和课程知识重新校验。使用现有Judge0.ensure_c确认编译器；不配置/不匹配503，保留草稿，不用mock或宿主机编译代替。
2. 验证请求202：SQL报告先落库，复用已有BackgroundTasks＋独立session的任务组织方式运行验证服务，不把标准解enqueue成学生Submission，不改现有worker的Judge0/动态改路两条处理循环。
3. 每教师最多一个queued/running验证（SQL原子保护），每草稿最多一个活动报告；过频429。调用adapter.submit(reference_code, stdin, expected_output, time_limit, memory_limit)及poll，逐例使用当前配置的C、时间/内存/网络关闭与输出比对语义；最多30测试。无需引入Judge0批量API或新的任务平台。
4. 验证成功须全部测试实际返回passed，judge_mode=judge0，原快照/权限/配置仍一致。编译失败可终止剩余但标not_run且整体failed；Wrong Answer/超时/运行错误为失败，服务异常/未知运行结果为service_error，不能写通过。按适配器原状态解释，不把超时改称Accepted。
5. 私有逐例报告含case_id、status、passed、time/memory、截断后的stdout/stderr/compile_output（每项最多4000）与truncated，不展示给学生；Judge0 token仅服务端必要持久化，不进入公开响应/普通日志。错误日志只记job ID/错误码，不打印标准解、输入输出或原始HTTP体。
6. 不持有数据库写锁等待远端；每例前后更新SQL进度/租约，租约按剩余用例与现有judge0_deadline_seconds有界计算。返回后重取draft/revision/课程权限并比较指纹；已变化为stale，保留报告但不置validated。
7. BackgroundTasks不是持久工作队列：进程中断后不自动重放可能已付费/已执行请求。GET或下次操作发现过期lease时将报告记service_error、草稿回draft；显式重新验证才建新request_id。第一版不承诺崩溃续跑/多worker零重复远端执行。
8. 发布前要求本draft当前revision对应passed报告，重新检查材料化输入、同课映射、测试和runtime摘要；ensure_c确认当前编译器/实例与报告一致。配置改变409需重新验证，当前服务不可用503；不重新批量运行、不沿用旧配置通过布尔值。

## 7. API与DTO（所有新增部分待开发）

已有教师路由Depends(teacher)，普通学生403；现有course_access对不可管理课程403，部分资源读404，不能写成已经统一。新草稿/验证接口对未知或越课ID统一404；admin管理仍须匹配显式course_id。

| 方法/路径（省略/api/v1） | 请求/响应与职责 |
|---|---|
| 已有GET /teacher/problems/{id} | 带完整私有tests的管理DTO，须course_access；仅教师详情，不作公共搜索/AI输入 |
| 已有GET /problems、/problems/{id} | 公开投影，分页增量见第3节；不返回reference_code/hidden tests |
| 拟POST /teacher/problem-drafts | `{course_id,request_id,base_problem_id?:null\|string}`，201→Draft；同创建者/同request同参数只读200，异参数409；复制源须同课有管理权 |
| 拟GET /teacher/problem-drafts | 第3.4节分页筛选→Page<DraftSummary>；不返回content.tests/reference_code |
| 拟GET /teacher/problem-drafts/{id} | 完整教师私有Draft，用于编辑/未知写结果核对 |
| 拟PUT /teacher/problem-drafts/{id} | `{revision,content:DraftContent}`→Draft，200；CAS；validating/published409；成功revision+1并使旧验证失效 |
| 拟POST /teacher/problem-drafts/{id}/validate | `{revision,request_id}`→Validation，202；同ID同快照优先只读返回报告，不重发Judge0，同ID异参数409 |
| 拟GET /teacher/problem-drafts/{id}/validations/{validation_id} | Validation，200；确认同草稿和管理权限；queued/running最多每2秒读一次，终态停止 |
| 拟POST /teacher/problem-drafts/{id}/publish | `{revision,validation_id}`→`{draft:Draft,problem_id,course_id,student_visible:false或当前规则下实际值}`，200；重复同draft/validation返回原Problem ID，不建第二份 |

```text
DraftSummary = {id,course_id,title,difficulty,knowledge_ids,status,revision,
                base_problem_id,published_problem_id,last_validation_id,updated_at}
Draft = DraftSummary + {created_by,content:DraftContent}
Validation = {id,draft_id,status,input_revision,input_fingerprint,runtime_fingerprint,
              judge_mode,progress:{completed,total},results:[...],error_code,created_at,updated_at}
```

新请求严格extra=forbid/StableId；revision>=0、request_id为8..80字符，时间由服务器UTC产生。JSON沿用{data,meta,error}；所有私有响应no-store。发布API的student_visible是物化时的实际可见规则摘要，不替代学生当前版授权查询。

写操作retry=false，结果未知先GET同草稿/报告核对。验证同ID重放在鉴权后、状态检查前匹配相同请求摘要；PUT未知结果依当前revision/内容比较，教师明确采用再继续，不自动套新revision。发布CAS/唯一published_problem_id保证合法并发只物化一次。422结构/标签错误、409版本/配置/状态冲突、429验证忙、503Judge0不可用，业务失败报告不能靠HTTP200伪称passed。

## 8. 课程编排衔接与AI边界

- 依赖顺序：I2先发布具名课程/章/节/知识ID；新题发布/旧题搜索；课程普通草稿添加真实ResourceBinding；I3选择教材、知识与题目白名单生成/编辑正文；复用submit/review/publish。无正式知识先发结构，不形成“先造题才能发布知识”的循环。
- 从题库“放入当前小节”只携带Problem.id、来源课程草稿/节定位回工作台，不自动编辑CourseEdition，更不操作学生路线。先校验课/知识/测试，再让教师明确保存关联；新增/移除/更换题目都触发现有版本及审核保护。
- 现有ResourceBinding.knowledge_ids必须与ProblemKnowledge真实集合一致；选择器相交只用于找候选，不表示可删掉题目的其他知识标签强行通过。I3生成使用的knowledge_ids须包含合法资源上下文所需知识，仍按原服务器规则处理。
- I2只抽真实结构和候选关系；I3只产小节内容与白名单链接。执行过程可作为教师编辑的explanation，或原I3提示中请求解释，不新增执行轨迹块、自动运行代码或完整课程生成器。
- 当前支持PDF/PPTX/DOCX/TXT/MD作为教学资料；有题面文本也仅作为教学候选来源，不自动成为正式OJ题。XLSX题库导入、复杂OCR、自动标准解/隐藏测试生成尚无当前代码，本版用手动创建闭环，Excel批量导入按X1后续单独实施；不把“题库资料上传”写成已支持所有格式。
- 视频模型和真实URL缺失按I3 resource_gaps报告。旧题无标准解验证记录标legacy_unverified，复用不伪造通过；课程审核可沿用既有题，历史I2/I3样本不重新开发。
- 教师固定课程顺序不删除DeepSeek答疑、RAG、guided、teaching决策、goal_routes或route_adjustments；课程与个人路径冲突按I4第4.1节明确展示，不能替教师发布自动改路或临时禁用原功能。

## 9. 后续文件白名单与依赖（只规定边界，本轮不派工）

| 负责人 | 可修改范围 | 保护边界 |
|---|---|---|
| Codex共享先行 | 新problem_authoring_contract.py/catalog_search_contract.py，前端problemAuthoringTypes.ts/catalogSearchTypes.ts；models.py新增两表、下一Alembic/schema就绪、main.py注册 | 不改初始冻结迁移；与I4进度统一协调；迁移现有库另获授权 |
| ZCode搜索/草稿独立服务 | 新services/catalog_search.py、problem_authoring.py、problem_validation.py；新api/problem_authoring.py；对应tests/test_catalog_search.py、test_problem_authoring.py、test_problem_validation.py | 不自行改routes/teacher/curriculum/lesson_content/Judge0/learning/worker/全局fixtures；挂接由Codex |
| Qoder共用搜索组件 | 新components/KnowledgePicker.tsx、ProblemPicker.tsx、teacher/ProblemAuthoring.tsx及专用样式/测试 | 不并发改App/shared types/Practice/CurriculumManager/LessonContentEditor；不能用teacher DTO给学生预览 |
| Codex接入与集成 | api/routes.py已有GET知识/题库分页分支、api/teacher.py旧题目写口切换；必要catalog持久化函数提炼；Teacher/ResourceManager/GraphManager/CourseMaterials/CurriculumManager/LessonContentEditor选择器挂接；Practice分页和I4来源集成 | 每个核心文件单一写入者；不重写正式评测/评分/路径、I2/I3审核/来源机制 |
| Qoder课程页面 | I4限定的pages/courses及测试 | 按I4 DTO实现，勿同时修改前述接入文件 |
| Codex验收 | 两契约一致性、全量回归/真实集成和后续实施状态 | 不删除旧特性分支/worktree，不把mock当真 |

同一轮若允许并行，先由Codex落共享合同/SQL兼容与挂接，再明确分配互斥文件；此处只是以后开发顺序，不代表本轮已建分支或已派工具。建议先搜索和题目草稿/验证，再接入课程选择器；I4独立页面可在合同冻结后开发，最后统一整链路验收。

## 10. 自动化、真实验收与退出条件

| 范围 | 未来必须的自动化（test_mock明确标记） | 真实验收不能替代的证据 |
|---|---|---|
| 搜索/分页 | 旧数组兼容、超过200条仍可翻页找到、字面%/_、同名/描述/ID/标签、章/节/难度/多选、total只数有权数据、草稿ID禁学生、无效选择不丢 | 浏览器实际搜索/翻页/多选移除/无结果/重试，教师与学生范围不同；390px不靠长select |
| 草稿/权限 | 半成品保存、用例增删排序、同课FK、越权403/404、CAS/重复创建、公开投影无标准解/隐藏哨兵、旧直写拒绝 | 教师保存并刷新读取真实草稿、私有预览不进入学生/资料索引 |
| 验证/版本 | C语言不符、无标准解、结构失败不发请求、WA/CE/超时/服务中断、过期报告/CAS、重复验证不自动重放、发布原子一次 | 真实Judge0：标准解全部公开/隐藏测试通过；故意错代码/错期望失败、保留草稿不发布；实测compiler/time/memory记录 |
| 历史保护 | 新版独立Problem/TestCase ID、旧提交/分数/映射保留、排序一致、已发布/有提交不原改 | 修改影响正确性的配置后旧报告不可发布，再验证新题；旧课程学生仍读旧题直到教师发布新课程版 |
| 三模块集成 | ResourceBinding/lesson链接一致、草稿不进学生分页、教师验证不写任何学生证据 | 教师题发布→真实课程编排/I3关联审核发布→学生搜索与小节进入同一题→真实正式评测→返回小节/续学 |
| 动态能力保护 | chat/guided/teaching/goal_routes/adjustments旧合同和版本回放保持；阅读/题库验证不触发证据或改路 | 原OJ动态答疑/引导/建议入口仍可用；需要外部服务的各项按独立结果记录 |

真实课程样本复用I3的4.2 while及用户DOCX；教师新题不写入开发库冒充正式课程，使用隔离账号/库。教师验证不创建学生Submission，学生试点的正式提交只由真实Judge0产生，可非AC但如实展示；标准解验证若未全部通过则新题不发布。DeepSeek/Embedding/浏览器分别按I4真实要求验收，本轮未调用；历史I3模型2成功/1拒绝不代表未来每次成功。

发布版退出要求：搜索在所有关键选择器/学生题库落地；新题草稿→真实标准解验证→正式题→课程发布→学生真实OJ返回通过；I4来源/局部图/续学、权限撤回和移动端通过；旧I2/I3及动态教学能力回归通过。实际Judge0不可用只能记阻塞，不能用test_mock或教师手工“验证通过”代替。完整双轨/学分证书、新自动课程引擎、间隔复习/独立延迟评估、Neo4j重构、高级语义搜索均延期，不删除已有动态代码。

## 11. 本轮交付记录

只创建本文、更新原I4；保留其余路线图/验收/研究和历史提交。本轮仅做源码与文档交叉检查、UTF-8/LF/链接/围栏/接口和Git两文件范围检查；不把此前347/106项回归写成本轮新验收，不调用模型/Embedding/Judge0，不运行会写数据库的业务操作。代码阶段再执行Pytest/Ruff/前端测试/build及上述真实场景，结果写后续IMPLEMENTATION_STATUS。检查后只显式暂存两份契约，提交推送Gitee，停止等待确认。
