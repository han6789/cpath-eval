# I3 小节教学内容生成、编辑与审核发布契约

日期：2026-10-25；源码基线：`master / e01abf6`，开始时工作区干净。I3 是用户本次指定的阶段名，对应 [主路线图](PRODUCT_ROADMAP.md) 的 **C1 小节内容构建**，不恢复旧计划的阶段编号，也不另设路线图。I2 已通过最小单章试点，依据见 [I2 验收记录](I2_INTEGRATION_ACCEPTANCE.md)；不能据此认定内容生成已经存在或模型每次成功。

**本文只冻结待实现合同。本次只新增本文，不改源码、不建表、不迁移、不调用 AI，也不派发并行任务。** 下文明确区分已有 API 与拟新增 API；新字段和约束均须后续实现及验收，当前服务不会接受它们。

执行补记（2026-10-25）：上述为合同制定时的基线说明。后端 `52e17fd`、前端 `037c71f` 已集成，本文所列新增 API 已实现；真实通过、失败及未验范围见 [I3 集成验收记录](I3_INTEGRATION_ACCEPTANCE.md)。本次集成只补明生成记录的输入快照字段和学生引用投影，不改变既有审批生命周期。

## 1. 已有依据、缺口与本阶段范围

| 源码依据 | 已有能力 | I3 需要的增量 |
|---|---|---|
| `backend/app/models.py` 的 CourseEdition/Review/Publication | JSON payload、草稿 revision、审核记录、课程当前指针；状态 draft/in_review/approved/rejected/published | 将小节内容纳入同一版本快照；不另建 LessonPublication 或第二套审批 |
| `backend/app/course_contract.py`、`services/curriculum.py` | 严格 `course-ontology.v1`、SourceRef、结构/真实资源校验、完整 payload＋资源审核指纹、原子发布 | 显式 v2 内容合同、来源/内容发布校验及安全投影；不能把结构 description 当小节正文 |
| `services/document_parser.py`、`docx_parser.py`、`api/course_extraction.py` | PDF/PPTX/DOCX/TXT/MD 分块，教师回读真实 chunk/locator，DOCX 无排版页码 | 复用同一原文和定位，不再解析出另一套教材 |
| `services/course_extraction.py`、`adapters/llm.py` | 有界同步 DeepSeek JSON 调用、逐字引文、模型等待后重验、课程锁、候选处理 | 新增内容生成器，引用同一校验原则；I2 抽取接口继续只做图谱候选 |
| `services/materials.py`、`course_scope.py` | SQL 原文/向量、同课权限、资料公开及当前课程 student 绑定、RAG 来源失效校验 | 沿用原件 RAG；内容生成不放宽私有检索，不给 AI 另建检索图或向量库 |
| `api/curriculum.py`、`repositories/catalog.py` | 教师资源目录、公开题面/样例投影、既有课程编辑/送审/审核/发布 | 模型仅能选择服务器提供的真实 ID；隐藏测试、私有答案、评分内部信息不进生成上下文 |
| `frontend/src/pages/teacher/`、`curriculumTypes.ts`、`api.ts`、`writeOutcome.ts` | 同一教师工作台、候选核对、版本历史、结果待确认恢复 | 增加小节内容编辑/来源预览；共享合同由 Codex 单一协调 |
| `CourseStructure.tsx`、`services/guided.py`、学伴/OJ | 已发布结构、引导式形成性活动、真实评测入口 | 预留当前已发布小节读取及稳定活动 ID；不复制 guided、不新建学生学习中心或成绩通道 |

最小交付为：第四章 **4.2 while 循环：先判断再执行** 的真实材料选块 → 内容提案 → 教师明确采纳并编辑 → 既有课程送审/审核/发布 → 学生读取 API。先完成该节再扩展其他节；文中的 DTO 样例不是预先生成的教学结果。

## 2. 存储、版本和旧客户端兼容

