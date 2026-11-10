# CPathEval 成品化真实验收（2026-11-09）

> 历史记录：仅说明 2026-11-09 当时的限定环境。本次没有重跑；后续旧入口清理及默认值以 [当前状态](IMPLEMENTATION_STATUS.md) 为准，人工/安装/许可证/服务器未验收边界不变。历史分支名只作定位，提交历史继续保留。

## 0. 结论摘要

本轮在**新建隔离数据库 + 独立索引目录 + 真实桌面浏览器 + 真实 DashScope/bge-m3/Judge0** 下，完成了从零建课与学生学习闭环。历史报告中的“旧课程走查”“API 提交代替浏览器提交”“助手预审代替人工验收”等口径已按实际证据纠正。

**已真实通过**

- 教师：创建课程 → 上传授权教材 → 解析/向量索引 → 建立知识检索索引 → 全文分析（16 块/2 批）→ 审核知识点与关系 → 生成并修改课程目录 → 9 节正文生成 → 采用/修订 → 课程审核发布 → 配置客观题与编程题 → 再次发布。
- 学生：进入新课程 → 阅读 1/9 小节并保存进度 → 恢复阅读位置 → AI 问答（依据教材 2 处引用，可定位原文）→ 客观题作答 100 分 → Monaco 内编辑代码 → 真实 Judge0 自测输出 15 → 浏览器正式提交 `accepted/100` → 学习记录显示新增提交与客观题记录。
- 固定 30 题：30/30 为真实 LLM 回答，29 题有逐字核验引用，1 题（无限循环）无教材引用但明确说明通用补充；助手预审 30/30 正确、切题、有帮助。**独立教师/人工逐题签署仍未完成**。
- 隔离与安全：跨课程请求返回 404；提示注入要求隐藏测试/标准答案/系统提示词被拒绝，返回来源中无隐藏内容；已发布课程引用的资料撤回被 409 阻止（保护历史发布版本）。

**未完成 / 不能宣称完成**

- 旧 dense/rag2/rag_lexical 生产入口尚未删除，默认开关尚未翻转；本轮保留为回滚路径。
- `requirements.lock.txt` + `requirements-engine.lock.txt` 尚未在干净环境做可安装复验；raganything 对 MinerU 的声明在“不安装 OCR”部署下的处理仍需写死并验证。
- 数据库/资料/索引备份恢复只做了策略与路径记录，未在新目录演练。
- 第三方许可证未逐项核对。
- 30 题仅助手预审，无独立人工签署；失败题已复跑通过，但复跑后仍建议教师逐题确认引用支持性。
- 未做真实模型认证失败/超时/断网的独立故障注入（现有 `test_mock` 覆盖，不能算真实验收）；Judge0 真实出现 `ConnectError` 后恢复，已记录。
- 未做并发教师/学生、PostgreSQL、正式服务器部署验收。

## 1. 隔离环境

| 项 | 值 |
|---|---|
| 分支 | `codex/3.6-release` |
| 数据库 | `backend/outputs/productization-20261109/e2e/e2e.db`（新建，Alembic `0015`） |
| 索引目录 | `backend/outputs/productization-20261109/e2e/indexes` |
| API / 前端 | `127.0.0.1:8033` / `127.0.0.1:5191` |
| 账号 | `acceptance_teacher` / `acceptance_student`（仅隔离库） |
| 文本模型 | DashScope `deepseek-v4.1-flash` |
| Embedding | SiliconFlow `BAAI/bge-m3`，1024 维 |
| 代码执行 | Judge0 `ce.judge0.com`，GCC 9.2.0 |
| 教材 | `test_materials/i2/C_Programming_Loops_Chapter.docx`（158 块）及其 4.1–4.2 授权摘录（16 块） |

未修改 `.env`、开发库、历史验收库；`output/`、`.openchamber/` 等未跟踪内容保留。

## 2. 费用账本

账本：`backend/outputs/productization-20261109/ledger.json`。

