# I3 集成与真实单节验收记录

日期：2026-10-25。执行范围由 [I3 契约](I3_LESSON_CONTENT_CONTRACT.md) 定义，对应 [主路线图](PRODUCT_ROADMAP.md) 的 C1；本文记录执行证据，不新增路线图。

## 集成基线与修复

- 起点为干净的 `master / 1f1efb3`，与远程一致。实际检查后端 `feature/i3-backend / 52e17fd`、前端 `feature/i3-frontend / 037c71f` 的 diff 和各工作区，两分支均基于该基线。
- 按后端、前端顺序无冲突 `--no-ff` 合并，合并提交分别为 **`e5ed2f5`、`64a8065`**。两个特性分支与 `D:/CPathEval-i3-backend`、`D:/CPathEval-i3-frontend` 保留，未 reset/clean/rebase/强推；I2 worktree 同样保留。
- 复用 CourseEdition.payload、课程锁、既有资料/原文块、DeepSeek 适配器和整版 submit/review/publish；v2 内容与 v1 结构合同显式区分，不建表、不增加 Alembic 版本。
- 集成时发现生成请求将草稿 ID 当作发布基线，已改用 `edition.base_id`；统一前端 Curriculum v1/v2 联合类型，资源 ID 保留首个冒号后的完整内容。
- 幂等查找限定原 edition＋section，复制历史不能认领别版请求。增加只读 `materials_fingerprint` 和 `teaching_focus` 以重建输入；模型返回及采纳时重验全部材料内容/位置、安全资源版本和课程上下文。材料未引用尾部变化也会失效。
- 学生引用保留完整 SourceRef；资源投影重查本版 student 绑定、同课与知识映射。撤回主教材使正文不可读；可选练习/卡片撤回只使对应资源不可用。
- 前端编辑开始时捕获两层 revision，未知写结果锁定后续写入；只读核对保留输入，明确采用服务器版本才清除本地编辑。子面板恢复同时解除父工作台锁，迟到响应不能覆盖其他版本。现有 `api.ts` 可保留业务错误/状态，本轮无需再改。

涉及文件（相对仓库根目录，含特性分支交付）：

| 范围 | 文件 |
|---|---|
| 后端合同与入口 | `app/lesson_contract.py`、`app/course_contract.py`、`app/api/lesson_content.py`、`app/api/curriculum.py`、`app/main.py`（均在 backend/） |
| 后端服务 | `backend/app/services/lesson_content.py`、`curriculum.py`、`course_extraction.py` |
| 后端测试/真实工具 | `backend/tests/test_lesson_content.py`、`test_lesson_publication.py`、`test_i3_integration.py`；`backend/tools/check_i3_live.py` |
| 前端 | `frontend/src/curriculumTypes.ts`、`lessonTypes.ts`、`pages/teacher/CurriculumManager.tsx`、`LessonContentEditor.tsx`、`LessonContentPreview.tsx` |
| 前端测试 | `frontend/src/test/lesson-content.test.tsx`、`lesson-content-recovery.test.tsx` |
| 文档 | 本记录、`I3_LESSON_CONTENT_CONTRACT.md`、`IMPLEMENTATION_STATUS.md` |

## 自动化回归

| 检查 | 实际结果 | 证据/边界 |
|---|---|---|
| 合并原版后端全量 | 341 passed，1 warning，129.12s | 隔离库、外部适配 test_mock |
| 合并原版前端全量/构建 | 25 文件 / 105 passed；build PASS | Vitest、TypeScript、Vite |
| 最终后端全量 | **347 passed，1 warning，207.90s** | Miniconda cpatheval；`python -m pytest -o addopts="" -q` |
| 最终前端全量/构建 | **25 文件 / 106 passed；build PASS** | `npm test`、`npm run build` |
| Ruff | PASS | `python -m ruff check app seed tests tools/check_i3_live.py` |
| Git/保护检查 | PASS | `git diff --check`；显式暂存；开发库和 .env 前后 SHA-256 一致 |

新增6项后端回归覆盖版内幂等/复制历史、模型等待中资源或 locator 改变、采纳前资源或未引用原文尾部改变、学生资源绑定撤回；前端增加显式采用后的退出编辑与解除父级锁检查。其余 I3 用例覆盖权限、伪造引用/资源、推测/pending/私有依赖阻止发布、v1 指纹兼容和安全学生投影。

