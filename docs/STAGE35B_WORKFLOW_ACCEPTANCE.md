# CPathEval 3.5-B 真实教学业务闭环验收

日期：2026-11-02（Asia/Shanghai）。结论：**PASS**。主课程已完成教师资料导入、AI 构建、人工审核发布、学生学习与真实评测、教师学情回读。当前没有遗留的演示阻断问题。本轮到此阶段结束，不合并 master、不进入下一阶段。

## 1. 基线与隔离环境

| 项目 | 状态 | 实际结果 |
|---|---|---|
| Git / HEAD | PASS | 起点为 `a51684156e33e79ac83dfec8126896996b820452`，与 `feature/3.5b-teacher-product` 的远程基线一致。 |
| 独立分支 | PASS | 任务继续时已在 `feature/3.5b-workflow-acceptance`，HEAD 正确，沿用该分支，没有删除或重建它。 |
| 工作区 / worktree | PASS | 开始时仅有未跟踪 `output/`；保留其全部原有文件及全部 7 个 worktree，没有提交这些既有临时文件。 |
| 远程核对 | PASS | `origin` 仍为 Gitee SSH 地址；开始及交付前执行 fetch，`master...origin/master` 为 `8 0`；没有合并、rebase 或强推。 |
| 隔离数据库 | PASS | 新建 `backend/outputs/stage35b-workflow-20261102/acceptance.db`，仅对新库运行现有 bootstrap / Alembic 至 `0011`。没有复制旧库中的学生成绩。 |
| 原开发库 / 配置 | PASS | `.env` 与 `backend/cpatheval.db` 的前后 SHA-256 一致，校验摘要保存在证据 JSON。原有两个 acceptance 数据库未被本轮服务使用。 |
| 运行时 | PASS | Miniconda `cpatheval`；API `127.0.0.1:8010`、前端 `127.0.0.1:5180`，worker 指向相同新库。无 venv，无本机执行学生 C 代码。 |
| 浏览器 | PASS | 桌面真实浏览器操作，交付截图为 1265×712 或 1425×990 等桌面尺寸；未开展 390px 测试。 |

仅通过进程环境设置 `DATABASE_URL`、`CORS_ORIGINS`、前端 `CPATHEVAL_API_PROXY` 和 `LLM_MODEL=deepseek-flash`，未修改 `.env`。另对 `.env` 原有 `deepseek-chat` 进行一次真实兼容性探针，返回了有效 JSON；没有把 test_mock 当作模型服务。

