# 3.6-B2 交付 A 线（RAG）的接口提案

- 日期：2026-11-04
- 提出方：产品线（`feature/3.6-product-ux`，worktree `D:\CPathEval-product`）
- 接收方：RAG 线（`feature/3.6-rag2`，worktree `D:\CPathEval`）
- 状态：**待 A 线确认字段后再由产品线接入**；本提案不要求产品线先行改动任何后端共享文件
- 背景：`docs/STAGE36B_PRODUCT_AUDIT.md` §1.1 / §1.2 / §7；B2 阶段前端已按「从持久化 evidence 的结构化字段还原干净正文」的方式先行兜底（见 `docs/STAGE36B_B2_IMPLEMENTATION.md` §2）

B2 阶段产品线**没有改动**以下 A 线核心文件：`backend/app/services/chat.py`、`tutor_contract.py`、`materials.py`、`llm.py`、`adapters/*`、`frontend/src/CourseSources.tsx`、`frontend/src/components/AnswerText.tsx`。三个学伴入口（`Chat.tsx` / `LessonTutor.tsx` / `WorkbenchTutor.tsx`）与 `types.ts` 只做了展示层接入（改动清单见实施文档）。

## 提案 1：回答正文与状态文本解耦（chat.py）

**现状**：`chat.py` 把检索状态、诊断假设、依据标注直接拼接进 `answer` 并入库（`chat.py:197-199`、`chat.py:324`、`chat.py:325-330`），学生历史里永远带着这些状态行，前端无法区分「回答内容」与「系统拼接的状态行」。

**请求**：新增结构化字段，正文只存模型回答本身。建议 shape（字段名可由 A 线定夺，语义即可）：

```jsonc
reply.meta = {
  "basis": "course | general",          // 原 course_answer_status 语义
  "status_lines": [ ... ],              // 原先拼进正文的状态行文本
  "hypotheses": [ "..." ]               // 诊断假设语句列表
}
```

**兼容要求**：历史消息读取保持兼容——旧消息没有 `meta` 时前端走现有兜底（用 `evidence.validated_output.feedback.text` / 已知状态行剥离）。A 线只需保证新消息不再拼接、`meta` 与现有 evidence 字段同源即可。

## 提案 2：warning 与 model_error 规范化（chat.py / llm.py）

**现状**：`warning = str(exc)` 原样透传，如「模型服务调用失败，本条改用规则反馈；请检查模型配置。」——面向运维视角；`model_error` 只有 `code` 一个稳定枚举值。

**请求**：
1. `warning` 拆为两段：`student_hint`（可选，一句话学生提示，空则由前端按 code 映射）与 `technical`（给教师/开发者的原始报错）。
2. `model_error.code` 保持**封闭枚举**并补充文档列出全部可能取值（目前前端已知：`provider_unavailable`、`invalid_schema`、`invalid_course_citation`、`course_citation_required`、`course_citation_status_mismatch`、`course_evidence_decision_required`，以及 `tutor_contract.py` 中其余 `ContractViolation` code）。前端映射表需要穷举，未知 code 只能落到通用文案。
3. 超时 / 限流（429）与普通不可用建议区分 code（如 `provider_timeout`、`provider_rate_limited`），便于前端给出不同重试建议。

## 提案 3：非 guided 会话的重试幂等（chat.py / routes）

**现状**：模型失败时 `chat()` 仍持久化 user+assistant 一对消息（降级回复）。学生点「重试」再发同一问题时，后端会**再存一条相同 user 消息**，历史出现重复提问。guided 链路已有 `request_id` 幂等（`guided.prepare` 缓存），非 guided（Chat 页、LessonTutor）没有。

**请求**：`ChatInput` 的 `request_id` 对非 guided 路径生效——同 `(user, session, request_id)` 重放返回已持久化的那一轮，不新增消息。这样前端的「重试」可以带着原 request_id 重放，满足「重试不产生重复消息」。**B2 前端尚未发送 request_id**（未假设该能力存在）；A 线确认后产品线再补发。

## 提案 4：evidence 瘦身（可选，A 线定夺）

`validated_output`、`model_error`、`model_attempts`、`retrieval.message`、`resource_gaps` 等是否需要下发给学生端。B2 前端仍在使用 `validated_output.feedback.text`、`validated_output.hypotheses`、`validated_output.course_answer_status`、`model_error.code`、`course_citations`、`course_materials.sources`（供折叠的技术详情）。若 A 线做接口裁剪，请保留以上字段或提供等价结构。

## 协调方式

1. A 线确认/修改字段后，把最终契约（字段名、取值、兼容策略）回填到本文件「结论」一节，产品线据此把 B2 的兜底逻辑（`frontend/src/components/tutor/displayModel.ts` 的 `stripKnownStatusLines` 等）切换为直接读结构化字段。
2. 合并顺序建议：A 线 `feature/3.6-rag2` 与产品线 `feature/3.6-product-ux` 都不合并 master；两线对接时由用户决定 rebase/merge 方向。共享文件上产品线的改动已最小化（清单见实施文档 §1），冲突面集中在三个入口页与 `types.ts`。

## 结论（待 A 线回填）

| 提案 | A 线决定 | 落地字段 | 日期 |
|---|---|---|---|
| 1 正文解耦 | 待定 | — | — |
| 2 warning 规范化 | 待定 | — | — |
| 3 重试幂等 | 待定 | — | — |
| 4 evidence 瘦身 | 待定 | — | — |
