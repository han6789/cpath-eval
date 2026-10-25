# I2 实现与前后端接口契约

日期：2026-10-25。初稿源码基线：`master / 824e538`；五项决策复核基线：`master / d64b37c`；后续DOCX解析增量起点为`78f12cf`。本文是 [主路线图](PRODUCT_ROADMAP.md) 下的 I2 实施契约，不另设产品计划；[开源调研](OPEN_SOURCE_REUSE_RESEARCH.md) 的原型/许可结论保持不变。五项决策修订仅涉及文档；后续DOCX支持见第2.1节和实施记录，不代表其余待补齐项或真实端到端已完成。

约定分为 **已有行为**、**已确定的实施要求**、**延期事项**。接口表、字段和状态均来自当前源码；第9节决策及其待实施要求不能被当作服务器已有保证。开发库已到 `0008`，I0/I1、RAG、DeepSeek 适配和教学/路线系统直接复用，本轮不执行数据库迁移。

2026-10-25 集成复核：后端 `e27589c`、前端 `279cb51` 已分别通过 `ef206ad`、`8211ff2` 合入；以上初稿/决策背景保留为历史。当前实现、真实模型失败及验收边界见 [集成验收记录](I2_INTEGRATION_ACCEPTANCE.md) 和 [实施状态](IMPLEMENTATION_STATUS.md)。现有第9节五项决策不扩范围、不新增服务端 API。

## 1. 源码依据与职责边界

| 模块/源码 | 输入 | 输出与职责 | 不负责 |
|---|---|---|---|
| [资料 API](../backend/app/api/materials.py)、[解析器](../backend/app/services/document_parser.py) | 授权课程、文件名/原始字节、可选既有知识 ID | 保存原件/hash、CourseDocument/DocumentChunk；返回实际解析位置、警告和资料元数据；索引/资料可见为独立操作 | 生成正式知识点、自动建立先修、自动公开教师原件 |
| [抽取 API](../backend/app/api/course_extraction.py)、[抽取服务](../backend/app/services/course_extraction.py) | document ID、内容版本、课程发布基线、选中块和 intent | 读块、调用模型、校验结构/逐字引用、同名匹配、创建含 ExtractionTrace 的课程草稿；处理整批候选 | 自动送审/发布、生成题目答案、改成绩/掌握度/学生路线 |
| [DeepSeek 适配器](../backend/app/adapters/llm.py)、[抽取合同](../backend/app/extraction_contract.py) | 现有 settings、系统提示和选中资料、ExtractOutput JSON Schema | OpenAI 兼容 `/chat/completions`；抽取服务请求 JSON、4000 输出 token、60 秒 timeout，验证后映射成候选 | 新建模型客户端、自动相信模型语义、异步任务领取 |
| [课程合同](../backend/app/course_contract.py)、[编排 API](../backend/app/api/curriculum.py)、[编排服务](../backend/app/services/curriculum.py) | DraftInput/EditDraft、revision、审核意见 | 复用草稿→送审→审核→显式原子发布；校验来源/课程/图关系/真实资源、审核指纹和发布指针 | 直接调用 AI、自动修改已发布快照、自动同步 Neo4j |
| [课程作用域](../backend/app/services/course_scope.py)、[权限](../backend/app/security.py) | 用户、班级/选课、course/edition/resource ID | 教师课程管理权限、学生课程/资源读取范围、历史资源保护 | 跨课共享知识授权、两人会签制度 |
| [RAG 服务](../backend/app/services/materials.py)与现有 Embedding | 授权课程、已发布/已索引资料、问题及公开任务上下文 | course-retrieval.v1、来源回读和过期校验；无资料时 insufficient、服务失败时 unavailable | 从资料不足推导学生薄弱、不经教师审核发布 AI 候选 |
| [数据模型](../backend/app/models.py) | 上述服务事务 | 复用 CourseEdition/Review/Publication、CourseDocument/DocumentChunk、GraphNode/Edge 与资源映射 | 为 I2 另建课程管理系统或在本文中承诺新表 |
| 现有教师前端 | 下列 API 与 CourseEdition | CourseMaterials 上传/索引/资料可见，CourseExtraction 选块，CandidateReview 决策，CurriculumManager 送审/审核/发布 | 由浏览器直接写正式图、私自修改来源审核记录 |

课程从已有授权课程中选择，模型只抽 Chapter/Section/KnowledgePoint，不新建 Course。小节完整教学内容生成归 C1，学生学习中心归 L1，Excel 导入归 X1；OCR/Docling/LangExtract 仅按真实材料缺口评估，未作为已安装或强制依赖。正式运行学生代码只经 Judge0。

## 2. 数据合同：模型输出、草稿与审核记录分别看待

### 2.1 通用约束与解析结果

`course_contract.Contract` 为 `strict=True, extra="forbid"`：不得给请求/模型输出偷偷增加字段。StableId 为 1–80 字符，匹配 `^[A-Za-z0-9][A-Za-z0-9_.:-]*$`。下述默认值仅在 Schema 明确有 default 时可以省略；例如 nullable 的 `expected_edition_id` 仍是必填字段。

`GET /api/v1/teacher/materials/{id}/curriculum-chunks` 的 `data`：

```json
{
  "document_id": "test_mock-doc",
  "document_revision": "test_mock-content-hash",
  "filename": "test_mock.pdf",
  "chunks": [{"id": "test_mock-chunk", "page": 1, "chapter": "变量", "locator": "第 1 页", "content": "变量声明用于定义变量。"}]
}
```

本文 JSON 中 `test_mock-*` 仅表示形状样例，须替换为实际 API 值；不代表真实教材、成功抽取或已存在的资源。真实 document_revision 是原件 SHA-256 内容 hash，不能发送示例字符串冒充。

| 解析格式 | 现有位置表达与限制 |
|---|---|
| 原生文字 PDF | `page` 从 1 开始，locator 为“第 i 页”；chapter 取可解析书签并沿用到后页。不是印刷页码；无图像坐标、OCR 或可靠阅读顺序保证 |
| PPTX | `page` 为从 1 开始的幻灯片号，locator 为“幻灯片 i”；chapter 取标题，提取文本框和表格文字，无单元格/版面坐标 |
| TXT/MD | `page=null`，locator 为“第 start–end 行”；按标题和长度切段，chapter 为识别到的标题，无独立 paragraph_id |
| DOCX（本轮增量支持） | `page=null`；主正文段落/表格按出现顺序读取，locator 为“正文第 N 段”或“正文表 T 第 R 行”，chapter 沿用最近可识别标题。保留单元格内段落、代码换行/制表符；嵌套表格包含在外表行内。无排版页码/坐标，图片、公式、页眉页脚、批注、文本框及自动列表编号不解析；修订取插入文字并跳过删除文字且警告 |
| 分块 | 单块最多约 900 字符，长段按 800 步长重叠；PDF/PPTX 不跨页/幻灯片，块的 char span 相对解析块，不是原件字节偏移 |

