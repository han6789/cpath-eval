# CPathEval 3.6-B 第二阶段（B2）：AI 学伴产品体验重构实施记录

- 分支：`feature/3.6-product-ux`（独立 worktree `D:\CPathEval-product`）
- 日期：2026-11-04
- 前置：[B1 审计报告](STAGE36B_PRODUCT_AUDIT.md) §1（AI 学伴 4 项问题）
- 范围：AI 学伴展示重构；不改 RAG、评分、掌握度、路径算法；不合并 master；B3 知识图谱未启动

## 1. 修改文件清单

**新建（展示适配层，全部为产品线新文件，不与 A 线共享）：**

| 文件 | 职责 |
|---|---|
| `frontend/src/components/tutor/displayModel.ts` | 纯逻辑归一层：`toTutorDisplay`（正文/失败分类、干净正文还原、依据徽标）、`stripKnownStatusLines`（剥离后端拼接进正文的状态行）、`mapModelError`（错误码→学生可读文案）、`mapSendError`（网络/HTTP 失败→可读文案） |
| `frontend/src/components/tutor/AnswerMarkdown.tsx` | 无新依赖的 Markdown 渲染：段落/标题/列表/粗斜体/行内代码/引用块 + 围栏代码块 C/C++ 语法高亮（token 化，React 元素输出，无 HTML 注入） |
| `frontend/src/components/tutor/CitationList.tsx` | 引用折叠：默认「参考了 N 处教材依据」；展开显示文档名、页码（`page` 优先，回退 `locator`）、核验原文引用、下载原资料；未被引用的检索片段与资源缺口只进折叠「技术详情」 |
| `frontend/src/components/tutor/TutorErrorNotice.tsx` | 学生可读失败提示 + 重试按钮 + 折叠「技术详情」 |
| `frontend/src/components/tutor/TutorReplyView.tsx` | 三入口共用的回复视图：依据徽标（依据教材回答/通用知识补充/AI 学伴/学习提示）、干净正文、假设折叠区、引用、失败态分发 |
| `frontend/src/components/tutor/tutor.css` | 组件样式（复用 design-system token） |
| `frontend/src/test/tutor-display.test.tsx` | 新增 8 个组件级测试（test_mock 标记） |
| `docs/STAGE36B_B2_TUTOR_INTERFACE_PROPOSAL.md` | 交付 A 线的接口提案 |

**修改（均为 A 线在 `feature/3.6-rag2` 有未提交改动的共享文件，产品线改动已最小化、逐条清单化）：**

| 文件 | 改动 |
|---|---|
| `frontend/src/pages/Chat.tsx` | 消息渲染换成 TutorReplyView/AnswerMarkdown；删除 `warning` 直出与 AnswerText/CourseSources 引用；send.error 换 TutorErrorNotice + 重试（同 mutation 变量，失败请求未持久化、无重复消息）；末轮失败提供「重新提问」（预填原问题，不自动发）；流式开关文案改「实时显示回答进度」 |
| `frontend/src/pages/courses/LessonTutor.tsx` | 同上（会话内重试复用 message state）；底部实现细节话术改学生文案 |
| `frontend/src/pages/WorkbenchTutor.tsx` | 回合渲染换 TutorReplyView（保留代码上下文/提示等级/评测分析/DiffEditor/知识卡标题）；活动面板压缩为状态徽标 + 折叠「活动详情」（max_hint_level、followups、独立迁移状态、resource_gaps、恢复步骤全部收进折叠区，文本保留）；GuidanceNote 不再渲染原始资源 ID（改「结合了 N 张已核验知识卡」）；send.error 换 TutorErrorNotice 保留「重试这次分析」（guided 已有 request_id 幂等） |
| `frontend/src/types.ts` | 无改动（沿用现有契约字段） |
| `frontend/src/test/chat.contract.test.tsx` | 断言改为「失败轮次显示友好提示、原始 warning 不在主视图」 |
| `frontend/src/test/course-rag.test.tsx` | 引用断言改为折叠条「参考了 1 处教材依据」 |

