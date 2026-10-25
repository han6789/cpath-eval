# I2 集成与真实单章验收记录

日期：2026-10-25。这是执行证据，不是第二份开发计划；产品范围仍以 [主路线图](PRODUCT_ROADMAP.md) 和 [I2 契约](I2_IMPLEMENTATION_CONTRACT.md) 为准。

## 集成基线与范围

- 开始时 `master / cef974e` 与远程一致、主工作区干净。后端 `feature/i2-backend / e27589c`、前端 `feature/i2-frontend / 279cb51` 均直接基于 `cef974e`，各自工作区干净；检查实际 diff 后按后端、前端顺序 `--no-ff` 合并，无冲突。
- 合并提交：`ef206ad`（后端）、`8211ff2`（前端）。两个特性分支和 `D:/CPathEval-i2-backend`、`D:/CPathEval-i2-frontend` 均保留；未 reset、clean、自动 rebase 或强推。
- 后端复用现有资料/候选/整批处置/课程发布 API，仅收紧同课知识映射并保留历史异常映射的紧急撤回。前端复用原工作台和课程生命周期，没有第二套课程管理系统、新 API、数据表或依赖。
- Codex 集成修复：UTC 时间版本比较及资源指纹；写请求结果不确定时的手动核对；抽取查找绑定原课程/发布基线；共享错误处理；真实材料触发的提示约束补充；无评测时的 RAG 回退文案。不改 Judge0、掌握度算法或正式认证规则。

实际变更文件（相对仓库根目录，包含两个特性分支）：

| 范围 | 文件 |
|---|---|
| 后端资料权限 | `backend/app/api/materials.py` |
| 后端集成服务 | `backend/app/services/chat.py`、`course_extraction.py`、`curriculum.py`、`materials.py`、新增 `source_versions.py` |
| 后端测试与复现工具 | `backend/tests/test_i2_contract_decisions.py`、`test_i2_rag_fallback.py`、`test_i2_timestamp_versions.py`；`backend/tools/check_i2_live.py` |
| 前端共享合同 | `frontend/src/api.ts`、`curriculumTypes.ts`、新增 `writeOutcome.ts` |
| 教师工作台 | `frontend/src/pages/teacher/CandidateReview.tsx`、`CourseExtraction.tsx`、`CourseMaterials.tsx`、`CurriculumManager.tsx` |
| 前端回归 | `frontend/src/test/api-errors.test.ts`、`candidate-review.test.tsx`、`course-extraction.test.tsx`、`curriculum.test.tsx`、`i2-decisions.test.tsx` |
| 文档 | `docs/I2_IMPLEMENTATION_CONTRACT.md`、本记录、`IMPLEMENTATION_STATUS.md`、`PRODUCT_ROADMAP.md` |

## 自动化检查

| 检查 | 实际结果 | 边界 |
|---|---|---|
| 合并原始版本后端全量 | 312 passed | 隔离 SQLite、显式 test_mock 外部服务 |
| 合并原始版本前端 | 22 文件 / 86 passed；build PASS | Vitest / TypeScript / Vite |
| 集成修复后后端全量 | **322 passed，1 warning，119.75s** | `python -m pytest -o addopts="" -q`；含隔离新库迁移保留测试，不连接开发库 |
| 集成修复后前端 | **23 文件 / 96 passed；build PASS** | `npm test`、`npm run build`；后续仅注释调整 |
| Ruff | PASS | `python -m ruff check app seed tests tools/check_i2_live.py` |
| Git 差异 | 提交前执行 `git diff --check` | 仅显式暂存已审阅代码、测试与文档 |

新增来源时间用例覆盖 naive UTC、`+00:00`、`Z`、等值 `+08:00`、真实微秒/秒级变化、API 时间版本送审，以及 SQLite expire 前后的题目/测试资源指纹。旧原件 hash 保持精确比较；RAG 元数据更新时间变化仍使旧来源失效。

