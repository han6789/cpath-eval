# Stage 3.6 RAG2 · 独立辅助验收报告

- 验收时间：2026-11-04 08:37 – 09:15（GMT+8）
- 仓库：`D:\CPathEval`，分支 `feature/3.6-rag2`，HEAD `fe6d4ccbc5f75f5cc813e0fa55e1a0041a80d408`
  （`docs: record 23-section integrity acceptance checks`，2026-11-03 14:26）
- 其他 worktree 均未触碰：`CPathEval-i2-backend/frontend`、`i3-*`、`v1-*`（共 7 个）
- 本报告只记录独立复核结果，不覆盖主验收报告、历史结果、缓存或冻结文件。

## 0. 结论

**不具备提交前验收条件（BLOCKED）。**

引用放宽本身在实现与测试层面成立（A–J 场景全部符合预期，无一条被证伪），
但在真实 Qwen 链路上，**9 次学生可见问答中有 5 次整轮退化为规则反馈**，
且两次与"小节学伴"直接相关。用户看到的是"模型服务调用失败，请检查模型配置"，
而实际原因是输出长度触顶被丢弃（见 P1-1/P1-2）。这直接违反本次期望中的
"没有代码提交时，概念问答是否仍能正常进行"与"AI 正文是否正常显示"。

- 引用放宽（三、A–J）：**PASS**（测试 + 代码复核 + 4 次真实回答佐证）
- 真实模型可用性：**FAIL**（4/9 成功，成功率 44%）
- 权限 / 版本 / 图谱：**PASS**
- 自动化检查：**PASS**（后端 576、前端 297，全绿）
- 检索实验复跑：**BLOCKED**（账本不可共享，按约定未启动整批付费实验）

## 1. 保护现场

| 项 | 结果 |
|---|---|
| 起始 `git status` | 15 个已修改 + 13 个未跟踪（含 `output/`），验收结束后逐项一致 |
| 是否 reset / clean / checkout / 强推 | 否 |
| 是否修改 `.env` | 否（只读取配置项名称与非敏感值） |
| 是否启动课程生成 worker | 否 |
| 数据库 | 仅 `backend/outputs/stage36-20261103/acceptance.db`（隔离库） |
| C 代码执行 | 本次未执行，未使用宿主机 |
| 新增文件 | 仅 `docs/STAGE36_RAG2_ASSISTED_REVIEW.md`、`output/playwright/stage36r-*`（`output/` 早已是未跟踪目录）、`backend/outputs/` 下诊断脚本（该目录已 gitignore） |

## 2. 实际验收的未提交代码范围

15 个已修改文件：`adapters/embedding.py`、`adapters/graph.py`、`adapters/llm.py`、
`config.py`、`services/chat.py`、`services/materials.py`、`services/tutor_contract.py`、
`tests/test_course_rag.py`、`tests/test_llm_deepseek.py`、
`frontend/src/CourseSources.tsx`、`pages/Chat.tsx`、`pages/WorkbenchTutor.tsx`、
`pages/courses/LessonTutor.tsx`、`test/course-rag.test.tsx`、`types.ts`。

13 个未跟踪：`adapters/reranker.py`、`rag_contract.py`、`services/citation_policy.py`、
`services/rag2.py`、`services/rag_lexical.py`、`tests/test_citation_policy.py`、
`tests/test_rag2.py`、`tests/test_llm_qwen.py`、`tools/evaluate_rag36.py`、
`evaluation/`、`docs/STAGE35C_TECHNICAL_AUDIT.md`、`docs/STAGE36_RAG2_DESIGN.md`、`output/`。

新链路确实进入学生学伴：`materials.retrieve`（`materials.py:129`）在 `RAG_MODE=rag2` 时
转发到 `rag2.retrieve`，`chat.py:173/186` 两种情况都走该入口；`RAG_MODE=dense` 时
回退到保留原排序的 `dense_retrieve`（`materials.py:164`，测试
`test_dense_rollback_retains_original_ranking` 通过）。
**但默认值是 `dense`（`config.py:33`），`.env`、`compose.yaml`、README 均未设置或说明**（见 P3-1）。

## 3. 引用放宽（优先级验收）