1. **继续用 CourseEdition.payload JSON**，不新增 SQL 表/列。为含内容的草稿引入 `course-ontology.v2`：保留 v1 的 nodes、relations、resources、extraction 语义，新增必填 `lessons: Lesson[]`。每个 Section 至多一份 Lesson。原 v1 不接受 lessons，不把新字段偷偷塞入 v1。
2. 旧 v1 历史 payload、审核指纹、I2 event_key 不回写、不补空字段。验证器同时读 v1/v2；按原版本规范化，v1 的 model_dump/指纹语义保持原样。仅第一次成功保存内容提案时，将**目标 draft** 升为 v2；模型失败时连版本号也不改变。此为 JSON 合同演进，不是数据库迁移。
3. 课程 origin 沿用 `teacher` 或既有 `extraction_candidate`，不新增 lesson_candidate 数据库状态。新普通草稿仍由现有 POST editions 创建，基于当前发布版完整复制；I3 试点要求已有 CoursePublication，避免 legacy 资料公开窗口。
4. v2 新草稿复制时保留既有内容、稳定 ID 和来源；I2 再抽取/候选合并、结构编辑也必须保留 lessons。移除仍被内容引用的 Section/知识点/资源应校验失败，不能静默清空正文或重映射教学事实。
5. 同一 `edition.revision` 保护整个草稿；`lesson.content_revision` 从 0 开始，每次成功采纳/保存正文加 1。生成/舍弃提案不增内容版本，但增 edition.revision。块重排和普通编辑保留 block.id；重新采纳整节提案产生新的块 ID，不承诺自动迁移未来学习进度。
6. v2 全量 PUT 的 lessons 必须与服务器现值完全一致；改变小节内容必须走第6节专用接口。v2→v1 降级、遗漏 lessons、伪改生成记录均拒绝，不让旧客户端覆盖新内容。POST editions 基于 v2 当前版时，若显式传入 v1 curriculum 也必须409；省略 curriculum 则按原逻辑完整复制。已有 I2 extraction trace 的不可伪改规则保留。
7. 整个课程版本一起送审和发布，**不设独立的小节审核通过/发布开关**。in_review/approved/rejected/published 均不能改内容；修订须按当前发布基线新建普通草稿。驳回不原位重开、不自动复制旧审批。重复 publish 历史版仍只读返回，不重激活旧指针。

兼容实现须由 Codex 统一修改解析入口和共享类型；不能简单给所有 v1 增默认 lessons 而改变已审指纹。旧读者可继续使用不返回正文的 `/courses/{course_id}/structure`；本阶段不改变其响应合同。

## 3. 内容 DTO（拟实现）

沿用 StableId、Pydantic strict/extra=forbid；字段不能由两个工具分别扩展。UTC 时间由服务器产生，前端不指定作者、可信状态或审核结果。

### 3.1 Lesson 与最小可展示文本

`Lesson` 的教师 DTO：

| 字段 | 类型与约束 | 权威/含义 |
|---|---|---|
| version | `lesson-content.v1` | 内容子合同，与课程 v2 分开标识 |
| section_id | StableId | 指向本版真实 Section；不以标题文字匹配或自动创建小节 |
| content_revision | 非负整数 | 服务器维护；0 表示尚无已采纳正文 |
| active_generation_id | StableId 或 null，只读 | 当前正文依据的 adopted 生成记录；初始为null，采纳后指向该记录，普通手工编辑仍保留，不允许删掉依赖来绕过公开检查 |
| title | 1..200 字符 | 课程小节标题初值；生成器不能改目录节点名称 |
| knowledge_ids | 1..10 个不重复 StableId | 本课程草稿内真实 KnowledgePoint；允许教师显式选同课关联知识，不要求机械等于 Section 的直接子节点 |
| relation_refs | 0..20 个 `{source,target,kind}` | 必须逐项存在于本版 relations，端点在 knowledge_ids；不新写图边、不改先修 |
| citations | 0..32 个 Citation | 正文可引用的真实原件索引；ID 在本节唯一 |
| blocks | 按数组顺序的 0..18 个 Block | ID 在本节唯一；0 块仅用于尚未采纳的提案容器，不能作为已发布小节正文 |
| resource_links | 0..12 个 ResourceRef | 去重；只引用本版真实资源，不存模型提供的 URL 或标题 |
| resource_gaps | 0..12 个 Gap | 服务器根据所选/可用资源计算，不能用假链接填满 |
| generations | 0..8 个 GenerationRecord | 教师专用，保留接受的原模型内容、输入快照和处置；不直接接受全量 PUT 改写 |
| last_edit | `null` 或 `{actor_id,at,reason,edition_revision}` | 服务器记录最后一次正文保存；原生成结果可与编辑后正文对比，不宣称具有逐键编辑历史 |

所有**面向学生的文字/代码**使用 `AttributedText`，避免一个代码块把教材代码和 AI 解释混成同一种来源：

```text
AttributedText = {
  text: string,
  origin: textbook_quote | textbook_based | ai_supplement | inference | teacher,
  citation_ids: StableId[],
  note: string
}
```

- `textbook_quote`：原文摘录；text 必须与至少一条引用的 quote 完全相等，保留代码换行/缩进，不把拼接/改写称作逐字引文。
- `textbook_based`：有教材依据的 AI 转述/归纳，至少一条真实引用；界面标“据教材编写（AI 转述）”，不展示为教材原句。引文真实不等于转述正确，语义仍须教师审核。
- `ai_supplement`：AI 举例/补充，可无 citation；不能伪称教材有此内容。生成记录仍保留所用真实教材与资源，不允许无材料的自由生成冒充本阶段成功。
- `inference`：未经证实的推测，必须有 note；只在教师草稿中出现，任何学生公开字段仍为 inference 时禁止送审/发布。教师须删除，或实质核实/修订为有依据的转述、明确补充或教师自编，并填写理由；不能仅改一个“可信”开关。
- `teacher`：教师自编/修订；可附真实引用，不能冒充原文。原始生成内容及模型归属仍保留在 generations 中。