文件非空且最多 10MB；PDF/PPTX 最多 300 页/张、总分块最多 300；PPTX/DOCX 声明解压大小最多 80MB，DOCX 文件项最多2000且拒绝DTD、加密和重复文件项。扫描页仅警告，整份无可提取文字则 422；加密 PDF、旧 PPT 和不支持扩展名明确拒绝。当前无 XLSX/旧DOC/音视频解析，不能伪造页码或宣称支持这些材料。DOCX仅扩展实际解析格式，不修改SourceRef/API或候选审核发布规则；原件样本与本轮结果见[test_materials/i2/README](../test_materials/i2/README.md)及IMPLEMENTATION_STATUS追加记录。

### 2.2 DeepSeek 输出：ExtractOutput（内部合同，不是浏览器上传体）

| 字段 | 类型/约束 |
|---|---|
| version | 必须为 `course-extraction.v1` |
| nodes | ExtractNode 数组，1–18 项；服务额外要求至少一个 KnowledgePoint |
| relations | ExtractRelation 数组，最多 24 项，可以为空 |
| warnings | 字符串数组，最多 8 项，必填 |

ExtractNode 字段：`key:StableId`、`kind:Chapter|Section|KnowledgePoint`、`name:string[1..200]`、`description:string[0..1500]` 默认空、`parent_key:StableId|null` 必填、`knowledge_type:概念|操作|策略` 默认概念、`confidence:float[0..1]`、`source:{chunk_id:StableId,quote:string[2..500]}`。

ExtractRelation 字段：`source_key/target_key:StableId`、`kind:PREREQUISITE_OF|SIMILAR_TO`、`reason:string[1..500]`、`confidence:float[0..1]`、`source:{chunk_id,quote}`。两端必须为本次输出中的不同知识点，不能直接指向旧 ID。必要先修方向为“先修知识 → 后继知识”。

Chapter 的 parent_key 为 null；Section 必须指向本批 Chapter；KnowledgePoint 指向本批 Chapter 或 Section。节点名称经 NFKC/大小写/空白归一后必须出现在所引原文中。相关性和目录顺序不能当作必要先修；这部分语义依赖提示与教师审核，现有校验不等于自动证明先修真假或正确理解否定语句。

模型不输出 Course、资源数组、数据库动作、学生信息或成绩。description/reason 是模型说明，不具有“整段逐字原文”保证；仅 source.quote 经逐字校验，前端须区分说明与引文。完整的小节教学内容及其 AI 补充标签不在现有 ExtractOutput 中。

### 2.3 草稿课程：Curriculum（course-ontology.v1）

| 字段/对象 | 当前结构与约束 |
|---|---|
| Curriculum | `version="course-ontology.v1"`；nodes 默认空，最多1000；relations 默认空，最多3000；resources 默认空，最多1000；extraction 默认 null |
| CurriculumNode | `id`、`kind:Chapter|Section|KnowledgePoint|Skill|ErrorPattern`、name[1..200]、description≤6000 默认空、parent_id 默认 null、position[0..10000] 默认0、knowledge_type 默认概念、is_demo 默认 false、source:SourceRef |
| CurriculumRelation | source/target 为稳定 ID；`kind:PREREQUISITE_OF|SIMILAR_TO|INDICATES_GAP_IN`；reason[1..1000]；provenance:SourceRef |
| ResourceBinding | `kind:problem|project|card|document`、target_id、knowledge_ids[1..100]、skill_ids 默认空且最多100、visibility 默认 student（student/teacher）、source:SourceRef |

PART_OF 由 node.parent_id 派生，TESTS/COVERS/EXPLAINS 从真实资源绑定生成，不作为 ExtractRelation 自由写入。手工课程可含 Skill/ErrorPattern，而 AI 抽取器当前不会生成它们。

资源不由模型生成：抽取服务保留课程基线资源，并将本次原件绑定到抽出的知识点。新建 document 绑定默认 `visibility=teacher`；如果基线已有同一原件绑定，则合并 knowledge_ids 并保留原 visibility，不能声称所有抽取原件都会强制改成教师可见。该自动来源绑定借用本批末个节点的已验证引文，不表示完整文件已覆盖所有知识点。

problem/project 必须引用本课程现有真实资源，knowledge_ids 必须与真实映射相等；card 必须匹配自身知识归属；skill_ids 仅允许题目/项目；正式题至少有测试用例。I2 不生成视频实体、资源正文、标准答案或隐藏测试，不把 Excel 行直接变成正式题。

### 2.4 SourceRef 与来源可信状态

| 字段 | 现有类型/含义 |
|---|---|
| kind | `manual|document|existing`；`restricted` 只用于学生读取投影，不能写入教师 Schema |
| reference_id | StableId|null，默认 null；document 时为 CourseDocument.id，existing 时为当前课程允许引用的既有对象 ID |
| revision | 默认空，最多100字符；抽取固定使用内容 hash，手工 document 来源也允许当前 updated_at ISO 字符串 |
| locator | 必填，1–200字符；具体页/幻灯片/行范围，或人工说明；不解析/伪造未提供的位置精度 |
| quote | 默认空，最多1500字符；document 来源发布校验要求非空且在同 locator 的块内逐字出现；抽取模型端更严格为2–500字符 |
| chunk_id | 默认 null；抽取生成时必有实际 DocumentChunk.id |
| char_start/char_end | 默认 null，提供时为非负整数；抽取为 chunk.content 中首个匹配引文的字符区间 `[start,end)` |

例如上方块的“变量声明”可表示为：

```json
{"kind":"document","reference_id":"test_mock-doc","revision":"test_mock-content-hash","locator":"第 1 页","quote":"变量声明","chunk_id":"test_mock-chunk","char_start":0,"char_end":4}
```

`page` 在块响应/RAG Source 内，SourceRef 本身没有 page 字段，须用 document_id＋chunk_id 回读，或显示 locator。不得因为浏览器需要页码就向 SourceRef 提交 page。来源校验在指定 chunk 时检查 ID、locator、连续原文和准确字符区间；不指定 chunk 时只校验同 locator 原文包含关系，精度更弱。

**现有可信状态的表达是组合，不新增虚构字段**：SourceRef 表示来源类型/位置；ExtractionTrace 的 resolution 表示候选处置；CourseEdition 的 status/current/reviews 表示审核与生效。Qoder 可据这些字段派生以下展示文字，但不能向 API 发送 source_status/trusted/verified 等未定义字段：

