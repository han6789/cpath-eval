# 3.2 教师资料与 AI 知识工作台验收（2026-10-30）

本轮完成前端工作台实现；**原演示课新增抽取存在后端 409 阻断，不能据此宣称整条链路全部通过**。未修改后端、开发数据库或 `.env`，未提交、推送、合并。

## 保护与范围

- 开始时 master HEAD `0b19717b8704f97c26b1bb9f28b68df5281ff5ea`，相对本地 origin/master 为领先 8、落后 0；7 个 worktree。开始时实际为 50 个已修改文件、46 个未跟踪文件，不能沿用历史计数。
- 外部原始备份及 SHA-256 基线：`C:\Users\30269\AppData\Local\Temp\cpatheval-stage32-protection-98o1sgzq`。原有未提交工作在此基础上增量修改，未清理或暂存任何文件。
- 保留 3.1 的工作区与全局导航；仅整理教师资料、候选审核、图谱与已有编排入口。没有重写正文编辑器、题目管理或算法。
- 核对的是本地远程跟踪引用；本轮不涉及提交推送，没有执行远程同步或合并。

## 实际操作流程

1. 教师进入课程 → 教学资料。上传表单独立于资料列表，列表逐文件区分上传、解析、分块、向量生成、当前检索索引及资料发布。
2. 打开“查看原文与处理详情”：侧面板展示真实块数、向量数、失败原因、警告、原文位置和版本；支持搜索原文、下载原件。当前索引未完成时不能把旧向量状态当作可发布。
3. “选择片段并抽取”：显式选择文档及原文块，保留现有 8 块 / 8000 字符限制、版本保护和费用提示。成功只保存候选草稿；409 或结果不确定均不自动重发。
4. “审核知识候选”：选择当前/历史版本，逐项展开章、小节、知识点、关系及原文；模型说明、置信度与逐字引文分别标示。使用原 API 整批保留、合并、舍弃；保存前为本地选择，保存后展示服务器返回状态。
5. 审核保存后进入原课程编排，保留 course ID 与 edition ID。名称、说明、关系修改沿用原编排器；后续仍须原送审、审核、显式发布流程。
6. 知识图谱只读取当前 SQL 已发布结构，与候选记录分开。点击图节点或选择器查看章节、来源及关系依据；来源可返回资料，知识点可定位原小节编辑器。全图最多显示 60 点，并保留局部图与范围说明。

## 修改文件（相对本轮起始快照）

已有文件增量修改：

- `frontend/src/pages/Teacher.tsx`：接入工作台与编排定位参数，去掉重复上传入口。
- `frontend/src/pages/teacher/CourseMaterials.tsx`：保留原默认功能，增加独立列表/上传视图及真实分阶段反馈。
- `frontend/src/pages/teacher/CourseExtraction.tsx`：资料预选、候选计数、409 历史核对入口。
- `frontend/src/pages/teacher/CandidateReview.tsx`：折叠审核、中文状态、模型说明、节点和关系待处理判断。
- `frontend/src/pages/teacher/CurriculumManager.tsx`：接收已有编辑区域及小节的初始定位。
- `frontend/src/pages/teacher/CourseKnowledgeGraph.tsx`：已发布图谱、章节/来源/关系依据、上下文跳转及全图排布。
- `frontend/src/pages/teacher/MaterialProcessing.tsx`：更新检索与知识审核的流程文案。
- `docs/IMPLEMENTATION_STATUS.md`：仅追加本轮结果及阻断。

新增文件：

- `frontend/src/pages/teacher/materialWorkbench.ts`
- `frontend/src/pages/teacher/MaterialLibrary.tsx`
- `frontend/src/pages/teacher/MaterialInspector.tsx`
- `frontend/src/pages/teacher/MaterialsWorkspace.tsx`
- `frontend/src/pages/teacher/materialsWorkspace.css`
- `frontend/src/test/materials-workspace.test.tsx`
- 本验收记录。

## 真实隔离环境

- 源库：`outputs/stage2-c-demo-20261030/demo.db`，仅只读备份，不直接操作。
- 本轮隔离副本：`outputs/stage32-workbench-20261030/workbench.db`，已有迁移版本 0010，未进行迁移。
- 临时后端 `127.0.0.1:18094`，前端 `127.0.0.1:5176`，仅进程覆盖数据库、SQL 图谱、模型及代理配置；没有修改 `.env`。
- 验收运行器在外部备份目录 `stage32_server.py`。仅增加调用审计、预算/次数限制和验收写入边界，实际模型请求、原 API、校验及数据库写入没有替换为 mock。
- 禁止验收进程调用课程送审/发布、学生成绩和 OJ 写入；本轮没有重新发布课程，不能把这个环境的发布禁用描述为产品发布缺陷。

## 真实 API / 浏览器结果