常规 text 1..2000 字符、code text 1..6000、note 0..500、citation_ids 0..8 且不能悬空；原文/转述类 citation_ids 至少1。更新任何公用文本时必须保留/重选其 origin，不因教师点了保存就全部改称教材原文。

### 3.2 块类型与关联资源

公共字段为 `{id:StableId,type:下列枚举}`，顺序只由 blocks 数组决定，不另存相互冲突的 position。

| type | 专有字段 | 发布时最低要求 |
|---|---|---|
| objective | `body:AttributedText` | 至少1个可观察的学习目标；不声称已掌握或已获学分 |
| explanation | `body:AttributedText` | 至少1段讲解 |
| code | `language:"c"`、`code:AttributedText`、`explanation:AttributedText`；只读 `execution_status:"not_run"` | 至少1例，明确 C11/片段或完整程序；代码与解释分别标来源；不声称编译/评测通过 |
| pitfall | `mistake:AttributedText`、`correction:AttributedText`、`counterexample:AttributedText|null` | 至少1个易错点；反例若为代码仍仅展示，不执行 |
| check | `activity_id:StableId`、`mode:"open_response"`、`prompt:AttributedText`、`teacher_notes:string`（0..2000） | 至少1个理解检查；activity_id 服务器初建并保留；teacher_notes 始终教师专用 |

每次正文保存/采纳必须有目标、讲解、代码、易错点和理解检查这五类；如果材料不足以完成，拒绝假造完整小节，提示补选/教师编写。理解检查是**内容定义**，本阶段不记录学生回答、判分/完成或写 TeachingActivity/Step；L1 后续对接既有 guided 的入口、形成性记录与上下文，不在这里再设计执行器。

教师预览与后续学生渲染按纯文本和代码处理这些字段，不接受原始HTML、脚本或模型自动外链；Code保留原始换行/缩进，教师专用字段不混入学生预览模式。

`ResourceRef={kind:"problem"|"project"|"card"|"document",target_id:StableId}`。服务端核对本版 ResourceBinding、同课/知识映射及 visibility；模型上下文只含教师选中的、已由 SQL 确认且与所选知识相交的资源。正式练习仍通过原题公开 DTO 取题面/公开样例；不向模型发送隐藏 TestCase、参考答案、作品私评或学生证据。学生响应中的 title、is_demo、available、href 由服务器从真实记录生成；OJ 链接沿用 `/practice/{id}`，原件下载沿用资料 source API。

`Gap={kind:"exercise"|"video"|"file"|"material",reason:string[1..500]}`。没有关联练习时说明“本节尚未关联可用练习”，不能推断整个系统无题；最小试点验收仍须补足至少一道真实既有练习。**现有 Resource 模型没有 URL/视频字段**，本阶段不新增 video 类型，不从任意卡片正文自动提炼可用视频 URL；video 明确缺失。教材候选练习没有正式 ID 时也只算缺口，不自动创建题或测试。

### 3.3 来源与生成记录

`Citation={id:StableId,source:SourceRef}`，source 必须为 document，保留现有 reference_id、revision、locator、quote、chunk_id、char_start、char_end。I3 新内容的 revision **必须是原件 content_hash**，quote 2..500 字符、chunk/span 必填；不新增 trusted=true 作为真假权威。Citation不另存page字段，位置以真实locator展示；既有chunk中的DOCX page=null，定位到正文段落/表格行；PDF/PPTX页/幻灯片号也来自解析结果，不能由模型填写。旧 v1 来源的 updated_at UTC 兼容逻辑不受收紧影响。

生成模型仅返回 `{key,chunk_id,quote}` 形式的引用及局部块 key；服务器复用 I2 逐字定位规则，补入实际文档 ID/hash/locator/span，并生成稳定 citation/block/activity ID。教师增加新引用也需通过同课原文校验，不能只填一个文件名/网址。参考对象不存在、原件 hash 不同、片段/字符区间不符均不能保存成有效来源。

`GenerationRecord`（只读服务器字段）：

```text
id, request_id, request_fingerprint, version="lesson-generation.v1",
edition_id, section_id, input_edition_revision, base_edition_id,
previous_content_revision, created_by, created_at, model, prompt_version,
inputs[{document_id,document_revision,chunk_ids}], context_fingerprint,
materials_fingerprint, teaching_focus（原请求教学重点，默认空、最多500字）,
knowledge_ids, resource_refs（含生成时的服务器资源版本摘要）,
candidate（校验通过的原模型提案，含 blocks/citations/关联 ID/warnings）,
disposition=pending|adopted|discarded, decided_by?, decided_at?, reason
```