**未改动（A 线核心区，遵守零覆盖约定）：** `backend/**` 全部、`frontend/src/CourseSources.tsx`、`frontend/src/components/AnswerText.tsx`（其他页面仍在用，且 A 线有修改）、`types.ts`。

## 2. 关键设计：不改后端如何「正文与状态分离」

后端 `chat.py` 把检索状态行、诊断假设行、依据标注拼接进 `content` 并入库（B1 审计 §1.2，属 A 线协调项）。B2 前端先行兜底：

- **llm 轮次**：正文优先取持久化 `evidence.validated_output.feedback.text`（模型真实输出），依据徽标取 `validated_output.course_answer_status`，假设列表取 `validated_output.hypotheses`（展示于折叠区）——不依赖对拼接文本的猜测。
- **rules 正常轮次**（未配置模型的规则提示）：用 `stripKnownStatusLines` 剥离已知状态行（后端字面常量 + `retrieval.message` 精确按值移除）。
- **失败轮次**（`mode !== "llm"` 且有 `model_error`/`warning`）：不再当正常回答渲染，改走 TutorErrorNotice。
- **历史兼容**：旧消息缺 `validated_output` 时回退 `content` + 状态行剥离，老会话不破坏（组件测试覆盖）。

A 线结构化字段（提案 1）落地后，`displayModel.ts` 可整体切换为直读 `reply.meta`，收敛面集中在一个文件。

## 3. 错误文案映射（`mapModelError`）

| model_error.code | 学生看到的提示 |
|---|---|
| `provider_unavailable` | 「学伴刚才没能完成这次回答，可能是模型服务暂时不可用。请重试，或换个问法再问一次。」 |
| `invalid_schema` | 「学伴这轮回答没有通过内容核验，为保证准确没有展示。…」 |
| `invalid_course_citation` / `course_citation_required` / `course_citation_status_mismatch` / `course_evidence_decision_required` | 「学伴这轮回答的教材引用没有通过原文核验，为保证准确没有展示。…」 |
| 其他未知 code | 通用「没有通过内容核验」文案 |

原始 `warning`、错误码、降级回复原文全部保留在折叠「技术详情」中，教师/开发者可查；学生主视图不出现「请检查模型配置」「规则反馈」等运维话术。

## 4. 测试与检查结果

| 项 | 结果 |
|---|---|
| Pytest（后端，产品 worktree） | **531 passed**（后端零改动，回归通过） |
| Ruff | **All checks passed** |
| Vitest 前端全量 | **302 passed / 43 文件**（新增 8 个 test_mock 组件测试；更新 2 个既有断言） |
| TypeScript（tsc --noEmit） | **通过** |
| 生产构建（vite build） | **通过**（保留既有大 chunk 提示） |
| 真实桌面浏览器验收 | 见 §5 |

## 5. 真实验收记录（隔离库 + 真实浏览器，无 Mock 冒充）

环境：复用 B1 审计遗留服务（产品 worktree 代码）——后端 `uvicorn :8017`（隔离库 `backend/outputs/stage36b-audit/acceptance.db`，环境变量注入，`.env` 未创建/未改）、前端 `vite :5187`；演示账号口令为审计时在**隔离副本**内重置的值。浏览器走查无任何 Mock，9 次真实 Qwen 调用全部如实记录（3 次成功发出请求的问答 + 若干重试，模型侧全部因输出超限降级，见 6.2）。截图存于 `backend/outputs/stage36b-b2/`（01–05）。