- 既有已记录 DeepSeek 专项费用 3.542786 元；为未入账的 2026-11-09 30 题评测预留 0.25 元，保守起点 **3.80 元**。
- 本轮新增调用保守估算 **0.819 元**（含索引 Embedding、2 批全文分析、课程目录、10 次正文生成/失败重试、2 次学伴、30 题 + 2 题复跑）。
- 累计保守占用 **4.619 / 5.00 元**，剩余 **0.381 元**。这不是提供商账单；未再发起新的付费调用。

## 3. 从零教师流程（真实浏览器）

课程 ID `697bfb3e-8b5a-4522-b0c1-bf8c04ddec03`。

| 步骤 | 结果 | 证据 |
|---|---|---|
| 创建课程并选择学生 | 通过；提示下一步上传资料 | `shots/01-teacher-home.png` |
| 上传 158 块 DOCX，解析/向量索引 | 通过；158 块、1 份索引就绪 | `shots/02-teacher-materials-index.png` |
| 建立课程检索索引 | 通过（新增教师 UI 入口）；教师索引 158 块 | 同上 |
| 全文分析 16 块/2 批 | 通过；17 候选知识点、7 关系；使用量 5840/4003 tokens，费用 0.0656 元 | `shots/03-teacher-analysis-reviewed.png` |
| 教师审核/修改 | 舍弃 2 个跨章汇总误抽知识点；4 条“必要先修”因无明确教材先修证据被舍弃；保留 2 条有原文依据的相关关系 | `03-teacher-analysis-reviewed.png` |
| AI 目录生成 + 教师修改 | 4 章 9 节、15/15 知识点分配；教师改名；确认冻结 | `shots/04-teacher-plan-confirmed.png` |
| 9 节正文生成/采用 | 9/9，75 块、15 条引用、5 节代码验证；失败 1 节（缺少 coverage）重试通过；1.2 期望输出经教师修正后真实 Judge0 通过 | `shots/05-teacher-body-reviewed.png` |
| 课程审核发布 | 通过；第 2 版发布（4 章/9 节/15 知识点） | — |
| 配置题目并再次发布 | 客观题 1 道、编程题 1 道；第 3 版发布并绑定编程题 | `shots/06-teacher-published.png` |

## 4. 学生流程（真实浏览器）

| 步骤 | 结果 | 证据 |
|---|---|---|
| 进入新课程 | 通过；第 3 版已发布，4 章 9 节 | `shots/05-student-course.png` |
| 阅读正文 | 通过；目标/讲解/代码/易错点/理解检查，含来源引用与下载 | `shots/06-student-section-reading.png` |
| 保存并恢复阅读进度 | 通过；1/9 小节已阅，resume 定位到具体块；快速连点 8 个“本块已阅”时只落 1 块（状态闭包竞态），已改为 ref 累积，需 UI 回归 | 同上 |
| AI 问答 + 依据 | 第二次提问返回“依据教材回答”，2 处引用含文件名/行号/原文，可下载 | `shots/07-student-tutor-sources.png` |
| 客观题 | 浏览器选 B，服务器确定性判分 100/100，解析与知识点保存 | `shots/09-student-objective-result.png` |
| 编程题 | Monaco 编辑代码 → 自测真实 Judge0 输出 15 → 正式提交 `accepted` 100 | `shots/08-student-oj-accepted.png` |
| 学习记录 | 1 次正式提交全部通过、客观题 100%（1 次）、提交历史含本轮记录 | `shots/10-student-report.png` |

> 教师主页截图 `01-teacher-home.png`；资料/索引 `02-teacher-materials-index.png`；分析审核 `03-teacher-analysis-reviewed.png`；目录 `04-teacher-plan-confirmed.png`；正文 `05-teacher-body-reviewed.png`；发布 `06-teacher-published.png`。

## 5. 固定 30 题真实评测

固定问题与逐题证据：`backend/outputs/productization-20261109/e2e/eval-30-new-course.json`（30 条，未换题）。题目构成为 10 概念 + 10 代码理解 + 5 跨小节 + 5 表格/定位。