自动化的假适配器均为 test_mock，不能算真实服务验收。保留 Starlette/httpx 弃用警告及 Vite 大包提示；没有为消除提示更换依赖。最后全量通过后仅补充真实工具的只读原件复核/并发触发入口及文档，再次 Ruff 通过。

## 真实环境、原件与模型

使用 `outputs/i3-live-20261025/` 的带标记隔离库 `i3-live.db`：从此前 I2 验收隔离库用 SQLite backup 复制，导入应用前指定 DATABASE_URL；**没有对开发库或本轮隔离库执行迁移**。复用 I2 的真实原文/向量，新建隔离教师/学生身份与外课账号，无成绩或掌握度记录。API 和构建后的前端同由 127.0.0.1:18081 提供，Edge 连接真实接口，无路由 mock。

| 原件 | SHA-256 | 本轮重新解析 |
|---|---|---|
| `test_materials/i2/C_Programming_Syllabus.docx` | `4dc4fb52acc8926bf9dabd3e451e9f59ddc217c8031722e8e6f424ce2d50130c` | 78 块，与隔离库逐项相同 |
| `test_materials/i2/C_Programming_Loops_Chapter.docx` | `81cc5975f5f0c703838dca26422ae6d79e305dbe334194f27cd2c1136d026a42` | 158 块，与隔离库逐项相同 |

试点小节 **4.2 while 循环：先判断再执行**。选择教材6块、合计631字符：正文第22、23、29段，正文表5、6、8的第1行；包含标题、判断顺序、语法、完整 C 代码、输入5的执行过程及 n=0 边界说明。DOCX `page=null`，真实定位为段落/表格行＋块内字符区间，不虚构排版页码；图片、公式、页眉页脚、批注和文本框不在解析能力内。

关联真实 SQL 知识 while、for、累加器和既有演示练习 **`problem-005 / 累加到N`**，保留 is_demo；未生成题目或隐藏用例。教师按小节教材显式选块，不把 RAG top-5 当完整教材，也不把 AI 正文反向索引成原文。

| 实际 DeepSeek 请求（deepseek-chat） | 耗时 / completion tokens | 实际结果 |
|---|---|---|
| 第1次 | 10.359s / 2281 | 校验成功，保存 pending；后续显式采纳到草稿 |
| 第2次 | 10.531s / 2503 | 上游 HTTP200；textbook_quote 内容不等于对应 quote，应用 **502拒绝**，不落提案、不改正文 |
| 第3次（教师主动缩小教学重点） | 7.172s / 1542 | 校验成功，保存新 pending；教师明确舍弃，原正文不变 |

第2次失败不改写模型响应、不用模板填补、不自动重试收费请求。原始请求/响应分别保存为本机 `provider-5933d089362241df8c59d519646a84e4.json`、`provider-ddb94c40dfe54786a8f3df146234df50.json`、`provider-0180ef611e994b188aebf9d38bded80e.json`。

真实 Embedding 为 **BAAI/bge-m3**：原文索引 API 复用 I2 已有向量；另用现有适配器实际请求探针成功，HTTP200、0.421s、1024维。本轮**没有重新对158块批量嵌入**，也没有重新调用学伴生成 RAG 回答；不以缓存索引操作冒充新的批量 Embedding 验收。

## 教师浏览器闭环与内容质量核对

1. 真实教师登录工作台，选择第5版草稿和4.2小节，选原文、知识与已有练习，通过按钮发起真实生成。pending 时正文 revision 为0、学生无该节正文（404）。
2. 预览逐字引文与“教材转述/AI补充/未核实推测”标签，显式采纳到草稿；原始模型提案保留不变。教师逐条核对引用，并实质修订教材 n=1..1,000,000 与既有题允许 n=0 的边界区别、漏写自增造成不终止的前提以及反例，填写说明和保存理由。
3. 原提案的 inference 文本经实质改写为 teacher 内容，不只是切换可信开关。所有代码保持 `execution_status=not_run`；未在宿主机运行或声称 Judge0 通过。
4. 保存后正文 **content_revision=2**，共 **11块/6条引用**，五类最小内容齐备。加入教师专用批注哨兵，学生投影不可见；未伪造视频或新资源。
5. 教材仍私有时，真实送审返回422。教师通过原资料索引/公开 API 明确公开原件；未自动帮模型开放资料。再生成失败及新 pending 均不覆盖已编辑正文，pending 未处置送审再次422。
6. 在 **390×844** 下明确舍弃第3次提案、保存送审、填写审核通过理由、明确发布。第5版 **revision=12 / current=true**；生成历史为 adopted＋discarded。操作由 Codex 扮演隔离教师，不代表真人任课教师审核或课堂效果。