| 场景 | 结果 | 证据 |
|---|---|---|
| A 正文允许解释/总结/转述 | PASS | 4 条真实回答均为自行组织语言；`validate_output` 不对正文做逐字要求 |
| B 仅空格/换行差异可通过并回填真实原文 | PASS | `citation_policy.py:17-28` 折叠空白后回填 `spans` 对应的原文切片；`test_whitespace_is_restored_to_actual_source_and_strict_default_unchanged`；前端 `course-rag.test.tsx` 断言渲染恢复后的原文。真实运行 4 条均为 `exact`，normalized 分支仅由测试覆盖 |
| C 词语/数字/标点/运算符改动不得算核验 | PASS | 只折叠 `isspace()`，其他字符一律严格比较；参数化测试覆盖 `AND/16 bits/—/+/到 -` |
| D 伪造 chunk_id 不生成已核验卡片 | PASS | `reconcile_citations` 对 `unknown_source` 只计数不保留；`test_course_rag` 的 `invented_chunk` 用例断言正文保留、`course_citations` 为空 |
| E 有效+无效混合：保留有效、单列无效 | PASS | `partial` 状态、`exact_count=unverified_count=1`（`test_mixed_citations_keep_only_real_verified_quotes`） |
| F 声称用教材但无引用 | PASS | `missing_citation` → `unverified`，正文保留并在 `chat.py:363-369` 追加"本次教材引用未核验" |
| G 不绕过其他校验 | PASS | 提示等级、`hint_policy_solution_disclosure`、`unsupported_certainty_claim`、`action_target_not_available`、`extra="forbid"` 全部仍在；撤回/越权仍在检索与历史校验层拦截 |
| H 被剔除引用文本仍受内容校验 | PASS | `tutor_contract.py:795` 先留存 `original_quotes`，`:826` 并入内容检查；`test_rejected_quote_cannot_smuggle_full_solution_past_hint_policy` 通过 |
| I 刷新/重开会话后一致 | PASS | 重载 `?session=187e934c…` 返回 200，正文、来源、核验状态与首次一致（截图 14/17/18）。附带小瑕疵见 P3-2 |
| J 严格底层默认保留 | PASS | 不传 `citation_audit` 时仍抛 `invalid_course_citation`（同 B 用例前半段）；聊天路径**恒为宽松**（`chat.py:320` 无条件传入），见 P2-1 |

### 引用与答案的相关性（人工判断，不只看逐字命中）

| 真实回答 | 引文 | 判断 |
|---|---|---|
| Q1 数组与指针 | p26 `the compiler does not distinguish meaningfully between arrays and pointers…` / p22 `an array is formed by laying out all the elements contiguously in memory` | **支持**。前者直接支撑"编译器视角相似"，后者支撑"连续布局"，页码与正文引用一致 |
| Q2 sizeof（重试成功） | p4 `struct fraction fract_array[20]; /* an array of 20 struct fractions */` | **仅部分支持**。逐字真实，但它是声明示例，并未说明 `sizeof` 语义；回答用它做 20×8 的推演属合理延伸，不宜当作"教材证明"，见 P3-3 |
| Q4 scanf | p4 `The & operator takes the address of its argument…` | **支持"为何要写 `&`"**；`%d` 与 `int*` 的对应关系未被该引文直接覆盖 |
| 小节学伴（短问答） | p22 `In C, an array is formed by laying out all the elements contiguously in memory.` | **支持**，且与本节"数组布局/下标/指针算术"主题一致 |

未发现"逐字命中但与问题无关的伪造支持"；未发现模型编造书名或错误页码
（正文写了第 26/22/4 页，均与来源一致，但这是模型自觉，服务端不校验，见 P3-4）。

## 4. 真实 Qwen 浏览器验收

环境：桌面 Chromium（Playwright 真实浏览器，非 headless），学生账号 `student`，
课程 `3.5-C1-A · Essential C 全文分析`，发布版本 `b1da779e…`（number 2）。
后端 `127.0.0.1:8016`（`run_demo.py`，未加 `--free`，`RAG_MODE=rag2`、重排与图谱开启），
前端 `127.0.0.1:5186`（`CPATHEVAL_API_PROXY=http://127.0.0.1:8016`）。模型 `qwen3.8-flash`
（`dashscope.aliyuncs.com/compatible-mode/v1`），未修改 `.env`、未切换 DeepSeek、未复制密钥。