| 可展示状态 | 依据及准确含义 |
|---|---|
| 原文定位已通过抽取校验、待教师核对 | 抽取接口成功且候选 pending；证明解析文本中存在引用，不证明原件 OCR、模型说明或关系正确 |
| 教师已保留/合并，尚未正式审核发布 | resolution 为 keep/merge，edition 仍 draft/in_review/approved；不能当作学生可用事实 |
| 已舍弃候选 | resolution=drop；保留审阅痕迹，不成为正式节点/关系 |
| 已审核发布/历史发布 | edition.status=published；只有 current=true 是当前指针，不等于已验证教学效果 |
| 人工说明/既有目录来源 | kind=manual/existing；不能标“教材逐字引文”，existing 不保证每个对象有不可变内容版本 |
| 来源需刷新/无法核验 | 收到409/422或发现当前块不匹配时的页面提示，不是持久化来源状态枚举；保留旧位置作历史，不标有效 |

不要依据置信度自动标“可信”。第9.1节已决定I2使用现有字段派生展示，不新增持久化可信状态；原件/OCR核对专用记录延期。

### 2.5 ExtractionTrace 与 CourseEdition 响应

抽取服务生成 `extract-`＋事件/key 指纹前32位作为 node ID；`relation-0` 等 relation ID 只在该 trace 内使用，不是正式 GraphEdge.id。

ExtractionTrace：`version=course-extraction.v1`、document_id、document_revision、event_key（64位小写hex）、model、intent、chunk_ids（1–8）、nodes（≤18）、relations（≤24）、warnings（默认空，≤12）。服务追加“置信度不等于审核”“原件默认仅教师”等两条提示，前端结合实际 resource.visibility 判断可见性。

- trace.nodes：node_id、name、kind、SourceRef source、confidence、matches（归一名称且同类型的基线 ID，最多30）、resolution（pending/keep/merge/drop，默认 pending）、target_id（默认 null）。
- trace.relations：id、source/target、kind（两种知识关系）、reason、SourceRef provenance、confidence、resolution（pending/keep/drop，默认 pending）。
- 当前 CourseEdition 的 `data` 包含 `id,course_id,number,revision,status,origin,base_id,current,curriculum,published_at,reviews`。reviews 每项为 reviewer_id、approved、reason、revision；published_at 为 ISO UTC 或 null。抽取初建 draft/revision=0/origin=extraction_candidate。
- curriculum 是完整基线＋新候选，不只包含新节点。前端不得用 trace.nodes 覆盖全部课程目录。trace 是历史抽取/处置记录，合并后的真实端点应读 curriculum.relations；不要依靠原 trace 端点猜测当前图。

## 3. 状态转换与教师操作

```mermaid
stateDiagram-v2
    [*] --> draft: 创建候选或普通草稿
    draft --> draft: 整批处置候选 / 编辑保存
    draft --> in_review: submit 且校验通过
    in_review --> approved: review approved=true
    in_review --> rejected: review approved=false
    approved --> published: 显式 publish 且基线/指纹一致
```

节点处置为 pending→keep/merge/drop，关系为 pending→keep/drop；**必须一次提交本批所有节点与关系，当前没有分项保存、撤销、重开候选或 resolved 版本状态**。resolve 只允许 draft、revision 匹配、所有 trace 节点仍 pending。失败不保存半批；成功统一 revision+1，edition 仍 draft。

merge 只允许合并到该草稿中的非本批候选、同类型节点；不是“只能同名”，matches 只是建议。保留旧节点说明，不自动拼接候选文字；重映射目录父级、关系和资源 knowledge_ids，去重关系。丢弃父级时须丢弃子级或合并父级到有效目录；丢弃端点的关系自动 drop，仍要求前端提交该关系决策；合并产生自引用则422，不自动吞掉。处理后 knowledge_ids 为空的资源绑定会被移除。

所有 pending 清零只是允许继续编排；submit/review/publish 是三个独立动作，后端从不自动串联。每次成功 edit/resolve/submit/review/首次publish 都递增 revision，后续操作必须采用响应中的新值；重复 publish 已发布版直接返回，不重新激活旧发布指针，也不校验其请求 revision。

in_review/approved/rejected/published 均不能直接 edit。**rejected 没有返回 draft 的 API**；只能新建草稿，create 默认复制当前发布版或旧目录，不会自动复制某个被驳回版。第9.3节确定采用“新草稿重新编排、人工迁入所需内容、重新送审审核”，不整份恢复旧payload或重置trace。UI 不展示不存在的“原位重开/撤销送审”动作。

review 通过时保存 payload＋资源/测试用例版本指纹；publish 重验当前发布基线、来源、资源及指纹，不一致返回409或相应校验错误。旧发布快照与学习记录保留。审核者为授权课程教师/管理员，当前允许作者自审，不承诺两人会签。

资料自身状态与课程版本状态独立：上传→`status=parsed,published=false`；index成功→indexed；`PUT materials/{id}` 控制资料 published。索引失败不删除解析块；已有有效索引不被部分结果覆盖。只有课程版本 publish 才写正式结构和资源知识映射；资料 published 不是课程审核通过。

## 4. 实际 HTTP API、请求与响应

所有路径下表均含完整 `/api/v1`。鉴权为 `Authorization: Bearer <session token>`；教师路由需要 teacher/admin。前端 `api()` 自动补 `/api/v1`，组件传相对路径，避免双重前缀。

### 4.1 信封与返回对象

成功 JSON 为 `{"data":...,"meta":{},"error":null}`。HTTP业务错误为 `{"data":null,"meta":{},"error":{"code":"HTTP_409","message":"..."}}`，code 中数字随状态变化。请求 Schema 错误为 HTTP422，code=`VALIDATION_ERROR`，另带 `fields:[{field,message}]`，而业务422 code=`HTTP_422`。服务内部异常为500/INTERNAL_ERROR；原件下载成功是二进制附件，不走 JSON 信封。

复用的返回对象：

- **DocumentPublic**：id、course_id、filename、status、published、knowledge_ids、error、warnings、updated_at、chunk_count、embedding_space、content_revision。content_revision 为内容 hash；updated_at 为 ISO UTC，二者不同。
- **Edition**：第2.5节 CourseEdition 全量对象。
- **Structure**：course_id、title、status、edition_id、number、nodes、relations、resources、message；无 extraction/reviews。未发布时 status=legacy_compatibility、版本为null、三数组为空；已发布为published，资源增加 available/title，card额外含content；teacher资源被过滤，私有文档来源转为 restricted。
- **Retrieval**：version=course-retrieval.v1、status=available/insufficient/unavailable、message、sources、resource_gaps。Source字段为 chunk_id、document_id、document_name、course_id、page、chapter、locator、excerpt、similarity、document_revision；此处 document_revision 为 updated_at ISO，不能与抽取 hash 混用。

### 4.2 资料上传、解析、索引与下载

