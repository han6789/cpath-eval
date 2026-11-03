# 3.5-C1-C AI 批量教学正文生成验收

验收日期：2026-11-03。基线 `feature/3.5c1b-course-planning` / `0e40d0449e046731d2b574c39418d48272197381`。交付分支 `codex/3.5c1c-batch-lessons`，不合并 master。

**PASS：本阶段通过。** 直接读取 C1-B 已确认的 6 章、23 节、92 个知识点目录，最终 23/23 节正文均已采纳、统一审核冻结，并可导出 `course-body.v1`。共 **215 个内容块、36 个 C 代码示例、96 条逐字原文证据**。15 节经过教师修订；不是宣称模型原稿无需审核。课程没有正式发布。

## 1. 资料、隔离环境和事实边界

- **PASS**：复用 Stanford《Essential C》`Essential_C.pdf` 的既有解析数据：29 页、68 个分块、50,812 字符；没有重新上传、抽取、Embedding 或重规划。
- **PASS**：输入规划 `522550b783414604a569c62bc1978d2f`，状态 confirmed / revision 8；课程 `stage35c1a-essential-c`。知识工作区保留原 92 点、18 条审核关系，不把 SIMILAR_TO 当成先修关系。
- **PASS**：正文工作区 `436d7a418a81408f9b8ad0a300600acc`。独立数据库为 `backend/outputs/stage35c1c-20261103/acceptance.db`，从 C1-B 副本通过只读连接 backup，仅迁移新副本 0013→0014。
- **PASS**：原 `.env`、开发库、C1-A/C1-B 验收库 SHA-256 均未变化。与 C1-B 比较的 **44 张原有业务表逐行一致**（排除 auth_sessions 和 alembic_version）；新增正文仅写入四张新表。integrity_check=ok，foreign_key_check=0。
- **PASS**：保留原 worktree、分支及原有未跟踪 `docs/STAGE35C_TECHNICAL_AUDIT.md`、`output/`；不提交私有数据库、账号文件、原始模型响应和本机日志。
- **NOT_RUN（本阶段边界）**：课程发布、正式学生选课阅读及学习成绩联动；本阶段提供教师权限下的学生视角预览。真实学生访问工作区、导出、预览均为 403。

## 2. DeepTutor 对照与架构

**PASS**：先完成 [设计文档](STAGE35C1C_DESIGN.md)。实际阅读 DeepTutor 固定提交 `f7aed0744c36c5afef16a4261c31ebee1208cac2` 的 [BookEngine](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/engine.py) 中 compile_page、待处理页入队、worker、pause/resume、READY 跳过与失败重试，以及本地已固定的 page_planner 源码。借鉴逐节任务、完成检查点、提案与审核分离；没有移植代码或引入 Redis/Celery/多 Agent。

```mermaid
flowchart TD
  A[C1-B confirmed 目录与 C1-A 原文证据] --> B[CourseBody 源快照与指纹]
  B --> C[按节 / 章 / 整课创建 BodyJob]
  C --> D[现有 book worker SQL 领取与费用预留]
  D --> E[知识点 / 逐字证据 / 分块上下文 / 全课目录]
  E --> F[真实 LLM 适配器]
  F --> G[BodyGeneration 响应与 Token 先落盘]
  G --> H[五类正文 / 知识覆盖 / 真实来源校验]
  H --> I[真实 Judge0 代码与输出核验]
  I --> J[独立提案：不覆盖活动正文]
  J --> K[教师明确采纳 / 编辑保存 / revision 保护]
  K --> L[统一审核冻结 / 安全学生预览 / 正文导出]
  C --> M[暂停 / 继续 / 失败单节重试 / 重启恢复]
  M --> D
```

数据模型与任务服务见 [models.py](../backend/app/models.py)、[course_bodies.py](../backend/app/services/course_bodies.py)、[worker.py](../backend/app/worker.py)。复用原 lesson_contract、lesson_content 来源映射/学生投影、现有 LLM usage 和 Judge0 适配器；没有修改评分、掌握度、路径或正式 OJ 流程。

## 3. 功能与真实验收矩阵