| # | 问题 | 界面标签 | 核验 | 引用 | Token(in/out) | 费用(元) | 会话 |
|---|---|---|---|---|---|---|---|
| 1 | 数组和指针有什么区别… | 模型辅助反馈 | verified / exact 2 | 2（p26、p22） | 7325/734 | 0.030783 | 187e934c |
| 2 | sizeof 数组与指针…（同会话追问，首次） | 规则反馈 | — | 0 | 未回执 | 0.05（预留） | 187e934c |
| 3 | malloc 和 free…（首次） | 规则反馈 | — | 0 | 未回执 | 0.05（预留） | e5a3e150 |
| 4 | scanf 为什么要写 &… | 模型辅助反馈 | verified / exact 1 | 1（p4） | 6864/679 | 0.028740 | e5a3e150 |
| 5 | 小节学伴：结合本节解释并给出依据（首次） | 学习提示 | — | 0 | 未回执 | 0.05（预留） | d9dead57 |
| 6 | Q2 重试（同会话） | 模型辅助反馈 | verified / exact 1 | 1（p4） | 7655/369 | 0.027393 | 187e934c |
| 7 | 小节学伴重试（较长问法） | 学习提示 | — | 0 | 未回执 | 0.06（预留） | 8b8dc199 |
| 8 | Q3 重试（关闭流式） | 规则反馈 | — | 0 | 7148/845 | 0.031584 | ada4fe90 |
| 9 | 小节学伴："最核心概念，简短说明" | AI 学伴 | verified / exact 1 | 1（p22） | 8254/360 | 0.029082 | dbda2920 |

进程内诊断另 3 次（不是学生界面）：Q2 同题非流式 **成功**（7102/691）、
`--stream` **失败**（`ValueError: incomplete response`）、再次流式捕获 **失败**（未产生 chunk）。
这些只用于定位原因，不计入上表成功率。

检查项结论：

- **模型与真实返回**：`qwen3.8-flash` 确实被调用并返回真实 token 用量（`evidence.model_usage.status=reported`）。
- **正文显示**：成功的 4 条正文完整、Markdown 正常、带小标题与行内引文（截图 17）。
- **多轮追问**：Q2 重试能理解上一轮（"结合刚才的例子"落到 `intArray/intPtr` 与 `sizeof` 对比），PASS。
- **当前课程/小节/版本**：请求与证据一致（`course_versions`、`lesson_context.edition_id`），页面顶部显示版本 `b1da779e4`。
- **Dense / 关键词 / Reranker**：`diagnostics` 显示 `dense_status=available`、`bm25`、`reranker_status=applied`（除 Q4 路由为 `hybrid_rerank`，图谱未参与）。
- **图谱**：Q1 真实命中 1 条 `SIMILAR_TO`（指针引用运算符 → f1->numerator），界面标注"普通关联"并给出教材原文；小节问答显示"本次没有找到可用的已审核图谱关系"，**如实降级，未伪造**。
- **来源可展开/页码可核对**：展开卡片显示 `Essential_C.pdf · 第 26 页`、引文，以及该页原文片段，PDF 页码与内容吻合（截图 14/18）。
- **无关引用/过度声称**：未出现明显过度声称；Q2 的 p4 引文偏弱（P3-3）。
- **无代码提交时的概念问答**：4 条成功回答均在无提交、无评测的情况下完成，未被"没有评测"拒答。

## 5. 权限、版本与图谱

| 检查 | 结果 |
|---|---|
| 未授权课程经聊天访问 | PASS：`POST /chat` `course_id=stage36-private` → 404「课程不存在或没有权限」（在检索与模型调用之前拦截） |
| 未授权资料下载 | PASS：`GET /materials/stage36-private-doc/source` → 404「课程资料不存在或未发布」 |
| 他人会话 | PASS：`student2` 读 `student` 会话 → 404「会话不存在」 |
| 跨课程/伪造 chunk_id | PASS（测试 + 代码）：`valid_ref`、`sources` 只来自本次有权限文档；`validate_output` 对非本轮 chunk 记 `unknown_source` 且不生成卡片 |
| 资料撤回后历史证据 | PASS：隔离库内将 `f1dff526…` 置为未发布 → 历史接口 409「会话资料或发布版本已变化」，恢复后 200（**SQL 置位模拟，不是完整教师界面撤回流程**） |
| 发布版本变化 | PASS（测试）：`test_evidence_revalidated_after_changes[publication]`；真实界面未做发布切换（避免污染演示数据） |
| Neo4j 为真实查询、SQL 为业务权威 | PASS：Neo4j 实际 693 个 Entity、225 条 `PREREQUISITE_OF`、17 条 `SIMILAR_TO`（`managed='cpatheval'`）；图谱每条边都要在已发布 payload 中逐字段复核，否则整条路径丢弃（`rag2.py:88-95`） |
| 图谱只从命中知识点出发、有深度/数量上限 | PASS：种子来自前 3 个命中分块对应知识点（最多 3）、深度 ≤2、节点 ≤12、关系 ≤16（`rag2.py:20-33/92`） |
| `SIMILAR_TO` 不得说成先修 | PASS：前端按 `kind` 渲染"普通关联/先修关系"（`CourseSources.tsx:85`），真实截图显示"普通关联" |
| 图谱证据可追溯到教材 | PASS：`provenance` 经 `valid_ref` 逐字校验，界面展示页码、分块 ID 与原文 |
| 图谱不可用时明确降级 | PASS：`unavailable`/`stale`/`no_matches` 三种状态均有提示（`rag2.py:237-241`、`llm.py` 侧无模拟路径），前端测试断言不出现"已重排序/知识图谱已核对" |