关键标识：

- 当前发布版：`b6746437ce164e78b363a15334d7c245`（第5版）；基线：`3ba78d34828c4b299fe8ba4023e88bbe`（第4版）。
- 小节：`extract-3569e1e81da4cf5719bb6d4db08522a8`；教材：`06226436bb6345a1ba77eec947c4e698`。
- 后续隔离测试草稿：`9fa3f45bd9b6453d9ea3179aff6a2889`（第6版，未审核、未发布）；其内容不改变第5版学生输出。

## 真实权限、失效和异常恢复

| 检查 | 实际证据 |
|---|---|
| 学生安全读取 | GET 当前小节200、available、course_number=5、content_revision=2；Cache-Control: no-store；6条 SourceRef 的 quote/span 与 SQL 原文精确一致 |
| 教师内容/提案/学生隔离 | 第2次失败及第3次 pending 不改活动正文；学生响应无 generations/last_edit/teacher_notes/私有哨兵；第6版保存未审核正文后学生仍读第5版 |
| 权限 | 无登录401；外课教师/学生读小节404；学生访问教师版本接口403；旧 expected_edition_id 409 |
| 私有资料依赖 | 送审422；发布后正常资料撤回 API 使教师/学生走学生读取接口均 unavailable、lesson=null；恢复后 available |
| 失效引用 | 第6版故意错移 citation 字符区间，保存422；不留下非法正文 |
| 原文损坏 | 仅在带标记隔离库临时改动所选原文未引用尾部，学生正文隐藏；finally 还原后恢复可读。此项为真实 SQL 故障注入，不是自然发生的教材损坏 |
| 真实409恢复 | 浏览器编辑第6版本地正文期间，另一正常 API 写将草稿 revision 1→2；浏览器保存409，本地哨兵保留。只读核对不覆盖；点击“采用服务器内容”后清除旧输入、退出编辑，课程选择恢复，未自动重发 |
| 学生浏览器/刷新 | 真实学生登录、现有图谱显示第5版和4.2；浏览器实际 fetch 小节 API 为200，刷新后相同，无未审核哨兵和教师字段 |
| 窄屏 | 教师提案/编辑/来源/审核发布/恢复及学生图谱在390px操作，document.scrollWidth=390；审核发布和长页按钮可 Tab/Enter 操作 |

未知写结果、连接中断及超时后的手动核对主要由 test_mock 自动化覆盖；本轮真实浏览器覆盖业务422、明确模型502和并发409，**没有伪称完成真实断网/60秒超时压力测试**。控制台记录的预期422/502/409与这些拒绝场景相符，不能说全程零错误。

## 退出结论、边界与本机证据

**I3 最小单节试点退出条件通过。** 真实教材→真实模型→来源展示→采纳与实质编辑→舍弃后续提案→保存→整版审核发布→学生当前版本安全读取已打通；自动化全量、Ruff、构建及390px基本可用性通过。无需迁移现有开发数据库。

仍须后续验收/开发：

- 模型输出并非每次成功（本轮3次中1次被合同拒绝）；整章扩展、教学语义准确性和真人课堂效果不能由此单节推断。
- **L1 完整学生课程学习中心尚未开发**；本轮学生端验收为现有课程结构和真实读取 API，不宣称已有小节正文页面、回答提交、进度/续学或互动评分。
- 代码示例未运行、未调用 Judge0；多 worker 压力/零重复付费、真实断网超时、容器代理和部署环境仍未验收。
- 视频真实资源仍缺失；源文件的图片/公式等解析不在本轮，双轨路线、学分/证书、OJ和掌握度算法不改。

本机原始证据在被忽略的 `outputs/i3-live-20261025/`（events.jsonl、provider响应、student-published.json、proposal-isolation.json、browser-student-read-after-second-reload.txt、recovery-*.txt、截图），最终后端日志在 `outputs/i3-integration-20261025/backend-final.txt`。这些本机附件不随Git提交；账号临时密码、数据库、令牌、.env和浏览器缓存均未暂存。验收后 Submission/MasteryEvidence/KnowledgeState 均为0，原开发数据库与 .env 哈希不变。全部分支/worktree保留，不继续下一阶段。
