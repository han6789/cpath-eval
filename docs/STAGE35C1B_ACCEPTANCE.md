# 3.5-C1-B AI自动课程规划验收

开发：2026-11-02—2026-11-03；最终验收：2026-11-03。基线 `feature/3.5c1a-fullbook-workspace` / `850da1a1012feacc1f164753c255c012af6638b2`，交付分支 `feature/3.5c1b-course-planning`。

**PASS：阶段目标通过。** 直接使用C1-A已审核的92个知识点与18条关系，真实模型生成目录，教师可编辑、保存、刷新恢复、重新生成独立提案并确认导出。最终选择教师修订的 **6章、23小节、92/92唯一知识分配、0未分配** 目录，状态 `confirmed` / revision=8。没有自动发布课程，没有生成小节正文。

## 1. 参考设计与实际架构

**PASS**：先形成 [对照设计](STAGE35C1B_DESIGN.md)，实际读取DeepTutor固定提交 `f7aed0744c36c5afef16a4261c31ebee1208cac2` 的 [SpineSynthesizer](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/agents/spine_synthesizer.py) 与 [BookEngine.confirm_spine](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/engine.py#L894)。借鉴其草案、覆盖/顺序检查、修订以及教师编辑确认后才准备正文任务的阶段划分；不复制其多Agent实现，也不自动删除已审核关系或用标签相似度补齐遗漏。

```mermaid
flowchart TD
  A[C1-A reviewed知识工作区] --> B[planning_input: 来源与审核状态验证]
  B --> C[独立CoursePlan及源快照]
  C --> D[现有worker模型线程: SQL领取与费用预留]
  D --> E[现有LLM适配器: 全部知识与审核关系]
  E --> F[持久化响应和Token回执]
  F --> G[恢复真实ID / 来源关联 / 目录检查]
  G --> H[教师编辑与revision保护]
  H --> I[保存、刷新恢复]
  H --> J[显式确认并冻结]
  G --> K[新提案: 原目录和具体校验反馈]
  K --> C
  J --> L[course-plan.v1 + course-ontology.v2目录输入]
  L -.后续阶段.-> M[批量正文任务接入]
```

沿用React/Vite/TypeScript、FastAPI、SQLAlchemy、Alembic、LLM回执、课程访问控制和既有worker。新增两张独立SQL表，不把目录或调用账本塞入C1-A不可变审核结果，也不重写现有CourseEdition审核发布体系。现有RAG、图谱投影和学习路径算法保持原样。

## 2. 功能验收矩阵

| 状态 | 功能 | 实际证据 |
|---|---|---|
| PASS | 直接读取审核知识 | `book_analysis.planning_input` + `course_plans.verify`；真实复用同一analysis，未重新上传、解析或抽取 |
| PASS | 自动组织教学层级和目标 | 模型接收全部92点、18关系及原文证据；原32章主题只作为线索，不转成32章。真实完整提案6章23节，独立重新生成6章22节，无固定章/节数量 |
| PASS | 知识覆盖与重复检查 | 服务逐ID检查缺失、重复、外来ID及明确未分配原因；首提案漏1点被发现，确认被阻止；修订提案92点唯一分配 |
| PASS | 先修顺序检查 | 仅1条PREREQUISITE_OF检查跨节和节内顺序；17条SIMILAR_TO只展示关联，不添加先修、不改审核图 |
| PASS | 章节质量检查 | 空章/节、缺目标、重复标题、单节章、过碎章和知识量失衡检查；错误阻止确认，启发式提示须明确核对，不自动凑数 |
| PASS | 每节知识与来源 | 服务端从审核知识挂接证据，真实23节全部有知识与来源；96条知识来源的页码、分块及连续原文范围逐条一致 |
| PASS | 教师直接编辑 | 课程/章/节标题与目标、章节说明、章/节上下移动、小节跨章移动、知识跨节移动与排序、从选中节拆章、合并相邻章、增删空结构 |
| PASS | 保存与刷新恢复 | 真实3次实质编辑保存，另2次并发核对同内容保存；刷新后服务器目录与教师修改一致，确认后刷新仍为confirmed |
| PASS | 重新生成保护 | 每次新建有parent_plan_id的独立SQL提案；第三次真实调用后，原教师目录与生成前保存内容逐字一致。空模型输入沿用当前提案模型，避免刷新后误切全局旧配置 |
| PASS | 版本冲突保护 | 真实旧revision保存409，输入保留；明确核对并采用服务器版本后更新基线，清除旧错误提示。无自动覆盖/自动重放 |
| PASS | 后台持久化与恢复 | SQL状态、claim/lease、响应检查点；queued任务可由重启后的模型线程领取，完成提案不再调用；未知调用保留费用预留并要求显式确认新提案 |
| PASS | 确认及下阶段输入 | 未确认导出409；显式确认后冻结，导出course-plan.v1，含源快照、稳定章/节ID、目标、知识、全部审核关系和每节证据；附兼容既有course-ontology.v2的目录 |
| PASS | 权限与发布边界 | 真实学生GET403、确认后PUT409；原42张业务表所有行与C1-A源库一致（登录会话另计），没有CourseEdition或Publication新增 |
| NOT_RUN | 正文生成与课程发布 | 阶段边界；导出v2的lessons为空，下一阶段仍需接入目录物化/批量正文任务，不能声称当前已批量生成正文 |

每节最多10点是现有正文契约的输入限制；整门课不固定章数或小节数。更大知识工作区仍完整输入，若模型上下文或预算不足会明确失败，不做隐式截断；大规模课程性能未在本轮证明。

## 3. 真实教材与三个提案

**PASS**：只读backup C1-A的隔离库到 `backend/outputs/stage35c1b-20261102/acceptance.db`，仅该副本迁移0012→0013。沿用Stanford Nick Parlante《Essential C》29页、68块、审核知识92点/18关系。资料及审核工作区未变，文档SHA256仍为 `38cef678043eea0be8dd86eb7bb3222b68694b4c4c321d9e913d466980a4eda8`。

源analysis：`52313b25c63a4341ba9331c9e855240c`；课程：`stage35c1a-essential-c`。机器可读脱敏统计见 [evidence.json](stage35c1b/evidence.json)。

| 提案 | 真实结果 | 状态 |
|---|---|---|
| `aeddbaa6629944edbccbda13974dc3eb` | 模型6章23节，91/92分配；漏掉一项且无原因 | **FAIL（初次覆盖）**：有效草稿保留，校验报missing_knowledge，禁止确认 |
| `522550b783414604a569c62bc1978d2f` | 携带旧目录与明确遗漏反馈重新生成：6章23节，92/92，0重复/未分配 | **PASS**：教师编辑后选定，confirmed / r8，作为本轮正式确认目录 |
| `3369e544f0894b859b52ef167f358b2e` | 从教师已编辑目录另建提案，模型6章22节、92/92，校验无错误/提示 | **PASS（保护验证）**：独立draft保留，原教师目录未变化；未替代已确认目录 |

首提案是“模型结构输出成功、知识覆盖不合格”，不能称三次都是一次生成完整课程。实现没有后台悄悄把遗漏点塞进任意小节：问题可见，重新生成携带原提案、校验反馈和未分配短ID列表。所有原提案都保留。未为追求指定章数/节数调整计数。

### 最终目录及教师处置

| 章节 | 小节数 | 知识点数 |
|---|---:|---:|
| C语言基础：数据类型、变量与表达式 | 5 | 15 |
| 控制流：分支与循环 | 4 | 13 |
| 函数与程序结构 | 2 | 8 |
| 指针与数组 | 4 | 22 |
| 结构体、指针应用与动态内存 | 5 | 20 |
| 标准库应用 | 3 | 14 |
| 合计 | **23** | **92** |

**PASS**：教师在桌面浏览器实际完成：

- 课程改名为“C语言基础：从数据与控制流到指针和标准库”；先讲算术，再组织赋值/比较及类型转换，重新编写相应目标。
- 将基础赋值知识移动到赋值小节，整数小节聚焦类型/表示范围；将越界覆盖内存示例移动到数组边界小节。
- 把结构体/typedef小节跨章移到结构体章开头；改名“结构体字段访问与typedef别名”。将“结构体与指针进阶”改为“通用指针与二级指针”，目标与实际知识匹配。
- 将“数组与指针的等价关系”改为“数组布局、下标与指针算术”，避免标题暗示数组与指针类型完全相同。
- 实际把数组小节拆成第7章并保存，看到单节章提示，再与前章合并并保存，恢复6章；知识ID及总覆盖保留。

共5次服务器保存包含3次实质编辑、2次同内容并发版本核对。两次旧版本保存409未计作成功保存。重新生成后原教师目录内容与生成前保存文件一致；最终明确选择教师目录确认，未自动采用新模型版本。

**NOT_RUN（质量边界）**：没有专家金标准评测课程教学质量或覆盖的语义完整率。100%表示92个已审核知识ID全部唯一分配，不表示29页教材所有知识均已被C1-A抽出。只用已审核的1条必要先修检查顺序；没有声称推导出完整先修网络。1996年教材的历史表述仍应沿用C1-A教师修订，课程目标和结构也需要教师判断。

## 4. 真实模型、费用与Mock

| 状态 | 项目 | 结果 |
|---|---|---|
| PASS | 真实模型 | 3次HTTP请求，任务级deepseek-flash；3次有usage，0次未知用量 |
| PASS | 输入/输出Token | 33,818 / 8,412，合计42,230 |
| PASS | 调用1估算 | ¥0.061914（9,554输入 / 2,771输出） |
| PASS | 调用2估算 | ¥0.069900（12,132输入 / 2,792输出） |
| PASS | 调用3估算 | ¥0.070584（12,132输入 / 2,849输出） |
| PASS | 累计估算 | **¥0.202398**，输入¥3/百万、输出¥12/百万的保守预算费率，低于¥3 |
| NOT_RUN | 提供商实际账单 | 未核验；不把上述Token估算称为精确扣费 |
| NOT_RUN | 新上传/抽取/Embedding/Judge0调用 | 全部0；真实验收直接复用审核数据 |

每次调用先持久化预算预留，缺usage时保守占用预留；同一知识工作区全部规划提案累计受3元门槛约束。没有更改.env或自动提高预算。首次目录遗漏仍计入调用和费用，不从统计中删除。

**PASS（test_mock，单独记录）**：19项新增后端用例使用test_mock模型与临时SQL库；验证幂等、并发领取、失效来源、调用中来源变化、失败用量、未知结果、重启检查点复用、累计预算、覆盖/重复/先修/空章检查、教师确认提示及保护。6项新增前端用例模拟HTTP，验证真实UI交互逻辑；这些不证明模型质量，也不是上面3次真实调用。

**NOT_RUN**：未为本阶段故意在真实付费调用中途杀进程或制造未知账单；相应恢复和重复调用保护由隔离Mock测试覆盖。没有真实外部服务故障注入。

## 5. 文件及API

| 文件 | 内容 |
|---|---|
| [models.py](../backend/app/models.py)、[0013_course_plans.py](../backend/alembic/versions/0013_course_plans.py) | CoursePlan及CoursePlanCall独立持久化、显式迁移 |
| [course_plan_contract.py](../backend/app/course_plan_contract.py) | 课程/章/节/目标/未分配原因及生成、保存、确认契约 |
| [services/course_plans.py](../backend/app/services/course_plans.py) | 读取审核源、完整模型输入、反馈再生成、SQL领取、检查点、预算、校验、编辑/确认及兼容导出 |
| [api/course_plans.py](../backend/app/api/course_plans.py)、[main.py](../backend/app/main.py) | 教师路由、权限、目录列表和原文预览 |
| [worker.py](../backend/app/worker.py) | 现有成课模型线程新增目录队列处理；OJ线程与学习路径逻辑不变 |
| [test_course_plans.py](../backend/tests/test_course_plans.py) | 19项新增测试（含参数化），复用C1-A临时来源夹具 |
| [CoursePlanningWorkspace.tsx](../frontend/src/pages/teacher/CoursePlanningWorkspace.tsx)、[coursePlanTypes.ts](../frontend/src/pages/teacher/coursePlanTypes.ts)、[coursePlanning.css](../frontend/src/pages/teacher/coursePlanning.css) | 生成/历史、可编辑目录、知识位置/证据、检查与确认/导出、费用账本 |
| [Teacher.tsx](../frontend/src/pages/Teacher.tsx)、[BookAnalysisWorkspace.tsx](../frontend/src/pages/teacher/BookAnalysisWorkspace.tsx) | 既有AI规划入口整合；审核知识直达规划；保留局部抽取和原课程发布工具 |
| [course-planning.test.tsx](../frontend/src/test/course-planning.test.tsx) | 6项前端交互回归 |
| 本报告、[设计](STAGE35C1B_DESIGN.md)、[实施状态](IMPLEMENTATION_STATUS.md)、[统计与截图](stage35c1b/) | 交付记录 |

新增API前缀 `/api/v1/teacher`：POST `book-analyses/{id}/course-plans`；GET `courses/{id}/course-plans`；GET/PUT `course-plans/{id}`；POST `course-plans/{id}/confirm`；GET `course-plans/{id}/export`、`course-plans/{id}/chunks/{chunk_id}`。所有写入禁用自动前端重试；服务端创建请求幂等，编辑和确认有revision门槛。

## 6. 完整检查和桌面证据

| 状态 | 检查 | 实际结果 |
|---|---|---|
| PASS | backend / Miniconda cpatheval：`python -m pytest -o addopts='' -q` | **510 passed**，232.51秒（原491+新19） |
| PASS | backend：`python -m ruff check .` | 全库通过 |
| PASS | frontend：`npm test -- --maxWorkers=2` | **41文件、286 passed**，47.95秒（原280+新6） |
| PASS | frontend：`npx tsc -b --pretty false` | TypeScript通过 |
| PASS | frontend：`npm run build` | 生产构建通过，9.13秒 |
| PASS | 迁移与模型一致性 | 复用原迁移回归，0011→head(0013)→0011，保留原行并比对完整metadata；真实隔离副本0012→0013 |
| PASS | 桌面真实Chrome / 1440×1000 | 生成、重新生成、编辑/排序/移动/拆分合并、保存刷新、来源预览、409冲突、确认冻结及下载 |
| PASS | 导出核对 | 浏览器下载JSON与真实API完全相等，23节/92唯一知识、96条来源逐字范围及页码一致 |
| PASS | 运行结束 | 3个提案无queued/running、调用全部结束，已停止本轮成课worker；隔离库、API和浏览器保留供回看 |
| NOT_RUN | 390px、生产部署、PostgreSQL实库、大规模多文档规划、外部Neo4j新增写入 | 不作为本轮已完成验收 |

保留现有Starlette/httpx弃用提示与大chunk构建提示。浏览器初始favicon404、预期409请求记入控制台；没有未处理的业务JavaScript异常。实际验证到未保存输入触发beforeunload提示；开发热更新后复核冲突并修复“明确采用服务器版本后旧错误仍显示”的展示问题，最终前端全量与构建重新通过。浏览器运行Vite开发服务，生产构建另行检查，未声称部署生产构建。

### 截图（真实桌面）

| 截图 | 内容 |
|---|---|
| [01 审核输入](stage35c1b/stage35c1b-01-reviewed-input.png) | 原教材92点/18关系，直接生成入口 |
| [02 AI目录](stage35c1b/stage35c1b-02-ai-directory.png) | 真实模型章/节与学习目标编辑界面 |
| [03 教师修改](stage35c1b/stage35c1b-03-teacher-edited.png) | 修改保存并刷新后的教师标题与知识分配 |
| [04 来源与检查](stage35c1b/stage35c1b-04-source-and-validation.png) | 原教材页码、原文预览和目录检查 |
| [05 冲突保护](stage35c1b/stage35c1b-05-conflict-protection.png) | 旧修订409、本地输入保留及显式采用入口 |
| [06 确认导出](stage35c1b/stage35c1b-06-confirmed-export.png) | 6章23节、92/92、确认冻结与导出 |
| [07 最终现场](stage35c1b/stage35c1b-07-final-workspace.png) | 刷新恢复confirmed及三次调用费用 |

## 7. 数据、Git保护及遗留

**PASS**：`.env` SHA256保持 `01a0663a53d0c0d31ce4f4cc7aa060e0a1ba6b4ae97719015b2f17434e9617b7`；原开发库保持 `711eeb56222361ae3412c56caca3fe629c9126151db99ed0cc97a72e8d799607`；C1-A源演示库前后文件hash一致。真实新隔离库的42张原业务表逐行与源库一致，登录会话作为本轮真实登录操作单列排除。正式图、审核知识、课程版本/发布、评分、掌握度、路径与题库记录均未更改。

**PASS**：原分支及7个worktree保留，未reset/clean/强推、未修改remote及冻结迁移快照，未提交数据库、原件、凭据、.env或.workbuddy。原有未跟踪 `docs/STAGE35C_TECHNICAL_AUDIT.md` 与output目录保留，不作为本阶段业务提交。

**NOT_RUN/下一阶段边界**：批量正文、正式课程版本物化及发布、完整先修网络构建、专家课程质量评测与大规模上下文拆解。当前知识覆盖检查是确定性ID/来源/顺序检查，章/节语义质量由教师最终审核。没有本阶段阻断项；本阶段开发分支提交推送后停止，不合并master，不自动进入下一阶段。实际提交号及推送结果见最终交付消息和Git记录。