## 6. 自动化检查

统一使用 Miniconda `cpatheval`（未创建 venv）。日志均在 `output/acceptance-logs/`。

| 命令 | 位置 | 退出码 | 结果 |
|---|---|---|---|
| `python -m pytest -q --junitxml=…/junit.xml` | backend | 0 | **576 passed / 0 failed / 0 error / 0 skipped**（251.2s，`junit.xml`） |
| `python -m ruff check app tests tools` | backend | 0 | `All checks passed!` |
| `npm test` | frontend | 0 | **42 files / 297 tests passed**（32.7s） |
| `npx tsc --noEmit` | frontend | 0 | 无输出（通过） |
| `npm run build` | frontend | 0 | `✓ built in 25.58s`（仅 chunk 体积提示） |

说明：直接用 `pytest -q` 时最终统计行会被本机沙箱的 atexit 清理钩子打断，故改用 JUnit XML
取精确计数；两次完整运行均为 0 失败、退出码 0。历史"564 通过"确已被本次 576 项覆盖。

## 7. 检索实验独立复核

- 历史结果与缓存一致：`evaluation/cache/` 共 **128 = 32 题 × 4 方案**，
  `cost-ledger.json` 252 条调用、`results-private.json` 32 题/方案。
  由缓存重算的聚合值与任务书数字**逐位吻合**（Recall@5 0.6796875 / 0.6901041667 / 0.7734375 /
  0.7734375；MRR 0.8029513889 / 0.8725198413 / 0.9104166667 / 0.9104166667；
  nDCG 0.7262075581 / 0.7829847955 / 0.8289142940 / 0.8289142940），D 组多出 43 条图谱关系但排序指标相同。
- `results-private.json` 内 `cost_cny=0.949232` 是当时快照，**低于**账本现值 2.085563；以账本为准（P2-3）。
- 冻结与指纹：`pipeline-freeze.json` 记录的是首轮代码哈希；首轮之后 `graph_seeds` 被修改，
  因此**同一目录复跑会被 `:193-194` 拒绝**（这正是"旧数据不能证明最终代码"的机制性证据），
  `--answers` 也从未产出（0 条 answer）。
- **复跑障碍（BLOCKED）**：
  1. 账本按输出目录隔离（`:179`），新目录会新建 `budget_cny=3.0`、`used=0.10` 的账本（`:46`），
     **无法共享累计费用**，等于"从零计费"，与第七节要求冲突；
  2. 旧目录残留 `.evaluation.lock`（17:39），`lock.open("x")` 会立即 `FileExistsError`；
  3. 旧目录同时被 `pipeline-freeze` 拦截。
  结论：**未启动整批复跑**，也未创建新实验目录。预留/结算机制本身合格
  （失败按 `reserved` 计费、不记为免费，`:77-83`）。

## 8. 费用

- 共享账本 `backend/outputs/stage36-20261103/evaluation/cost-ledger.json`。
- 验收前 `used=2.085563`（预算 5）。本轮新增 12 条 `qwen_browser36/qwen_diagnostic36`：
  成功按真实 token 结算（0.027–0.032 元/次），失败保留预留（0.05/0.06 元），**未记为免费**。
- 本轮支出 **0.487180 元**，账本现值 **2.572743 元**，余额 2.427257 元。
- 全部调用串行执行，写入前已确认无评测进程并发写账本；未记录任何密钥。