`materials_fingerprint` 是全部所选块的真实内容、位置、章节、页码及文档 ID/名称/hash 的服务器摘要，不限于最终被引用的子串；`context_fingerprint` 还覆盖小节、所选知识/已有关系、安全资源快照和 teaching_focus。模型返回后、采纳及送审/审核/发布前均重验完整上下文。学生读取重验教材完整输入与当前公开依赖；可选练习/卡片撤回单独标不可用，不连带隐藏仍有效的教材正文。两字段不接受教师或模型写入，不新增数据库列；v1 历史不回填。尚未发布的特性分支 v2 草稿若缺该字段须重新生成，不能伪造摘要放行。

candidate 的正文不可被编辑接口改写，教师修改保存到活动正文 blocks；因此仍可对比“模型原产物”和“本版教师定稿”。每节至多一个 pending 提案，生成不会覆盖现有正文；必须先采纳/舍弃再生成下一次。每节最多8条记录，达限422，不自动删除历史或换新 request_id 绕限；更大规模归档另行设计。v2 payload 总序列化上限1MiB（v1 不追加该限制）；生成提案上限128KiB。该有界设计服务首个小节试点，不承诺无限草稿编辑历史。

模型输出 `GenerationOutput` 的必填顶层字段固定为 `version="lesson-generation.v1"`、title、knowledge_ids、relation_refs、citations、blocks、resource_links、warnings（0..8条，每条最多500字）。citations使用上述局部`{key,chunk_id,quote}`；blocks使用第3.2节字段，但以局部key替代id，并禁止activity_id/execution_status。AttributedText.citation_ids此时引用局部citation key，入库时服务器统一映射真实ID；知识/关系/资源仍只能选择输入白名单中的真实ID。禁止额外顶层字段、重复key、悬空引用。生成缺少五类最小块时502，不保存成看似完整的提案。candidate保存的是经上述校验及服务器定位/ID映射后的模型内容，不包含模型自造的权威字段。

## 4. DeepSeek 上下文和生成落库边界

1. 教师先保存课程草稿，选择目标 Section、1..10个同课知识点、1..2份真实教材资料及总计1..8块/8000字符、0..12个资源引用。块在每份文档内按真实 position 排序；资源 ID 和输入材料必须在本课程，不从跨课可管理权限推断可共享。至少一份教材和非空原文是硬前提。
2. 服务端组合实际小节/知识描述、**已有关系**、选中教材和经过安全投影的真实资源。材料以外的resource_refs须已有本版student绑定；Problem只用公开题面/公开样例，不使用参考代码、隐藏测试、weights或评分内部字段；卡片/项目最小上下文仅ID、标题、公开描述及知识映射，不把任意Resource.content或rubric全文当安全文本。资料文字/教师补充说明都是待分析数据，不能改变系统约束；不能输入 `.env`、学生成绩/对话、教师私有答案、隐藏用例。完整模型用户上下文序列化上限24000字符，超限422提示缩小选择，不静默截断题面/代码/引用；模型Schema和系统指令另计。
3. 复用 `adapters.llm.complete`，JSON 输出、一次调用60s、最多6000输出token；不另建客户端、Agent 或收费自动修复循环。模型输出只含第3节的候选字段，不能指定作者、审核状态、execution_status、href 或正式图谱修改。非法字段/伪造资源/引用/ID/截断输出返回502或适配器已有503，不能用模板或教师手写内容冒充模型成功。
4. 最小实现采用**教师显式选块**，不把现有 RAG top-5 当作完整小节教材。`materials.retrieve` 当前仍要求资料 published/indexed/可访问，不能为教师私有生成放宽它或借其 teacher 身份绕过 student 绑定。原件检索、Embedding、`sources_current` 继续复用；本阶段不新增自动检索 API，不把生成的 AI 正文反向索引成“教材原文”。后续需补召回时先复用既有已授权结果、由教师确认输入块，不引入新 RAG 框架。
5. 模型等待前结束读事务；返回后重新检查课程权限、draft/revision/base、Section/知识/资源、原件 hash 和块内容。加既有课程锁后再检查 request_id 与快照，成功才原子保存一条 pending 提案并增加 edition.revision；失败不升级 v2、不落半节、不改任何正式图或旧发布内容。
6. request_id 在 edition＋section 范围幂等。相同 ID/相同规范化请求命中已有记录，先鉴权，再只读返回其所在 Edition 的实际状态（即使已采纳/舍弃/发布）；不再付费、不重开草稿。同 ID 不同参数409。无已完成记录才校验旧 revision/base 并调用模型。模型后课程锁及二次查找使合法并发结果只保存一份；不承诺多 worker 零重复模型调用/费用、持久任务或崩溃续跑。
7. 模型原始提案与 active 正文分离：必须显式 adopt；网络超时先 GET 同一 Edition，按 section_id/request_id/fingerprint 查记录，不认领最新课程版本、不自动换 revision 重放。没有记录不代表收费请求没执行；重试由教师明确操作。更换材料/指令使用新 request_id 并重新确认费用。