教学资料为 Nick Parlante 的 [Stanford《Essential C》原 PDF](https://cs.stanford.edu/people/nick/compdocs/Essential_C.pdf)，29 页、58,507 字节，SHA-256 `38cef678043eea0be8dd86eb7bb3222b68694b4c4c321d9e913d466980a4eda8`。保留作者及非商业使用说明，PDF 留在本地隔离目录，不随代码提交。它是 1996 年讲义；本轮正文明确说明典型字节数不是标准保证，并排除了其中过时的指针描述，不将历史讲义宣称为现代 C 标准全文。

主课程 `ee7d19df-a505-4a67-ac0e-6949471a792b`，名称“3.5B 验收演示 · Essential C”。先发布 V1 知识目录，再基于 V1 创建、审核并发布含正文的 V2；当前正式版本为 `d235885988324b00b978ea43c0ac652b`。这是现有 I3 合同要求的两阶段流程，没有放宽发布基线保护。

## 2. 教师端实际验收

| 验收项 | 状态 | 实际操作与证据 |
|---|---|---|
| 上传 PDF、解析、分块 | PASS | 浏览器上传真实教材，得到 68 个带真实页码的片段，原件保存在隔离库。见截图 01。 |
| Embedding 与索引 | PASS | 全量索引分 5 批调用真实 BAAI/bge-m3，均 HTTP 200，68 块建立索引。不是本地随机向量。 |
| AI 抽取知识与目录 | PASS | 修复后真实生成 13 个章、节、知识点候选。教师在浏览器保留 4 个、舍弃 9 个，将主课收敛为 1 章、1 节、2 个知识点。见截图 03。 |
| AI 抽取关系 | PASS | 主课本批未输出关系，未将它冒充非空关系抽取。另在无学生的隔离专项课程中，以同一 PDF 的 2 块原文真实抽取 12 个节点及 2 条 SIMILAR_TO。教师在浏览器保留 char→int、舍弃另一条，并保存完整处置。见截图 17。 |
| 知识审核、关系与正式图谱 | PASS | 主课教师另行添加有依据的 int→unsigned 相关关系，保存、送审、审核并发布。教师正式图谱显示发布版 2、2 节点、1 关系，可查看来源。没有生成无依据的必要先修。见截图 08。 |
| AI 课程规划与正文 | PASS | AI 目录候选进入现有编辑器；V2 基于 V1 调用真实模型生成 9 块正文，覆盖目标、讲解、代码、易错点、理解检查五类，含 5 条可定位引文。 |
| 教师修改、审核与发布 | PASS | 教师明确采纳 AI 提案，再修改学习目标、来源标注和保存理由；随后关联练习，保存、送审、审核并显式确认发布 V2。见截图 05、07。 |
| 资料两层发布 | PASS | 浏览器先发布原件，再将课程内既有资料绑定改为“课程学生”，保留抽取知识映射与来源；学生实际下载成功。见截图 01、04。 |
| 编程题管理 | PASS | 通过真实教师 API 创建原创非负整数求和题，配置标准程序、2 个公开样例及 1 个私有用例。第一次不足 3 用例的验证请求被 422 拒绝，补齐后真实 Judge0 验证通过；浏览器核对并显式发布。 |
| 题目与小节关联 | PASS | 浏览器将正式题加入 V2 的学生资源绑定与小节练习引用，学生从小节进入对应工作台并返回原小节。 |
| 客观题管理 | PASS | 浏览器创建、保存、发布 unsigned int 单选题，关联主课小节及知识点；发布后只读。见截图 06。 |

关系专项课 `stage35b-relation-check` 只用于补足非空 AI 关系候选与人工处置覆盖：无学生、无成绩、未发布；它没有替换主课程 V2，也不作为完整学生课程的交付对象。

## 3. 学生端与学情闭环

| 验收项 | 状态 | 实际结果 |
|---|---|---|
| 正式课程与正文 | PASS | 独立 student 浏览器会话读取 V2、1 章 / 1 节、教师修改后的目标及全部五类正文，未读取教师私有批注。见截图 09、16。 |
| 局部图谱与来源 | PASS | 学生小节显示 int、unsigned、相关关系及来源页码；评测后显示 75%、1 次观测。见截图 11、16。 |
| 原资料下载 | PASS | 浏览器实际下载 PDF，下载件 SHA-256 与上传原件完全一致。 |
| 真实多轮 AI 学伴 | PASS | 同一会话两轮追问，两条助手记录均为 `mode=llm`；每轮真实检索 5 个片段，分别通过 3 / 2 条引用校验，浏览器可展开来源。刷新/离开返回后历史仍可回读。见截图 10。 |
| 形成性行为与成绩隔离 | PASS | 阅读、聊天后正式提交数、掌握度记录和掌握度证据均为 0；没有把聊天或阅读当作已掌握。 |
| Judge0 自测 | PASS | 第一次自动化输入误将程序插入初始代码前，真实返回重复 main 的编译错误；核对并全文替换后再次自测，公开输入输出 12，未产生正式成绩。未将操作失误归为系统修复。 |
| Judge0 正式评测 | PASS | 提交 `13698cc9c9644a12bf4d80de0ec49c4e`，`judge_mode=judge0`、accepted、100 分；真实编译器 C (GCC 9.2.0)。学生只看到 2 个公开样例，私有用例内容不返回。见截图 12。 |
| 客观题判分 | PASS | student 浏览器选正确项得 100；student2 通过真实 API 选错误项得 0；重放同一 request_id 回读同一记录。提交前不返回答案与解析。见截图 13。 |
| 掌握度与证据 | PASS | 只有正式 Judge0 提交生成两个知识点的证据：各 1 次观测、推断值 0.75。客观题作答前后掌握度证据数量不变。未修改算法，也未声称一次通过证明完全掌握。 |
| 学习位置与阅读记录 | PASS | 浏览器逐块确认 9 块，服务器阅读摘要为 1/1；离开返回后恢复 9 个已确认标记及历史评测。缓存修复前后的回归测试与真实回读均已完成。见截图 16。 |
| 学习路径联动 | PASS | 对同一主课两目标，student2 无编程证据时为 3 项（2 知识 + 1 练习）；student 真实通过后规则规划为 0 项，不重复推荐已通过题。这里只操作现有规则规划，没有再调用 AI 路线生成。见截图 14、证据 JSON。 |
| 教师学情回读 | PASS | 主课显示 2 位学生、1 次真实编程提交 / 100% 通过、2 次客观作答 / 50% 正确；student 为 2 个观测知识点、75%、已阅 1/1，student2 无编程观测。见截图 15、18。 |
| 学生间权限 | PASS | student2 请求 student 的编程结果和客观题记录均返回 404；student 请求教师管理接口返回 403。 |

学习记录均由本轮实际操作产生。student2 的错误客观题是明确的隔离验收操作，不是种子中预置的虚构成绩。

## 4. 发现的问题、分类与最小修复

| 问题及分类 | 初始状态 | 修复后 | 文件与处理 |
|---|---|---|---|
| 模型适配：默认思考模式耗尽 4000 token，模型 HTTP 200、业务 503，无候选 | FAIL | PASS | `backend/app/adapters/llm.py`：仅对官方 DeepSeek 主机的已知模型关闭 thinking；兼容其他提供方原请求；保留截断拒绝。普通及流式共 7 项 test_mock 回归。 |
| 提示合同：英文教材顶层标题被当成无父级 Section，三次业务 502 拒绝保存 | FAIL | PASS | `backend/app/services/course_extraction.py`：明确 Chapter 的目录含义、结构示例及父级自检；名称保留原文，消除“中文名称”与逐字来源规则冲突。原文、拓扑和审核校验没有放宽，也没有自动改写模型输出。 |
| 前端：既有资料绑定不能直接切换访问范围，移除后重加会丢失候选知识映射 | FAIL | PASS | `CurriculumManager.tsx`：逐条绑定增加访问范围选择；只改变 visibility，保留知识映射与来源，仍需保存审核。新增交互回归。 |
| 前端：首次建课无正式基线，AI 正文按钮禁用但未解释原因 | FAIL | PASS | `LessonContentEditor.tsx`：明确提示先发布目录再基于正式版生成正文；沿用原 I3 服务端合同。 |
| 前端：已确认阅读返回小节后命中旧摘要缓存，短时间显示旧状态 | FAIL | PASS | `usePositionSync.ts`：成功写入且串行队列结束后使课程摘要失效；保留 CAS、冲突与未知结果保护。`SectionPage.tsx` 修正恢复提示。新增缓存窗口内重开小节的回归，修复前实测失败、修复后通过。 |
| 前端：已规划且 0 任务仍显示首次规划引导 | FAIL | PASS | `Path.tsx`：区分尚未规划与已规划但无待完成任务，不宣称完全掌握，不修改路径计算。 |

新增/修改测试：`backend/tests/test_llm_deepseek.py`、`frontend/src/test/curriculum.test.tsx`、`frontend/src/test/position-conflict-recovery.test.tsx`。另外修改本报告、实施状态及截图/脱敏证据文件。没有改评分、掌握度、路径算法、冻结迁移快照、数据库模型或 `.env`。

DeepSeek 适配依据：[官方默认思考模式及关闭参数](https://api-docs.deepseek.com/guides/thinking_mode/)。模型失败和引用/拓扑不合格都保留真实报错，没有自动降级成伪造成功。

## 5. 外部调用与自动化检查

| 项目 | 状态 | 实测 |
|---|---|---|
| Embedding | PASS | 7 个真实请求均 200：上传索引 5 批 + 两轮查询各 1 次。 |
| DeepSeek Flash | PASS | 9 次真实请求：抽取 6 次（含 4 次初始业务失败及 2 次成功）、正文 1 次、学生流式问答 2 次。全部模型 HTTP 200 不等于全部业务成功，失败已单列。 |
| 原配置模型兼容性 | PASS | 1 次真实 deepseek-chat JSON 探针通过；完整课程生成使用进程覆盖的 deepseek-flash。未宣称两个模型均完成全链路。 |
| Judge0 | PASS | 参考程序 3 用例验证、学生 2 次自测、正式提交 3 用例，共 8 次用例/自测执行；轮询 HTTP 请求总数未采集。均使用真实服务，应用未使用宿主机编译器。 |
| 费用限制 | PASS | 按请求 UTF-8 字节和最大输出额度预留，输入/输出分别采用 3/12 元每百万 token、Embedding 1 元每百万 token 的保守预算系数；本轮总预留估算 **0.761147 元**，低于 3 元，未触发追加授权。预算系数不是账单单价或实际扣费。 |
| usage 完整度 | PASS | 非流式服务回报合计输入 31,985、输出 11,994 token（含 Embedding 输入及最初耗尽的思考 token）；两次流式不回报 usage，各按最大 1000 输出 token 及完整输入预留。未伪造精确账单。参照[官方价格页](https://api-docs.deepseek.com/quick_start/pricing/)。 |
| Pytest | PASS | 最终 **467 passed**；默认测试隔离配置禁止读取开发密钥或访问真实外网；使用模拟适配器的测试属于 test_mock，不能替代上述真实验收。 |
| Ruff | PASS | `python -m ruff check app tests seed tools`。 |
| Vitest | PASS | 最终 **39 文件 / 273 项通过**，test_mock 与真实浏览器/API 验收分开记录。 |
| TypeScript | PASS | 最终 `npx tsc -b`。 |
| 生产构建 | PASS | 最终 `npm run build`；保留既有大 chunk 提示，没有为验收进行无关拆包重构。 |
| diff / 文件安全 | PASS | `git diff --check`；只提交已核对的代码、测试、文档及桌面截图，不提交数据库、原 PDF、私密登录文件、API 日志、`.workbuddy/` 或原有 `output/`。 |

Pytest 保留 1 条 Starlette/httpx 弃用警告。测试与外部调用明细见 [脱敏证据 JSON](stage35b-workflow/evidence.json)。本地原始运行日志及诊断脚本保留在被忽略的 `backend/outputs/stage35b-workflow-20261102/`；它们不是可直接上传的交付包。

## 6. 浏览器截图与未运行范围

| 桌面截图 | 状态 | 内容 |
|---|---|---|
| [01](stage35b-workflow/01-pdf-indexed.jpg)、[04](stage35b-workflow/04-material-published.jpg) | PASS | 资料解析、68 分块、索引和发布状态 |
| [03](stage35b-workflow/03-candidate-review.jpg)、[17](stage35b-workflow/17-ai-relation-reviewed.jpg) | PASS | 知识候选与真实 AI 关系的人工处置 |
| [05](stage35b-workflow/05-teacher-lesson-edited.jpg)、[07](stage35b-workflow/07-course-v2-published.jpg) | PASS | 教师修改正文、V2 审核发布 |
| [06](stage35b-workflow/06-objective-published.jpg)、[08](stage35b-workflow/08-teacher-graph.jpg) | PASS | 客观题发布、教师正式图谱 |
| [09](stage35b-workflow/09-student-course-v2.jpg)、[10](stage35b-workflow/10-student-multiturn-rag.jpg) | PASS | 学生正式课程、真实问答来源 |
| [11](stage35b-workflow/11-student-lesson-graph.jpg)、[16](stage35b-workflow/16-student-reading-restored.jpg) | PASS | 学生正文、图谱和学习记录回读 |
| [12](stage35b-workflow/12-student-judge0-accepted.jpg)、[13](stage35b-workflow/13-student-objective-score.jpg) | PASS | 真实 Judge0 100 分与客观题判分 |
| [14](stage35b-workflow/14-student-path-after-pass.jpg)、[15](stage35b-workflow/15-teacher-analytics.jpg)、[18](stage35b-workflow/18-teacher-student-progress.jpg) | PASS | 学习路径与教师真实统计 |

| 本轮未运行事项 | 状态 | 范围说明 |
|---|---|---|
| 390px / 移动端 | NOT_RUN | 按要求不开展；不以此作为桌面闭环阻断。 |
| 多选、判断、填空的新增真实浏览器作答 | NOT_RUN | 本轮真实客观题闭环使用单选的正确/错误分支；其他题型保留现有自动化覆盖，不宣称全部真实操作过。 |
| 大文件、OCR、PPTX、DOCX 新上传 | NOT_RUN | 本轮使用真实可解析 PDF，未扩张格式矩阵。 |
| 外部超时、余额不足、Judge0 故障现场 | NOT_RUN | 自动化有相应隔离验证，本轮未人为破坏真实服务。 |
| 新的自然语言 AI 路线生成 | NOT_RUN | 使用现有规则规划验证提交证据联动，未改变或重验全部路径算法。 |
| 账单精确核销 / 流式精确 usage | NOT_RUN | 未进入外部账户账单，不将预算预留估算称作实际扣款。 |
| 关系专项课发布、添加学生和正文 | NOT_RUN | 专项只验抽取与处置；完整发布和学生闭环已由主课程 V2 覆盖。 |

上述范围限制不是当前主课程的未完成阻断；没有用 Mock、历史成绩或历史 API 结果填补真实验收项。提交仅面向 `feature/3.5b-workflow-acceptance`，实际提交号与 Gitee 推送结果在本次交付消息中记录。