| # | 验收点 | 结果 | 证据 |
|---|---|---|---|
| 1 | 第一屏清晰完整回答 | **真实成功回答路径未能验证**（模型服务本轮持续 provider_unavailable，根因为 A 线未提交修复的 `max_output_tokens` 输出超限，非 B2 展示层问题）。干净正文/徽标/引用的渲染逻辑由组件测试（test_mock）与既有集成测试覆盖，待 A 线修复后复验 | 截图 01 |
| 2 | 回答不混入检索状态/诊断/技术错误 | **PASS**：所有真实回复主视图均无「检索片段仅提供…」「诊断假设…」「请检查模型配置」等状态行；这些内容只在折叠「技术详情」 | 截图 01、02 |
| 3 | 展开引用见真实教材名、页码、原文 | **PASS（资料层）**：折叠条展开显示 `Essential_C.pdf · 第 14 页` 等真实文档名与页码；核验原文引用（quote）路径由 test_mock 覆盖，真实成功回答引用需待 1 复验 | 截图 02 |
| 4 | 连续追问两轮上下文正确 | **PASS**：Chat 同会话 2 轮均绑定 Essential C 课程上下文（每轮 evidence 均返回该课程资料）；LessonTutor 同会话 2 轮均绑定本小节内容块（服务端校验无 409/422） | 截图 05 |
| 5 | 模型失败友好提示 + 安全重试 | **PASS（真实失败场景）**：三个入口均显示「学伴刚才没能完成这次回答…」+ 重试入口；这是真实 provider_unavailable，非注入 | 截图 01、03、04 |
| 6 | 重试不重复消息、刷新后历史正常 | **PASS（客户端）**：请求级失败重试不产生任何重复（失败请求未持久化）；失败轮次的「重新提问」仅预填输入框不自动发送、不产生幽灵消息；刷新后历史逐条恢复。**已知边界**：服务端因 chat.py 先持久化失败轮次，重发同一问题会在历史中新增一轮（已列入 A 线接口提案 3，需 request_id 幂等） | 截图 02 |
| 7 | 三入口风格交互一致 | **PASS**：三入口共用 TutorReplyView/CitationList/TutorErrorNotice，同一失败在不同入口展示完全一致 | 截图 01/03/04 |
| 8 | 学生看不到 API 错误、内部 ID、调试信息 | **PASS**：可见文本扫描 0 泄漏（chunk ID、错误码、原始 warning、知识卡原始 ID、HTTP 状态）；工作台不再渲染「已验证知识卡：{ID}」，活动详情全部折叠 | §5 脚本扫描结果 |
| 9 | 不影响权限、来源校验、会话持久化 | **PASS**：后端零改动、531 测试通过；小节会话资料校验链路运行正常；会话持久化与历史回读正常（含 B1 遗留旧会话兼容） | 截图 02 |

控制台：走查全程无 JS 报错。

## 6. 未完成 / 移交事项

### 6.1 本轮未做（属后续阶段或 A 线）

1. **真实成功回答路径复验**：待 A 线 `llm.py` 输出上限修复落地后，复验「第一屏干净回答 + 依据教材徽标 + 展开核验引用」全链路（验收点 1、3 的成功侧）。
2. **重试幂等**：见 A 线提案 3；落地前失败轮次重发会新增一轮（当前 UI 已明确标记失败轮次，不冒充成功）。
3. B1 审计中其余 30 项问题（图谱、教师工作台、学生空间、视觉统一）不在 B2 范围，未动。

### 6.2 与 A 线的接口协调

见 [STAGE36B_B2_TUTOR_INTERFACE_PROPOSAL.md](STAGE36B_B2_TUTOR_INTERFACE_PROPOSAL.md)：正文/状态解耦（`reply.meta`）、warning 双段化、非 guided request_id 幂等、evidence 瘦身四项提案待 A 线确认字段后产品线接入；确认前 `displayModel.ts` 兜底逻辑继续生效。

### 6.3 环境说明

B1 审计遗留的 `:8017`/`:5187` 两个服务本轮复用（均为产品 worktree 代码、隔离库），验收后保持原状未杀进程；隔离库内新增了本次问答的会话记录（属预期写入），原开发库与 `.env` 未触碰。