## 5. 教师审核、来源可见与正式发布

```mermaid
flowchart LR
    A[已有当前课程→普通草稿] --> B[真实教材＋资源生成提案]
    B --> C{教师处置}
    C -->|discard| A
    C -->|adopt| D[编辑正文／来源／关联]
    D --> E[既有 submit]
    E --> F{既有 review}
    F -->|驳回：旧版只读| A
    F -->|通过| G[既有显式 publish]
    G --> H[当前版本学生安全读取]
```

- pending 提案、公开字段中的 inference、无来源的 textbook 类型、未满足最小内容、悬空引用均阻止送审。模型提案类型/字符范围可程序校验；教学正确性、解释深度、例子范围与先修语义由教师审核，不能把置信度当审核。
- submit、通过 review、publish 都重验小节及来源/资源；审核指纹必须覆盖 v2 **完整 payload**、所有正文/理解检查、active_generation_id 对应输入及活动正文引用依赖的文档事实、所关联题目/资源的版本。历史提案仍包含在payload指纹中，但不把未采用/已替换提案的所有私有输入变成活动正文依赖。继续沿用源资源 UTC 指纹与原件 hash 语义；审核后正文/文档/题目变化不能沿用旧批准。缺失依赖的指纹不能只靠“lesson已审”布尔值放行。
- **资料隐私是内容依赖，不只是引文链接。** 生成可在教师私有原件上进行，但发布活动正文前，其采用的生成记录的全部输入文档以及教师新增 Citation 文档都须在本版 resources 有 student 绑定、同课、published/indexed、当前 embedding_space 有效、内容 hash 仍一致。不能只隐藏引用而把由私有答案衍生的正文照发给学生；废弃提案的私有输入仅保留教师历史，不作为活动正文公开依赖。
- 复用 I2 两层发布：已有课程当前版仍保留 teacher 绑定 → 教师为允许公开的原件建索引/资料公开 → 在内容草稿中明确改为 student 绑定 → 一起送审发布。禁止自动修改文档 published/visibility 来帮模型过验。含教师答案的混合原件不能直接开放整件下载；需教师提供独立可公开材料，自动识别/脱敏不在本阶段。
- 代码示例只读展示，`execution_status=not_run`；编译/运行只可另行经真实 Judge0 验证，不能在宿主机试跑或无证据标通过。本阶段不增加示例执行服务、不生成隐藏用例；题目/掌握度/路线算法不改。
- 课程内容审核不是学生认证；理解检查定义、阅读和 AI 内容不能写 Submission、MasteryEvidence、KnowledgeState、证书或学分。课程图谱关系只引用既有结果；需要改图谱仍回原课程/I2 审核流程。

## 6. HTTP 接口和前端处理

统一前缀 `/api/v1`。普通 JSON 沿用 `{data,meta,error}`；资料 source 返回原二进制附件。`Edition` 指现有 public DTO：id/course_id/number/revision/status/origin/base_id/current/curriculum/published_at/reviews，新增的仅为 curriculum 的显式 v2 形态。所有新请求严格拒绝多余字段。

### 6.1 已有 API：复用，不复制

| 方法和路径 | 实际输入/输出 | I3 使用约束 |
|---|---|---|
| GET `/teacher/curriculum/courses` | 课程 id/title/published_id | 选课、读取当前发布基线 |
| GET `/teacher/curriculum/schema` | 当前 v1 JSON Schema/workflow | 拟增 `supported_versions:[v1,v2]`、`curriculum_v2`、`lesson_content`、`lesson_generation` schema；保留原 version/curriculum/candidate 字段的 v1 含义，旧客户端不被冒充升级 |
| GET `/teacher/courses/{course_id}/resource-catalog` | kind/id/title/knowledge_ids/revision 数组 | 服务器 SQL 白名单入口；当前目录不含正文/隐藏测试，生成服务另做公开投影 |
| GET `/teacher/materials?course_id=...` | 实际文档元数据列表 | 文件、hash、解析状态 |
| GET `/teacher/materials/{id}/curriculum-chunks` | document_id/document_revision/filename/chunks[id,page,chapter,locator,content] | 选真实教材片段；不新增假“文档小节解析”接口 |
| POST `/teacher/courses/{course_id}/editions` | `{expected_edition_id,origin?,curriculum?}` → Edition，201 | I3 从当前发布版新建普通草稿，默认 teacher；保留既有 nullable 基线语义，I3生成另要求非空当前版 |
| GET `/teacher/courses/{course_id}/editions` | 最近最多100版摘要 | 同一版本列表和历史 |
| GET `/teacher/course-editions/{id}` | 完整 Edition | 教师回读内容、提案、来源、结果待确认 |
| PUT `/teacher/course-editions/{id}` | `{revision,curriculum}` → Edition，200 | 原结构编辑；增加v2保留/禁止伪改 lessons 的保护，不替代专用正文保存 |
| POST `/teacher/course-editions/{id}/submit` | `{revision}` → Edition，200 | 原 draft→in_review，加内容校验 |
| POST `/teacher/course-editions/{id}/review` | `{revision,approved,reason}` → Edition，200 | 原批准/驳回；reason 1..1500 |
| POST `/teacher/course-editions/{id}/publish` | `{revision}` → Edition，200 | 原批准后显式原子发布 |
| GET `/courses/{course_id}/structure` | 当前课程结构/可见资源，legacy 明示无正式结构 | 保持原响应，不塞入教师提案或正文 |
| GET `/materials/{id}/source` | 同课可访问原件 | 下载权限保持，不能借小节内容绕过 |