| 项目 | 状态 | 实际证据与结果 |
|---|---|---|
| 已确认目录直接进入正文工作区 | PASS | 浏览器入口与真实 API；原目录、教材和知识表不变 |
| 按小节生成 | PASS | 三个代表性小节试生成，另对整数节显式重新生成独立提案 |
| 按章节生成 | PASS（test_mock） | 自动化验证 chapter scope 与选择范围；没有额外付费重生成整章 |
| 整课生成 | PASS | 三节质量门通过后提交剩余任务，跳过已完成 3 节，仅排队 20 节 |
| 重复整课请求跳过成功内容 | PASS | 已全部成功后新建整课任务 skipped=23，调用数保持 28；随后显式保护测试才增加至 29 |
| 暂停与继续 | PASS | 浏览器暂停；在途节完成后稳定在 12/23，随后继续 |
| 服务重启恢复 | PASS | 暂停状态下停止并重启 API/worker，12 个已完成响应及调用数 14 不变；继续剩余任务 |
| 已保存响应复核 | PASS | 4 次旧失败响应重新校验，不重复调用模型；保留旧失败原因和人工复核理由 |
| 失败节单独重试 | PASS | JSON/结构失败的 5 次付费尝试保留，单节重试成功；最终无待处理或未知尝试 |
| 教师编辑与刷新恢复 | PASS | 整数节在真实桌面浏览器编辑保存；刷新后正文、代码、测试和 revision 保留；其他修订通过真实教师 API 保存 |
| 重新生成保护教师修改 | PASS | 第 29 次真实调用生成成功；整数活动正文、coverage、测试、代码检查、revision=2、teacher_edits、last_edit 全部与调用前一致；新提案未采纳 |
| 乐观锁/生成期间编辑冲突 | PASS（test_mock） | 旧 revision、生成期间教师编辑、迟到采纳均拒绝；本轮未追加真实多浏览器冲突注入 |
| 代码修改使原验证失效 | PASS | 教师修改整数示例后必须重新跑真实 Judge0，旧检查保留而不冒用 |
| 统一审核 | PASS | 浏览器明确批量采纳空白节，保留已有 17 节活动正文；最终 active=23、verified=23；15 节教师修改保留 |
| 冻结与导出 | PASS | 审核后新排队请求 409；浏览器下载 JSON 与教师 API 导出完全相等 |
| 学生视角预览 | PASS | 23 节真实 API 安全投影均去除 teacher_notes、预期输出和生成上下文；浏览器检查整数、动态内存正文及原文引用 |
| 正式学生访问限制 | PASS | 真实学生登录后工作区、导出、预览均 403；不提前发布 |
| 原课程版本与学习数据保护 | PASS | 44 张旧业务表逐行一致，包括课程版本、原学习证据；代码验证不创建学生 Submission |
| 模型在途崩溃后的未知计费 | PASS（test_mock） | lease、保存响应恢复、无回执 uncertain 与预算占用有测试；没有故意中断真实付费请求 |
| Judge0 故障恢复与硬预算拒绝 | PASS（test_mock） | 可仅重新验证代码，不重复 LLM；预算不足先拒绝外部调用；真实费用未达到 3 元，无需超限询问 |

来源校验强制每个知识点至少映射到有该点证据的讲解块。引用的文档 ID、分块 ID、页码、字符位置由服务端从审核证据生成，模型只使用局部 q-ID。所有 96 条最终引用都重新逐字比对对应分块切片。**这能验证证据真实性，不能自动证明讲解语义完全正确。**

## 4. 分阶段质量与模型失败记录

**PASS**：先验收“整数类型与表示范围”“while、do-while与for循环”“动态内存管理”三节，覆盖基础、控制流、复杂内存操作；三节均有来源映射、真实代码验证及人工内容检查后才开始剩余 20 节。试点门通过时累计 5 次模型调用，输入/输出 20,839 / 11,867 Token，估算 ¥0.204921。

真实生成曾出现问题，均保留历史记录：