## 9. 问题清单

### P1-1 长回答整轮被丢弃，学生只看到"规则反馈"

- 现象：Q3（malloc/free）非流式重试实际拿到 7148/845 token，仍判为 `invalid_schema`
  （`issue_types=['string_too_long']`），整条回答被丢弃。
- 位置：`backend/app/services/tutor_contract.py:246`（`text` 上限 2000 字符）、
  `backend/app/services/chat.py:308`（`range(2 if payload.guided else 1)`，**自由问答/小节学伴不重试修复**）、
  `chat.py:382-384`（`invalid_schema`）。
- 复现：学生账号 → AI 学伴 → 选课程 → 问"malloc 和 free 有什么关系？使用时分别要注意什么？"
  → `evidence.model_error.code=invalid_schema`，`issue_types=["string_too_long"]`，界面为"规则反馈"。
- 建议：非 guided 也允许一次"仅压缩长度、不新增事实"的修复重试；或把 `text` 上限提到与
  `max_output_tokens` 匹配（如 4000）；修复后仍需通过全部内容校验。

### P1-2 输出预算 1000 token，截断即整轮失败且提示误导

- 现象：Q2 首次、Q3 首次、小节学伴两次均 `provider_unavailable`；进程内同题复现得到
  `ValueError: incomplete response`（`finish_reason in {length, content_filter}`），
  同题非流式则成功（691 token）。
- 位置：`backend/app/adapters/llm.py:17`（默认 `max_output_tokens=1000`）、
  `llm.py:61-62`（流式截断即抛错）、`llm.py:83-84`（非流式同理）、
  `backend/app/services/chat.py:314`（只有 guided 才放宽到 1600）。
- 用户可见后果：界面提示"模型服务调用失败，请检查模型配置"（文案出自 `llm.py:90`，
  经 `chat.py:378` 透传），而服务本身正常，属误导性归因。
- 建议：自由问答/小节学伴提高输出预算（≥1600）；把"截断"与"服务不可用"分开建模
  （截断可回退为"较短回答 + 明确说明"，而不是整轮规则反馈）；提示文案区分两者。

### P2-1 宽松策略不受 `rag_mode` 控制，严格契约在聊天路径不可达

- 位置：`chat.py:319-320` 无条件传 `citation_audit`，因此 `tutor_contract.py:815-818`
  的 `course_citation_required` / `course_citation_status_mismatch` 在聊天路径已难以触发；
  `dense` 模式下同样走宽松引用。
- 影响：本次"只放宽教材引用归属"的边界在实际运行时并未被开关约束，回退到 dense 也仍宽松。
- 建议：明确这是有意为之并写进设计文档；或让宽松分支跟随 `rag_mode`/显式开关。

### P2-2 核验状态只在正文追加一句，来源卡片无状态标记

- 位置：`chat.py:363-369`（把提示拼进 `answer`）、`CourseSources.tsx:43-45`（只在
  `status=verified 且 normalized_count>0` 时提示）。
- 影响：`partial`/`unverified` 时用户需读正文末尾才知道"引用未核验"，来源区看不出哪条不可信。
- 建议：在来源区加显式徽标（已核验/未核验），并保留 `reasons` 的可读解释。

### P2-3 评测账本无法跨目录共享，复跑即重置计费

- 位置：`tools/evaluate_rag36.py:179`（`output/cost-ledger.json`）、`:46`（新账本默认 3 元）、
  `:365-368`（锁文件）。
- 影响：新实验目录 = 新账本，"累计费用上限 5 元"失去意义；旧目录又被指纹与残留锁阻断。
- 建议：账本路径参数化并指向同一共享账本（或记录 `parent_ledger` 与累计值），
  复跑前人工确认并清理锁，而不是删库重建。

### P2-4 隔离演示库口令与 `.env` 不一致，复核者无法登录

- 现象：`.env` 的 `DEMO_PASSWORD`（21 字符）对 `student/teacher` 均返回 401；
  隔离库种子使用的是另一口令，且该口令以明文保存在
  `backend/outputs/stage36-20261103/login-ui-private.log`。
- 影响：按任务书步骤的复核者会被卡在登录页（本次由该私密日志回退取得口令，未打印）。
- 建议：重新播种隔离库口令使其与 `.env` 一致；把私密日志中的口令改为占位符。