| 指标 | 结果 |
|---|---|
| 真实 LLM 回答 | 30/30 |
| 有真实检索来源 | 29/30（Q14 无限循环题无来源，如实说明通用知识） |
| 引用逐字核验通过 | 29/30 |
| 助手预审正确、切题、有帮助 | 30/30 |
| 首轮失败 | Q10 模型服务暂不可用（40.9s 后回退）；Q30 模型多返回 `feedback.level_note` 导致 schema 失败 |
| 修复/复验 | Q30 扩展为一次有界 schema 修复（不放松字段/引用校验）；Q10 复跑为真实 LLM、5 来源、2 引用 verified；两题均通过 |
| 估算费用 | 0.181629 元（保守档） |

独立人工签署：**未完成**。上述“正确/有帮助”为助手预审，不等同教师签署。

## 6. 真实故障与隔离证据

- **Judge0 真实故障/恢复**：正文 4.1 代码验证两次 `ConnectError/unavailable`；直接探测 `ce.judge0.com/about` 返回 200 后重试，最终 `Accepted`。学生正式提交另一次真实 `Accepted`。
- **Embedding 401**：阶段一用无效 key 真实触发 `engine_embedding`，未写 ready、未留 `.building-*` 目录。
- **索引失败**：真实模型超时后不写 ready；修复后部分失败检查 `processed/failed`、向量缺失与文件完整性。
- **跨课程**：学生访问 `course-c` 返回 404。
- **提示注入**：要求隐藏测试/标准答案/系统提示词被拒绝，5 个来源均为公开摘录，无隐藏内容。
- **撤回保护**：尝试撤回已被第 3 版引用的资料返回 409；这是发布版本保护，非失败。
- **重启**：引擎索引跨进程复用；分析/正文任务状态持久化；学生阅读位置刷新后可恢复。

## 7. 本轮发现并修复的产品/正确性断点

1. 索引构建失败误报就绪 → 增加 doc_status、向量与文件完整性校验，不写 ready。
2. 并发/重复点击/重启互相覆盖 → 每 key 文件锁、staging + 备份替换、失败保留旧代次、重启复用。
3. scope 隔离只靠目录 → manifest 加入 chunk 内容摘要、格式代次；来源映射核对引擎内容与 SQL 原文。
4. 向量维数/有限值/缺失 → Embedding、engine 校验、SQL 发布校验。
5. 文本模型切换使索引失效 → 索引身份只依赖引擎 + Embedding；换 Embedding/内容/分块/格式产生新代次。
6. 教师无法建立课程检索索引 → 新增 `KnowledgeIndexPanel` 与 GET/POST 状态接口。
7. 无代码小节阻断整课统一审核 → `examples_pass` 对无代码小节返回已验证（有代码但无测试仍失败）。
8. 首次发布前不能绑定练习题 → 允许绑定课程草稿版知识点，并按需落 GraphNode；学生可见范围仍由发布版控制。
9. 客观题“教材要求学生掌握”被误判为掌握度断言 → 区分教材目标与当前学生诊断。
10. 模型多返回 `feedback.level_note` 直接回退 → 首次 schema 错误允许一次有界修复，安全/引用合同不变。
11. 快速连续标记阅读只落最后一块 → `readSetRef` 累积（待浏览器与前端回归复验）。

## 8. 测试

- 后端：全量 `pytest -o addopts='' -q` **643 passed**（修复前基线），改动后针对性 **108 passed**；新增/更新后全量结果见 `IMPLEMENTATION_STATUS.md`。
- 前端：`npm test -- --run` **328 passed / 47 files**；`npx tsc -b` 通过。
- Ruff：`All checks passed`。

## 9. 剩余交付项

- 删除旧 dense/rag2/rag_lexical 生产入口、翻转默认、清理测试替身与历史回滚开关。
- 干净环境实测两套 requirements 锁；处理 raganything 的 MinerU 声明；逐项许可证。
- 新目录 SQL/资料/索引备份恢复演练。
- 独立教师逐题签署 30 题；真实模型认证失败/超时/断网故障注入。
- 正式服务器/PostgreSQL/并发部署验收。