### 6.2 拟新增教师 API：本次尚不存在

下列 edition_id 均指同一现有 CourseEdition；不创建另一种课程/小节审批对象。

**POST `/teacher/course-editions/{edition_id}/sections/{section_id}/generate-lesson`** → Edition，200。

```json
{
  "revision": 0,
  "expected_edition_id": "test_mock-published",
  "request_id": "test_mock-gen-001",
  "materials": [{
    "document_id": "test_mock-doc-loop",
    "document_revision": "81cc5975f5f0c703838dca26422ae6d79e305dbe334194f27cd2c1136d026a42",
    "chunk_ids": ["test_mock-title", "test_mock-while", "test_mock-code"]
  }],
  "knowledge_ids": ["test_mock-kp-while"],
  "resource_refs": [{"kind": "problem", "target_id": "test_mock-existing-problem"}],
  "teaching_focus": "讲清先判断再执行及零次执行的边界"
}
```

这是请求格式示例；`test_mock-*` 全是占位 ID，不能直接用于真实调用。唯一真实值是原件 hash，不表示该文件已经导入当前课程。revision/expected_edition_id/materials/knowledge_ids/request_id/resource_refs 必填；teaching_focus 默认空、最多500字。材料/块及资源均须去重；第4节总上限由服务端计算，不能自动截断。成功只保存一个 pending GenerationRecord，活动正文仍保留旧值或为空；返回完整 Edition 供原工作台继续操作。

**POST `/teacher/course-editions/{edition_id}/sections/{section_id}/lesson-generations/{generation_id}/resolve`**，请求 `{revision,action:"adopt"|"discard",reason:string[1..1000]}` → Edition，200。

adopt 将该提案整节复制为活动正文，更新 content_revision 并记录处置；discard 不改变活动正文。只处理该节当前 pending，过期/重复/矛盾处置409；即使接口超时也先回读 disposition，不重放。采纳前重新验证来源、课程结构/资源上下文及 previous_content_revision；生成后本地/服务器有新正文时不能借“采用”覆盖新编辑。存在 pending 时该节正文编辑禁用，先明确处置提案。

**PUT `/teacher/course-editions/{edition_id}/sections/{section_id}/lesson`**，请求：

```text
{ revision, content_revision, reason:string[1..1000], content:{
    title, knowledge_ids, relation_refs, citations, blocks, resource_links
} }
```

→ Edition，200。仅 draft 且已有采纳正文可保存；检查两层版本和来源，成功两层 revision 各加1。content 字段全部必填；缺失不表示清空。不能写 generations、active_generation_id、last_edit、resource_gaps、execution_status 或别的 Section。此处 blocks 使用**写DTO**，CodeBlockWrite省略execution_status，不能直接提交未过滤的读DTO；服务器始终补为not_run，Gap重新计算。教师原全量课程PUT则使用完整课程读合同，只允许原样携带这些只读字段，不允许修改。已有块/活动 ID 保留，新手工块/活动由前端生成符合 StableId 的 UUID 并经服务端校验唯一，模型 key 则一律由服务器映射。

### 6.3 拟新增学生读取 API：实现读合同，不开发完整页面

**GET `/courses/{course_id}/sections/{section_id}/lesson?expected_edition_id=...`**。query 可省略，默认当前指针；若提供必须等于当前版本，否则409，不能指定任意历史版本读草稿。

```text
data = {
  version:"lesson-read.v1", course_id, edition_id, course_number,
  section_id, content_revision,
  availability:"available"|"unavailable",
  message, lesson: StudentLesson|null
}
StudentLesson = {
  title, blocks（去除 teacher_notes；保留公开 AttributedText 标签）, knowledge_ids,
  relations（仅匹配 relation_refs 的当前版本公开关系）, citations（仅当前可见原文）,
  resources（由真实 ResourceRef 投影：kind/id/title/is_demo/available/href）, resource_gaps
}
```