1. **FAIL（历史，已恢复）**：试点两节 JSON 多余闭合括号；另一个有效响应被过严的 coverage 校验拒绝。修复规则为必须至少一个真实 explanation，允许附带 code/pitfall；有效响应复核不重新调用模型，JSON 错误单节重试。后续 prompt 明确括号和逐知识点 evidence_ids。
2. **FAIL（历史，已恢复）**：剩余任务中两节 JSON 错误、一节缺少必要块类型、三节模型改写标题。服务端固定已确认标题，将模型副标题保存在提案并记录警告；三个已保存响应重新校验，其余三节单独重试。
3. **FAIL（历史，已修订）**：3 次 Judge0 Wrong Answer：静态种子计算输出、模拟引用两次交换/自增的预期输出、平台相关 rand 序列。教师独立推演后修正前两项 oracle，将随机数示例改为范围及同种子重放性质检查；真实 Judge0 复验通过，不根据实际结果盲目复制答案。
4. **PASS（教师修订后）**：共 15 节保存修订，主要澄清历史教材与现代 C 的差异：sizeof/取值范围、_Bool/stdbool、非零真与逻辑运算 0/1、未排序副作用、extern/linkage、数组越界、指针表达式读写、结构体声明分号、strlen/strcmp、合法类型转换、K&R 声明、stdio/ctype 参数边界等。保留历史原文引用，现代补充与教师修改有来源标签和批注。校核参考 [WG14 C11 N1570](https://www.open-std.org/jtc1/sc22/wg14/www/docs/n1570.pdf)。

最终 29 个生成尝试：23 adopted、1 succeeded 独立保护测试提案、5 failed 历史尝试。最初 9 次失败中 4 次通过已保存响应恢复，5 次通过新模型请求重试；不能把最终成功写成首次全部成功。

## 5. 最终课程统计

| 项目 | 最终实际结果 |
|---|---:|
| 章节 / 小节 | 6 / 23 |
| 知识覆盖 | 92/92，100% |
| 学习目标 / 讲解 / 代码 / 易错点 / 理解检查 | 23 / 86 / 36 / 47 / 23 |
| 总内容块 | 215 |
| 原文证据 / 唯一原文跨度 | 96 / 96 |
| 当前活动代码示例通过 | 36/36 |
| 教师修订小节 | 15/23 |
| 已生成 / 采纳 / 验证 / 审核 | 23 / 23 / 23 / reviewed |
| 跨节完全重复长讲解或代码提示 | 0 |

来源引用定位到 28 个 PDF 页（1–20、22–29），第 21 页没有独立最终引文。输入资料仍为完整 29 页；**92 个已审核知识点全部覆盖不等于逐字重写教材，28 个引用页也不是只处理 28 页**。正文任务使用上阶段已经确认的知识范围，没有新增抽取来凑覆盖率。重复检测仅对标准化后 ≥80 字符的完全相同讲解/代码提示；人工检查了邻节边界，未发现阻断性重复，不宣称实现语义去重检测。

逐节统计见下方附表及 [脱敏证据](stage35c1c/evidence.json)。

## 6. 真实调用、费用与 test_mock 分界

| 外部调用 | 状态 | 实际结果 |
|---|---|---|
| LLM | PASS（真实） | deepseek-flash，29 次，126,456 输入 / 66,792 输出 Token，未知 usage=0 |
| 模型费用估算 | PASS | 输入 ¥3/百万、输出 ¥12/百万；累计 **¥1.180872**，硬预算 ¥3。包含失败和保护测试调用；是保守估算，不是供应商账单 |
| Judge0 | PASS（真实） | CE / C GCC9.2(language50)，按 run_id 去重 42 次执行：39 Accepted、3 历史 Wrong Answer；最终活动 36 个示例全部有当前有效通过记录 |
| Embedding / 重新抽取 / 规划 / AI 学伴 | NOT_RUN | 本阶段复用既有数据，0 次新增调用 |
| Pytest / Vitest 外部适配 | PASS（test_mock） | 自动化使用明确标记的模型/Judge0/API mock，与上述真实记录独立，不计真实费用 |

验证范围为 GCC9.2 编译和确定示例输入/输出，并保留代码+测试指纹。不是全平台、全路径证明，也没有替代内存安全分析、教学专家复审或正式学生 OJ 隐藏用例。

## 7. 自动化与迁移

| 检查 | 状态 | 结果 |
|---|---|---|
| Pytest 全量 | PASS | Miniconda cpatheval；`python -m pytest -o addopts='' -q`，529 passed，277.12s；1 个既有 Starlette/httpx 弃用警告 |
| Ruff | PASS | `python -m ruff check .`，完整 backend |
| Vitest 全量 | PASS | `npm test -- --maxWorkers=2`，42 文件 / 292 项，56.13s |
| TypeScript | PASS | `npx tsc -b --pretty false` |
| 生产构建 | PASS | `npm run build`，11.83s；保留既有大 chunk 提示 |
| 隔离迁移 | PASS | 实际副本 0013→0014；已有迁移测试执行 0011→head→0011、旧行保留及 compare_metadata，无差异 |
| 新后端测试 | PASS（test_mock） | 19 项（含参数化）：权限/源变化/预算、scope/skip、暂停重启检查点、未知调用、重试、响应复核、并发领取、教师修改保护、代码指纹、审核与安全投影 |
| 新前端测试 | PASS（test_mock） | 6 项：scope、提案采纳、编辑保存刷新、冲突保留、dirty 防重生成、安全 snake_case 预览、代码单独重验、批量审核后异步正文刷新 |
| Git diff / 敏感文件检查 | PASS | 仅显式审阅文件提交；数据库、.env、原始响应和私有凭据不纳入版本 |

测试源见 [后端测试](../backend/tests/test_course_bodies.py)、[前端测试](../frontend/src/test/batch-lessons.test.tsx)、[迁移保留测试](../backend/tests/test_book_analysis.py)。摘要日志归档在 [checks.txt](stage35c1c/checks.txt)。

## 8. 桌面浏览器证据

**PASS**：真实 headed Chrome，1440×1000；连接隔离 FastAPI :8013 / Vite :5183，无接口 mock。完成试点选择、生成、编辑保存/刷新、原文预览、暂停/重启后继续、重新生成保护、统一审核和真实 JSON 下载。最终 API 与浏览器下载逐字段相同。开发服务受控重启期间存在代理连接失败及初次 favicon 404，不声称整个控制台历史为零错误；恢复后功能验收通过。

| 截图 | 场景 |
|---|---|
| [01](stage35c1c/01-pilot-selection.png) | 三节试点选择 |
| [02](stage35c1c/02-pilot-verified.png) | 三节试点生成和代码验证 |
| [03](stage35c1c/03-student-preview.png) | 教师修订整数节的学生视角与来源 |
| [04](stage35c1c/04-paused.png) | 真实后台任务暂停 |
| [05](stage35c1c/05-reviewed-course.png) | 整课审核说明、冻结和导出 |
| [06](stage35c1c/06-final-progress.png) | 23 节完成与调用费用 |
| [07](stage35c1c/07-dynamic-preview.png) | 动态内存学生视角与真实页码证据 |

![23节完成与费用](stage35c1c/06-final-progress.png)

## 9. 修改文件

| 文件 | 内容 |
|---|---|
| backend/app/models.py | 新增 CourseBody、BodySection、BodyJob、BodyGeneration |
| backend/alembic/versions/0014_course_bodies.py | 仅新四表、约束、索引及回退 |
| backend/app/body_contract.py | 复用五类内容合同，覆盖与代码示例测试 DTO |
| backend/app/services/course_bodies.py | 源验证、任务/费用/恢复、真实生成与来源校验、Judge0、修订保护、审核导出 |
| backend/app/api/course_bodies.py | 教师工作区、scope 队列、暂停继续、提案采纳、保存、代码重验、响应复核、预览、审核与导出 |
| backend/app/main.py / worker.py | 路由与原 SQL 模型任务线程接入 |
| frontend/src/pages/Teacher.tsx | 批量正文入口及 URL 恢复 |
| frontend/src/pages/teacher/CoursePlanningWorkspace.tsx | confirmed 目录进入正文链接 |
| frontend/src/pages/teacher/BatchLessonWorkspace.tsx | 批量工作台、正文/测试编辑、进度、调用账本、保护与审核 |
| frontend/src/pages/teacher/bodyTypes.ts / batchLessons.css | 类型与现有风格布局 |
| frontend/src/pages/teacher/LessonContentPreview.tsx | 复用渲染器区分服务器预览与本地草稿，准确说明独立代码验证记录 |
| backend/tests/test_course_bodies.py / frontend/src/test/batch-lessons.test.tsx | 新增回归测试 |
| docs/STAGE35C1C_DESIGN.md / STAGE35C1C_ACCEPTANCE.md / IMPLEMENTATION_STATUS.md / stage35c1c/* | 设计、真实验收、测试摘要和脱敏截图证据 |

## 10. 遗留事项与停止点

- **NOT_RUN，下一阶段**：正式版本导入/发布、真实学生全课学习和后续学习数据联动。当前可导出已审核正文，不自动写入正式课程版本。
- **NOT_RUN，额外质量保障**：独立 C 教师专家复审、内存安全工具、多编译器与大规模教材压测；本轮人工审阅和 Judge0 示例验证不替代这些工作。
- **NOT_RUN（真实故障注入）**：付费请求在途强杀、Judge0 停机、真实预算超限；已有 test_mock 覆盖，避免额外花费和未知计费。
- **已知限制**：无语义重复检测；每节沿用有限结构/输出预算（最多 10 知识点、18 块、5000 输出 Token），过大的新目录节会明确失败，不静默删知识；目前 23 节满足限制。JSON 错误需要人工选择失败节重试，不自动猜修结构。
- **已知限制**：统一审核后工作区冻结；后续改版需要新的确认规划与独立工作区，不能就地覆盖已审核版本。部署时仍须运行既有 worker；仅启动 API 不会消费队列。
- **PASS**：没有未解决的本阶段阻断项；已停止本阶段付费 worker，保留隔离数据库、服务和浏览器现场。完成后停止，等待用户下一阶段指令。

## 附：23 节实际统计

| 小节 | 知识点 | 内容块 | 引用 | 代码 | 教师保存 |
|---|---:|---:|---:|---:|---:|
| 整数类型与表示范围 | 2 | 7 | 2 | 1 | 1 |
| 算术运算符与自增自减 | 2 | 9 | 2 | 2 | 1 |
| 赋值运算符与复合赋值 | 5 | 10 | 5 | 1 | 0 |
| 关系运算符、逻辑运算符与位运算符 | 3 | 10 | 3 | 3 | 1 |
| 类型转换与强制类型转换 | 3 | 8 | 3 | 1 | 1 |
| 条件分支：if与三元运算符 | 2 | 9 | 2 | 2 | 1 |
| switch语句与break | 3 | 9 | 3 | 2 | 0 |
| while、do-while与for循环 | 5 | 12 | 5 | 4 | 0 |
| 循环控制：break与continue | 3 | 9 | 3 | 2 | 0 |
| 函数定义与参数传递 | 3 | 9 | 4 | 1 | 1 |
| 存储类：auto、static、extern、register | 5 | 11 | 5 | 1 | 1 |
| 指针基础：声明、取地址与解引用 | 6 | 9 | 8 | 1 | 1 |
| 数组基础与边界 | 4 | 9 | 5 | 1 | 1 |
| 数组布局、下标与指针算术 | 9 | 10 | 9 | 1 | 0 |
| 指针运算与数组参数 | 3 | 9 | 3 | 2 | 1 |
| 结构体字段访问与typedef别名 | 5 | 10 | 5 | 2 | 1 |
| 通用指针与二级指针 | 3 | 8 | 3 | 1 | 0 |
| 函数指针与回调 | 3 | 8 | 3 | 1 | 0 |
| 模拟引用传递 | 3 | 9 | 3 | 1 | 1 |
| 动态内存管理 | 6 | 11 | 6 | 1 | 0 |
| 输入输出与字符处理 | 5 | 10 | 5 | 2 | 1 |
| 字符串与内存操作 | 5 | 9 | 5 | 1 | 1 |
| 随机数与通用算法 | 4 | 10 | 4 | 2 | 1 |