| 方法/路径 | 请求 | 成功响应/状态 |
|---|---|---|
| GET `/api/v1/materials/courses` | 无；已登录 | data=[{id,title}]，200 |
| GET `/api/v1/teacher/materials` | query `course_id` 必填 | data=DocumentPublic[]，200 |
| POST `/api/v1/teacher/materials` | multipart：course_id、file 必填；knowledge_ids 为 JSON 字符串数组，默认`"[]"`、最多40个既有知识ID | data=DocumentPublic，201；同课同hash重复上传仍201且meta.duplicate=true；并发唯一约束冲突409 |
| POST `/api/v1/teacher/materials/{id}/index` | 无业务请求体（可发送`{}`） | data=DocumentPublic，200；同embedding_space已索引可meta.reused=true |
| PUT `/api/v1/teacher/materials/{id}` | `{published:boolean,knowledge_ids:string[]}`；knowledge_ids默认空、最多40 | data=DocumentPublic，200；必须indexed才可published=true；这不是课程版本publish |
| DELETE `/api/v1/teacher/materials/{id}` | 无 | data={deleted:true}，200；任何历史已发布课程引用的资源受保护，409 |
| GET `/api/v1/materials/{id}/source` | 无；已登录且有权限 | 200 octet-stream附件；学生须资料published且在可见资源范围，否则404 |

knowledge_ids 全量替换，不是增量追加；遗漏默认为空可能触发历史资源保护。变更已被发布版引用的文档知识归属受409保护，但不改变映射的撤回可见性仍允许。当前 upload/publication 对知识 ID 的存在性验证不等于完整课程成员验证；第9.5节已将所选课程的服务端成员校验列入I2必做补强，路径、请求字段与错误信封不变，不能只依赖前端筛选。

### 4.3 抽取与整批候选处理

| 方法/路径 | 请求 | 成功响应 |
|---|---|---|
| GET `/api/v1/teacher/materials/{id}/curriculum-chunks` | 无 | 第2.1节数据，200；不要求先索引，也不调用模型 |
| POST `/api/v1/teacher/materials/{id}/extract-curriculum` | ExtractRequest：document_revision[1..100]、expected_edition_id（StableId或null，必填）、chunk_ids（1–8个唯一ID）、intent默认concepts（outline/concepts/prerequisites） | data=Edition，201；同步请求，完成后才返回，不是202/job ID/轮询 |
| POST `/api/v1/teacher/course-editions/{id}/resolve-candidates` | ResolveRequest：revision非负整数、nodes≤18、relations≤24，均必填并覆盖本批全部项 | data=Edition，200；一次性处置，不是逐个PATCH |

选中块必须属于该文档、总字符数≤8000。课程从文档 course_id 推导，不能在抽取体里额外提交 course_id/model/student_id；expected_edition_id 来自课程列表 published_id，首次为null。

```json
{"document_revision":"test_mock-content-hash","expected_edition_id":null,"chunk_ids":["test_mock-chunk"],"intent":"concepts"}
```

整批决策体中节点为 `{node_id,action:keep|merge|drop,target_id:null|StableId}`，target_id 默认null且只有merge可非null；关系为 `{relation_id,action:keep|drop}`。示例仅适用于实际响应恰有这三个节点和一个关系的情况：

```json
{
  "revision": 0,
  "nodes": [
    {"node_id":"test_mock-new-chapter","action":"keep","target_id":null},
    {"node_id":"test_mock-new-kp","action":"merge","target_id":"test_mock-existing-kp"},
    {"node_id":"test_mock-next-kp","action":"keep","target_id":null}
  ],
  "relations": [{"relation_id":"relation-0","action":"drop"}]
}
```

实际用服务器返回的全部ID构建体，不能复制此例并遗漏其他候选。响应不提供 request_id、duplicate/reused 或异步job状态来判定是否复用抽取；重复成功仍返回201，依据相同 edition.id/event_key判断。

### 4.4 复用课程编排、审核发布与学生回读

| 方法/路径 | 请求 | data/行为 |
|---|---|---|
| GET `/api/v1/teacher/curriculum/schema` | 无 | version、curriculum JSON Schema、candidate DraftInput Schema、workflow、note；workflow简表未列rejected，不是完整状态枚举 |
| GET `/api/v1/teacher/curriculum/courses` | 无 | [{id,title,published_id}]；200 |
| GET `/api/v1/teacher/courses/{course_id}/editions` | 无 | [{id,number,status,revision,origin}]；最多最近100版；200，无分页参数 |
| GET `/api/v1/teacher/courses/{course_id}/resource-catalog` | 无 | [{kind,id,title,knowledge_ids,revision}]；revision为资源updated_at；每类最多1000；200 |
| POST `/api/v1/teacher/courses/{course_id}/editions` | `{expected_edition_id,origin?,curriculum?}`；origin=teacher/extraction_candidate，默认teacher；curriculum默认null | Edition，201；无curriculum时复制当前发布版或legacy目录，仅存草稿，不做完整发布校验 |
| GET `/api/v1/teacher/course-editions/{id}` | 无 | Edition，200 |
| PUT `/api/v1/teacher/course-editions/{id}` | `{revision,curriculum}`；完整Curriculum，不是JSON Patch | Edition，200；仅draft，保存不替代送审校验；已有extraction记录不得通过此接口改写 |
| POST `/api/v1/teacher/course-editions/{id}/submit` | `{revision}` | Edition，200；draft→in_review |
| POST `/api/v1/teacher/course-editions/{id}/review` | `{revision,approved:boolean,reason:string[1..1500]}` | Edition，200；in_review→approved或rejected |
| POST `/api/v1/teacher/course-editions/{id}/publish` | `{revision}` | Edition，200；approved→published，更新当前指针 |
| GET `/api/v1/courses/{course_id}/structure` | 无；已登录且在课程范围 | Structure，200；学生只见当前发布版，旧版不通过此API任意选择 |
| GET `/api/v1/submissions/{id}/materials` | 当前用户自己的有效正式提交ID | Retrieval，200；queued/judging/service_error为409；不是任意query检索端点 |

无独立“发布抽取结果”“强制合并”“撤销审核”API。I2读取学生学伴/RAG可复用现有聊天流程；上述 submissions材料接口不是新建通用检索入口，不能用其他学生的提交做试点。

### 4.5 错误处理与前端恢复

| 状态 | 实际场景 | Qoder应执行的处理 |
|---|---|---|
| 401 | 无token或会话失效 | 复用api.ts清会话/触发auth-expired，不绕过鉴权 |
| 403 | 学生访问教师API；资料管理中其他教师课程 | 显示权限提示，不继续写入；课程服务有些越权使用404，不能统一假定403 |
| 404 | 课程/版本/文档不存在或不可访问、学生资料未发布 | 显示不可用并回课程/资料列表，避免泄露外课存在性 |
| 409 | 资料hash或课程基线变化、模型等待时状态变化、revision过期、非draft编辑、候选重复处理、未审核发布、审核后资源变化 | 保留本地未保存输入，重新读取列表/版本/块；由教师确认差异后重试，不悄悄套新revision重发旧内容 |
| 422 | 参数Schema/业务校验、缺候选决策、超块/字符限制、非法合并、缺测试、来源locator/span不符、循环 | 显示字段或业务错误；提交保持失败态，不声称保存成功。业务消息不是稳定错误码细分 |
| 502 | 模型JSON/字段、引用、名称、目录归属、关系端点不合法 | 显示抽取失败；无有效候选不展示“已生成”，不得自行补造模型内容 |
| 503 | 模型未配置/超时/上游失败；索引Embedding失败；schema未就绪 | 明确失败并允许主动重试，不降级成假抽取；不在页面自动循环调用收费模型 |
| 500、非JSON、网络失败 | 内部异常/网关/离线 | 复用ApiError和ErrorBox；api.ts网络错误status=0，非JSON有通用错误；不能假定请求从未写成功 |