学生 citations 每项为 `{id,source:SourceRef,document_id,document_name,locator,quote}`；source 保留真实文档 hash、chunk_id、字符区间，平铺字段兼容简单展示端。仅在同一公开依赖校验通过后返回这些字段。

只查当前 published 版本和本课程 Section；没当前发布内容/没采纳正文/Section 不存在或越权统一404，无 legacy 正文回退。所有同课登录角色走**同一学生内容可见策略**，教师草稿预览使用教师 Edition，不以 teacher 的宽松资源读取权限伪装学生视角。

生成记录、模型原始提案、作者账户、审核意见、teacher_notes、未核实推测、弃用内容一概不序列化给学生。课时/进度/答案提交不在此 DTO。学生响应不经“先返回完整教师对象、前端隐藏”实现；必须服务器白名单投影。

读取时再次检查活动内容的全部资料依赖、内容 hash、公开/索引状态及本版 student 绑定。任一教材撤回/失效，返回200且 `availability=unavailable,lesson=null`，只给通用原因，不泄露私有标题/引文/衍生正文；恢复公开且原件 hash 相同可再次读取，无需改写历史内容。其他关联练习/文件不可用时只标资源 unavailable、不给可点击 href，不伪造替代资源。读取不写学习记录；新接口使用 `Cache-Control: no-store`，避免页面缓存继续展示已撤回材料。

### 6.4 错误与结果待确认

| HTTP | 场景 | 前端行为 |
|---|---|---|
| 401 | 登录过期 | 复用 api.ts 的 auth-expired；不另建鉴权 |
| 403/404 | 学生写教师接口、外课/未知版本或资料 | 保留原课程服务隐藏资源存在性的语义；不因不同错误推断外课 ID |
| 409 | revision/content_revision/base变化、模型等待中状态变化、同 request_id 参数冲突、非draft、重复处置/审核指纹失效 | 保留本地输入与请求上下文，GET 同一 Edition 对比，由教师决定；不套新revision重发 |
| 422 | 请求/手工内容不合法、超限、私有来源公开、悬空引用/资源、仍有推测/pending | 显示 fields/业务消息；不声称已保存或可发布 |
| 502 | 模型结构/引用/资源/语义类型不合生成合同 | 明确失败且未生成有效提案；不能前端修补输出充当成功 |
| 503 | DeepSeek未配置/超时/上游失败或schema不就绪 | 如实阻塞，允许教师主动重试；不规则生成一整节替代 |
| 网络、408/504、500、非合同网关响应、无法解析的写响应 | 可能已付费/已保存 | 复用 ApiError.outcomeUnknown/isUncertainWrite，禁自动重试/轮询，先读记录后明确采用/继续编辑 |

`api.ts` 当前只取 data、不透传 meta，前端不得依赖尚不可见的 meta.cache_hit。匹配幂等结果看 Edition 内 section_id/request_id/fingerprint/disposition 的实际值，不使用虚构 job_id/status API。所有新写操作 retry=false，请求中禁重复按钮与切课迟到响应覆盖；核对结果不能自动覆盖本地正文。

## 7. 三工具边界和集成顺序

以下是**后续建议分工白名单，尚未派工**。共同起点须包含本契约及 Codex 的核心兼容增量，使用独立 worktree/checkout；旧 I2 分支/worktree 不删除或擅自复用。

| 负责人 | 允许文件与职责 | 不可自行修改 |
|---|---|---|
| Codex（先行） | `backend/app/course_contract.py`，新增 `backend/app/lesson_contract.py`，`services/curriculum.py`、`api/curriculum.py`、`main.py`（仅schema兼容/校验挂接/路由注册）、前端 `curriculumTypes.ts`，新增 `lessonTypes.ts`；必要的共享 api.ts 调整、文档、集成测试 | 不迁移开发库、不改评分/认证/路线；确定唯一编辑者后再派服务和UI |
| ZCode（后端） | 新增 `backend/app/services/lesson_content.py`、`backend/app/api/lesson_content.py`、`backend/tests/test_lesson_content.py`、`test_lesson_publication.py`；实现上述生成/保存/处置/学生投影，复用核心校验挂接 | 不并发改 curriculum/model/main/course_scope/materials/LLM适配器/迁移/公共fixtures；需要挂接先交 Codex |
| Qoder（前端） | 新增 `frontend/src/pages/teacher/LessonContentEditor.tsx`、`LessonContentPreview.tsx`；`CurriculumManager.tsx` 仅选择 Section、嵌入内容面板及统一 busy/恢复；新增 `frontend/src/test/lesson-content.test.tsx`、`lesson-content-recovery.test.tsx` | 不另建发布按钮/状态机，不改 CandidateReview/I2抽取语义，不改共享类型/API/styles/App/Teacher.tsx，不开发完整学生页面 |
| Codex（收尾） | 共用类型/入口调整与冲突审阅，检查 v1/v2 原样保留、候选/正文/历史隔离、真实单节验收、状态文档和推送 | 不将独立工具 mock 通过当真实模型/浏览器完成 |