| 操作 | 结果与实际证据 |
|---|---|
| 原演示课资料列表、逐份原文 | 4 份真实资料；块/向量数依次 7/7、2/2、2/2、2/2，总计 13/13；GET materials 和 curriculum-chunks 为 200 |
| 原件下载 | 浏览器实际下载第二份 MD，下载接口 200；没有假原文或合成文件 |
| 相同资料再次上传 | 原课程内重复上传命中已有记录，仍 4 份，不声称新建向量；UI 明确“已建立或复用” |
| 原演示课历史候选 | V1 的 5 个节点候选、1 条关系及逐字来源可查看，已发布只读；其余历史版本入口保留 |
| 原演示课新增抽取 | 模型 HTTP 200，随后应用 409，未保存新候选；详见下方阻断 |
| 教师私有临时验收课 | 通过真实 course-management API 创建 `stage32-i2-acceptance`；无学生、无成绩、未发布，使用明确标注教师自编的真实讲义 |
| 新上传、解析、索引 | 浏览器上传原第二份 MD，新文档 `8b5ba83a86ed4a1c901cf28a8034e9b2`；真实解析 2 块、BAAI/bge-m3 生成 2 个向量 |
| 新 AI 抽取 | HTTP 200，草稿 `f97427b46df64a9c837cfe823d8d187c`，1 章、6 知识点、1 必要先修；没有小节候选时如实显示 0 节 |
| 候选审核保存 | 核对真实引文后，以演示教师身份选择保留 7 节点、1 关系；resolve-candidates 200，数据库 revision=1、status=draft、全部 resolution=keep，未进入已发布图谱 |
| 审核 → 编排 | 390px 实际点击进入，URL 保留上述课程、草稿 ID；原编排器显示 1 章、0 节、6 知识点、1 关系 |
| 原已发布图谱 | 当前 V8，真实 24 知识点、9 关系；实际点击图中节点可联动来源；小节编辑链接定位 `s2-sec-1` 和 V8，原小节正文/来源内容可读取 |
| 检索预览 | 实际输入“while 循环如何结束？”，retrieval-preview 200，真实查询 Embedding，返回 5 条带文件/行号/章节的片段；非 LLM 生成答案验收 |
| 桌面/390px | 1440px 资料、来源、审核、图谱已操作；390px 审核保存、编排跳转、检索、局部图谱、来源侧面板、关闭及下载已操作。页面及侧面板 scrollWidth 不超过 clientWidth；修正侧面板使用 100vw 时被滚动条挤出左边界的问题 |

真实 API 状态记录：`outputs/stage32-workbench-20261030/api-checks.jsonl`。浏览器截图：该目录下 `output/playwright/`。这些是本机验收产物，不提交数据库、私有模型审计或账号。

## 实际外部调用与预算

- 已授权上限 2 元；主动限制为最多 2 次 deepseek-flash 抽取，已全部使用，未继续追加 LLM 调用。
- 两次真实 LLM 均 HTTP 200：分别输入/输出 1756/719、1757/719 tokens。第一次因应用 409 未落库，第二次保存成功。
- BAAI/bge-m3 真实调用 2 次：新上传资料索引 730 tokens，检索预览 8 tokens；均 HTTP 200。原课旧索引计数来自已有真实记录，不声称本轮重建全部 13 个向量。
- 按执行时方案的保守单价计费上界约 **0.01853 元**（未扣缓存优惠）；这是 usage 估算，不是服务商账单扣款凭证。低于 2 元预算。

## 自动化验收

- Vitest：**36 个文件、246 项通过**；原 235 项保留，新增 11 项，未降低旧断言。新增固定响应明确标记 `test_mock`，仅验证前端契约，不冒充真实服务。
- 新回归覆盖：旧向量/当前索引/发布状态区分，列表与上传分离，侧面板原文及关闭，无写入的资料预选，课程/版本参数，候选处置与正式发布分离，跨课程版本拒绝，历史只读，索引失败保留上传记录，409 不自动重试及历史入口，去重上传的旧索引不误报成功，图谱章节/来源/小节定位。
- `npm run build`：TypeScript `tsc -b` 与 Vite 生产构建通过；原 Monaco/图表大包提示仍存在。
- 完整 Pytest：**422 项通过**，使用已有 cpatheval Conda 环境；保留 Starlette/httpx 弃用提示。
- Ruff：`python -B -m ruff check app tests seed tools` 通过；不扩称整个 backend 任意脚本均无 lint 问题。
- `git diff --check` 通过。
- 日志：`outputs/stage32-tests.log`、`outputs/stage32-build.log`、`outputs/stage32-pytest.log`。

## 阻断与未完成

1. **原 V8 课程的新增抽取失败**：真实模型已返回有原文依据的候选，但抽取服务复制已有含正文生成记录的课程、追加节点时触发旧正文上下文校验，返回“生成所依据的教材或教学上下文已变化，请重新生成”（409）。同次没有人为并发修改。定位：`backend/app/services/course_extraction.py` 的基线复制/创建草稿与 `backend/app/services/lesson_content.py` 的上下文指纹校验。此处为代码与实际异常共同支持的原因判断；本轮未修改后端，修复后需重验“已有正文课程新增候选”。前端展示真实失败并建议查历史，不绕过校验。
2. 私有新课证明新上传 → 真实索引 → 真实抽取 → 教师核对保存 → 编排入口可用；**不等同于原课追加链路通过，也不等同于完成课程送审发布验收**。
3. 本轮没有重验学生 RAG 回答、Judge0、学习证据、掌握度或路径算法；没有新建虚假成绩。
4. 当前页面保留旧编排器；完整正文编辑器与题目管理产品化留在后续阶段。