`api()`返回body.data并丢弃meta，ApiError保留message/status，并由Codex统一增加可选outcomeUnknown（默认false）；fields数组中的合法字段会合并为文字，非法形状不覆盖原始状态/消息。现有组件不能直接读取meta.duplicate或error.code。网络错误、408/504、500及非合同的5xx/无法解析的写成功响应进入结果待确认；明确的模型合同502仍是失败。仅复用既有GET列表/详情核对原课程、发布基线和版本，不自动重放写请求或认领“最新版本”；读取不自动覆盖本地草稿，须教师明确采用。没有job/重开/重试专用API。

## 5. 权限、重复、合并、失效与隔离规则

1. **课程权限**：管理员可管理所有课；教师按Classroom.teacher_id确定课程；学生按Enrollment确定课程。资料所有者owner_id不等于唯一管理者，同课授权教师可操作。课程管理来源access与资料course_access的403/404差异按实际处理。禁止仅凭前端筛选代替后端授权。
2. **两层重复处理**：上传按course_id＋原件hash唯一，重名异内容是新文档；抽取按version、course、document、hash、排序后chunk ID、intent和完整课程基线指纹生成event_key，调用模型前/加锁后各查既有草稿，命中复用版本。key不含模型名/提示版本，选块排序不区分顺序；不能承诺换模型或调顺序会重新抽。纯改名/同名概念不自动合并。
3. **并发/重试边界**：模型调用前释放读事务，完成后重验文档/权限/课程快照和块内容并锁课程。既有event_key查询不是数据库唯一约束，两个并发请求仍可能都调用模型；不承诺零重复费用、崩溃续跑或持久失败历史。浏览器超时后先查版本列表/详情再主动重试，不新增虚构job API。
4. **合并边界**：只作用本版候选，重映射不覆盖既有知识定义、不合并学生知识状态或历史成绩；跨课程共享、候选互合并、已发布两知识点的全局迁移不在此接口。新增is_demo=false是生成默认值，不是正式教材或教师认可证明。
5. **来源失效**：抽取使用不可变原件hash；index/published元数据更新不会自行使该hash失效。课程validate兼容hash或updated_at，但RAG来源用updated_at，元数据变更会让旧RAG来源过期。保留节点/关系/资源的来源在resolve/submit/通过审核/publish时验证；不是所有草稿PUT都即时校验。被drop/merge移除的候选原始trace仅作历史，validate不逐条重验全部trace引文，不承诺其始终有效。
6. **来源与语义分开**：引用片段属于选中块、节点名有原文支持可以程序验证；先修真假、知识粒度、映射是否有教学价值需要教师审核。相同原文多次出现取首次字符匹配；不能把局部span当全页唯一定位。若需要多证据/精准版面或OCR可信状态，先定新合同，不偷偷扩v1。
7. **隔离与三重可见门槛**：草稿/待审/已批准未发布的课程候选不进入正式图、路线候选或学生structure。学生RAG还要求课程权限、资料published、indexed且embedding_space匹配，以及当前发布课程中的student资源绑定；读取原件同样查课程和资料可见。没有课程发布版时仍有legacy兼容资源读取，资料published可影响兼容学生检索；不能把“未课程发布”误当所有原件的全局私有保证。
8. **资料公开顺序**：教师私有资料保持published=false及teacher绑定。I2按第9.5节在已有发布课程范围内准备公开；首次课程发布先保留teacher绑定，再完成索引/资料可见，另建草稿审核发布student绑定，避开legacy公开窗口。不存在自动识别并隔离同一原件中答案段落的能力，受保护文件不能原样开放下载；已公开旧资料不会因新草稿自动变私有。
9. **历史/证据保护**：仅publish执行SQL图结构投影与文档知识映射更新，旧节点、版本和学习记录保留；任何历史published引用的资源不能原位改写/删除。I2全链路不生成学生分数、MasteryEvidence或KnowledgeState，不调用主机编译器，不擅自改掌握度、教师认证要求或路线。引文校验失败与模型故障应如实记录，不能伪装成功。

## 6. ZCode/Qoder 文件边界与集成约束

以下白名单用于用户后续正式分配的独立I2任务，不是本轮已派工。两工具从同一审阅基线建立独立worktree/checkout和分支，不共享可同时写入的目录；开工先检查未提交/暂存/未跟踪修改并保留，不reset/clean/stash用户工作。

| 负责人 | 允许修改的文件范围 | 边界 |
|---|---|---|
| ZCode | `backend/app/services/course_extraction.py`、`backend/app/services/document_parser.py`、`backend/app/api/course_extraction.py`；`backend/app/api/materials.py`仅限第9.5节课程成员校验与撤回兼容；`backend/tests/test_course_extraction.py`、新建`backend/tests/test_i2_contract_decisions.py` | 复用同步调用、event_key和课程锁；补来源/纯目录拒绝/并发收敛测试及资料跨课校验。保持路径、Schema和发布器；不新增可信字段、重开API或队列表。解析器只在所分配真实材料缺口需要时修改 |
| Qoder | `frontend/src/pages/teacher/CourseExtraction.tsx`、`CandidateReview.tsx`、`CourseMaterials.tsx`；`CurriculumManager.tsx`仅限第9.3/9.5节新草稿指引与发布步骤呈现，由Qoder单独编辑；新建`frontend/src/test/course-extraction.test.tsx`、`candidate-review.test.tsx`、`i2-decisions.test.tsx`，现有`course-rag.test.tsx`仅用于资料入口回归 | 实现派生来源提示、outline限制、整批处置、请求pending/结果不确定/冲突恢复、重新编排入口与资料公开指引。使用既有API/类型，不实现自动复制/合并算法或自动多次发布 |
| Codex统一协调/指定单一编辑者 | `backend/app/course_contract.py`、`extraction_contract.py`、`models.py`、`main.py`、`security.py`、`db.py`、`api/curriculum.py`、`services/curriculum.py`、`course_scope.py`、`services/materials.py`、LLM/Embedding共享适配、教学/证据/评测/路线核心；前端`Teacher.tsx`、`App.tsx`、`api.ts`、`types.ts`、`curriculumTypes.ts`、`styles.css`和共享组件；依赖清单/锁文件、Alembic、conftest、主文档 | 不与ZCode同时编辑api/materials.py，不与Qoder同时编辑CurriculumManager.tsx。两个文件上述限域以外的需求先由Codex排定唯一编辑者；不借本次决策扩展公共合同 |