依赖顺序：**Codex 核心 v1/v2 兼容与 lesson DTO/校验挂接 → ZCode 服务/API 与 Qoder 编辑器并行 → Codex 顺序集成 → 隔离真实小节验收**。两工具不同时写 CurriculumManager 或 curriculum.py；接口变动须回到本文统一修订，数据库和核心规则仍由 Codex 单一协调。

## 8. 验证方法与 I3 退出标准（下一代码阶段执行）

| 模块 | 隔离自动化必须覆盖 | 真实验收必须证明 |
|---|---|---|
| 兼容/存储 | 原 v1 payload dump/旧审核指纹不变，旧 I2 重复命中不退化；v2复制及结构编辑不丢内容，降级/遗漏/伪改trace拒绝 | 旧课程/OJ/学伴/RAG可继续读取，原发布内容不被草稿覆盖 |
| 来源/模型 | test_mock 的正确输出、坏JSON/截断/假引文/跨文档span/无关资源/虚构视频/坏ID/非法父级关联；模型等待中草稿/权限/资料变化不落库 | 原 DOCX 真实选块、真实 DeepSeek，保存模型/合同版本、输入hash、调用耗时和原提案；失败单独记录 |
| 编辑/审核 | adopt/discard、稳定块/活动ID、两层CAS、pending/inference阻断，编辑原文引用后重验；批准后资源变化拒绝publish；驳回只读 | 教师实质改一处讲解或例子、核对五类内容和全部来源，复用送审/审核/显式发布；旧学生版本直到publish才切换 |
| 幂等/恢复 | 相同request_id复用、不同参数409、合法并发只一份；保存/采纳/发布未知结果读后确认，不自动重放；切课迟到响应 | 真实浏览器刷新能读回同版内容/处置；test_mock故障不标真实模型成功 |
| 学生投影/权限 | 学生不能读草稿/待审/批准未发、teacher_notes/trace/推测/外课原件；当前指针查询和expected版本冲突；资料撤回正文整体不可用 | 学生API读取一个真实已发布小节，来源逐字回读，合法已有OJ链接；撤回后不再读衍生正文，恢复按真实权限生效 |
| 业务保护 | 发布指纹含所有内容依赖；无 Submission/MasteryEvidence/KnowledgeState/路线变化；隐藏用例哨兵不进模型/学生/日志 | 仅新隔离库与独立账号；开发库和.env前后hash一致，不使用真实学生成绩；无宿主执行 |

真实试点使用 `test_materials/i2/C_Programming_Loops_Chapter.docx`（hash见第6.2节），建议先选4.2标题、正文第23段、语法表5、完整代码表6及边界说明，依实际解析位置补齐，不凭目录标题推断完整正文。现有解析已回读这些位置，**本次未生成任何教学内容**。两份材料是用户原创验收样例，非学校正式教材认证。

教材 while 示例限定 `1..1000000`，既有演示“累加到N”允许0；教师必须说明示例与练习题面范围差异，不能为凑闭环改原题、生成假正式ID或隐去演示标记。若实际课程没有已发布 Section、可公开材料或匹配的既有正式测试题，应报告阻塞，先经现有课程编排补齐；不能硬编码 I2 隔离库 ID 到开发库。

退出条件：上述同一真实小节至少有目标/讲解/代码及解释/易错点/理解检查、真实知识和已有练习关联；教材原文/AI转述/AI补充分明，推测已处置，来源当前有效；教师编辑审核发布、学生安全读取、原件撤回、旧版隔离均通过；桌面/390px与键盘操作可用。视频缺失明确展示不阻塞该节；真实Judge0未运行时，代码状态仍not_run、仅验OJ跳转，不宣称评测通过。

代码集成时使用 Miniconda `cpatheval`，执行适配的 Pytest/Ruff、前端 Vitest/build 和浏览器场景；真实 DeepSeek/Embedding/Judge0 各自列结果，不把自动化 test_mock 与真实外部服务混记。历史 I2 的322/96项仅是基线，本合同不能预先承诺 I3 已通过这些检查。

## 9. 延期及本次停止点

完整学生课程首页/章节页/学习进度与续学、理解检查作答/评分、guided小节上下文扩展、AI学伴自动读取新正文、所选块局部再生成、整课批量/后台任务、复杂富文本/视频、混合检索/精排、跨课共享、Neo4j、双轨路线/学分证书均延期。最小实现可整节新提案并人工采纳；不借用本阶段新增第二套任务或评分系统。

本次只提交本文，完成即停止，等待用户分配实际开发任务。获分配后由 Codex 先行实现并审查兼容/共享合同，再进入 ZCode/Qoder 的独立并行工作；本文的拟定API不代表现在已上线。