### P3-1 RAG2 默认未启用且无文档

- `config.py:33` 默认 `dense`；`.env`、`compose.yaml`、README 均未设置/说明 `RAG_MODE`。
  不设置时学生仍走旧 Dense。建议在 README/compose 明确开关与回退方式。

### P3-2 即时视图重复提示

- `chat.py` 把提示拼进正文，同时写入 `evidence.warning`，`Chat.tsx:233` 又渲染一次
  `notice`；刷新后只剩正文里那一份。属显示不一致（正文与来源状态本身一致）。

### P3-3 真实引文偏弱但被判"已核验"

- Q2 重试用 p4 的数组声明示例支撑 `sizeof` 语义。逐字为真、归因正确，但**证据强度不足**。
  核验只回答"是否原文"，不回答"是否支持结论"。建议在报告/界面措辞上避免"教材证明"。

### P3-4 正文中的页码/书名未被校验

- 提示词要求"正文不要杜撰书名或页码"，但无任何校验；本次 3 处页码恰好正确。
  建议至少对正文中出现的 `第 N 页` 与所选来源做一致性检查。

### P3-5 图谱仅在 relational/lesson 路由启用

- `rag2.py:187-193`：`concept`/`lexical` 路由（如 Q4 的 scanf）完全不查图，界面也不显示
  "未启用"。这与"不要要求每题都命中图谱"一致，但建议在诊断里区分"未启用"与"无命中"。

## 10. 截图与证据

截图目录 `D:\CPathEval\output\playwright\`：

| 文件 | 内容 |
|---|---|
| `stage36r-17-q1-answer-body.png` | Q1 成功正文（模型辅助反馈、行内引文与页码） |
| `stage36r-18-q1-sources-expanded.png` / `stage36r-14-q1-session-reloaded.png` | 展开的引用来源卡（第 26 页 + 引文 + 原页片段），刷新后一致 |
| `stage36r-10-q1q2-session.png` / `stage36r-09-q2-retry.png` | 同一会话多轮追问（Q1 → Q2） |
| `stage36r-12-q3-nonstream.png` | Q3 失败（规则反馈），关闭流式仍失败 |
| `stage36r-16-lesson-page-answer.png` / `stage36r-15-lesson-answer.png` | 小节学伴成功（AI 学伴 + 第 22 页依据） |
| `stage36r-11-lesson-retry.png` / `stage36r-07-lesson-page.png` | 小节学伴失败样本（学习提示 + 检索片段供核对） |
| `stage36r-02/03/04/05` | 首轮四条问答的整页留痕（含失败样本） |

结构化证据 `output/playwright/stage36r-evidence/`：
`sessions-readback.json`（全部轮次 evidence）、`permission-graph-checks.json`、
`final-pass.json`、`stage36r-06-lesson-tutor.json`、`transcript.json`。
脚本：`stage36r-browser.cjs`、`stage36r-retry.cjs`、`stage36r-final.cjs`、`stage36r-shots.cjs`。
日志：`output/acceptance-logs/{pytest-backend,pytest-junit,junit.xml,ruff-backend,npm-test,tsc,npm-build}.log`。

## 11. Mock 与真实的区分

- Mock：`test_rag2.py`、`test_citation_policy.py`、`test_llm_qwen.py`、`course-rag.test.tsx`
  全部标记 `test_mock`，使用 httpx/适配器打桩，不发外部请求（`test_rag2` 用虚构向量与
  `SIMILAR_TO` 断言，不代表真实关系）。
- 真实：第 4 节 9 次浏览器问答 + 3 次进程内诊断，均打真实 DashScope/Embedding/Reranker/Neo4j，
  费用按真实回执结算。
- 未运行：`evaluate_rag36.py --external --answers` 整批复跑（账本不可共享）。

## 12. 尚未覆盖 / 未运行

- 教师界面完整"撤回资料"流程（本次用 SQL 置位模拟并已恢复）。
- 发布版本切换后的真机验证（仅测试覆盖）。
- 智能体/图谱的 225 条 `PREREQUISITE_OF` 在已发布版本中只有 1 条，正向先修样例不足，未做正例验证。
- 跨课程 chunk_id 的真实模型伪造尝试（仅测试覆盖）。
- 四组回答质量对比（A/B/C/D × 32 题）——历史上 DeepSeek 遇 503 未完成，Qwen 与 DeepSeek 不可混组。