测试中需要增加I1/RAG场景时优先用新I2测试文件；对`test_curriculum.py`、既有公共fixtures的改动交Codex集成。需新增库/OCR运行时、后台任务、迁移或改变错误码/返回结构时先提交变更建议和兼容样例，由Codex更新契约并指定唯一编辑者。授权修改业务代码后也不能自行迁移开发库；本轮不进行任何分支/worktree创建或实际任务分发。

交付须给基线与提交号、允许文件清单、实际测试、失败/未运行项。Codex审查合入后统一集成验证，测试mock明确test_mock，真实服务验证使用独立环境；未提交修改不被集成覆盖，自动提交推送遵守仓库fetch/分叉保护规则。

## 7. 测试方法与现有覆盖

| 模块 | 已有依据 | 后续I2需补充/核验 |
|---|---|---|
| 文档解析/索引/RAG | `backend/tests/test_course_rag.py` 的真实行号、PPTX表格、PDF页码/扫描失败、上传索引/故障与权限、真实来源格式回读测试 | 试点材料的代码符号/顺序/原件定位人工核对；跨课知识ID、legacy可见性窗口、来源过期场景；mock不算真实Embedding验证 |
| 抽取/整批处置 | `backend/tests/test_course_extraction.py` 覆盖抽取→合并→发布→学生RAG、不写证据；重复抽取不再调用、非法JSON/引用/名称/归属/端点/多余字段、超时/权限/过期基线、决策缺失/trace伪改 | 并发结果收敛、父级drop、合并自环/关系去重、重复处置、纯outline输出拒绝、源版本变化、同词多处引文，以及真实教师否定先修审核 |
| 审核发布/隔离 | `backend/tests/test_curriculum.py` 覆盖独立送审审核发布、跨课、历史、真实资源映射、私有RAG、审核后变更和revision冲突 | 以I2输出串联，不重复写发布器；验证rejected只读、新草稿重编排不复用旧审批和被驳回trace。迁移保留测试已有，本轮不执行其Alembic迁移用例 |
| 前端已有回归 | `frontend/src/test/curriculum.test.tsx`、`course-rag.test.tsx` 覆盖编排发布、版本冲突、学生刷新、资料上传索引及来源显示 | 当前未见独立候选交互测试；Qoder补选块/8000字符、三intent、整批完整性、merge/drop、双重提交/切课迟到响应、409输入保留、私有提示和无资料状态 |
| 集成/证据保护 | 既有课程发布与Judge0/学伴/路线隔离测试 | 集成后回归原有学习/评测功能，确认I2不触发成绩、掌握度或路径变更；隐私测试不读取/输出隐藏用例 |

普通后端测试沿用conftest：清除开发env、临时SQLite白名单、阻断真实HTTP/socket，模型/Embedding适配明确test_mock。不得用开发数据库、真实学生记录或真实凭据跑测试。本轮仅核对合同和执行隔离回归，不用测试声称I2新功能已实现。

适配本轮的检查命令（Python在Miniconda cpatheval环境，分别于backend/frontend执行）：

```text
python -m pytest tests/test_course_extraction.py tests/test_curriculum.py tests/test_course_rag.py -k "not schema_0006_0007_head_preserves_rows_and_readiness" -o addopts="" -q
python -m ruff check app seed tests
npm test
npm run build
git diff --check
```

以上后端命令明确排除执行迁移的保留性测试；不对开发库运行upgrade/bootstrap/seed。后续完整代码集成的隔离全量回归、必要迁移测试和真实外部验收由Codex另行安排。

## 8. I2 真实端到端验收标准（执行结果见集成验收记录）

在获准的独立试点环境、独立教师/学生账号和真实授权单章材料中执行，不能在开发库补造学生成绩。所用资料可为标记明确的演示材料，但必须说明其性质，不冒充正式教材；记录文件hash、课程基线、模型、调用结果和实际耗时。真实链路不拦截/伪造API结果。

1. **解析与来源**：上传大纲及至少一种实际教材PDF/PPTX/DOCX，回读实际页/幻灯片/行或DOCX段落/表格行；人工核对代码关键符号、知识名称与引文位置。扫描或损坏页如实失败/警告，不填假文本。重复原件复用文档；解析与索引分开操作。
2. **真实DeepSeek抽取**：主动选择≤8块/8000字符，实际模型输出章、可选节、至少一个知识点及有原文依据的关系；无充分关系允许空数组。保存教师草稿且不污染正式图/证据；模型失败或语义不确定项不人为改造成“模型成功”。
3. **教师处置与发布**：核对每条出处，至少验证保留、既有同类型节点合并和舍弃的适用样本；语义不足的必要先修由教师驳回。所有候选整批提交后复用保存/送审/审核/发布，确认未处理项禁止送审、未通过禁止publish；旧发布版不重新激活。
4. **资源与真实RAG**：仅公开授权原件；按第9.5节先建立非legacy课程发布范围，核验teacher绑定下学生不能读原件或检索，再真实Embedding索引/设置资料published，核验仍不可读，最后新草稿审核发布student绑定。已有满足条件的发布基线可复用，不必重复首次建立步骤。学生最终读取结构、原件和真实引用；撤回后不可下载/检索。无足够资料/召回时必须insufficient，不能用伪造教材来源凑PASS。
5. **隔离/失效**：学生不能调用教师候选API，外课教师不可管理；私有原件/答案不进入学生结构/RAG/下载；草稿关系不影响正式先修。模拟或在隔离环境改变版本/权限，过期revision/基线/引文被拒，UI不误报成功；所有可写变更保留审计。
6. **OJ与原业务保护**：发布版绑定至少一道已有正式测试的真实题，学生能到原OJ工作台；如要将“真实题可执行”列为PASS，须在独立试点实际Judge0运行并保存结果，不能用test_mock或仅页面跳转代替。I2本身不触发该提交，也不修改原有评分、证据或路径算法；试点评测按原规则正常产生证据，验收前后分别解释I2写入和评测写入。
7. **前端与记录**：真实浏览器完成资料→候选→教师处置/发布→学生结构/RAG/OJ入口，刷新保持版本，桌面/390px及键盘交互可用；记录已测、失败、阻塞和未测，特别区分DeepSeek、Embedding、Judge0各自结果。未来执行记录追加到IMPLEMENTATION_STATUS，不覆盖历史记录。

只有上述适用闭环完成才能称I2单章真实试点通过；缺少关系材料、合法合并对象、正式练习或公开原件时记录资源阻塞，先补真实样本，不能生成假数据强行通过。完整教学效果、整课覆盖、多worker压力、Neo4j同步、C1/L1/R1/D1新功能均不是此次I2验收的替代品或隐含交付。

## 9. 五项已确定决策与实施边界