前端覆盖未知保存/发布结果、只读核对后显式采用服务器版本、本地输入保留、不自动送审/重放、基线不匹配不认领抽取结果，以及非法 fields / 非 JSON / 不确定 500 / 明确模型合同 502 的区别。故障注入属于自动化 test_mock，不能算真实网络故障压力验收。

过程中曾有新增测试断言选项名称歧义、测试 fixture 引用错误，均已修正。RAG 文案修复后有 1 个既有回归要求保留“尚无评测”措辞；保留该兼容提示并移除虚构失败判断后，最终全量 322 项通过。保留 Starlette/httpx 弃用及 Vite 大 chunk 提示，没有以修改依赖掩盖。

## 真实 API、模型与来源验证

使用独立目录 `outputs/i2-live-20261025/`，独立 `i2-live.db`、新教师/学生账号及班级。`tools/check_i2_live.py` 在导入应用/引擎前指定独立数据库，并校验目录标记；仅 `prepare` 对全新隔离文件执行 Alembic，未对已有开发库执行迁移、bootstrap 或 seed。真实配置为 DeepSeek `deepseek-chat`、Embedding `BAAI/bge-m3`，SQL 图谱。

| 原件 | SHA-256 | 真实解析 |
|---|---|---|
| `test_materials/i2/C_Programming_Syllabus.docx` | `4dc4fb52acc8926bf9dabd3e451e9f59ddc217c8031722e8e6f424ce2d50130c` | 78 块 |
| `test_materials/i2/C_Programming_Loops_Chapter.docx` | `81cc5975f5f0c703838dca26422ae6d79e305dbe334194f27cd2c1136d026a42` | 158 块 |

这些是用户提供的原创教学验收样例，非学校正式认证文件。原件字节不变；DOCX `page=null`，来源确为正文段落/表格行及块内字符位置，不冒充 Word 排版页码。重复原件上传复用文档，未产生第三份资料。解析代码符号/缩进、PDF/PPTX/TXT/MD 的原有回归包含在最终全量测试中。

真实抽取主动选取每份 8 块，大纲 433 字符；原始模型 JSON 原样留在本机验收目录。前两次大纲输出因章节名称跨表格分隔符拼接而返回 502，未创建候选；首次原始响应还包含孤立知识点及非知识点关系端点。提示词增加连续名称示例、必需父级及端点约束后，第三次大纲成功（5.984s、11 节点/2 关系）；教材成功（4.219s、6 节点/1 关系）。不修补模型响应、不放宽逐字引用或归属校验、不自动重试收费调用。

教师账号逐条核对来源后：保留有依据的节点，将大纲 `for` 合并到既有 `kp-02-06`；舍弃粒度不清的“循环不变式直觉”和从“关系表达式→循环条件”外推到 while 的必要先修。教材同名章节、while 小节及 while/for 语义项经人工确认合并；新增循环条件。while/for 保持相关关系，未变成相互硬性先修。合并不覆盖既有知识说明/稳定 ID，双文档 trace 与各自资源映射保留。

课程版本 1 `beb08f689c234bd8a1e2cb66f534077f` 经浏览器整批处置、送审、审核、发布；版本 2 `4e3f4a88f2cc40c2a5bf2774efcd03f9` 经正常 API 同样流程发布。未处置候选送审被拒，不能绕过审核发布。历史已发布版再次 publish 返回只读 200，旧 revision/当前指针不变，不能误当重新激活。

首次课程发布保留 teacher 文档绑定。对 236 个真实块分 15 批调用 Embedding 成功；资料 indexed/published 后，teacher 绑定仍使学生下载 404、RAG insufficient。再建普通草稿，审核发布 student 绑定为版本 3 `3274ef2093e74bc18656381336023e60`，两份原件下载 200。学生真实聊天返回 `mode=llm`、5 个来源、4 处引用（DeepSeek 3.313s），数据库逐条核对 excerpt/locator 与当前原文一致。

