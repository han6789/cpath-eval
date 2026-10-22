# Phase 1.6 原生学伴调用链审计

日期：2026-10-22。审计起点为 master 的现有未提交修改；本轮保留 Phase 1、1.5 的全部实现，不修改数据库结构。

## 原始调用链及缺陷

`frontend/src/pages/Chat.tsx` → `POST /api/v1/chat` → `api/routes.py::send_chat` → `services/chat.py::chat` → `adapters/llm.py::complete` → DeepSeek `/chat/completions` → 提取 `choices[0].message.content` → 保存为 ChatMessage → 前端展示。

原始请求只有 session_id、problem_id、message、hint_level。后端校验会话归属和题目，但模型上下文只有题目描述、最近一次提交的状态/通过率/diagnostics、全课程最弱的五个知识点、相应资源和近期对话。

| 问题 | 原始证据与影响 |
|---|---|
| 缺少当前代码 | 前端未发送草稿，后端也未发送 Submission.code；无法核对错误与当前代码是否相关 |
| 缺少路径/完整相关状态 | 没有有效路径 ID/版本、任务完成情况；只筛选最弱知识可能遗漏当前题目和未观测状态 |
| 旧状态混用 | 课程会话会借用该学生其他题目的最新提交；没有代码哈希匹配、评测/路径版本锁定或调用后复核 |
| 没有输出合同 | HTTP 200 内任意非空 content 均可被标为 llm；未校验 JSON、必填字段、引用、提示等级或建议动作 |
| 评测数据边界不明确 | 原始 diagnostics 直接进入上下文，不能作为保证隐藏用例不进入上下文的边界 |
| 多轮上下文 | 原来仅 chat.py 组装，未发现另一条原生上下文链；Phase 1.5 的结构化探针属于独立验收脚本，不能替代产品链路 |
| 模型权限 | 原始服务只保存对话，没有调用 apply_evidence / generate_path；这个边界保留 |

## 修改后的调用链

`Chat.tsx` 在发送时读取当前用户、当前题目的 sessionStorage 草稿，并重新请求有效路径 ID → 版本化 ChatInput → 原有会话归属校验 → `tutor_contract.build_context` 统一读取权威 SQL 状态 → 携带 schema 与本轮引用允许列表的 JSON 模型请求 → 原有 provider 适配器 → `TutorOutput.model_validate_json(strict=True)` → 引用、状态、等级、动作目标、确定性表述校验 → 再读取 SQL 比较上下文 revision → 仅保存通过校验的输出及对话 → API 返回 → 前端明确展示模型/规则模式。

没有新增另一条产品上下文组装逻辑。验收脚本只是观察实际出站请求，并再次调用同一合同验证函数；没有改写模型输出或掌握度。

## 上下文合同

完整可机读定义：[contracts.json](phase16/contracts.json)。版本 `tutor-context.v1`，前后端请求和响应元数据使用相同版本。

| 字段 | 来源与边界 |
|---|---|
| user_id / session_id | 当前认证用户；统一组装模块自身也拒绝其他用户的会话 |
| problem | 当前题目的 ID、要求、输入/输出说明及 ProblemKnowledge 映射；无题目时明确为空 |
| code | 当前用户当前题目的草稿，或该题最新提交，再无则 starter；标明来源、SHA256，不使用其他题目代码 |
| assessment | 当前用户当前题目最新提交，含状态、judge_mode、通过率、更新时间、有效掌握度证据 ID；仅公开 TestResult ID/状态及截断编译/运行错误 |
| applicability | current / stale_code / pending / unavailable；无记录为 null。草稿与评测哈希不同就不能把旧评测用于当前代码诊断 |
| knowledge | 仅当前题目映射及必要先修闭包；复用现有 states，包括掌握度、观测次数、状态、区间、置信方法、阅读进度 |
| path | 当前用户 active 路径 ID、version、语义签名、目标、相关任务顺序及 completed；既有路径记录 ID 本身就是版本标识，不虚构整数版本 |
| prerequisites / resources | SQL 的正式 PREREQUISITE_OF 关系和当前关联资源；不引用未审核候选关系，不读取 Neo4j 充当规划权威 |
| hint_level / history | 当前提示级别，当前会话最近 6 条对话，每条最多 1500 字符 |
| limitations | 缺失题目/评测/路径、旧代码、待评测、服务错误、test_mock 等显式状态 |

最多 40 个相关知识、40 个相关路径任务，超过时返回 422，要求缩小目标；资源最多 6 条，每条摘录最多 1000 字符。编译错误最多 1500 字符、运行错误最多 1000 字符。公开结果不包含 stdin、expected_output、stdout；隐藏用例的 ID、输入、输出和错误文本均不进入此合同。完整代码仅发送当前版本，最多 30000 字符，不发送代码历史。没有当前题目时不能附加无归属的 current_code。

每次请求重新组装，未使用跨请求缓存。显式 expected_path_id / expected_submission_id 不匹配返回 409，包括显式 null 与实际已有版本不匹配。模型调用后再次读取状态，revision 包括代码、评测更新时间、知识状态、路径及任务完成状态、资源/先修；变化时返回 409，不保存过期模型诊断。revision 不含对话历史，新增对话不冒充学习状态变化。

## 输出合同及业务边界

版本 `tutor-feedback.v1`。所有层级 extra=forbid、strict=True。

- status：hypotheses 或 insufficient_evidence；后者必须没有假设，前者必须有假设。
- hypotheses：最多 3 条；每条包括 statement、certainty=固定枚举 hypothesis、有限置信度 `0 <= confidence < 1`、非空 evidence_ids 和 knowledge_ids。
- evidence_ids：**仅**本次适用评测的公开 `TestResult.id`；不是 Submission.id，也不是 MasteryEvidence.id。未完成、旧代码或不可用评测不能提供有效诊断引用。
- knowledge_ids：仅当前上下文实际存在的知识 ID；真实存在但不属于本题相关范围的知识也拒绝。
- feedback：level 必须等于当前提示等级；1 级拒绝完整 C 主程序/代码围栏等明显答案披露，包括假设文本中的完整程序。
- suggested_actions：只允许 review_resource / retry_problem / request_replan，且目标必须属于当前资源、题目或有效路径 ID。返回的是建议，不会自动执行。
- 后端识别常见确定性诊断措辞并拒绝；展示时将假设明确标为“尚需验证”。自然语言的全部含义不能靠枚举和正则完全证明，仍属于限制，不能据此推断教学诊断已校准。

非法 JSON、缺字段、错误范围/类型、错误引用和非法动作均不保存为有效诊断。模型失败保存 mode=rules、warning 和固定错误码，validated_output=null；不会保存原始非法输出或包含输入值的校验异常。合法结果保存结构化输出和绑定元数据，但不重复保存代码正文或整个上下文。

评分、掌握度和路径更新服务均未交给模型；chat 不调用这些写入服务。阅读不能增加掌握度，证据去重继续走既有 worker 业务规则。

DeepSeek 使用 JSON object 模式，但服务器仍独立校验全部字段和业务引用，不能把 JSON 模式或 HTTP 200 当作合同通过。[DeepSeek 官方说明](https://api-docs.deepseek.com/guides/json_mode/)

## 验证范围

隔离测试覆盖当前代码、真实结构的 test_mock 评测、学习状态、路径版本、资源/先修、多轮历史、跨用户证据、隐藏数据边界、过期/并发状态、模型异常和业务写隔离。真实请求观察与最终结论见 [Phase 1.6 验收报告](PHASE16_ACCEPTANCE.md)。