本节决定后续I2实现采用的最小范围，均尚未在本轮修改业务代码。没有新增HTTP路径、请求字段、状态枚举或数据表；第4节继续描述基线实际行为，第9.5节新增成员校验是待实施的服务端收紧，不代表当前已拦截所有跨课ID。

上句记录决策定稿时的边界；当前已按上述合并实现第9.5节校验。UTC时间型来源现按同一时刻比较（SQLite naive视为UTC），原件hash仍精确匹配；资源审核指纹采用UTC规范形式。旧approved版本若保存的是另一时间格式的指纹，发布仍可能409，须新建草稿重新审核，不能绕过校验或改写历史审批。

### 9.1 来源可信状态：派生展示，不新增持久化字段

- **决定/理由**：沿用SourceRef、ExtractionTrace.resolution、CourseEdition.status/current/reviews，以及来源校验成功/失败结果。已有数据足以表示“文档定位/人工说明、待处置/已处置、待审/已发布”；独立trusted布尔值会和来源过期、旧版本审核状态产生双份事实。
- **实施边界**：后端保留citation/source_valid及发布前重验，前端仅在组件中组合显示第2.4节状态；置信度、模型说明与逐字引文分开。读取旧草稿不能仅凭曾成功抽取宣称当前仍有效，合并/舍弃trace只显示历史核对依据。
- **兼容约束**：不向v1请求增加source_status/verified/reviewer字段；manual/existing不冒充教材原文，restricted仍是只读投影。抽取hash与RAG更新时间语义保持不变。
- **延期**：原件/OCR人工核对专门记录、跨版本来源认证、多证据可信模型。现有数据不能推导这些事实，UI不能先行宣称已核验。

### 9.2 纯目录抽取：I2仍须包含知识点

- **决定/理由**：保留extract至少一个KnowledgePoint、合法章/节归属，以及publish至少一章/一知识点的规则。I2退出条件是可审核并供学习/RAG使用的真实单章，不为仅目录导入放宽统一课程合同。
- **实施边界**：outline表示“优先抽取目录结构并附有原文依据的知识点”，不表示允许空知识目录。前端在选择时说明该限制；没有知识内容时提示补选教材片段，或在普通课程草稿中人工编排后再补真实知识点。后端对纯章/节输出继续返回502，不保存候选；人工草稿可暂存不完整目录，但不能通过发布校验。
- **兼容约束**：保留outline/concepts/prerequisites及现有状态码，不让模型为过校验编造知识点，不添加allow_empty或新模式字段。
- **延期**：独立纯目录导入/暂存产品及其分步发布规则；需要时另定交付，不阻塞本次I2。

### 9.3 驳回后恢复：新草稿重新编排，旧版保持只读

- **决定/理由**：不实现原位reopen或reset。复用GET旧版/当前版本、POST现有editions和后续编辑审核。被驳回payload绑定旧基线/trace，直接改回draft或整份覆盖当前版本会混淆历史和审核依据。
- **最小流程**：教师查看被驳回版和reason→按当前published_id新建普通草稿（无发布版则legacy基线）→人工迁入仍需保留的节点/关系/资源并修订→重新送审、审核、发布。节点稳定ID和真实SourceRef可保留，但要满足当前课程及来源校验；有冲突时教师处理，不能直接覆盖新的当前目录。
- **复制边界**：I2只做“重新编排”指引/新草稿入口，不做自动差异合并或一键整版克隆。若人工组装完整curriculum后通过现有POST传入，必须基于当前目录，不把被驳回版的reviews、status、reviewed_fingerprint或旧extraction处置当作新草稿审批。普通重编排使用origin=teacher；被驳回trace留在原版本，不迁入新草稿；当前发布基线自动继承的trace仍按既有只读规则保存，不将其重置pending或视为新增内容已审。定制POST中无当前基线trace时extraction为null，不能为保留引文把document来源改成manual。
- **兼容约束**：base_id仍由服务器指向当前发布版，不是被驳回ID；新revision=0、新审批必需。不能用PUT清掉既有草稿的trace，也不通过伪造pending重新调用resolve。相同抽取请求返回旧rejected结果时转此流程，不能把“重试”标为重新抽取成功。当前create允许传curriculum并不代表已实现安全克隆服务。
- **延期**：一键克隆、自动重放决策、专用reopen/clone API和旧版关联字段。I2不新增审阅生命周期。

### 9.4 长请求、重复提交和并发：同步有界调用＋结果复用

- **决定/理由**：保留≤8块/8000字符、现有模型HTTP timeout_seconds=60、同步201响应、event_key、调用前/课程加锁后两次previous查询及状态复核。单章试点不新建SQL任务表或worker通道；60秒是HTTP超时配置，不承诺总响应时间的严格上限，排队/数据库等待还会增加耗时。
- **后端必做核验**：重复同key请求若查到既有edition（无论其draft/in_review/approved/rejected/published），保留真实status且不重开。复用前仍须通过当前权限、文档版本和expected_edition_id校验；发布已改变基线时原请求返回409，不因缓存跳过校验。补并发隔离测试：通过现有锁/二次查询使成功结果收敛到同一版本；发生版本变化则明确409。异常分支不提交半批或绕过校验。多进程/SQLite争锁与崩溃恢复不在此单章承诺内，测试未通过不得声称强幂等完成。
- **前端必做**：pending时禁止重复点击及同表单参数变更，关闭该mutation自动重试；网络断开/网关超时显示“结果待确认”，保留文档/hash/选块/intent/基线。先读取现有版本列表和详情查验，只有与本次上下文一致且无歧义时提示打开已有结果；没找到不等于从未提交成功。用户主动决定重试，不自动选最新一版、改变intent或改选块绕过event_key；不轮询不存在的任务API。
- **兼容约束**：不新增job_id/202、Idempotency-Key头或请求nonce；event_key仍不含model/prompt版本，重排选块不触发强制重算。返回旧版按其状态显示；409不自动套新revision重发写操作。课程版本保存、处置、送审仍用CAS，publish重复调用仍只返回历史结果。
- **承诺边界/延期**：并发请求可能重复调用收费模型，即使最终复用一个草稿；不保证模型exactly-once、断线取消或零重复费用。持久任务、跨进程调用去重、费用幂等和强制重新生成机制延期；不加仅进程内锁来冒充跨worker保证。

### 9.5 资料公开与跨课程映射：沿用两层发布，补服务端成员校验

**决定A：不合并资料published与课程publish，不新增原子联合发布接口。** `curriculum.validate`要求student文档先indexed/published，legacy又允许直接读取已公开资料，因而不能仅靠延后按钮或前端隐藏承诺“审核前不会公开”。使用现有接口按以下顺序完成I2：