撤回两份资料后：学生下载 404、RAG insufficient、旧引用 `sources_current=false`；之后恢复资料公开，当前课程指针保持。学生访问教师资料 API 为 403。外课权限、来源/基线过期、并发收敛等其余拒绝场景以隔离回归为依据，不冒充多 worker 真实压力验证。

## 浏览器验收

使用 Playwright CLI 驱动本地 Edge，连接 `127.0.0.1:18080` 的隔离应用及生产构建；没有路由 mock 或伪造响应。

- 桌面核对资料列表、选块、已有候选命中、逐字来源和置信度，实际选择 keep/merge/drop，整批保存、送审、填写审核意见、通过与发布。刷新后版本历史及第 3 版当前指针仍存在。
- 学生读取第 3 版 10 个知识点及来源，点击既有“累加到 N”进入原 OJ，确认自测/正式提交入口存在；未点击执行或正式评测。
- `390×844` 的课程结构、教师当前版本和聊天页面均测得 `scrollWidth=390`。通过 Tab/Enter 发送真实学伴消息，展开教材引文、下载原件；浏览器下载教材 SHA-256 与原件一致。桌面聊天页 console 无错误/警告。
- 浏览器首条问题触发真实模型 `unsupported_certainty_claim`，界面标明规则反馈、保留真实检索片段；没有当作模型成功。由此发现无评测回退误拼接“部分测试未通过”，已仅修正 `services/chat.py` 文案并新增两项隔离回归。后续新会话真实请求成功显示“模型辅助反馈”与课程引用（3.219s）。
- RAG 问题同时问判断时机和先修关系时，top-5 召回包含关系依据而未包含具体判断时机定义；模型如实说明局部资料不足，不把“有来源”算作完整回答质量通过。
- **390px 全浏览器补验 PASS**：通过文件选择器上传同一教材，使用“仅导入解析”复用原文档；重新选择 8 块 / 326 字符，基于第 3 版触发一次全新真实 DeepSeek 调用（5.000s），产生 6 节点/1 关系。逐条核对后将 6 个重复节点合并到既有同类型节点、保留相关关系，整批保存、送审、填写意见、通过、显式发布第 4 版 `3ba78d34828c4b299fe8ba4023e88bbe`；送审和发布通过键盘焦点＋Enter 操作。重复节点/关系没有重复投影，资料仍只有两份，10 个知识点和真实题绑定保持。390px 账户菜单可正常退出切换账号，学生刷新回读见第 4 版。

本机原始 JSON、逐步快照、截图、测试日志保存在 `outputs/`；账号密码、DB、下载缓存不提交。旧侧栏在默认 720px 高窗口下退出按钮超出视口，1440×1000 及 390px 账户菜单可以访问；这是既有界面限制，本轮未扩展为公共布局重构。

## 退出结论与保留边界

**I2 最小单章试点达到退出条件**：真实教学样例的解析、DeepSeek 抽取、人工处置、既有发布生命周期、资料权限和真实 RAG 均有实际证据；桌面及390px核心浏览器操作通过。这里的“通过”不包含模型稳定性/完整回答率承诺：2 次抽取合同失败、1 次聊天合同回退及局部召回不足均保留，失败未伪装成功。教师角色由Codex操作隔离账号，不宣称真人教学有效性。

Judge0 本轮未调用，OJ 仅验入口，不能声称“真实评测通过”。隔离环境仅复制既有演示题 `problem-005`（含现有测试、保持 is_demo），不生成假题或学生成绩；所有阶段检查 Submission、MasteryEvidence、KnowledgeState 均为 0。开发数据库与 `.env` 前后 SHA-256 一致。

不包含：整课自动构建、教学效果/真人课堂验收、纯目录导入、后台任务/恰好一次模型费用、多进程压力、OCR/精准版面、全局知识迁移、Neo4j、课程内容生成 C1、学习中心 L1 或双轨认证。现有服务校验与显式审核仍是边界，不作模型永不失败的承诺。