1. 原件保持published=false；解析、抽取、处置及索引均可在私有状态进行。当前已公开的原件不因抽取或草稿自动撤回；涉及需保密的新内容时使用新私有文档，不覆盖旧原件。
2. **首次课程发布/范围不明时**，先以document.visibility=teacher完成原课程送审/审核/publish，建立当前发布指针，课程publish写入真实knowledge_ids，资料仍保持私有。无需先让新知识成为资料API的全局正式ID才能抽取；映射由该发布事务落地。
3. 当前课程已有发布版且文档不在student绑定中后，确认原件全部允许学生访问；完成索引并显式PUT资料published=true，提交服务器回读的完整knowledge_ids。此时当前课程仍是teacher绑定（或未绑定该文档），学生原件下载/RAG应仍不可访问；此阶段需测试实际后端隔离，不能只测按钮隐藏。
4. 基于当前发布版另建草稿，将该文档visibility改为student，再按原流程送审/审核/publish。发布后学生可读且来源restricted按实际可见性解除；若已有满足第3步隔离条件的发布基线，跳过首次teacher发布即可。新版本不能只带一个文档而误删其余当前目录/资源。
5. 中途失败停在最近真实状态；不自动补发多个写请求，不静默撤回已被其他人公开的旧资源。教师撤回资料仍用published=false，保留历史版本；不得因映射校验修复而阻止紧急撤回。

上述是**教师显式操作的既有发布流程组合**，不是后台两次自动发布功能；Qoder只呈现步骤/状态和入口。私有答案/隐藏用例原件始终不公开；同一文件混有私有内容时需教师另备可公开版本，不能靠学生绑定过滤替代原件隔离。

**决定B：跨课成员校验纳入I2后端最小必做，不延期给前端。** 现有`validate_knowledge_ids`只验证GraphNode存在/type，管理员/多课教师可见的知识全集不代表所选课程。ZCode在`api/materials.py`内复用`course_scope.knowledge_ids(db,user,[course_id])`检查提交ID集合，不修改共享scope算法：

- 上传或修改知识映射：非空ID必须为有效KnowledgePoint且属于所选文档/上传课程；不能用“用户有权访问另一课”放行。空数组保持合法，未知/外课ID统一业务422，不透露外课信息。重复上传沿用同课hash复用语义，不借重复请求暗改旧文档映射。
- 已有发布版时以其成员范围为准；legacy时沿用现有课程范围兼容查询。新抽取候选尚非正式GraphNode，上传先传`[]`，在课程草稿ResourceBinding关联，通过课程publish更新文档映射；不让资料API接收任意未审候选ID。
- `PUT published=true`时也检查完整提交映射，防止沿用旧的外课污染；映射更改仍受历史资源protect_resource保护，不覆盖旧版引用。`published=false`且映射与服务器当前值相同的撤回保持可用，即使历史映射不规范；修改映射的请求不借撤回绕过成员校验。
- 不回填/删除历史映射、不自动迁移已发布资源；发现历史不规范数据显示需通过新课程版本修订。既有引用只读和409保护继续生效，用户不应被要求为修复新校验清库或重建课程。

**前端约束**：默认上传knowledge_ids为空并通过课程草稿关联；若展示既有知识选择器，只用所选课程已发布structure中的知识节点，而不是全局`/knowledge`集合。legacy无完整目录时不推断全局成员，保留空关联并说明在编排中绑定；读取当前文档映射后原样提交可见性变更，不从旧表单重建映射。服务端校验仍是最后边界。

**延期/兼容约束**：不改变legacy学生读取的全局兼容规则，不开放跨课共享知识，不新建原件脱敏/答案切分服务，不将两个发布改为一事务。路径、字段、HTTP状态与错误信封不变；只收紧本来不属于所选课程的映射，不扩大资料可见范围。无法用既有范围准确归属的历史样本阻塞该样本验收，交Codex处理，不悄悄放行跨课ID。

### 9.6 确定后的任务与验收边界

| 交付方 | 本轮I2开发准备后可分配的范围 | 必须验证 |
|---|---|---|
| 后端ZCode | 资料接口同课成员校验/撤回例外；既有抽取来源、纯目录拒绝、整批处置与重复/并发收敛边界；只在分配材料需要时补解析缺口 | 两课/多课教师/管理员不能跨课标记，空映射/新候选映射/旧引用保护兼容；相同key复用原状态；并发无半批；teacher→资料可见→student发布各步隔离；I2不写学生证据 |
| 前端Qoder | 来源派生说明、outline限制、整批决策；pending禁重入、超时结果待确认/409恢复；驳回后新建草稿指引；按所选课程映射和显式资料开放步骤 | 不新增payload字段/自动重试；不整版恢复旧trace；切课/切版本迟到响应不覆盖输入；资料未公开/未student绑定时不宣称学生可读；空目录或失败有可执行提示 |
| Codex | 公共合同/核心文件保持单一编辑权、审查上述两个限域文件、集成及独立真实单章验收 | 对照当前API串联真实DeepSeek/Embedding/必要Judge0；失败和未测单列；不在此文档修订时派工或迁移 |

补充隔离验收：outline返回仅Chapter/Section→502且不建草稿；rejected保留历史，重新编排仍需新审批；并发同key结果不被标成新模型调用成功；teacher绑定下资料设published=true仍禁止学生读，最终student版才可读；资料撤回和外课/历史异常映射分别测试。新要求未实施前，本轮已有回归通过不能视为这些场景已验收。

保留后续事项：前端独立ExtractRequest/ResolveRequest Schema端点、OCR原件核验记录、纯目录产品、一键克隆/重开、持久队列和跨进程费用去重、跨课共享授权/联合原子发布、多来源精确版面定位；资源内容生成和小节页面继续归C1/L1。它们均不阻塞按上述已冻结合同开展I2单章开发；真实材料或运行环境暴露阻塞时记录事实再调整，不先扩大合同。

初稿验证记录（`d64b37c`，保留）：文档22条API方法/路径与源码AST逐条匹配；4个JSON样例可解析，SourceRef/ExtractRequest/ResolveRequest样例通过Pydantic校验；UTF-8/LF、文件链接和围栏通过。后端相关隔离回归50项、前端19文件/71项、Ruff及TypeScript/Vite构建通过，排除1项迁移测试；保留原有弃用和大包提示，未作真实外部服务或浏览器端到端验收。

本次决策修订验证（2026-10-25）：再次核对五项涉及的源码、资料可见性及文件责任边界；22条API和4个JSON样例未改变，实际路由/Schema、引文span、链接、围栏及UTF-8/LF检查通过。重新执行上述隔离回归：后端50项通过、排除1项迁移测试；前端19文件/71项通过；Ruff与TypeScript/Vite构建通过，保留原有弃用及大包提示。仅契约发生受控修改；未调用真实DeepSeek/Embedding/Judge0/Neo4j，未执行数据库迁移、浏览器真实端到端或部署验收。本记录不替代后续新要求的实现验收，不改写历次实施记录。

五项决策修订停止点（`78f12cf`，保留）：仅提交本契约的五项决策及必要联动修订，未分配ZCode/Qoder任务、未修改业务代码、未执行数据库迁移。合同样例不是真实验收记录；后续DOCX支持单独记录，不改写这次历史结论。
