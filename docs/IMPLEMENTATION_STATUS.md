# 实施进度

## 正式知识引擎入口清理与交付文档收尾（2026-11-10）

- **范围**：仅完成旧入口审计/清理、索引重建提示、合并交付文档和本地工程回归。此前部分未提交清理改动已在工作区，先核对依赖再继续；完整调用点/测试/数据清单见 [本轮收尾审计](PRODUCTIZATION_20261110.md)。不重跑从零浏览器、固定 30 题、真实 Judge0 提交或备份恢复演练。
- **旧入口**：删除自研 dense 排名、`rag2.py`、`rag_lexical.py`、重排适配器及退休算法测试；正式知识引擎代码/示例/Compose 默认启用，false 明确停用，无旧回退。保留 SQL 原文/向量/发布版、历史 `rag2.v1` DTO 与只读证据复核；不改数据库结构或冻结迁移。旧消融 CLI 退出，费用账本与历史指标共用函数保留。
- **提示**：教学资料上传/索引/发布/撤回及课程版变化后，刷新课程索引状态；资料库与发布检查页展示 missing/stale 重建提示和两类真实就绪状态。定期刷新只读，建索引仍需显式点击，不自动发起付费调用。
- **交付文档**：[统一手册](DEPLOYMENT_36.md) 合并部署、启停、SQLite 备份恢复与师生快速上手；README 与知识引擎文档指向同一操作入口，历史演示明确标记。安装脚本/镜像补齐引擎锁清单与运维工具，Compose 配置共享持久化索引目录；本轮只做静态检查，未安装依赖或构建/启动容器。
- **本地检查**：最终后端全量 **632 passed（410.35s）**，前端 **330 passed / 48 文件**；TypeScript + Vite build、Ruff、Compose 配置、PowerShell 安装脚本语法、待提交差异与 LF 检查通过。保留既有测试替身重复 key/空查询与大 chunk 警告。
- **已知边界**：独立教师 30 题人工签署、两套依赖干净安装/完整闭包、依赖/模型/权重/教材许可证完整核对、真实认证/超时/断网/恢复全套故障演练、PostgreSQL 迁移/并发/备份恢复、正式 HTTPS 服务器与容量验收均未完成。不能把本地 test_mock 或历史限定成功记录视为上述验收通过。
- **预算**：本轮新增付费评测与真实模型调用为 0；继续保守累计 4.619 / 5 元、余额约 0.381 元的既有口径，不是提供商账单。没有业务库重建、种子重导或原数据修改。

以下为历史阶段记录；其中“未清理旧入口”“默认 false/回退 dense”等描述仅是当时状态，以本节与当前统一手册为准。

## 成品化真实闭环与阶段一正确性修复（2026-11-09，codex/3.6-release）

- **范围**：新建隔离库 `backend/outputs/productization-20261109/e2e/e2e.db` 与独立索引目录；真实桌面浏览器、DashScope `deepseek-v4.1-flash`、SiliconFlow `bge-m3`、Judge0 `ce.judge0.com`。未改 `.env`/开发库/历史验收库。
- **修正历史口径**：旧 30 题/浏览器报告中的“用旧课程走查”“API 提交代替浏览器”“助手预审代替人工签署”“检索重合率代替质量”均不成立；本轮改为从零建课、浏览器编辑 Monaco 并正式提交、逐题保留真实回答与引用，且明确人工签署未完成。
- **阶段一（知识引擎正确性）PASS**：索引身份加入逐块内容摘要、索引格式代次；按 scope key 跨进程锁；staging + 备份替换，失败不写 ready、保留旧代次；检索前校验文件/向量维数/有限值/非零/来源映射，并核对引擎内容与 SQL 原文。真实成功（68 块 3.5s）、真实失败（Embedding 401，无 ready/无 staging）、重启复用均通过；新增 14 项引擎回归（含并发、损坏索引、内容错配）。
- **阶段二（统一产物，部分完成）PASS**：问答、全文分析、目录/正文/题目统一使用 SQL `DocumentChunk`；全文分析真实 2 批 16 块，可暂停/恢复/重试，教师逐项舍弃/保留；目录与正文由分析结果生成。同步局部抽取仍保留，未删除；引擎通用实体候选未用于教师候选。
- **阶段三（界面/合同）PASS**：新增教师“课程检索索引”面板与 GET/POST 状态；修复无代码小节阻断整课审核；允许首次发布前用草稿版知识点绑定练习题；修复“教材要求学生掌握”被误判为掌握度断言；模型多返回 `feedback.level_note` 时允许一次有界 schema 修复；修复快速连续标记阅读的闭包竞态。
- **阶段四（真实浏览器）PASS**：教师从零创建课程→上传 158 块授权教材→建立索引→16 块全文分析→审核候选→生成/修改 4 章 9 节目录→9 节正文→修正 1.2 期望输出后 Judge0 通过→第 2 版发布→配置 1 道客观题/1 道编程题→第 3 版发布。学生阅读 1/9 并恢复位置→AI 问答 2 处可定位引用→客观题 100→Monaco 编辑/自测真实输出 15/正式提交 `accepted` 100→学习记录新增。截图 `backend/outputs/productization-20261109/e2e/shots/`。
- **阶段五（30 题/安全）PASS（助手预审）**：固定 30 题 30/30 真实 LLM，29/30 逐字核验引用；Q10 模型服务暂不可用、Q30 schema 多字段，均修复后复跑通过；助手预审 30/30 正确切题，**独立人工签署未完成**。跨课程 404；提示注入拒绝泄漏；已发布绑定资料撤回被 409 保护；Judge0 真实 `ConnectError` 后恢复。
- **费用**：既有记录 3.542786 元 + 未入账 30 题预留 0.25 = 保守起点 3.80 元；本轮新增保守估算 0.819 元；累计 **4.619/5.00 元**，剩余 0.381 元；非提供商账单。
- **测试**：后端针对性 108 passed、全量修复前 643 passed（最终全量见下条提交）；前端 328 passed/47 文件；Ruff 通过；`tsc -b` 通过。
- **未完成**：旧 dense/rag2/rag_lexical 删除与默认翻转；两套 requirements 干净安装复验、MinerU 声明、许可证；新目录备份恢复演练；独立教师 30 题签署；真实模型认证/超时/断网故障注入；正式 PostgreSQL/服务器/并发验收。详见 [成品化真实验收](PRODUCTIZATION_20261109.md)。

## 索引失败误报修复 + 首版范围收敛（2026-11-09）

- **修复（关键 bug）**：浏览器验收环境初始化时，教材索引发生真实模型超时（`EngineUnavailable`），但 LightRAG 仅记录"Failed to extract document"并不抛错，旧 `build_index` 仍写 `_ready.json` 返回成功——**失败被误报为索引完成**。现 `build_index` 在 `ainsert` 后核对 `doc_status.get_status_counts()`，存在 `failed` 或 `processed < 插入数` 即抛 `engine_partial_failure`，`build_course_index` 不写就绪标记、不留半成品索引。新增回归 `test_build_index_partial_failure_raises`、`test_build_course_index_failure_leaves_no_ready`；引擎测试 7 项通过、Ruff 通过。
- **范围决定（用户 2026-11-09）**：MinerU / 扫描 PDF / 教材图示 OCR / 图片理解**移出首版范围，不做**。首版只交付教材文字、代码、表格；UI 不宣称图示能力。不再列为待解锁阻塞。`docs/KNOWLEDGE_ENGINE.md` 格式矩阵与阻塞节已更新。
- **修复（索引身份）**：`engine_space` 曾把文本模型名算进索引身份，导致切换文本模型（如切到阿里云 DashScope DeepSeek V4.1 Flash）后 scope key 变化、已建索引被判为不存在、检索全部 `insufficient`。现索引身份只依赖引擎版本 + Embedding 空间（纯向量索引与文本模型无关）；新增回归 `test_engine_space_independent_of_text_model`。
- **文本模型**：用户 2026-11-09 要求学伴改用阿里云 DashScope 兼容端点 `deepseek-v4.1-flash`（`.env` 已切换，密钥仅存本地 gitignored 文件）。`llm.py` 对 DashScope 的 deepseek-v4 系列关闭 `enable_thinking`（实测无推理 token、返回正常），既有 qwen 处理保留。真实最小请求验证通过。
- **性能优化（已完成并实测）**：基准定位根因为 LightRAG 逐块 LLM 实体抽取（推理模型每次 34–58s；20 块累计 LLM 648s/整段 496.5s），Embedding 仅 0.5–0.7s/次非瓶颈。默认索引改为**纯向量快速建索引**（跳过逐块 LLM 抽取），检索默认 `naive`。真实服务实测 20 块建索引 **2.3s**、检索 **0.6s**（约 200× 提速），来源仍正确映射回业务 chunk。`build_index(graph=True)` 保留为可选后台图谱抽取（R2 候选/mix 检索）。引擎测试 8 项、Ruff 通过；详见 `docs/KNOWLEDGE_ENGINE.md`。
- **检索质量对比（实证，`outputs/rag-browser/quality-compare.json`）**：同一 158 块课程、同一 30 题，快速 `naive` 向量检索 vs 原 dense 向量检索，top-5 平均重合 **4.93/5**、Jaccard **0.978**、**28/30 题 top-5 完全相同**。**速度优化未降低检索质量**（丢的只是可选图谱增强，旧系统亦无）。
- **PASS（真实桌面浏览器师生闭环，`docs/BROWSER_ACCEPTANCE_20261109.md`）**：隔离环境用真实 Essential C 授权课程（6 章/23 小节/92 知识点），桌面 Chromium 完成：教师登录→课程→资料 158 块已索引/已发布；学生登录→进入课程→**按进度阅读第 8/23 节正文（12 块含来源引用）**→**课程级与本节 AI 问答均“依据教材回答”、显示 2 处教材依据并可下载原资料**→客观题（记录 100%）→编程题（产品 API 正式提交真实 Judge0 `accepted` 100 分）→学习记录（含本轮 16:30:18 提交）。截图 `.openchamber/screenshots/01..09`。
- **固定 30 题真实评测（DashScope DeepSeek V4.1 Flash，`outputs/rag-browser/eval-30.json`）**：30/30 检索 `available` 且有真实来源；**28/30 为真实 LLM 回答且正确切题**，其中 **26/30 引用逐字核验通过**（Q12/Q17 为代码输出题，通用作答、如实 `not_requested`）；2 题（Q29/Q30"学习目标/边界测试"）被合同 `unsupported_certainty_claim` 安全拒绝并回退（模型写了掌握度/确定性断言，属正确的安全拦截，非答错）。已达 ≥27 门槛；Q29 复跑通过、Q30 仍安全拒绝。逐题清单见 `outputs/rag-browser/eval-review.json`。**最终人工逐题签署仍建议由教师完成**（目标禁止以 AI 自评替代人工）。

## RAG-Anything 知识引擎定向替换：R0/R1 核心接通（2026-11-08）

- **范围**：`codex/3.6-release`（基线 `79cb9bb`）。按知识面板《RAG-Anything 定向替换方案》推进 R0（固定与最小通路）与 R1（索引/检索接管）。保留课程管理、教师审核发布、题目编辑、客观题评分、Judge0、学习记录与历史课程版本；不新增多 Agent、不重建 Neo4j、不恢复掌握度预测、不改 OJ 判分。未改 `.env`、开发库；真实试验只写隔离目录/临时库。
- **依赖与环境**：在 Miniconda `cpatheval`（Python 3.11.17）安装 `raganything==1.4.4` + `lightrag-hku==1.4.9.9` 及其核心依赖（`backend/requirements-engine.lock.txt`）。**未安装 MinerU/torch/OCR**：上游声明 `mineru[core]`，但本机带宽约 20–60 kB/s、体积数 GB，验收预算内无法拉取（`pip install --dry-run raganything` 解析超时已记录）。教材解析仍用既有有界、保位置的解析器；扫描 PDF/图示 OCR 不在首版已验证范围。许可证见 `docs/THIRD_PARTY_NOTICES.md`。
- **PASS（R0 真实服务探测，`outputs/rag-product/service-probe.json`）**：本机 magpie `qoder-cn/lmodel` 中文最小请求 699ms、结构化 JSON、3 条批量均真实返回（零价，不承诺长期免费）；发现使用边界——`response_format=json_object` 下仍包 ```json 围栏、长输出会截断。bge-m3 Embedding 真实返回 1024 维（509ms）。Judge0 `ce.judge0.com` 真实 `ensure_c`（GCC 9.2.0）+ 两数之和提交 Accepted。
- **PASS（R0 引擎最小通路，`outputs/rag-product/engine-probe.json`）**：真实 magpie+bge-m3 给循环教材前 10 块建索引（10 次 LLM、153 次 Embedding、250s），`aquery_data(mode=mix)` 返回带 `file_path` 的 chunk（映射回业务 chunk_id）并抽取实体/关系（while/do-while/break/continue 等）。
- **代码（R1）**：新增 `app/adapters/knowledge_engine.py`（引擎传输，无静默假回退）、`app/services/engine_retrieval.py`（单一正式检索：按调用者可见文档集计算 scope key、隔离索引、来源映射回 SQL `DocumentChunk`、原子构建+就绪标记、撤回使 key 失效）。`materials.retrieve()` 在 `KNOWLEDGE_ENGINE_ENABLED=true` 时只走引擎；新增 `POST /teacher/courses/{id}/knowledge-index`。代码默认 `false` 使既有回归在旧路径保持绿色，交付/验收配置显式置 `true`；旧 dense/rag2 仅作回滚回退，待完整验收后 R5 删除并翻转默认。
- **PASS（学伴结构化输出边界）**：`app/adapters/llm.py` 增加 `_unwrap_json`，仅剥离包裹 JSON 的外层围栏，保留字符串内代码围栏；使 magpie 可用于学伴合同。`tests/test_llm_json_fence.py` 5 项通过。
- **PASS（自动化）**：后端 Pytest 全量 **633 passed**（含新增 `test_knowledge_engine.py` 5 项隔离/映射/撤回/复用回归、`test_llm_json_fence.py` 5 项）；Ruff 通过。前端 Vitest **47 文件 / 328 项**、`tsc -b && vite build` 通过（保留既有大 chunk 警告）。
- **修复（引擎事件循环）**：首版真实闭环暴露 LightRAG 全局 asyncio 锁绑定到建索引循环，检索/学伴在另一 `asyncio.run` 循环报 "bound to a different event loop"。`knowledge_engine._run_async` 改为单一持久事件循环线程承载所有引擎协程；同进程"建索引→检索"真实复验返回正确映射 chunk（do-while/while 排前）。
- **修复（环境副作用）**：引擎传递依赖引入 `httpx2`，starlette 1.9.0 TestClient 优先用之，其 INFO 级请求 URL 日志泄漏查询串触发 `test_problem_validation` 的"隐藏内容不得入日志"安全断言。在 `main.py`/`worker.py` 抑制 `httpx2`/`httpcore2` 至 WARNING（隐私加固，安全断言保留），全量复跑通过。
- **PASS（真实师生知识闭环，服务级，`outputs/rag-product/accept-loop.json`）**：隔离临时库 + 真实服务跑通 解析授权循环教材 → 真实 bge-m3 嵌入（1024 维）→ 发布课程绑定学生可见资料 → RAG-Anything 学生索引 → 学生检索 `available`（5 个来源映射回真实 SQL `chunk_id` 与原文定位"正文表 1 第 1 行/正文第 N 段"，`sources_current=true`）→ 学伴真实 magpie 回答 `mode=llm`（while/do-while 讲解正确、含代码示例、`model_error=null`）→ Judge0 真实 `Accepted`（1..100 求和=5050）。仅索引章首 6 块时模型如实未伪造教材引用（`citation_verification=not_requested`），符合"依据不足不冒充引用"约束；逐字引用支持性已由 `test_knowledge_engine` 的 `sources_current` 回归覆盖。
- **NOT_RUN / 剩余（如实）**：① 真实**桌面浏览器**师生闭环、固定 30 题逐项人工核对（≥27）与失败复验尚未完成（本闭环为服务级真实调用，非浏览器）；② R2 知识抽取统一（`book_analysis`/`course_extraction` 仍走既有合同，未复用引擎实体候选）；③ R4 教师 UI 知识索引入口与默认界面收敛；④ R5 旧链路删除与默认翻转；⑤ MinerU 解析/视觉模型未交付、整本索引性能未优化（阻塞）。不能据此宣告成品完成。
- 详见 `docs/KNOWLEDGE_ENGINE.md`（架构、启用配置、格式矩阵、部署与备份恢复、阻塞）。

## CPathEval 3.6 集成与精简候选版（2026-11-05）

- **范围**：`codex/3.6-release`，基于产品线 `b0188e3` 合入已备份的 RAG 改动，版本3.6.0-rc.1；OJ完整保留。本轮用户已授权执行收尾，历史专项中的“等待指令/不提交”是当时停止点，不适用于本次已验证的集成候选版。
- **项目收敛**：仓库外保存149份未提交成果和校验清单，Git stash继续保留；清理6个无独有代码/数据的I2/I3/V1 worktree及临时知识地图分支。产品 worktree仅用于回溯。
- **删减**：正式模式关闭自动路径/调整线程、独立迁移与项目工作流，旧写入入口410；不展示掌握度百分比、确定性掌握结论、置信度和热力图。OJ事务不再调用这些模块，正式分数按客观测试权重计算；历史数据保留。
- **产品修复**：师生以课程/练习/真实记录为主线；登录和导航移除自适应宣传；教师全局地图/规划优先打开已发布课程；学生列表不进入未发布旧目录。地图复用SQL发布版，提供来源与已有先修/相关关系；修复同片段多条引用的React重复key，以及对话地址不保留会话导致刷新不能直接恢复的问题。
- **学伴集成**：三入口统一正文/引用/错误展示；新正文不拼状态文本。普通与小节请求持久化去重、权限重查和旧消息兼容；回答策略升级teaching-answer.v2，优先简短、收窄概念错误与出处混淆，不宣称自动语义认证。
- **PASS（工程）**：完整Pytest **623 passed**；版本元数据更新后正式模式与运维专项另有 **12 passed**；Ruff通过；Vitest **46文件314 passed**；TypeScript及生产构建通过；源码/当前交付文档差异检查通过。历史`stage36b/teacher_review`和`blind_answers`的教材原文有行尾空格，完整`git diff --cached --check`会报告这些旧证据；保留原字节，不改写实验材料，单独排除这两个证据目录核对源码。保留既有Starlette/httpx弃用、大chunk提示和个别测试替身查询警告。历史研究测试显式使用legacy_learning夹具，test_mock不替代下列真实验收。
- **PASS（真实服务/浏览器）**：隔离库复验6章23节课程续学；三个入口共4轮真实DeepSeek回复及两轮历史刷新；助手局部核对数组/指针、数组形参长度及单对象one-past核心结论。真实Judge0自测输出3，新增正式提交 `de62d958f6674cbfb12826ba8cc0e3c5` Accepted/100，教师回读新增提交，学生仅见1个公开样例。新上传用户提供的DOCX循环教材并完成真实索引，保持教师私有；学生访问404、教师200；他人成绩/会话404、学生教师接口403。
- **PASS（本机运行）**：原Qwen配置真实认证失败，已有DeepSeek Flash探针及业务调用通过。旧环境配置在仓库外备份，本机显式复用已有DeepSeek凭据并启用RAG2，不提交凭据，不创建新密钥。当前LLM/Embedding实际收费未进入提供商账单核销。
- **PASS（迁移/恢复）**：先在本机0008副本升级0015并恢复核对，再备份并升级实际本机库；33张原业务表的原列与所有记录值一致，9次原有提交未改写，也未导入验收成绩。提供隐藏密码输入的账户/入班运维命令与不覆盖原库的SQLite备份恢复工具；本机健康状态ok。Compose改用SQL默认，仅配置校验通过，未部署容器。
- **费用**：继续原共享账本；本轮新增保守预留 **2.20元**，DeepSeek专项累计约 **3.542786元/5元**，全阶段累计约 **10.7402672元/20元**。未知结算保留整个预留，包含认证失败探针；这不是提供商实际账单。
- **NOT_RUN / 仍需正式验收**：独立教师确认的语义正确性/逐结论引用支持性、留出集与真实师生无讲解试用；本轮未重跑整本教材的全部分析和正文生成；正式服务器HTTPS/PostgreSQL恢复、目标班级并发和外部故障演练。不能把本候选版写成教学质量全部通过或正式上线。
- 交付详情、截图和脱敏证据见 [3.6集成验收](RELEASE_36.md)、[部署与运维](DEPLOYMENT_36.md)、[证据JSON](release36/evidence.json)。

## CPathEval 3.6-B2.6 前后端收口：教师台 / 学习空间 / 视觉（2026-11-04，产品分支）

- 在后端修正学生学习口径：有已发布课程时只看该课程知识点（学生 316→92），教师仍看完整授权范围；学习计划无可见目标时从课程开头取起点，并过滤指向遗留目录的先修边。
- 数据库结构检查从「每请求」改为「每引擎一次」，行为不变，去掉固定开销。
- 教师班级学情由 6 图 2 列表收敛为「统计卡 + 掌握度热力图 + 学生表 + 详情」；提交结果页改为可执行建议与中文状态，去掉适配器术语和提交编号；全站 eyebrow 统一中文；知识点英文原句仅做展示适配（章节作标题）。
- **PASS（自动化）**：前端 Vitest 46 文件 / 311 项、TypeScript、生产构建通过；后端 Pytest 全量无失败（逐行统计无 F/E），Ruff 通过。
- **PASS（真实浏览器 + 隔离库）**：学生首页下一步与学习计划指向课程知识点，学习记录 92 个口径、2 条已掌握；教师学情展示 2 个已观测知识点。截图 `backend/outputs/stage36b-audit/browser-stage456/`。
- **未完成**：知识点命名仍是教材英文原句（数据债）；AI 学伴成功路径待 A 线修复 max_tokens 后复验；客观题选择器 URL 同步待复验。详见 [收口记录](STAGE36B_B2_6_FULLSTACK_POLISH.md)。

## CPathEval 3.6-B2.5 砍繁就简与可用性改造（2026-11-04，产品分支）

- 分支 `feature/3.6-product-ux`（独立 worktree），基线为 3.6-B2 提交 `883a6bf`；不合并 master，不修改 `.env` 与原开发库。
- **PASS（前端简化）**：学生导航 6→5 项并移除「更多学习工具」；首页只保留课程/下一步/最近提交；AI 学伴去掉当前题目、提示层级、流式开关与模型说明；学习路径去掉目标多选、认知负荷滑块、规则规划与 evidence JSON；学习记录改为三档掌握状态并默认只列有练习记录的知识点，修复裸提交 ID；编程练习默认选课；小节页移除「缺口（视频）」「CAS 冲突」话术。
- **PASS（教师端简化）**：去掉导航与页面底部两处重复的「其他教学工具」；教学资料侧栏改为「资料 → 分析与审核 → 编排发布」三步并移除检索预览页签；AI 课程规划页签重排，进入时自动选中课程并打开发布版，消除双空态。
- **PASS（知识点地图复用）**：同一 worktree 中并行的 B3 知识地图改动（课程→章→节→知识点，含 legacy 回退）已被前端依赖，本轮一并验证并提交；其独立产品验收仍归 B3。
- **PASS（自动化）**：前端 Vitest 46 文件 / 311 项、TypeScript、生产构建通过；后端 Pytest 607 项全部通过（统计行被沙箱钩子吞掉，按逐行无失败计），Ruff 通过。
- **PASS（真实浏览器，隔离库）**：学生首页课程排序（有正文优先）、练习默认选课、学习记录三档状态、学伴失败提示学生化；教师资料三步流程与自动打开发布版。截图见 `backend/outputs/stage36b-audit/browser-simplified/`。
- **未完成**：教师班级学情 6 张图表尚待收敛；学习路径默认目标仍可能指向 legacy 知识卡；客观题选择器 URL 同步待复验；项目/审核/旧知识库路由保留但入口隐藏，是否下线待确认。详见 [简化记录](STAGE36B_B2_5_SIMPLIFICATION.md)。

## CPathEval 3.6-B 回答质量专项（2026-11-04，整体仍BLOCKED）

- **PASS（审计/准备）**：实际读取3.6报告、原32题、V3/V4生成输入/输出及真实问答，先完成错误分类和方案，再生成32题原判据/证据/拟议答案复核包与64条隐藏版本标签回答。教师标准确认及正式评分全部NOT_RUN，原数据/旧评分不改写。
- **PASS（工程）**：在普通自由/课程/小节学伴加入共享`teaching-answer.v1`生成规范，明确区分教材与通用知识，提示数组/指针/版本/边界混淆；OJ题目诊断和引导式活动不加入新规范。记录只表示指导策略，语义验证/教师复核仍NOT_RUN，保留所有权限和合同校验。
- **PASS（真实实验）**：Qwen两次认证失败熔断；按用户新指令通过进程切换DeepSeek，不改`.env`。32题配对各32次真实`deepseek-flash`调用，原课程上下文字节、模型、temperature=.3及1200输出Token上限相同，仅规范不同；before31/32合同可解析，after32/32。严格逐字引文58/60与59/62，未证明提升；不将可解析/字面匹配当正确率。
- **PASS（桌面/保护）**：三次真实DeepSeek回答、两轮历史恢复、小节来源展示；外课/他人历史404、本人历史200；隔离撤回后历史409、资料404、恢复后200。新问答局部正确区分数组对象与指针、one-past可形成不可解引用。生成代码未执行，Judge0本轮NOT_RUN。
- **PASS（检查/预算）**：最终完整Pytest607、Ruff、Vitest300/42文件、TypeScript、生产构建；`.env`、原开发库/C1D源库、冻结32题hash不变。DeepSeek专项保守累计1.692786元/5元，包含64次配对0.642786及三次浏览器合并预留1.05；全阶段8.5402672元/20元，不冒充账单。
- **FAIL / NOT_RUN**：after仍有if条件任意表达式、种子不同即序列不同等结论；独立教师正确性、逐结论引用支持性和可读性未完成，未自动宣称基础错误已消除。完整结果见 [专项报告](STAGE36B_ACCEPTANCE.md)、[复核入口](stage36b/README.md)。不提交、不推送、不合并master，保留现场等待下一步。

## CPathEval 3.6 RAG2与辅助验收问题优化（2026-11-04，未整体验收）

- **PASS**：在 `feature/3.6-rag2 / fe6d4cc` 增量接入Dense+BM25/RRF+BGE重排+Neo4j 5.15有界关系检索；SQL发布版、课程权限、来源revision和逐字证据仍为权威，旧Dense保留为默认回退；没有新增框架依赖或数据库迁移。
- **PASS**：修复正文2000字符上限、默认输出Token不足、流式错误分类、引文自身超长引起整篇丢弃、提示刷新不一致和跨目录费用清零；输入引文容错不放松非引用业务合同。真实小节正文4295字符/2266输出Token、续问3695字符/2205输出Token均完整保留，刷新后可恢复。
- **PASS**：最终浏览器发现并修复选课问答混入其他课程路径提示/复习卡；只过滤发给模型的上下文，不改路径算法或数据。真实新会话展示Neo4j必要先修边、来源页码和原文，没有其他课程资源缺口提示。
- **PASS（真实实验）**：32题覆盖23节；V3四组共用每题同一真实向量，32次Embedding、64次重排；V3/V4各128次真实Qwen回答。最终Recall@5为0.67969/0.76823/0.77865/0.77865，平均检索349.64/365.34/823.38/878.51ms。V4仅复用V3真实检索重新生成回答，不把缓存计为新调用；图谱未带来额外总体排序收益，如实保留。
- **PASS**：完整Pytest601、Ruff、Vitest300（42文件）、TypeScript、生产构建；测试替身为test_mock，与真实服务结果分开。原开发库/C1D源库哈希不变，其他登记worktree无修改；用户此前明确授权的Qwen配置仅涉及`.env`三项LLM设置，本轮不再改环境文件。
- **PASS（预算）**：用户将累计预算明确提高到20元，仍沿用原账本；保守累计6.8284492元，含历史失败、未知回执和预留，不冒充账单。没有新Judge0调用。
- **FAIL / NOT_RUN**：真实回答仍有数组/指针及现代C标准边界错误，逐字引用不等于结论已证实；独立教师标签和评分复核、留出集、正文全部来源陈述的语义验证及新示例Judge0验证尚未完成。
- **BLOCKED（整体交付）**：按原要求保留隔离现场与开发分支，不提交/推送未完整验收的3.6，不合并master、不进入下一阶段。完整数据、文件清单及截图见 [验收报告](STAGE36_RAG2_ACCEPTANCE.md)、[优化记录](STAGE36_RAG2_OPTIMIZATION.md)。

## CPathEval 3.5-C1-D 课程正式发布与学生学习闭环（2026-11-03）

- 基线 `codex/3.5c1c-batch-lessons / c03f003`；交付分支 `feature/3.5c1d-course-release`，不合并 master。新增迁移 **0015**：仅给课程版本增加可空、带索引的 `source_body_id` 审计列，既有行不改。
- **PASS：已审核正文安全导入版本体系**。复用现有 `CurriculumV2`、`Lesson`、生成记录、来源校验和送审/审核/发布机制，把 C1-C 已统一审核的 6 章/23 节/92 知识点/215 块/96 引用映射为第 1 版草稿；未重新调用 AI 生成正文。第 1 版真实发布，内容约 598 KB。
- **PASS：正式版本与练习资源**。第 2 版由教师在 V1 上新建，正文不变，新增真实 Judge0 编程题绑定和第一节资源链接；V2 为当前学生版，V1 历史保留。教材 68 块真实 Embedding 索引并发布；导入、送审、审核、发布均走真实隔离 API。
- **PASS（真实桌面浏览器）**：教师打开已审核正文，导入入口幂等显示“已导入第 1 版并已发布”，版本列表/发布核对显示 V1 与 V2；V2 展示 6 章、23 节、2 个资源绑定和 23/23 正文。
- **PASS（真实学生闭环）**：学生课程中心出现新课程，23 节目录与正文可读，教材引用可下载 PDF；阅读位置真实同步（全部 7 块后 1/23 已阅）；AI 学伴 3 次 LLM 成功（含同会话续问），每次 5 条检索来源、2 条课程引用；编程题真实 Judge0 accepted 100/100；两道客观题发布，3 次真实作答 100 分；学习报告显示真实提交、掌握度和提交历史。
- **PASS（自动化）**：后端 Pytest **531 passed / 1 warning**、Ruff、前端 Vitest **42 文件 / 294 项**、TypeScript 和 Vite 生产构建通过（保留既有大 chunk 提示）。新后端测试覆盖导入统计、幂等、版本基线、送审/审核/发布和学生读取。
- **外部限制**：最终浏览器提交时段 `ce.judge0.com` 出现 `ConnectError`/TLS 连接中断，页面提交按钮保持禁用；未产生新的 UI 提交，也未把 14:03 已有的真实 accepted 结果冒充为新提交。真实 Judge0 题目验证（3/3 Accepted）和学生提交（accepted 100/100）在此之前已完成。
- **隔离与保护**：从 C1-C 验收库只读 backup 到 `backend/outputs/stage35c1d-20261103/acceptance.db`，仅在该副本迁移 0014→0015；原 C1-C 库、开发库和 `.env` 未修改，原 7 个 worktree 保留。未预置成绩；学生 `student`/`student2` 仅在隔离库加入课程教学班。详情见[完整验收](STAGE35C1D_ACCEPTANCE.md)、[脱敏证据](stage35c1d/evidence.json)和 21 张桌面截图。

## CPathEval 3.5-C1-C 批量教学正文（2026-11-03）

- **PASS**：基于 C1-B `0e40d04`，直接复用 confirmed 目录与 Essential C 29 页/68 块。6 章 23 节全部正文已统一审核，覆盖 92/92 知识点，共 215 块、36 个代码示例、96 条可追溯原文引用；15 节教师修订保留。新 SQL 任务表复用既有 worker，支持节/章/整课队列、暂停继续、检查点恢复、失败单节重试、费用和独立提案保护。
- **PASS（真实）**：先验收 3 节再生成剩余 20 节；暂停/重启后 12 个完成检查点未重调；整课重复请求跳过 23 节；重新生成不改变教师活动正文。实际 deepseek-flash 29 次，126456/66792 Token，估算 ¥1.180872（不是账单，低于 ¥3）；Judge0 去重 42 次执行，39 Accepted、3 历史 Wrong Answer，经教师校正/重验后当前 36/36 示例有效通过。失败生成和修订均保留，没有冒充首次全成功。
- **PASS（自动化，外部适配 test_mock）**：Pytest 529 passed，Ruff、Vitest 42 文件/292 项、TypeScript、生产构建通过；1 个既有 Starlette 警告及既有大 chunk 提示。隔离副本迁移 0013→0014，44 张旧业务表逐行一致，原 .env/开发库/C1-A/C1-B 库哈希不变。
- **PASS（真实桌面浏览器）**：正文编辑保存/刷新、进度暂停、学生视角、审核冻结和 JSON 下载；23 节真实安全预览剥离教师答案，学生访问 403；冻结排队 409。**NOT_RUN**：本阶段不发布、不测试正式学生全课学习，不重新抽取/Embedding；在途付费强杀、预算超限和服务停机为 test_mock。质量与范围限制见[完整验收](STAGE35C1C_ACCEPTANCE.md)、[脱敏证据](stage35c1c/evidence.json)。


## CPathEval 3.5-B 教师端业务整合（2026-11-01）

- 基于 `feature/3.5a-student-product / 5ec610a` 的 `feature/3.5b-teacher-product`，保留现有教师工作区、资料解析/索引、知识候选审核、课程版本化编排、题目作者流程和学情接口。本轮只做教师端业务衔接，没有升级 RAG、知识图谱、OJ、掌握度或路径算法。
- 课程管理接口新增由真实 SQL 状态计算的 `workflow` 投影：首页按资料、索引、课程编排和已发布学情给出下一步任务。课程管理和学情详情补齐资料、图谱、题库、编排及学生证据跳转；课程筛选同步 URL，跨页面保留课程上下文。
- **PASS（自动化）**：后端 Pytest 全量通过（运行于 Miniconda `cpatheval`，1 个既有 Starlette 弃用警告）；Ruff 通过；前端 Vitest **39 个文件 / 271 项通过**；TypeScript 与 Vite 生产构建通过；`git diff --check` 通过。构建保留既有大 chunk 提示。
- **PASS（隔离数据库 + 真实浏览器）**：复制 `backend/cpatheval.db` 为 `backend/cpatheval-acceptance.db`，仅在副本执行 Alembic 并重置隔离演示教师密码；真实 FastAPI、Vite 和 Playwright 桌面浏览器登录 `teacher`，检查 `course-c` 首页、资料、课程编排、题目管理、学习分析、学生详情和跳转。学情展示来自隔离库中已有真实 Judge0 记录；本轮没有调用外部模型/Embedding/Judge0，也没有写入原开发库。
- 桌面截图保存在未跟踪的 `output/playwright/teacher-home-1440.png`、`teacher-materials-1366.png`、`teacher-analytics-1440.png`、`teacher-analytics-1920.png`、`teacher-home-2560.png`。本轮未做移动端专项验收；课程资料上传、AI 抽取、教师审核、课程发布的写操作未在演示库执行，仍需在具备真实资料的隔离课程上完成完整备课验收。

## I4 剩余真实集成验收：四项按范围通过，双正文切节样本阻塞（2026-10-27，未提交/未推送）

- 起点仍为 `master / 0b19717`，原4项未提交变更保留；本轮只追加两份验收文档，不改业务代码。以既有0010隔离库的只读backup建立全新副本，未执行迁移；真实FastAPI/生产页面与真实Edge（后续故障场景为独立无头Edge）联调，无mock业务响应。
- **PASS：OJ往返**。隔离学生从4.2进入真实关联problem-005，经Monaco编辑后正式提交 `a7e6910a4c144ea89f3765ec30d3a397`；实际Judge0/C GCC9.2.0返回 **runtime_error、pass_ratio=0.75、judge_mode=judge0**。返回原节显示运行异常及真实学习状态，摘要latest与提交一致；本人200、另一账号404，公开结果无隐藏用例ID。本次只验数据流，不将非AC改写为通过，不重提凑AC，运行异常原因未进一步排查。
- **PASS：未知写结果**。上游真实PUT成功到revision14后截断原响应体，页面提示待确认；点击核对只发GET，确认已保存，revision仍14，浏览器PUT数量前后相同，无盲目重复写。首次直接断连接未触发未知状态的探测保留，不作为通过证据。
- **PASS：撤回与权限丢失**。正常教师API撤回资料后学生正文200/unavailable；真实浏览器清空正文、引用、输入及学伴区域，恢复后旧输入为空。隔离副本SQL撤销真实选课记录后摘要/正文404、浏览器同样清除失效内容；目前没有选课撤销API，明确记录故障注入方法，不冒充管理API联调。原资料发布状态/映射及选课原行均已恢复。
- **PASS（限定范围）：切节迟到PUT**。真实旧节PUT成功到15后暂扣响应，切到正文待补for节再释放原200；代理确认实际送达，新节404状态未被旧正文、学伴或保存标记覆盖。**BLOCKED：两个均有正文的小节切换**，隔离样本只有1节正文，不编造第二节内容；其他旧GET/长期离线/再次并发冲突变体仍**待验收**。
- 本轮前隔离学习证据为0，结束Submission=1/MasteryEvidence=1/KnowledgeState=2，仅来自上述真实Judge0正式评测；阅读、网络故障、撤回和权限试验不造成绩。没有宿主机运行、额外提交、模型调用或模型/路径调整worker；未连接或迁移开发库，不修改.env。
- 证据见[本轮汇总](../outputs/i4-remaining-20261027/results.json)及[I4验收记录](I4_INTEGRATION_ACCEPTANCE.md)：分项结果、实际网络记录、故障代理上游200/截断/延迟释放记录、API返回、浏览器快照和截图。只有本次实际完成的场景记PASS；正式LessonTutor接入和真实DeepSeek/Embedding小节问答仍待实施/验收，完整I4与部署未放行。

## I4 位置冲突修复阶段补验历史（2026-10-27，后续真实场景见上节）

- 本次文档补记起点为 `master / 0b19717`；工作区已有位置同步修复、新回归测试及两份未提交验收文档。本次只更新本文和[I4集成验收记录](I4_INTEGRATION_ACCEPTANCE.md)，不修改修复代码或测试，不提交、推送、合并或同步worktree。
- 根因：saveMine在GET后调用setServerRev，紧接的buildPayload仍捕获旧React闭包revision，导致GET12后PUT11。修复改为显式使用本次GET的revision构造请求，保留本地block/offset/勾选，成功后消费PUT新revision；失败不使用缓存旧data写入，迟到响应不跨节覆盖，旧GET不得回退覆盖新PUT结果。
- **PASS（修复后自动化，test_mock）**：新增6项位置恢复回归，覆盖11→GET12→PUT12→13及继续消费13、本地offset、GET失败、再次冲突、切节后迟到GET与PUT。专项 **3文件/43 passed**，完整Vitest **31文件/209 passed/0 failed**；TypeScript、生产构建（Vite 9.84s）和diff检查通过。保留已有大chunk提示；没有删减原测试。
- **PASS（真实隔离环境/Edge）**：初始revision11，另一会话写到12；浏览器旧11写入收到预期409，点击保存本地后 **GET12→PUT12成功200→返回13**。本地代码块位置、offset和已阅标记保留，刷新后按服务器正确恢复位置与1个已阅标记，390px证据保留。使用隔离教师账号的学生视角接口，无网络mock、模型调用或正式评测；三类学生学习证据仍为0。原始证据见[本次浏览器记录](../outputs/i4-position-fix-20261027/browser-acceptance.json)及同目录测试日志、请求/响应、快照和截图。
- **修复阶段当时结论**：位置冲突恢复阻塞项已解决；当时剩余集成检查尚未全部完成，完整I4仍**待验收**。当时真实DeepSeek/Embedding、真实Judge0及完整OJ浏览器往返、真实断网/未知结果/再次并发冲突/切节迟到响应、浏览器撤回与权限丢失等均**待验收**，不把自动化覆盖写成真实场景通过。之后完成的真实场景见上节；LessonTutor正式接入及其端到端仍待实施/验收。
- 修复阶段未改后端、数据库结构或.env，没有迁移；开发库、.env及原验收文档当时哈希不变。下节是首次失败的历史记录，当前状态以本文顶部最新补验和验收文档为准；该次文档整理没有重新连接数据库或调用外部服务。

## I4 首次综合集成验收历史：浏览器冲突恢复阻塞（2026-10-27，后续已解决）

- 实际 fetch 核对三个工作区均干净，主分支 `b93a4da`、后端 `5807314`、前端 `ad59a1d` 与远程一致；共同基线为 `b93a4da`。依次以 `--no-ff` 本地合并为 **59aa5b6、0b19717**，无冲突；本轮未新增或修复业务代码，未修改共享聊天类型。
- 后端合并后全量 **393 passed / 0 failed / 1 warning（282.66s）**；两分支合并后再次全量 **393 passed / 0 failed / 1 warning（204.53s）**。Ruff通过；前端完整 **30文件 / 203 passed / 0 failed**，TypeScript、生产构建和diff检查通过。自动化外部适配为test_mock，不能代表真实模型、Judge0或完整I4验收。
- 全新隔离库实际连续升级 **0008→0009→0010**，原33张业务表逐行摘要一致（不含alembic_version）；三张新增表为空，schema就绪、integrity_check及foreign_key_check通过。另从带标记的历史隔离库备份出独立真实API验收副本，仅迁移该副本；开发库未连接/迁移，开发库主文件和.env前后SHA-256一致。
- **26项真实HTTP/SQL检查通过**：当前发布正文、摘要、连续写入新revision、重放、CAS409、非法块422、重新登录位置、用户隔离、401/404、旧版409、小节请求拒绝及真实DOCX下载hash。无真实模型调用、无学生正式提交，Submission/MasteryEvidence/KnowledgeState仍为0。
- 真实Edge通过课程入口/目录/正文、两次逐块确认及刷新恢复，390px正文基本可用，小节学伴仍为待正式接入；随后真实多窗口冲突恢复**失败**：GET已返回progress_revision=12，但点击“以服务器进度保存我的勾选”仍发送revision=11，收到409。定位为 `frontend/src/pages/courses/usePositionSync.ts` 的saveMine先setState后立即使用旧buildPayload闭包。不得以203项mock测试通过替代该真实失败。
- **停止点**：未推送master，未快进同步两个特性worktree，未修改业务语义或删减测试；本地master停在 `0b19717`（相对本次origin/master领先8个提交）。两个特性分支/worktree仍为 `5807314`、`ad59a1d`。本节及[I4集成验收记录](I4_INTEGRATION_ACCEPTANCE.md)留作未提交文档变更，等待确认后修复再验。
- 首次验收时因该冲突阻塞未放行；后续已完成本问题修复及真实补验，见上节。DeepSeek/Embedding/Judge0真实服务、完整OJ浏览器往返、真实断网/迟到响应及小节学伴端到端仍**待验收**，不由本次单项修复自动判定通过。

## V1 第二阶段 I4 小节学伴后端（2026-10-27）

- 基线为 `feature/v1-backend / 6fd5d85`；本轮实现与测试提交为 **cf8bed0**。未修改前端、模型表、迁移、Judge0、评分、掌握度、路径或构建产物，未迁移/连接开发数据库。
- `POST /api/v1/chat` 新增可选严格 `lesson_context{course_id,edition_id,section_id,content_revision,block_id}`；小节模式拒绝 problem/guided/代码/测评/自测/guided活动字段。服务端经I3学生正文读取校验权限、当前发布版、节、content_revision、块和完整资料依赖，仅把选中公开块、其安全引用、本节知识点及本课先修范围送入 TutorContext；不整节复制正文。
- TutorContext 新增服务器定位的 lesson_context（含选中块/引用，仅在模型输入中附加），用户与助手 ChatMessage.evidence 只记录五字段定位；未新增 ChatSession 列。会话通过消息证据绑定 user/course/edition/section/content_revision，同节可换块；普通会话不能转成小节会话，小节会话漏传/错传定位409。
- RAG `retrieve/sources_current` 增加内部可选 `document_scope`，默认None保持旧行为；小节模式与当前发布版 student可见 document 绑定取交集，教师/管理员学生视角同样受限。模型调用后重新校验发布版、正文修订、I3依赖、课程权限与RAG来源；过期结果不保存，会话历史读取也不返回已失效正文/引文/衍生回答。
- 小节投影按 `json.dumps(ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)` 规范化，超过16000字符返回422且不截断。旧 Chat/OJ/guided 的上下文序列化、revision 与 guided 幂等指纹未因新增默认字段改变；新增回归直接检查旧 ChatInput/TutorContext 序列化键和旧 revision 算法。
- **PASS（自动化，隔离 test_mock）**：后端全量 **393 passed / 1 warning**；新增8项 lesson tutor 测试；Ruff、`git diff --check` 通过。测试使用注入的模型响应和 embedding，不调用真实 DeepSeek/Embedding/Judge0；未运行前端测试/build或真实浏览器验收。
- 未完成：前端 lesson_context/小节学伴面板与共享类型；真实 DeepSeek/Embedding/RAG 问答及教程真值验收；真实断网/超时/并发压力；开发库部署迁移（本轮无新迁移，当前代码仍需既有0009/0010）。不宣称完整I4真实教学验收完成。

## V1 第二阶段 I4 学生课程学习中心后端（2026-10-27）

- 基线为 `feature/v1-backend / b93a4da`；本轮后端实现与测试提交为 **d337414**。未修改前端、I4冻结契约、OJ评分/掌握度/动态路径/RAG/模型算法，未创建新分支或worktree。
- 新增 `GET /api/v1/courses/{course_id}/learning`：复用当前发布指针、I3安全读取、真实SQL知识/资源、提交与掌握度证据，返回课程状态、小节可用性/block ID/已阅块、totals、position、resume、knowledge和practices。未配正文的节标 `not_authored`；依赖资料撤回标 `unavailable`且不返回正文；legacy课程返回空结构且不创建进度。
- 新增 `PUT /api/v1/courses/{course_id}/learning-position`：只写本人当前发布版的阅读位置和累计已阅块；服务端 CAS、唯一键首写保护、write_id 幂等/异参数409、块归属/正文版本校验、已阅集合并集不倒退。响应 `course-position.v1` 携带 position、section reading_state 和进度 revision；所有响应 no-store。
- 新增 `CourseLearningProgress` 与 Alembic **0010**（仅一张新表，含 `(user_id, course_id, edition_id)` 唯一键、revision、position/sections JSON、last_write请求摘要）；不修改既有题、提交、掌握度、路径或I3 payload。**开发库仍为0008，未执行迁移**；当前代码需要0010，部署前须另行备份授权。迁移测试在临时SQLite连续执行 `0008→head`，原有表行数保持不变、schema就绪。
- 已验证：课程/小节权限与跨课程404、未发布/legacy空态、过期 `/learning?expected_edition_id=` 409、I3未配正文与资料撤回、恢复后已阅标记、真实accepted提交产生的知识点观测/`has_accepted`/准入状态、另一学生隔离、刷新/重新登录恢复位置、CAS与并发旧revision 409、同write_id幂等/异参数409、并集不清空、无效节/块422、legacy写409、version变更resume状态（current/unavailable/edition_changed/section_removed/block_changed）。
- **PASS（自动化，隔离 test_mock）**：后端全量 **385 passed / 1 warning**；新增6项I4 HTTP/服务回归和1项0008→0010迁移回归；Ruff、`git diff --check` 通过。学习证据提交使用既有 `TestJudge` 的 `test_mock` 适配器，只验证真实SQL证据聚合与UI DTO，不代表真实Judge0/课堂验收。未运行前端测试/build（本轮无前端改动）。
- 未完成：I4 Chat `lesson_context` 与小节会话回读保护尚未实现，本轮只复用现有学伴/题目访问；真实浏览器/真实外部服务验收未运行；开发库0010迁移授权与部署未完成；完整学生课程页面和前端 `studentLearningTypes` 未在本轮实现。

## V1 第二阶段教师OJ题目管理集成（2026-10-26）

- 从干净的 `master / cdca538` 开始，fetch核对后端 `9fe8e27`、前端 `1c1509e` 和共同基线后，依次以 `--no-ff` 合并为 **dab46bf、5bd6a02**，无冲突；全部特性分支和worktree保留。下方后端独立交付记录仍保留为历史。
- 已对齐完整Draft/Validation/发布DTO、真实Judge0逐例状态、2秒轮询和终态草稿回读、运行中锁定、同请求幂等、未知结果核对、切课范围及实际student_visible。旧题POST/PUT改409，原“题目管理”接新流程；旧私有GET、学生OJ/自测、项目编辑和历史数据保留，没有重写评分/掌握度/RAG/路径系统。
- **PASS（自动化，test_mock）**：后端完整 **378 passed / 1 warning**；前端 **28文件 / 166 passed**；Ruff、TypeScript、生产构建和Git diff检查通过。原版合并基线375/161也已跑过，不能以其替代修复后的最终检查。
- **PASS（隔离迁移）**：仅在搜索验收库的新副本运行0008→0009，原33张表逐行摘要一致、完整性和外键检查正常；结束时原23题/72用例/45条题目知识映射仍逐行保留。开发库仍0008，`.env`及开发库哈希不变，未执行开发库迁移。新代码需0009，开发库部署升级待另行授权。
- **PASS（真实Judge0/API）**：C (GCC 9.2.0)/language50。标准解3/3 Accepted；错误答案整体failed；编译错误后两例Not Run；无限循环3例Time Limit Exceeded；失败发布409。另单独完成不可达地址503及真实Judge0短轮询service_error故障注入，不冒充正常服务故障或通过。绑定前19项、绑定后17项安全/兼容检查通过；私有草稿/报告学生403，未绑定正式题搜索/查看/提交/自测被拒绝，课程审核发布后才可读。
- **PASS（真实浏览器/证据）**：390px复制旧题→编辑保存→真实验证→显式发布，发布后只读且未自动给学生。旧OJ真实自测通过；隔离学生另经原评测链真实accepted，仅返回1个公开用例。教师验证期间三类学生证据均0；随后真实正式提交才产生Submission=1/MasteryEvidence=1/KnowledgeState=2，没有预置成绩。原算法未改，模型调整worker未启动。
- **退出结论**：教师OJ阶段最小闭环通过；完整V1/I4尚未完成。真实DeepSeek/Embedding/RAG未重验，多进程压力/持久队列/部署仍未验收。详细修复、故障注入界限、原始证据和数据库部署约束见 [V1_TEACHER_OJ_INTEGRATION_ACCEPTANCE.md](V1_TEACHER_OJ_INTEGRATION_ACCEPTANCE.md)。

## V1 第二阶段教师题目作者流程后端（2026-10-26）

- 基线为 `feature/v1-backend / cdca538`；本轮后端实现与测试提交为 **05c0e9a**。未创建新分支/worktree，未修改前端、冻结契约、开发库或 `.env`。
- 已实现教师私有题目草稿创建/读取/编辑、分页筛选、标准答案逐用例验证和原子发布；路径均在本轮实际源码中，不替代现有 `Problem/TestCase` 旧接口。草稿不进入正式题库，验证不创建 `Submission/TestResult/MasteryEvidence`。
- 数据模型：新增 `ProblemDraft`、`ProblemValidation` 及 Alembic **0009**（仅两张新表，含请求唯一键、状态约束和发布题唯一指针）。**未执行任何数据库迁移**；本 worktree 未发现开发库或 `.env`，开发/部署库升级仍需另行授权备份与验收。测试使用临时 SQLite。
- 已验证：草稿权限/跨教师隔离、CAS 并发编辑、创建与验证请求幂等、每教师/每草稿活动验证上限、租约过期恢复、验证期间内容变化的 stale 处理、Judge0 不可用 503、WA/TLE/Runtime Error 失败、编译失败停止后续用例、服务错误回退草稿、发布前 runtime 指纹/验证报告/版本校验、重复发布不重复物化、隐藏用例与标准解不进入学生搜索/题面/日志。
- 学生可见性：验证发布的新题在课程当前版本显式绑定前不进入学生 OJ 列表/详情/提交；教师搜索返回 `authoring_verification=passed_at_publish` 与 `publication_scope=teacher_only`，课程发布绑定后学生可检索。旧题仍标 `legacy_unverified`。旧 `PUT /teacher/problems/{id}` 已拒绝覆盖验证发布题；旧 `POST /teacher/problems` 及课程资源目录切换仍待前端/ResourceManager 迁移后统一收敛。
- **PASS（自动化，隔离 test_mock）**：后端全量 **375 passed / 1 warning**；新增 18 项作者流程测试及 0009 迁移测试；Ruff、`git diff --check` 通过。验证使用注入的 `test_mock` Judge0 适配器并在报告中保留 `judge_mode=test_mock`，**未调用真实 Judge0/DeepSeek/Embedding**，也不把该结果计作真实标准解验证。未运行前端测试/build（本轮无前端改动）和浏览器验收。
- 未完成：真实 Judge0 标准解全部通过/失败样本验收；前端教师题库与草稿页面；旧直写题目的统一关闭；开发库 0009 迁移与部署验收。

## V1 第一阶段共享搜索集成（2026-10-26）

- 从干净的 `master / fc5619b` 开始，fetch核对后端 `f234f13`、前端 `8a3848e` 的实际范围，依次以 `--no-ff` 合并为 **722c171、cc0a4cb**，无冲突；原特性分支和全部worktree保留。
- 已接入：教师课程知识节点选择/正式题绑定、I3生成输入/正文知识与练习关联、学生原OJ题库服务端搜索。课程/章/节、难度、知识标签、个人评测状态、分页与ID回读复用现有接口；旧数组兼容。草稿edition/revision、发布指针、用户缓存隔离、批量回读和版外标签保护已补齐，没有另建课程/OJ系统。
- **PASS（自动化，test_mock）**：后端全量 **357 passed / 1 warning**；前端 **27文件 / 140 passed**；Ruff、TypeScript、Vite build及Git diff检查通过。原预算、来源、审核发布和异常恢复回归保留。
- **PASS（真实HTTP/SQL）**：从I3隔离库另建副本，真实API与构建前端启动；27项检查通过，另确认过期发布指针409及浏览器保存回读。覆盖分页、未落库草稿ID、章/节筛选、401/403/404/409/422、私有题与隐藏内容隔离、安全投影。分页使用既有演示目录，明确保留演示标记，没有预置成绩。
- **PASS（真实Edge）**：学生搜索/难度/分页/小节与知识筛选→原OJ；教师未落库知识回读→题目选择/取消/保存；I3正文练习取消/重选/保存。真实并发409显示版本变化，显式重读后恢复；390px教师/学生 `scrollWidth=390`。正式课程发布指针不变，隔离三类学习证据均0。
- **退出结论**：第一阶段搜索集成通过。完整学生课程中心、教师新题创建/测试与标准解验证尚未实施。本轮未执行Judge0代码评测、未调用DeepSeek/Embedding/RAG；OJ入口沿用既有运行时探测，不计作完整外部服务验收；未跑多worker压力/Neo4j/部署。开发库与`.env`哈希一致，无数据库迁移。详细修改、验收辅助脚本早期失败及原始证据路径见 [V1_SEARCH_INTEGRATION_ACCEPTANCE.md](V1_SEARCH_INTEGRATION_ACCEPTANCE.md)。

## I3 集成与真实单节试点（2026-10-25）

- 从干净的 `master / 1f1efb3` 开始，检查后端 `52e17fd`、前端 `037c71f` 的实际 diff 后，按顺序无冲突合并为 **`e5ed2f5`、`64a8065`**。两个特性分支及 worktree 均保留；下方“后端未合并/真实验收未运行”属于当时历史记录，以本节补记为准。
- 集成修复：前端生成发布基线、v1/v2 类型、资源 ID；版内幂等与复制历史；全部选块/位置/资源上下文二次校验；学生资源绑定和完整 SourceRef；两层版本的编辑快照、未知写结果锁定、只读核对与明确采用后的父子工作台恢复。复用现有 CourseEdition JSON、审核发布和 DeepSeek/RAG，没有新审批系统、表/列或迁移。
- **PASS（自动化，test_mock）**：最终后端 **347 passed / 1 warning / 207.90s**；前端 **25文件 / 106 passed**；TypeScript/Vite build、Ruff `check app seed tests tools/check_i3_live.py`、Git diff 检查通过。新增6项后端回归和前端显式恢复回归；不把假适配器计作真实模型。
- **PASS（真实原件/服务/API）**：两份DOCX重新解析78/158块，与隔离库逐项一致。4.2 while选6块/631字符、3个真实知识点和既有演示练习problem-005；DeepSeek三次耗时10.359/10.531/7.172秒，第一、三次成功，第二次因逐字引用不合法被502拒绝且未改正文。原始响应保留，没有修补或自动重试。索引复用I2真实向量，另调用真实BAAI/bge-m3探针成功（1024维）；本轮未重新批量索引或调用学伴RAG回答。
- **PASS（真实Edge浏览器）**：教师生成→来源预览→显式采纳→实质修订推测/边界→保存→后续提案舍弃→送审/审核/发布。第5版 `b6746437ce164e78b363a15334d7c245` 当前有效，正文修订2、11块/6引用。390px完成发布和真实并发409恢复：保留本地输入、只读核对、明确采用、解除父子锁，无自动重发。教师/学生页面scrollWidth=390；学生登录与刷新后实际API仍读取第5版安全内容。
- **PASS（真实隔离/拒绝）**：私有教材或pending送审422；失效citation保存422；资料撤回/原文损坏后正文unavailable且无泄露，恢复后可读；无登录401、外课404、学生教师接口403、旧基线409。教师批注/提案历史和另存的第6版未审核内容不进入学生读取。
- **退出结论**：I3最小单节试点通过；详细模型失败、修改文件、版本和证据见 [I3_INTEGRATION_ACCEPTANCE.md](I3_INTEGRATION_ACCEPTANCE.md)。仍未开发L1完整学生小节页面/互动执行/进度续学；未运行代码示例或Judge0、真实断网超时、多worker压力、容器部署或真人课堂验收。视频缺失如实展示，不能认定整章覆盖或模型每次成功。
- 真实验收仅使用此前I2隔离库的新副本，本轮任何既有数据库均未执行迁移；开发库与`.env`前后哈希一致。隔离Submission/MasteryEvidence/KnowledgeState均0。原始响应、截图、临时账号和DB留在忽略的`outputs/`，不提交凭据；未改Judge0、掌握度算法或无关模块。

## I3 后端小节内容合同实现（2026-10-25）

- 分支 `feature/i3-backend` 基于 `master / 1f1efb3`，只实现 [I3_LESSON_CONTENT_CONTRACT.md](I3_LESSON_CONTENT_CONTRACT.md) 的后端部分；未合并 `master`，未迁移开发库，未新增 SQL 表/列或 Alembic 版本。
- 新增 `lesson_contract.py`、`services/lesson_content.py`、`api/lesson_content.py` 和两组隔离测试；复用现有 DeepSeek 适配器、DOCX/文档分块、课程资源目录与 `curriculum` 审核发布。4 个接口为：生成提案、处置提案（adopt/discard）、教师保存正文、学生安全读取。
- v2 合同存入现有 `CourseEdition.payload`：v1 原样解析/指纹不变，v2 必填 `lessons`；生成/采纳/保存/送审/审核/发布均重验来源 hash、分块字符区间、资源版本及隐私依赖。提案、模型原文与教师定稿分离；未采纳提案、推测、悬空引用、私有教材依赖均不能送审或发布；学生响应为服务器白名单投影，撤回依赖资料后返回 `availability=unavailable` 且不带正文。
- **PASS（自动化，test_mock）**：新增 19 项 I3 测试；后端全量 **341 passed / 1 warning / 128.02s**。Ruff 对 `app`、`seed` 及新增测试通过；未改动的历史测试文件存在既有 F811（重复导入 fixture）告警，不在本次范围。
- **NOT RUN**：真实 DeepSeek 生成、真实 Embedding/检索、Judge0 执行、前端编辑器与 390px/浏览器验收，均留待最终集成阶段。本阶段未宣称真实模型每次成功，也未运行宿主机代码。

## I2 顺序集成与真实单章验收（2026-10-25）

- 主工作区从干净的 `master / cef974e` 开始，核对后端 `e27589c`、前端 `279cb51` 的文件边界与实际 diff 后，依次无冲突合并为 `ef206ad`、`8211ff2`。特性分支及两个原 worktree 保留且干净，不覆盖已有修改。
- 集成修复：SQLite naive/aware UTC 来源与资源审核指纹；`CurriculumManager` 保存/送审/审核/发布超时或409后的上下文保留、只读核对和显式采用；抽取查找同时匹配原课程和发布基线；`api.ts` 保留错误状态/合法业务消息，并区分未知写结果与明确模型502。未新增 API、Schema 或依赖。
- **PASS（自动化）**：合并原版后端312、前端86；最终后端 **322 passed / 1 warning / 119.75s**，前端 **23文件 / 96 passed**，TypeScript/Vite build、Ruff `check app seed tests tools/check_i2_live.py` 通过。外部适配的隔离用例使用 test_mock，不计作真实模型结果；完整回归中的迁移用例只操作临时新库。保留既有弃用与大chunk提示。
- **PASS（真实原件/模型/API）**：两份DOCX原件哈希一致，78/158块，段落/表格行与字符区间可追溯。大纲首次两次真实DeepSeek输出被502拒绝且未建候选；补充连续名称/父级/端点提示约束后成功生成11节点/2关系，教材成功6节点/1关系。逐项保留/合并/舍弃后复用审核发布；while/for保持相关，不成为互为硬先修。真实Embedding索引236块（15批），验证教师绑定下下载404/检索不足，审核发布学生绑定后下载200；真实DeepSeek学伴返回5来源、4引用。撤回后404/insufficient、旧引用失效，恢复后当前课程指针不变。
- **PASS（真实Edge浏览器）**：桌面候选整批处置/送审/审核/发布；学生结构、原文下载及原OJ入口；390px重新上传原教材、真实模型新抽取（5.000s，6节点/1关系）、合并、审核发布第4版，Tab/Enter发送学伴及键盘送审/发布，刷新回读当前版本。教师候选/学生图谱/聊天页 `scrollWidth=390`，下载教材原件哈希相同。不是mock路由或仅静态截图。
- **失败与修复如实保留**：浏览器首条学伴请求因 `unsupported_certainty_claim` 回退，界面标明规则反馈并显示真实检索片段；回退误拼接无证据的“部分测试未通过”已仅修正文案，并以无模型/非法模型两项回归验证。下一新会话真实返回模型辅助反馈与4引用。top-5召回未覆盖所问判断时机时，模型明确资料不足，不算完整回答质量通过；既有侧栏720px高度退出按钮越界仍待独立布局改进。
- **退出结论**：I2最小单章真实闭环通过；不表示整课覆盖、模型每次成功或真人课堂效果。**NOT RUN**：Judge0实际执行（仅验证既有演示题OJ入口及已有测试绑定）、Neo4j、多worker压力和后台任务。未修改Judge0或掌握度算法，未对开发库迁移/bootstrap/seed；开发库与`.env`哈希前后一致。独立账号无提交/成绩/掌握度证据写入，最终 Submission/MasteryEvidence/KnowledgeState均0。
- 详细模型耗时、版本ID、兼容边界与浏览器记录见 [I2_INTEGRATION_ACCEPTANCE.md](I2_INTEGRATION_ACCEPTANCE.md)。本机原始模型响应、DB、账号和浏览器缓存保留在忽略的 `outputs/`，不随代码提交；不覆盖下列历史验收记录。

## OJ 学伴对话式改版与可视性修复（2026-10-24）

本轮为纯前端改动，评测/掌握度/教学合同与请求语义不变；所有交互保留原可访问名（发送给学伴、解释选中代码、检查当前代码、直接解释、没理解换种讲法、OJ 学伴提示层级、教学意图等），既有测试与 e2e 场景不受影响。

- **OJ 学伴侧栏改为对话优先布局**（`WorkbenchTutor.tsx` + styles.css）：空状态渲染居中问候主视觉（机器人图标 + "有什么我能帮你的吗？" + 上下文说明），并提供情境推荐 chips（点击填入输入框供编辑，不直接调用模型）；"提示层级"选择从面板顶部参数区移入圆角输入卡片底部行，与发送按钮同排；"下一步学习建议"（教学意图/获取建议）从面板顶部降级到对话区之后，配置感降低但功能不变；引导式教学活动、引用、修改建议差异、学习建议链接等能力全部保留。仍只有主动发送/点击才调用模型。
- **图谱页交互修复**（`Graph.tsx`）：搜索或筛选后仅剩一个节点时自动选中并打开详情面板（画布同步高亮），不再要求用户在画布上盲点；节点数 ≤10 时初始化后自动适配视图，消除单节点渲染成巨大无标签圆的问题。排查确认节点掌握度三色编码与图例本已存在（绿=达标/琥珀=建议复习/灰=未观测），此前截图全灰是演示学生观测数据稀疏所致，非功能缺失。
- **题卡关联知识显示名称**（`Practice.tsx`）：复用 `/knowledge` 目录（共享缓存键），关联知识 chips 显示中文名称而非 kp-xx 内部 ID，目录未命中时回退 ID。
- 测试适配：`practice.execution.test.tsx` 的 api mock 补充 `/knowledge` 路由（其中一个兜底实现曾把该路由返回为题目对象，暴露出组件对非数组响应的脆弱性，已同步加 `Array.isArray` 防御）。
- 验证：前端 Vitest **19 个文件 / 71 项通过**，TypeScript 与 Vite build 通过；后端无改动未重跑；已在本地 Edge 实际预览学伴面板新布局、题卡名称与图谱搜索选中效果（1440px）。本轮未跑浏览器 e2e 与真实外部服务。

## 前端健壮性兜底与后端 SQLite 并发、登录限流修复（2026-10-24）

本轮修复评审发现的运行时健壮性缺口；教学与评测业务规则未改动。工作区中既有未提交版本（续学引导与项目首次证据、课程抽取候选、Judge0 隧道部署辅助）一并纳入本次提交，与本轮修复共同通过下述全量验证。

- 前端：新增路由级 `ErrorBoundary`（`key=pathname` 切换时重置），路由渲染异常显示降级卡片而非白屏，登录页同样包护；`api()` 对非 JSON 响应（如网关 502 HTML 页）返回可读 `ApiError` 而非裸 SyntaxError，缺少 data 信封同样报错；新增 `apiBlob/downloadBlob`，教师 CSV 导出与课程资料下载改走统一鉴权（含 401 过期事件）。`ChartCanvas` 拆分实例生命周期与 `setOption`，Report/Teacher 图表 option 记忆化，筛选输入不再整图重建。Dashboard 任一查询失败只降级对应 Panel；RouteAdjustments 在 applied/unchanged/failed/stale/superseded/rejected 终态停止轮询（仍按 10 秒慢轮询发现新建议）。Chat 与 OJ 学伴的请求装配与提示层级文案统一到 `tutor.ts`；`PathItem.evidence` 定义显式类型（保留索引签名兼容后端扩展字段）。
- 后端：SQLite 连接启用 `journal_mode=WAL` 与 `busy_timeout=5000`，覆盖 API 进程、worker 进程与 worker 内调整线程的并发写（此前任何写锁冲突立即抛 database is locked）。登录限流字典改逐键淘汰最旧记录，移除可被灌满后整体清空的 `clear()`；未知用户名也执行同量级 PBKDF2，消除响应时间侧信道。测试基建适配：conftest 模板库在 seed 后先 `dispose` 合并 WAL 边车数据，再供单文件复制（`journal_mode=WAL` 持久化后，只复制主文件会偶发表丢失，已在全量回归中发现并修复）。
- 已知边界：登录限流仍是 API 进程内状态，多 API 进程部署需持久化计数；未给 `api()` 增加全局超时，避免破坏资料上传与长时学伴请求，按需逐接口处理；Practice/CurriculumManager 大组件拆分、项目评审证据更新下沉、`course-c` 参数化、规划权重入配置面等重构本轮未做。

- 隔离验证：后端 Pytest 全量通过（退出码 0，收集 282 项 / 20 个文件；conda run 重定向会丢失末行汇总，以退出码为准），Ruff 通过（顺带清理既有两处未用导入）；前端 Vitest **19 个文件 / 71 项通过**（新增 api 非 JSON 兜底 3 项、ErrorBoundary 2 项），TypeScript 与 Vite build 通过。测试外部适配均为 test_mock，未调用真实 Judge0、DeepSeek、Embedding。
- 本轮未运行浏览器端到端、真实外部服务与容器部署验收；SQLite WAL 对开发库 `cpatheval.db` 在下次启动 API/worker 时生效，不影响现有数据。

## 续学引导与项目首次证据（2026-10-24）

学生首页现在从当前真实路径选择第一项未完成任务，直接给出阅读、练习、项目、先修限制或资源缺口的下一步入口，并显示本轮完成进度；已完成任务不再冒充待办，路径内暂时没有可执行练习时也不从题库伪造“推荐”。资源撤回与缺先修使用不同提示，路径全部完成时显示完成态。路径任务可通过锚点定位。移动端可打开账户设置并退出。教师快速切换资源时，迟到的详情或保存响应不会覆盖当前表单或误报当前资源保存成功。

项目可在真正先修满足后用于目标知识的首次教师审核证据；规则路径仍优先安排已有基础题，AI 路线的候选、准入和模型提示统一使用严格祖先集合。若项目的某个目标本身也是另一目标的先修，该目标仍须有有效通过证据。演示目录仍只有22道正式练习、直接测查40/224个知识点；没有练习也没有项目覆盖的知识点仍需教师补资源，不能宣称题库覆盖问题已经解决。

学生提交详情、知识历史和学习报告只使用公开用例诊断；隐藏用例的逐例 ID、状态、运行指标和编译输出不进入学生响应。成绩仍由全部正式用例计算；学生看到的进度只统计公开样例，内部聚合耗时不随反馈返回。内部评测记录保留用于评分和证据更新。前端只渲染公开样例详情。图表模块改为按需加载，登录入口不再预加载约565KB的图表包。

Compose 的 Nginx 请求体上限改为11MB以容纳后端允许的10MB课程资料，并为最长300秒的同步自测设置330秒代理读取超时；worker 进程异常退出时由 Compose 自动重启。长远仍建议将自测改为异步入队/轮询，并加入 worker 心跳和积压监控。

- 隔离验证：后端 Pytest **228项通过**，Ruff通过；前端 Vitest **53项通过**，TypeScript/Vite build通过；`docker compose config --quiet` 与 `git diff --check` 通过。测试外部适配器均为 `test_mock`，未调用真实 Judge0、DeepSeek、Embedding。
- 浏览器视觉检查：仅使用标记为 `test_mock` 的隔离 API 应答，在1440px和390px的 Edge 页面检查首页与手机账户菜单；两种宽度均无横向溢出。截图保存在被忽略的 `frontend/test-results/test_mock_ux_{desktop,mobile}.png`，不是实际学生数据或真实服务验收。
- 本轮未运行容器入口上传、代理超时、PostgreSQL/Neo4j、多worker或真实外部服务验收；Nginx配置与重启策略仍需在目标部署环境检查。仓库原有未提交的自托管 Judge0 与隧道工作保持原样，未将其纳入本轮版本。

## 有效评测驱动的 AI 动态路径调整（2026-10-23）

已实现闭环：确认自然语言目标路线 → 正式 Judge0 评测 → 原服务产生新的 MasteryEvidence → 同一事务写入 SQL 待评估事件 → worker 独立模型处理循环 → DeepSeek 判断保留或增量调整 → 服务端校验 → 小改动自动保存 / 大改动学生确认 → 新版本继续学习。不依赖打开 AI 学伴，也不在评测线程等待模型。

- 新模块 `route_adjustments.py` 复用 `route_catalog.snapshot/focus_context`、teaching 的公开历史与指纹、现有 RAG、DeepSeek、`goal_routes.validate_route` 和共用的 `persist_route`。`adjustment_contract.py` 严格限定 keep / insert / move / remove 输出，模型不能写成绩、掌握度或关系。SQL 是权威图谱。
- 仅新有效证据触发，重复代码或已达原每题证据上限不会额外入队。事件按 evidence_id 唯一；新证据取代尚未处理/尚未确认的旧建议。后台原子认领、状态指纹再验证、过期进程租约失败保护、显式最多3次重试保留失败历史。网络调用时不持有写事务。评测与模型是同一 worker 内的两个独立处理循环，队列持久化，API页面查询只读状态，不请求模型。
- 增量执行保留原自然语言目标、阶段标题/目标、概念步骤、所有已完成任务及提交绑定；历史 PathItem 不删除，新版以 previous_item_id 关联原任务。允许已完成阅读因新错误再安排一次复习，原阅读记录保持完成。没有调整或仅解释变化、等价删后重插时，不创建路径版本。
- 自动执行边界在 `Settings.adjustment_policy` / `algorithms/adjustment_policy.py`：默认最多2项操作、最多1项插入和1项删除；删除须有该知识的有效通过证据，调序限同阶段相邻位置，综合项目变化默认需确认。跨阶段、更多增删、未有通过证据的任务删除等，显示理由与预览后确认。可将 auto_max_operations=0 关闭自动执行。这些是执行风险边界，不是模型教学判断的掌握度阈值；合法难度5挑战仍可自动插入。
- 执行前再次检查完整状态、课程权限、真实任务/正式用例、资料版本、引用、认知负荷和 SQL 必要先修。已确认 AI 路线仍受原规则覆盖保护；失败、非法输出、过期建议或学生拒绝都保留当前路线与合法任务。新 UI 在“我的学习路径”展示后台评估状态、理由、变化和确认/拒绝/失败重试入口。
- Alembic `0006` 只新增 `route_adjustments` 事件表和索引。**开发库与 .env SHA256 未变，未对开发库执行迁移、导入或清空。** 启动新版本前在目标环境的 Miniconda `cpatheval` 中，于 `backend/` 执行 `python -m alembic upgrade head`，然后照常启动后端、worker 和前端；worker 现在也负责改路队列。

真实验证使用全新隔离 SQLite、人工课程/2个正式用例的练习、人工讲义与独立学生；DeepSeek、SiliconFlow BGE-M3 和 Judge0 均实际调用，无真实学生数据：

| 事件 | 真实结果 | 评测后等待模型结果回读 |
|---|---|---:|
| 零观测学生自然语言目标并确认 | 3阶段、7项真实任务；约7.254秒完成规划保存 | — |
| 两数相加误写减法，Judge0 Wrong Answer | keep：单次错误且原路线已有针对性讲解，不建版本 | 4.113秒 |
| 修正后 Judge0 Accepted | 删除重复求和题、将比较讲解前移；跨阶段需确认，确认后保存新版本 | 5.123秒 |
| 沿新路线进入比较练习，Judge0 Accepted | keep：继续现有路线，仍不建多余版本 | 浏览器全程42.547秒，含Judge0与模型 |

- **真实 API → worker → Judge0 → 新证据 → DeepSeek → 确认 → SQL新路径：PASS。** 最终3条正式评测（0/100/100分）、3份有效证据、2个路径版本；改路服务前后成绩和掌握度未变。初始路径 `502d9e9c95c34bec83856b9bef412ddd`，确认调整后 `16d9062a14ab43ae85430865f47b9efc`。本轮真实模型产生 keep 和需确认的调整；小范围自动执行为隔离测试通过，不冒充真实模型自动改路验收。
- **真实 Edge 端到端：PASS，1项。** 新路线 → OJ编写比较程序 → 正式提交 `6e7435cb57f44702ae48e7ade8824f69` → 后台评估 → 路径页显示 → 刷新同一版本；全程 companion_requests=0，累计2项已完成任务，390px无横向溢出。人工讲义引用有原文核验。
- **必要回归：115项后端通过；最终改路专项23项通过（含随后补充的综合项目确认保护）；46项前端通过；Ruff、TypeScript/Vite build通过。** 专项覆盖小改动自动执行、大改动确认/拒绝、已完成记录、真实证据引用、失败回退/重试、过期状态、隐藏用例隔离、证据去重、挑战准入、无意义版本去重及阅读复习。普通隔离测试标记 test_mock，未使用真实 API。
- 本机脱敏摘要/隔离库在 `backend/outputs/route-adjust-live/`，浏览器摘要/截图在 `frontend/test-results/route-adjustment-{summary.json,desktop.png,mobile.png}`，均不提交。既有部署相关未提交工作保留。

限制：当前只能在既有阶段内增删/调序，不能由模型自动更换目标、重写阶段或扩建图谱。中断中的模型事件5分钟后在 worker 恢复时标记失败，需显式重试；已排队事件可在重启后继续。尚未验收 PostgreSQL 多 worker 并发、生产压力与长期教学效果；本轮没有让模型必定调整来制造路径变化。

## DeepSeek 自然语言目标与正式学习路线（2026-10-23）

已交付：学生自然语言目标 → DeepSeek 对应真实课程知识目录 → SQL 状态/必要先修/全部相关资源候选与现有课程 RAG → DeepSeek 规划多阶段路线 → 严格合同与事实校验 → 学生预览确认 → 再校验版本、权限、资源和强制准入 → 保存正式路径与历史。入口为“我的学习路径” `/path`。

- 核心文件：`route_contract.py` 定义目标、路线与确认合同；`route_catalog.py` 提供真实状态/先修/资源及执行准入；`goal_routes.py` 负责异步两阶段模型规划、有限修正、去重、确认和持久化；`GoalRoutePlanner.tsx` 与 `Path.tsx` 展示预览、阶段、课程来源与正式任务。沿用现有 DeepSeek、BGE-M3、SQL 图谱和课程资料组件。
- 候选不按原规划器固定掌握度阈值提前淘汰挑战题。零观测以 `mastery=null` 明确能力未知。模型决定诊断、阅读、推进和挑战；后端保留真实有效通过证据对应的必要先修、负荷与权限边界。未来任务可以列入阶段，但未满足准入时正式提交/项目提交仍受服务端限制，自测不改变。
- 超出课程覆盖的目标允许明确的概念阶段；概念步骤没有题目 ID、正式 PathItem 或假执行入口。练习必须存在正式用例，知识卡必须有内容，课程资料必须已发布且索引有效；引用必须是实际检索片段的连续原文。资料任务直接展示对应来源并复用鉴权下载；撤回或更新资料后禁止继续把旧版本标记为已阅读。
- 确认只接收状态指纹，重新验证服务器保存的输出；不信任前端任务列表。并发预览、重复确认、过期评测/路径/权限/资源均有检查。原路径和已完成记录保留。阅读、模型规划和确认都不增加掌握度。正式评测继续更新真实证据和完成状态，但不会被旧规则自动覆盖已确认的 AI 路线；切换规则规划须显式确认。
- Alembic `0005` 只新增 `route_proposals` 和 `learning_paths.planning` 可空字段。已测试 `0004 → 0005` 保留旧路径与已完成记录；**没有在当前开发库迁移、重建或导入数据，`.env` 与开发库 SHA256 均不变**。原部署相关未提交修改保留。

真实调用使用新建的隔离 SQLite、仓库演示课程目录、人工讲义和独立零观测学生；没有写入或发送正式学生成绩/代码。以下均实际通过 schema、引用、资源和保存回读校验：

| 自然语言目标 | 实际结果 | 创建请求至规划完成回读 |
|---|---|---:|
| 无做题记录，希望系统学习 C 数组 | covered；15 个真实任务，其中 11 个当前可执行 | 9.589 秒 |
| 无做题记录，希望学习动态规划 | partial；19 个真实基础任务，其中 16 个当前可执行；课程外内容单列概念阶段 | 14.787 秒 |

- **真实 DeepSeek / 真实硅基流动 BGE-M3：PASS。** 首次动态规划模型输出错误地将无 ID 的设想练习标为 practice，被严格合同拒绝且没有保存正式路径。已改为可执行/概念步骤的判别联合合同，增加每次最多一次模型修正（仍重新验证所有事实），显式重试后通过；失败记录保留。目录匹配补充真实资源可用标识，避免模型仅因未见题目正文就声称没有题库。
- **真实 Edge 端到端：PASS，1 项。** 零观测学生提出动态规划目标 → 真实模型/RAG → 预览 → 手动确认 → API/SQL 保存 → 刷新保持同一有效路径。4 阶段、6 个真实任务、6 个概念步骤、3 处真实讲义引用；HTTP 202 入队实测 182ms，整个浏览器流程至回读/截图约 15.777 秒。正式路径 `b878564bc1544b4c944ab6c258132897`；评测记录、掌握度与证据仍为零，390px 无横向溢出。
- **隔离回归：122 项后端、41 项前端通过；Ruff、TypeScript/Vite build 通过。** 新增23项目标路线后端测试及5项前端测试，覆盖未知基础、挑战候选、概念规划、无效输出、资源/权限/版本变化、历史保护、并发预览、重复确认、真实服务失败、资料入口/撤回和迁移保留。普通测试用 `test_mock`，正式提交证据与准入变化经现有 API → test_mock Judge0 → 有效证据服务验证；本轮未重新调用真实 Judge0，不能据此声称重新验收真实评测。
- 本机脱敏结果在 `backend/outputs/goal-route-live/`，浏览器截图/摘要在 `frontend/test-results/goal-route-{desktop.png,mobile.png,summary.json}`，均不提交。真实模型不承诺每次相同任务顺序；策略质量仍需长期教学评估。

启动：在准备使用新版本的目标环境，Miniconda `cpatheval` 中于 `backend/` 执行 `python -m alembic upgrade head`，再运行已有 `scripts/run-backend.ps1`、`scripts/run-worker.ps1`、`scripts/run-frontend.ps1`。保留现有模型配置；进入“我的学习路径”输入目标，生成预览，再点击“确认并保存为正式路径”。本次没有替用户升级开发库，运行新代码前需要应用该增量迁移。

本节交付时尚未实现评测后的自动 AI 改路（现已由上节闭环补齐）：元数据保留 `based_on_path_id / state_revision / adjustment_reason / future_adjustment`，后续可沿用同一预览/确认/持久化服务接入新证据事件，仍需重新验证，不能让模型写掌握度。后台使用现有 BackgroundTasks，不具备跨进程重启续跑；中断5分钟后明确失败并允许手动重试。PostgreSQL 并发、生产规模压力及长期教学效果本轮 NOT RUN。当前目录容量保护为500知识点，目标匹配最多12个主要知识点、路线最多24步，超大课程需要后续做目录范围拆分。

## DeepSeek 动态教学建议（2026-10-23）

已交付独立的建议服务：SQL 当前状态/代码版本/近期不同代码的公开评测 → 共享规划器的完整合法候选池 → 意图相关课程检索 → DeepSeek 结构化教学决策 → 引用、任务权限、必要先修和状态版本校验 → 独立保存 → OJ 学伴侧栏展示。模型选择帮助方式/深度、下一步任务及是否建议将来调整路径；没有执行模型动作。原有正式评测、掌握度证据去重及评测后的规则规划流程保留。

- 后端：`teaching_context.py` 组装事实与可用资源，`teaching_contract.py` 定义严格输入/输出，`teaching.py` 完成异步决策/去重/回退，`api/teaching.py` 提供创建、查询和明确重试接口；`planner.py` 只增加选择前的合法候选导出，旧评分与路径选择不变。
- 持久化：Alembic `0004` 仅新增 `teaching_decisions` 表及索引，不改变学生、成绩或路径表。相同上下文/意图/事件复用记录；非法输出和服务失败明确显示规划器回退；显式重试保留前次失败，最多3次。中断任务3分钟后查询即回退，不会永远等待。过期代码、路径、评测或撤回课程来源不会当作当前建议。
- 资源核验：练习必须有实际正式用例，知识卡必须非空，课程资料须已发布、有当前模型空间的索引和实际检索片段；材料建议需有可核对原文。区分真正资源缺失与已有题目被先修/负荷/完成状态排除；不使用原 RAG 的映射缺口作为可用性事实，不生成图谱关系。
- OJ：AI学伴内新增“下一步学习建议”，可选择教学意图、结合当前草稿和输入框中的问题；点击后才生成。已打开学伴时，正式评测终态触发一次后台建议，HTTP 202 不等待模型，不阻塞 worker。关闭侧栏时不调用；之后打开可补触发。1.5秒轮询只读取状态，不请求模型；刷新复用已保存版本。帮助按钮沿用原 `/chat` 和模型建议的提示等级。

真实验证使用独立新 SQLite、人工题目/资料和测试学生，所有掌握度均经项目正式提交 → 真实 Judge0 → 有效证据链产生，未直接写入掌握度。硅基流动 BGE-M3 索引/检索与 DeepSeek `deepseek-chat` 实际调用均通过；最终五种情境均为 `ready` 且合同/引用校验通过：

| 情境 | 实际建议 | 完整请求至持久化回读 |
|---|---|---:|
| 零观测新手 | 证据不足，1级基础诊断，不判定薄弱 | 3.676秒 |
| 单次编译错误 | 1级调试问题，先修复语法并继续当前题 | 4.253秒 |
| 连续相似逻辑错误 | 2级检查引导，核对运算符并诊断 | 4.444秒 |
| 有证据的先修薄弱 | 2级引导，选择实际存在的基础题；不放行后续题 | 4.434秒 |
| 当前知识已掌握 | 不主动给提示，进入满足先修的比较练习 | 3.896秒 |

- 相关隔离回归 **110项后端、36项前端通过**；其中新增19项教学服务测试及6项教学建议UI测试。Ruff、TypeScript/Vite build通过；构建仍有既有大chunk提示，未为本次改动做无关拆包。
- **真实 Edge 端到端 PASS**：独立学生零观测建议 → 编辑 → 实际API/worker/Judge0正式提交Accepted → 掌握度增加1份有效证据 → 自动DeepSeek建议 → 原学伴真实反馈 → 刷新读取同一建议 → 390px无横向溢出。提交 `dfc5190721454a26ad711e04940c917f`，决策 `d2819180630543ea842ee121640cd727`。纯建议前后成绩、掌握度、证据与路径记录不变。
- 真实异常如实保留：首次浏览器尝试中原学伴一次响应含额外字段，严格合同拒绝并显示规则回退；后续真实复核与完整端到端均通过，未放宽校验、未冒充真实成功。普通测试使用明确的 `test_mock`；尚未做生产规模并发、PostgreSQL、多API进程故障演练或教学效果长期评估。
- 本机测试明细/网络状态摘要位于 `backend/outputs/teaching-live/`，浏览器截图/摘要位于 `frontend/test-results/teaching-{desktop.png,mobile.png,summary.json}`，均不入库。开发库和 `.env` SHA256 不变；既有未提交部署工作保留。

体验与启动：本轮没有在开发库执行迁移。切换到需要使用新功能的目标环境后，先在 Miniconda `cpatheval` 中于 `backend/` 执行 `python -m alembic upgrade head`（新增建议表，保留现有数据）；再用已有 `scripts/run-backend.ps1`、`scripts/run-worker.ps1`、`scripts/run-frontend.ps1` 分别启动。保留现有 DeepSeek/Embedding/Judge0 配置，进入编程练习 → AI学伴 → 获取当前教学建议；也可正式提交后查看自动建议。

下一步自动路径执行接口已保留 `path_proposal.expected_path_id / expected_state_revision / applied=false`，当前没有执行端点。后续应由业务执行器再次核验版本与候选，调用规划器生成可审查的新版本并记录原因/历史，模型仍不能写掌握度或证据。后台任务当前使用API的 BackgroundTasks；进程中断会明确回退并支持手动重试，不是可跨重启自动续跑的队列。

## OJ 同屏 AI 学伴（2026-10-23）

- 已实现：工作台可收起侧栏、当前草稿/Monaco选区解释、自测与正式评测一键分析，复用 `/chat`、DeepSeek、严格输出合同、RAG及课程来源组件；仅主动点击/发送触发模型。窄屏纵向排布，390px实测无横向溢出。
- 后端从SQL验证正式提交的学生/题目/代码版本，只发送公开用例的输入、预期与实际输出；自测由服务端签发30分钟有效的HMAC摘要凭据，绑定学生、题目与代码hash，不创建正式评测或掌握度证据。选区按UTF-16位置从实际代码提取，不能由客户端伪造片段。
- 等级3可返回严格校验的 `code_edit`：须匹配当前代码hash；前端只读差异预览，学生点击后才应用为新草稿。期间编辑过的草稿禁止被旧建议覆盖，旧自测/正式结果明确标记版本不一致。学习动作只展示建议/链接，不执行重规划。
- **相关隔离测试：75项后端、14项前端通过；Ruff、TypeScript、Vite build通过。** 新增12项后端与6项前端测试，覆盖自测来源篡改/越权/过期、UTF-16选区、正式权限与隐藏数据过滤、修改建议等级/hash约束、主动触发、迟到响应与真实父组件应用后旧结果失效。
- **真实Edge浏览器：PASS，1项（约2分钟）**。独立新SQLite库、人工测试TXT讲义、真实硅基流动索引与检索、现有Judge0和DeepSeek：自测输出-1；正式提交 `7c94d641336d43c590a7338ded61d41e` 完成原4个用例，Wrong Answer/25分；自测分析、正式分析、选区解释共3次真实模型回复均通过合同，每条1个真实课程引用；修改为加法后显示旧评测版本提示，仍停留OJ页面。
- 持久化核对：1条正式Submission、4条TestResult、1份MasteryEvidence、3条LLM回复、2条路径历史（初始路径及有效评测触发的新版本）；自测/聊天未新增掌握度证据。开发库及 `.env` 哈希未变，未迁移/导入开发库。截图和脱敏摘要仅在本机 `frontend/test-results/oj-tutor-{desktop.png,mobile.png,summary.json}`，原始服务日志在 `backend/outputs/oj-tutor/`，均不提交。
- 限制：自测凭据的签名密钥按API进程生成，服务重启、跨进程或30分钟后须重新自测；多API进程部署需另行配置共享签名/存储机制。修改方案应用已通过隔离UI测试，本轮3条真实模型回复验证解释/引用，未要求模型必定生成修改方案。仍使用当前项目已配置Judge0，云端Judge0部署是另一项未完成工作，本次不切换服务配置。

## OJ 延迟定位与最小优化（2026-10-23，基于34d7db9）

- 仅改分阶段记录与执行调度：API Server-Timing/安全结构化日志、worker聚合计时、Judge0 HTTP/轮询/远端耗时、浏览器有界User Timing。无新增前端交互、数据库结构或依赖，没有修改 `.env`。正式评分/隐藏用例/隔离运行/掌握度去重与事务规则保留。
- 已确认并消除的结构问题：旧调度逐例“发送→等完成→下一例”，现为最多3个在途的滚动窗口，全部正式用例仍执行且每个token先持久化；可配置1恢复串行。旧进度读取存在逐例查询，现固定2次SQL（结果JOIN+COUNT），隔离测试验证不随用例数增长。前端保留1.2秒轮询，未盲目加频率。
- **唯一一次真实评测：PASS**。独立新测试库中使用原演示题 problem-001 的完整4个正式用例，真实API、独立worker、Judge0、Edge；仅1次正式提交 `7cfcc736db3645e280690be074132bd4`，4/4 Accepted、100分、1份有效掌握度证据。未用自测/减少用例代替正式评测。

| 实测阶段 | 本轮基线 |
|---|---:|
| 浏览器提交请求至最终DOM提交 | 73,594.70 ms |
| API接收至响应头 / 浏览器POST往返 | 884.04 / 890.10 ms |
| API语言校验 / 创建入队任务（含commit） | 850.96 / 10.42 ms |
| 入队commit | 4.27 ms |
| 创建至worker认领完成 / worker认领DB操作 | 635.84 / 5.00 ms |
| Worker语言校验 | 1,113.21 ms |
| Judge0流水线（含用例结果保存） | 70,531.90 ms |
| Judge0发送HTTP合计 / 轮询HTTP合计 / 轮询休眠 | 2,294.25 / 27,192.66 / 41,015.18 ms |
| 用例结果保存 / 最终事务commit | 28.53 / 2.25 ms |
| 评分与掌握度 / 路径规划 | 9.10 / 38.05 ms |
| Judge0上报4例CPU合计 / 运行wall time合计 | 16 / 62 ms |
| Worker最终保存后记录至浏览器收到终态 | 378.28 ms |
| 收到终态至DOM提交 | 4.50 ms |
| 实际前端轮询：次数 / 平均起始间隔 / 平均请求耗时 | 60 / 1,211.14 ms / 7.38 ms |

Judge0共45次结果GET、41次观察到排队、0次采样到Processing（不代表没有编译/执行）；远端4例created→finished合计137,719ms，有并行重叠，**不能当作旧版串行耗时**。当前瓶颈是共享Judge0排队与网络等待，不能将41秒休眠都视为可消除开销。远端未提供独立编译时间，无法严谨分离排队、编译和内部调度。API语言校验也有约0.85秒往返，本轮保留安全校验未缓存。

**此前无可比的分阶段历史记录，本轮建立基线，不声称真实耗时提升比例。** 旧版完整浏览器测试包含登录、自测等步骤，不作为前后对照。上述时间有包含与并行关系，不能相加；DOM提交不是GPU物理呈现时刻，跨进程/浏览器差值在本机同一时钟测得。原始本机记录：backend/outputs/oj-latency/{api.log,worker.log,summary.json}、frontend/test-results/oj-latency.json（均不提交）。

- 相关隔离回归 **62项后端、10项前端通过**；Ruff、TypeScript、build通过。新增测试覆盖在途上限/串行兼容、全部结果先持久化、失败不记部分成绩、查询次数、日志不含隐藏数据、真实字段与未知字段区分、浏览器计时缓存；模拟结果明确test_mock，不计入真实服务验证。
- 未进行第二次真实提交、压力测试、部署/网络/队列参数调整。后续若继续优化，应优先核查共享Judge0容量或自托管队列，再单独验证批量轮询收益；本轮不擅自更换服务。开发库与 `.env` 校验保持不变，无迁移/重建。

## 当前功能：OJ 自测、编译器核对与等待交互（2026-10-23）

- 编程工作台新增“自定义输入 → 运行自测”：复用 Judge0 适配器，expected_output=null，只执行学生提供的一份输入；展示 stdout/stderr、编译信息、状态、CPU执行耗时和内存。自测不创建 Submission/TestResult，不调用掌握度/路径服务，不判题计分。结果仅留在当前页面，长输出明确截断；API进程内限制重复请求与并发。
- 正式提交与自测按钮/请求分离。正式提交保留原数据库队列和 worker，新增实际完成用例进度、等待时钟、网络失败后的手动重读；等待时可以继续编辑草稿，旧自测结果显示版本提示。切换题目或离开页面后，迟到提交响应不会覆盖当前工作台或重新写入缓存。
- 新增 `/api/v1/judge/runtime`，通过真实 `/languages/{id}` 核对 C 编译器；API预检和正式 worker 再检两处保护，C++/Python/服务错误不会作为学生失败证据。当前真实配置为 C (GCC 9.2.0)，ID50；未改 `.env`。Monaco 使用已注册的共享 C/C++ 语法高亮，执行请求固定为 C，不自动猜测或切换运行语言。
- **隔离测试：144项后端、22项前端通过；Ruff、TypeScript和Vite构建通过。** 普通测试全部禁用真实网络，外部适配明确 test_mock。覆盖自测零业务写入、输出解析/截断、错误/超时、重复运行限制、语言错配、worker再次校验、正式进度、等待编辑/重试及导航迟到响应。
- **真实 Edge 浏览器：PASS / 1 test，2.5分钟。** 新的独立SQLite库、实际API/worker/前端、现有真实Judge0；自定义输入7和8返回stdout=15、stderr=OJ_DEBUG；语法错误返回Compilation Error。两次自测后提交列表仍为空、学习状态和路径版本不变。随后正式提交 `6604107badea4e119b941c51cfdb450e`，三例真实Accepted、100分，数据库1条有效证据/1次观测、路径版本由1条变2条；继续编辑的草稿和刷新结果均正常。截图仅在本机 frontend/test-results/oj-self-test.png、oj-formal-result.png。
- 首次浏览器正式评测因自测夹具采用自定义知识ID、未选择有效目标而触发原规划器拒绝并回滚。已修正测试准备为通过正常API选择本课程目标，换用新隔离库后重跑通过；旧失败记录保留，未改规划规则来迁就测试。
- 本轮无需数据库结构变更，没有迁移/seed/bootstrap；开发数据库及 `.env` 校验保持不变。隔离测试服务结束后停止。未验证多API进程共享限流或反向代理部署；自测是有期限的同步请求，不提供远端取消或刷新恢复。既有编辑器/图表包体积提醒、第三方TestClient弃用提醒仍存在。

## 当前功能：课程资料 RAG 与现有学伴闭环（2026-10-23）

- 已实现教师工作台“课程资料”：PDF/PPTX/TXT/MD 导入、真实页码/幻灯片/行号与可用章节提取、持久化分块与向量、重复文件/有效索引复用、显式发布/撤回和课程权限。SQL 继续作为业务及知识图谱权威数据源，Neo4j 非前置条件。
- 使用独立硅基流动 BAAI/bge-m3 Embedding API，不使用 DeepSeek 聊天接口生成向量，不在真实应用中回退到模拟向量。按学生问题、当前题目、公开评测与 SQL 先修知识检索 Top5，再注入现有 tutor-context.v1 的可选 course_materials 字段；课程检索子合同为 course-retrieval.v1。
- 学伴输出增加课程证据使用状态与引用，后端逐条校验 chunk_id 和原文，来源名称/位置由数据库提供；撤回或过期来源不能保存为有效新引用。当前提示策略同时约束模型引用，不允许借引用在一级提示中输出完整程序。评测结果页也可主动检索课程资料，避免轮询每次调用付费 Embedding。
- 模型不改分数/掌握度/先修；阅读和检索不增加证据，真实 Judge0 仍走原 worker → 有效证据 → 掌握度 → 规划器 → 路径持久化。资源映射/练习不足及检索证据不足明确显示，不生成图谱关系或虚构题目。

| 检查 | 实际结果 |
|---|---|
| 后端隔离回归 | 129 passed；真实网络被测试守卫禁止，外部适配使用明确 test_mock |
| 前端组件 | 17 passed / 7 files |
| Ruff、TypeScript、Vite build | PASS；保留已有编辑器/图表体积提醒和第三方 TestClient 弃用提醒 |
| 真实 Embedding 与 DeepSeek | PASS：API 临时库与浏览器隔离库各完成一次导入/索引/检索/真实模型引用；首轮 Embedding 两次、DeepSeek 一次均 HTTP200，且引用合同通过，并非仅凭HTTP状态判定 |
| 真实评测教学闭环 | PASS：人工自测 C 程序 Wrong Answer 后修正为 Accepted，2条有效掌握度证据，路径分别保存更新；未发送真实学生数据 |
| Edge 浏览器资料流程 | PASS / 1 test：教师上传→真实索引→发布→学生原学伴引用→刷新回读；API结果与实际页面一致，阅读/聊天后观测仍为0；截图位于本机 frontend/test-results/course-rag-teacher.png 和 course-rag-tutor.png（不提交） |
| 数据迁移 | PASS：0003 仅新增 course_documents/document_chunks，迁移前备份，原23张业务表逐表记录哈希与数量不变；没有 bootstrap/seed/重建 |
| Neo4j 业务投影、PostgreSQL部署 | NOT RUN：本次未修改，不影响当前 SQL 模式功能 |

真实 API 自测隔离记录：错误提交 `d0f074a5f0074fe68eac923612426911`，通过提交 `0234de2d66064669a01a46d02ee7af60`；路径 `a2cb3f6e824645f698022811f2f8d6f0` → `6f3d7fed0b3243d7a89f27f5dae609bf` → `d0fe6adc19fe4ad9b93b0e8b67744024`。以上均为可销毁自测库记录，不是开发库学生成绩。可用 `cd backend; python -m tools.check_course_rag --live --with-judge` 显式重跑，调用已配置的真实服务，可能计费。

当前限制：旧 PPT 需另存 PPTX，扫描资料需先 OCR；不解析图片内文字/图表语义。向量检索采用 SQL 持久化与应用内余弦扫描，面向当前课程规模；阈值需结合真实课程语料调整，大规模向量索引尚未实现。未经课程知识人工绑定的资料会提示映射缺口；引用校验保证来源与原文存在，不等同于自动证明答案推理完全正确。浏览器仅验证本轮资料/学伴流程，完整真实评测链路另由上述实际 API/worker 自测验证。

以下为历史开发记录，旧状态不覆盖上面的当前功能结果。

2026-10-22

| 阶段 | 状态 | 验收 |
|---|---|---|
| 0 检查与计划 | 已完成 | 仓库初始仅说明文件，Git 与 origin/master 一致；已有 Miniconda/Node/Docker CLI |
| 1 基础设施 | 已实现，本地验收通过；容器待验证 | Miniconda cpatheval/Python 3.11；Alembic SQLite 升降级、认证、RBAC 测试通过；Compose 配置验证通过 |
| 2 图谱/资源 | 已实现；Neo4j 实例待验证 | 224 知识点、1102 关系、52 项目、22 练习、71 用例；类型/关联/DAG 检查通过；浏览器 SQL 图查询通过 |
| 3 真实评测 | 已实现，Judge0 CE 真实执行通过 | 正确/错误/编译错误探针返回 Accepted/Wrong Answer/Compilation Error；网页正确代码四用例通过并持久化 |
| 4 诊断/路径 | 已实现，算法和闭环测试通过 | 防重复、每题限额、先修准备/目标/负荷/多样性；事务回滚；失败后重新复习；历史证据查询 |
| 5 学伴 | 已实现，规则模式通过；真实 LLM 待配置 | 多轮会话、所属权隔离、题目与评测/课程证据；兼容 LLM 请求格式及服务故障测试通过 |
| 6 教师/联调 | 已实现，本地工作流验收通过 | 班级边界、热力图、错误统计、CSV 导出、题目/项目/图管理、作品审核 API 测试通过；浏览器教师工作台通过 |
| 7 交付 | 本地交付完成；外部数据库/模型待验收 | 后端40/40、组件4/4、浏览器4/4（含真实评测，4.4分钟）；类型检查/build/Ruff通过；npm audit 0；启动/初始化/配置/演示文档齐全 |

不使用虚构学生数据，不把自动化测试 mock 视作真实评测或 LLM 验证。

## 环境与未验收项

- Docker CLI 已安装但 Linux 引擎未运行。含启动 Docker Desktop 的命令被自动审批拒绝（仅返回 blocked by policy），未绕过该限制。PostgreSQL/Neo4j/容器组合不能宣称已验收。
- Playwright 浏览器下载遭 TLS 连接重置，改用本机已有 Edge 运行隔离的无头测试，未控制用户已有浏览器会话。
- npm 安装首次遭 Windows EBUSY，重试恢复；测试工具升级至 Vitest 5 后 npm audit 为 0 漏洞。
- 第一次真实网页评测测试运行中源码格式化触发开发服务器热更新，页面中断；真实提交本身四例 Accepted。保持源码稳定后重新验收，未删除测试或降低通过标准。
- 第二次浏览器验收暴露测试对持久化数据的错误假设：已掌握/已读知识不会重复出现“已阅读”按钮。修正为在真实未读任务存在时完成它，后端仍在隔离的新数据库中严格测试学习完成与失败后的重新复习。最终四项浏览器测试全部通过。
- 无 LLM 服务地址/凭证，因此真实模型调用尚未验收；规则提示有明确标记。

## 最终验证（2026-10-22）

- Miniconda 环境：`D:\Users\30269\miniconda3\envs\cpatheval`，Python 3.11.17。
- `python -m pytest`：40 passed，10.10s；有1条第三方 Starlette/httpx 兼容接口弃用提醒，不影响当前测试。
- `python -m ruff check app seed tests`：All checks passed。
- `npm test`：4 passed；`npm run build`：TypeScript 与 Vite 成功，保留编辑器/图表大包提醒。
- `npm audit`：0 vulnerabilities。
- Edge 无头浏览器：4 passed，4.4分钟；包括学生页面、真实正确/错误代码评测闭环、教师界面和390px移动端。真实服务排队为主要耗时。
- 真实 Judge0 独立探针：Accepted（0.004s/864KB）、Wrong Answer（0.004s/860KB）、Compilation Error；网页正确提交的4个用例均 Accepted，错误提交产生诊断并更新路径。
- `docker compose config --quiet`：通过；Docker容器运行未验证。
- 本地 API、worker、Vite 已启动；地址 http://127.0.0.1:5173，接口 http://127.0.0.1:8000/docs。
- `.env`、本地数据库、依赖目录、浏览器 traces 与 `.workbuddy/` 均忽略；未提交或推送 Git，原有历史与远程地址保持。

真实网页证据见 `docs/screenshots/real-judge.png`；启动与完整演示见 README、DEMO_GUIDE。学习记录是本次真实开发演示提交，不是学生教学实验。

## 后续研究

正式课程材料导入与知识抽取、知识和关系人工复核、诊断效度与阈值校准、知识追踪模型对比、真实教学实验。当前没有教学实验结果。

## 第一阶段专项修复：学习路径闭环（2026-10-22）

- 起点master/0d1c3c5，工作区检查时干净。未覆盖用户修改，未提交/推送。
- 测试隔离已修复：应用导入前禁用开发.env、临时数据库白名单、网络阻断；污染LLM/Judge0/DATABASE_URL环境后66项后端测试仍通过。
- 实现未观测/不确定/薄弱/准备达标状态、先修前沿的真实题目诊断、资源缺口、配置化类型配额、动态推荐解释。
- 阅读不增加掌握度；相同代码不增加证据或相同路径版本；有效变化保留版本与原因；只完成当前有效任务，历史未完成项不会回写。
- 新增26项后端回归（总66 passed）和5项前端交互测试（总9 passed）；TypeScript/Vite和Ruff通过。现有数据库SHA256/大小/修改时间均未变化。
- 未迁移/重建当前库、未重新导入当前种子、未增加正式资源或模拟成绩，未执行指向开发库的浏览器评测或真实外部调用。
- 完整修改文件、候选数量、12个实际测试场景、配置与启动命令见[第一阶段报告](PHASE1_PATH_REPAIR.md)。该阶段不包含第二阶段工作；旧有真实服务验收记录不能视为本轮重新验证。


## Phase 1.5 真实服务与端到端验收（2026-10-22）

- 本轮真实执行：Judge0 CE正确/编译错误/逻辑错误、重复提交，以及安全的不存在token只读错误检查；实际API+worker+独立临时SQLite持久化和路径一致性通过。
- 独立Edge浏览器：登录→Monaco错误代码→真实Wrong Answer→新状态/路径→刷新一致→修正后Accepted，通过；未使用API拦截或fake Judge0。
- 现有DeepSeek deepseek-chat已真实连通，两次经用户授权的调用均HTTP200（共3676 tokens），未修改客观分数/掌握度/路径。完整上下文的独立结构化适配器探针通过；原生chat仍未包含完整代码/路径/状态，也没有schema内容及必填字段校验，故LLM整体要求未通过。
- Neo4j真实认证失败：AuthError / Neo.ClientError.Security.Unauthorized；Cypher和SQL投影一致性BLOCKED。当前GRAPH_BACKEND=sql，规划权威仍为SQL，SQL关系变更查询/规划检查通过。
- 后端81项、前端12项隔离测试再次通过（MOCK PASS，不计为真实API结果）；Ruff及TypeScript/Vite构建通过。未验证PostgreSQL并发、Compose部署或真实LLM故障注入。
- 未执行bootstrap、迁移、seed导入或开发库重建；开发库SHA256/大小/修改时间不变。现有第一阶段修改保留，仅追加本文及新增验收工具/证据，未提交或推送。
- Phase 1.5为部分通过，不能标记所有外部服务要求已完成。完整状态、服务配置、记录ID、截图与限制见[Phase 1.5报告](PHASE15_ACCEPTANCE.md)。旧记录中的“未配置LLM”等只代表当时状态，以本轮真实结果为准。

## Phase 1.6 AI 学伴合同与 Neo4j 验收（2026-10-22）

- 原生学伴接入统一 tutor-context.v1 和严格 tutor-feedback.v1 合同：当前用户/题目代码、公开评测、相关知识状态、有效路径版本、SQL先修与资源；隐藏用例不进入上下文。非法输出、越界引用、过期版本明确拒绝或标为规则反馈；模型不执行掌握度/路径更新。
- 后端新增25项隔离合同检查，最终106 passed（原有81项仍通过）；前端14 passed，Ruff及TypeScript/Vite构建通过。普通测试结果为MOCK PASS，未混入真实模型。
- 原生DeepSeek真实验收首次HTTP200但合同FAIL，安全回退；经用户追加一次有限调用授权后最终实现真实PASS，结构化输出引用真实Judge0 TestResult并保存/回读一致，未修改业务状态。两次共508输出/3746总tokens，失败记录保留。
- 用户明确授权密码恢复后，以Windows UAC执行Neo4j官方流程，恢复为项目现有凭据；临时本机免认证结束后原配置按字节还原，匿名连接再次被拒绝，真实连接/Cypher基础查询PASS。
- Neo4j业务投影与一致性FAIL：SQL565节点/1102边未找到对应稳定ID，:Entity的5个节点均无id，无PREREQUISITE_OF/TESTS/COVERS。未自动同步或覆盖任何图数据。当前规划权威仍为SQL，不能把连接成功当作业务Neo4j集成通过。
- 开发库及.env哈希不变，未迁移/seed/bootstrap/重建；保留此前全部工作区修改，无提交推送。验收API和worker已停止，Neo4j正常运行；本轮完整浏览器端到端NOT RUN。
- 完整审计、schema、真实请求与状态见[Phase 1.6验收报告](PHASE16_ACCEPTANCE.md)及[原生调用链审计](PHASE16_AI_AUDIT.md)。本阶段为部分通过，不自动进入后续阶段。
## 持续引导式 OJ 教学 MVP（2026-10-24）

- 在原 `/chat`、DeepSeek、课程 RAG 和 OJ 侧栏内增量实现教学活动：策略选择、学生回答、理解检查、换讲法、提示等级、代码版本与真实后续评测。SQL 活动与步骤独立于正式掌握证据；幂等事件、乐观版本和处理租约防止重复或过期结果落地。
- 真实评测继续按原规则更新掌握度；额外记录站内帮助，形成性摘要提供给现有 teaching/goal_routes/动态调整上下文。教学对话不直接改分、写掌握度或改正式路线。完整修改方案必须按三级帮助记录。
- `0007` 仅新增两张表，已在独立临时 SQLite 上验证升级及原数据保留。当前开发数据库未迁移、未重建、未导入测试学生；启用新版本前按 README 执行 `python -m alembic upgrade head`。
- **MOCK PASS**：当前工作区后端相关隔离测试 164 项，其中新增教学活动测试 23 项；前端相关 8 个文件共 35 项。本次独立提交树另外复核后端 163 项、学伴前端 15 项及构建，均通过；原有未提交修改保留。Ruff、TypeScript 和 Vite build **PASS**；构建仍有原有大 chunk 提示。
- **PASS（真实）**：独立库仅复制实际课程目录，另建无历史测试账号；Chrome 完整执行编译错误→直接解释、逻辑错误→问题/换讲法→学生回答→理解检查→改代码→Judge0 Accepted→刷新恢复，未拦截 API 或伪造结果。最后一次正式记录 `56a5fc1883b94661b27efe8badbe16c7` / `63a0d753ef4d497d9295165c4905a4df` / `e901efe7c1354da79ac723e85c2e43b9`，分别为编译错误/答案错误/通过，浏览器测得约 10.90 / 16.09 / 11.96 秒，不能用来宣称性能优化。
- **PASS（真实）**：复用现有 `general_c_demo` 循环/累加器知识卡，在隔离工作台导入明确标记的“现有演示知识卡-循环.md”，硅基流动 BAAI/bge-m3 实际索引 3 块；真实 DeepSeek 反馈引用已检索原文，最后一次浏览器流程 4 条模型反馈均有合法课程引文。素材不是正式教材，未向开发库新增教材或图谱关系。
- 真实试跑曾出现提示指令冲突、非法字段、问题/动作不一致和非逐字回答引用，均未误记理解通过；已修复指令冲突，并对格式/引用精度/问题动作提供最多一次模型修复，仍需完整业务校验，否则明确规则反馈。网络/鉴权异常和越权证据引用不靠重试冒充成功。
- **BLOCKED（真实独立迁移）**：试点“累加到 N”存在相关真实题“质数判定”，但新测试学生必要先修证据不足，界面如实阻止启动迁移。另一真实题、未记录帮助的有效评测如何完成形成性迁移记录已在 `test_mock` 隔离测试验证，不计为真实迁移验收通过。当前题 Accepted 仍为 assisted，迁移仍为 not_checked。
- 尚未验证真实 PostgreSQL 并发与课堂学习增益；站内未记录提示不能证明没有站外帮助。开发库当前没有已发布课程文档索引，正式使用课程 RAG 仍需教师导入/审核实际资料。

## I0 + I1 课程编排与发布 MVP（2026-10-24）

- 复用既有 SQL Course、GraphNode/GraphEdge、Problem/Project/Resource/CourseDocument；新增 `course-ontology.v1` 严格合同、Section、稳定 ID、结构顺序、来源与可见范围。新增 0008 只创建课程草稿快照、审核记录和当前发布指针三张表。
- 教师工作台“课程编排”完成编辑→送审锁定→填写审核意见→通过/驳回→显式发布；发布事务重新核验当前课程版本、来源、真实资源及审核指纹。发布版不可直接编辑，重复发布旧版不会将其重新激活，历史节点与学习记录不删除。MVP 允许本课同一教师编排并审核，未实现双人会签或跨课共享知识授权。
- 学生知识图谱页读取已发布课程树与真实资源。统一课程范围已接入知识/题目读取、RAG、学伴、教学决策与路线候选；仅教师资源不进入学生检索或下载，草稿先修不参与正式规划。已引用题目/项目不可原位改写，文档可撤回但不能删除历史原件或改写知识归属。
- I0 **PASS（隔离迁移）**：临时 SQLite 从 0006→0007→0008，逐表逐行比较原有目录及 test_mock 评测、知识状态、掌握证据、已完成路径与对话记录；0007 新表为空，原记录保持。health 校验迁移版本、表和列；API/worker 阻止未就绪 schema，应用不会自动建表、stamp 或迁移。
- I1 **PASS（隔离 SQL/API）**：17 项新增后端测试覆盖单课编排发布、历史读取、跨课隔离、非法结构/循环/端点/资源/映射/来源、CAS、审核后资源变化、重复发布、资料权限/撤回，以及教师新题纳入下一发布版本时复用真实映射。发布后模拟 Judge0→有效证据→知识状态→路线→学伴上下文的现有链路通过，Judge0/Embedding 均标记 test_mock，不算真实服务验收。
- 工作区验证：原后端 **270 项通过**，补充新题发布用例和项目权限检查后，新课程相关 **17 项通过**，项目/评测相关 **18 项通过**；前端 **17 文件 / 66 项通过**（含新增 4 项教师送审/审核/发布、版本冲突、学生刷新读取及旧目录提示交互）；Ruff **PASS**；TypeScript + Vite build **PASS**。保留原有 Starlette/httpx 弃用提示与编辑器/图表大 chunk 提醒。
- **独立待提交树复核通过**：仅导出本轮审阅的提交内容、排除其他工作区改动后，后端课程/学伴/RAG/路线/管理/评测相关 **164 项通过**，前端 **14 文件 / 54 项通过**，Ruff、TypeScript 与 Vite build 通过。公开结果的隐私过滤也纳入本版，隐藏用例及其诊断引用、内部计时不进入学生结果；原有其他排队/部署/UI 改动未一并提交。
- I2 直接复用 `GET /api/v1/teacher/curriculum/schema`、`GET /teacher/courses/{course_id}/resource-catalog`、`POST /teacher/courses/{course_id}/editions`（origin=extraction_candidate）及同一套 edit/submit/review/publish。候选仅存 SQL 草稿；文档来源要求 revision、真实 locator 和逐字 quote。接口及边界见 [产品路线图](PRODUCT_ROADMAP.md#i1-操作入口与-i2-可复用合同)。未安装 Docling/LangExtract/openpyxl，未实现自动抽取或批量发布。
- **未部署**：现有开发库仍为 0006；未升级、重建、seed/bootstrap 或写入测试成绩，`.env` 未修改。启用新代码前必须先备份并取得迁移授权，再在 Miniconda cpatheval 环境、backend 目录执行 `python -m alembic upgrade head`（目标 0008）；本轮未执行该开发库命令。新版本在旧库返回 503 是保护性检查，不能标记已可在旧库运行。
- **NOT RUN**：本轮真实 Judge0/DeepSeek/Embedding/Neo4j、真实 PostgreSQL 并发、完整浏览器端到端及真实教师课堂试点；已有服务通过本轮隔离回归保护，但不继承为本轮真实 API 通过。I1 后续仍需共享知识授权、资源版本升级工具及规模化差异审核；Neo4j 投影、I2 导入和 I3 以后能力均未提前实施。

## I2 准备：DOCX 解析与用户原件归档（2026-10-25）

- 起点 `master / 78f12cf`，工作区干净。仅扩展文档解析、上传入口的格式选择、相关测试和文档；未改数据模型、API字段、审核发布、来源校验或知识图谱抽取算法，无新增依赖。未创建worktree或启动其他模块开发。
- `document_parser` 增加DOCX分支，专用OOXML读取器按主正文顺序提取标题、段落和表格行，保留单元格内段落、代码换行/缩进、制表符与符号。`page=null`，来源使用正文段落/表格行位置，沿用chunk_id及块内字符区间；不编造排版页码。标题识别支持标题样式、继承的大纲级别及有限文字模式。DOCX包限80MB声明解压量/2000文件项，拒绝DTD、重复包项、加密/损坏或无文字材料；原10MB/300块限制保持。
- 两份用户提供的真实文件按字节复制到 [test_materials/i2](../test_materials/i2/README.md)，SHA-256与Downloads原件一致。大纲 **78块**、循环教材 **158块**，均正常解析。样本正文自述为教学样例，不冒充正式学校文件；其中五道练习仅为题目草案。原文中的教学/抽取提示仅作为材料数据。本轮没有预编候选知识点、关系或正式题。
- **PASS（真实文件＋隔离API）**：两份原件分别完成解析、上传后原字节保存、重复上传复用、课程片段回读、教师原件下载与学生私有原件拒绝；段落/表格位置可用于现有SourceRef校验，错误字符区间拒绝。核对循环教材代码中的`#include`、换行、缩进、`%lld`和`\\n`，以及星号输出的多行结构；API用独立临时SQLite，未连接开发库、调用模型或建立向量索引。
- **PASS（隔离回归）**：Miniconda `cpatheval`，backend执行 `python -m pytest tests/test_docx_parser.py tests/test_course_rag.py tests/test_course_extraction.py tests/test_curriculum.py -k "not schema_0006_0007_head_preserves_rows_and_readiness" -o addopts="" -q`，**66 passed / 1 deselected**（新增16项DOCX/文本兼容检查，明确排除迁移用例）。原PDF真实页码/扫描失败、PPTX表格/标题、TXT及Markdown行号、GB18030/BOM兼容，以及现有抽取/审核发布回归通过；新增包限制、非法XML/DTD、长段覆盖、正文/嵌套表格顺序、修订和代码空白检查。既有模型相关回归使用`test_mock`，不计为真实AI验收。
- **PASS**：Ruff `check app seed tests`；前端`npm test` **19文件/72项**（补充DOCX选择与multipart文件名保留）；`npm run build` TypeScript/Vite成功。保留既有Starlette/httpx弃用及大chunk提示。原件hash、UTF-8/LF及Git差异在提交前复核。
- **边界/NOT RUN**：DOCX不提供渲染页码、字体/合并单元格版式或自动列表编号，不解析图片、公式、文本框、页眉页脚、批注或外部链接目标；修订取插入文字并跳过删除文字且提示核对。未进行Word页面渲染/视觉验收、真实浏览器端到端、真实AI知识图谱抽取/跨文档合并、DeepSeek/Embedding/Judge0/Neo4j调用或部署。未执行数据库迁移/bootstrap/seed到开发库，未改`.env`、成绩/掌握度/路线。后续真实I2抽取仍须另行执行契约验收，不能以本轮解析通过代替。

## I2 后端契约补强：同课映射、撤回兼容与来源/目录/并发测试（2026-10-25）

- 基线 `feature/i2-backend / cef974e`（未合并 master）。仅修改 `backend/app/api/materials.py`，新增 `backend/tests/test_i2_contract_decisions.py` 与本节记录；未改数据模型、Alembic、发布器、前端或审核系统，未新增依赖或迁移开发库。
- 上传与资料 PUT 的知识映射改用 `course_scope.knowledge_ids(db,user,[course_id])` 做同课程成员校验：空数组合法，未知/外课ID统一 422“关联知识点不存在或不属于本课程”且不回显该ID；多课教师与管理员同样不能跨课标记。已有发布版以发布节点为成员基线，legacy 沿用原课程范围兼容查询；同课同hash重复上传仍返回原文档，不改写既有映射。
- 撤回兼容：`published=false` 且提交映射与服务器当前值相同时跳过成员校验，即使历史映射不规范也可紧急撤回；`published=true` 或映射变更时始终校验。变更已被发布版引用的映射仍由 `protect_resource` 返回 409。
- 新增 14 项隔离测试（`test_mock` 模型/Embedding，临时 SQLite）：跨课上传/PUT 与发布版成员基线；重复上传复用（同课同hash异名、异课）及并发唯一冲突 409；发布版引用文档的撤回/改映射/再发布；纯目录(outline)输出 502 且不建草稿、含知识点的 outline 通过；同词多处引文取首个精确 span 并可送审，locator/chunk/span/修订不匹配分别 422/409（含 DB `updated_at` ISO 兼容路径）；同 `event_key` 重排选块复用且保留 `in_review` 状态、发布后基线变化 409；模型等待期间另一请求先落库时经课程锁与二次查询收敛为同一草稿（模型可被调用两次）、资料 hash/块内容/课程基线变化返回 409 且不落半批。
- **PASS（隔离）**：Miniconda `cpatheval`，backend 全量 `python -m pytest -k "not schema_0006_0007_head_preserves_rows_and_readiness" -o addopts="" -q` → **311 passed / 1 deselected**；契约指定四文件回归 80 passed / 1 deselected；Ruff `check app seed tests` PASS。保留既有 Starlette/httpx 弃用提示。
- **NOT RUN / 未解决**：未运行迁移保留用例、未连接开发库、未执行 bootstrap/seed/迁移；未调用真实 DeepSeek/Embedding/Judge0/Neo4j，未做浏览器或真实单章端到端。并发用例是进程内服务层模拟，不承诺多进程/SQLite 争锁或模型 exactly-once。SQLite 下 `SourceRef.revision` 使用 API 返回的带时区 `updated_at` 与 `curriculum.source_valid` 的 naive `isoformat()` 不一致（PostgreSQL 应一致）；`services/curriculum.py` 属 Codex 单一编辑范围，本轮未改。


## 第一阶段：工程基线修复（2026-10-30，未提交/未推送）

- **范围与保护**：以 `master / 0b19717b8704f97c26b1bb9f28b68df5281ff5ea` 开始，本地领先已知 origin/master 8 个提交。核对全部 7 个 worktree 和分支，其他 6 个 worktree 干净且未改动。原有 41 个已修改文件和 27 个未跟踪文件均先在独立临时目录备份并记录 SHA-256；只在原有 schemas.py、routes.py 和本文件内容之上追加本轮必要变更，其他已有修改保留。不执行 reset、clean、rebase、强推、提交、推送或合并；不修改 .env，不修改前端、RAG、Judge0、掌握度或路径算法，不运行演示初始化。
- **请求兼容性**：ChatInput 仅在 course_id 为 None 时省略该新增字段，保留全部旧字段及其原默认值；非空课程范围仍参与序列化和指纹。没有用 exclude_none/exclude_unset 改写旧请求，也没有降低旧测试断言。覆盖缺省和显式 null、普通 Chat 和 guided 的旧序列化、旧 guided 指纹/持久化回复重放、同 ID 改内容或课程仍 409、重放不追加消息或再次调用模型、旧普通会话历史续聊和 TutorContext revision。普通 Chat 原本不具备的请求幂等机制未在本阶段扩展。
- **课程权限**：教师 overview、学生详情、CSV 的提交查询按 Problem.course_id 限定教师可管理课程，知识状态取学生可见状态与教师课程知识范围的交集；保持管理员、另一教师、空班级与学生角色限制。知识历史接口增加课程/当前发布知识可见性检查，外课、已移出发布范围或退课后的节点返回 404。全部使用现有课程授权服务，不修改学习算法。
- **回归证据**：新增两个测试文件共 16 项。修复前 14 项失败、2 项通过，成功复现原缺陷；修复后连同原有小节学伴测试 24 项通过。最终完整 Pytest 为 **417 passed / 1 warning，296.29s**；Ruff、git diff --check 通过。原有失败的 test_lesson_projection_size_and_old_contract_compatibility 原断言保持不变并通过。模型响应均明确为隔离 test_mock，不能当作真实 AI 服务验收。
- **前端保护性检查**：未修改任何前端文件；完整 Vitest **33 files / 215 passed**，TypeScript 检查与 Vite 构建通过。构建输出至系统临时目录，没有覆盖原 dist。保留已有测试夹具 duplicate key / undefined query 提示及大 chunk 警告，不在本轮扩展修复。
- **真实数据库状态**：只读查询实际开发库 `backend/cpatheval.db`，仍为 **0008**；代码单一 head 为 **0010**。未迁移、stamp、初始化或修改开发库。前后 .env SHA-256 均为 `01a0663a53d0c0d31ce4f4cc7aa060e0a1ba6b4ae97719015b2f17434e9617b7`，开发库 SHA-256 均为 `711eeb56222361ae3412c56caca3fe629c9126151db99ed0cc97a72e8d799607`。
- **迁移验证**：全新空白库真实执行 0008→0009→0010；另从开发库通过 mode=ro SQLite backup 建立全新隔离副本，执行相同升级。没有导入演示数据。副本原有 **33 张业务表、2614 行**在两个升级节点的完整行内容摘要与列清单均保持一致；新增 problem_drafts、problem_validations、course_learning_progress 为空。逐项核对新增表的列类型/nullable、主键、唯一约束、外键、检查约束、索引与 SQLAlchemy 模型一致，schema_status.ready=true、integrity_check=ok、foreign_key_check 为空。
- **真实启动与核心 API**：以禁用 .env 加载、无外部服务凭据的独立 Uvicorn 进程启动隔离后端，未注入应用 dependency override 或网络 mock。完成 **33 项真实 HTTP 检查**：0008 的 health/auth 503、0010 的健康状态、401/403/404/422 边界、课程、题库、知识/图谱、学习状态/路径/报告、历史、项目、教师概览/CSV/学生详情、草稿表读取和退出失效。资料列表缺少必填 course_id 返回 422，补充参数后 200。对复制的既有教师/学生仅签发临时验收会话，不新增账号、不重置密码；会话在验收后移除，HTTP 副本全部业务表行摘要恢复到迁移后状态。未通过密码登录或真实 AI/Embedding/Judge0 调用冒充这些检查；密码登录由完整 API 测试套件覆盖。
- **证据与剩余限制**：[数据库与 HTTP 明细](../outputs/engineering-baseline-20261030-n28hwq_h/database-validation.json)、[隔离验证脚本](../outputs/engineering-baseline-20261030-n28hwq_h/verify_database.py)、[初始文件清单](../outputs/engineering-baseline-20261030-n28hwq_h/baseline.json)。独立副本、初始文件备份保留在 `C:/Users/30269/AppData/Local/Temp/cpatheval-stage1-n28hwq_h`。实际开发库继续为 0008，因此当前代码直接连接它仍会被结构检查拒绝；本轮不宣称真实开发环境已部署或外部服务/完整课程业务链已验收。不进入下一阶段。


## 第三阶段 3.1：前端布局与路由（2026-10-30，未提交/未推送）

建立教师/学生独立布局与嵌套路由，复用现有真实业务页；教师旧 workspace 链接兼容，课程/版本上下文、切课隔离及 OJ 来源保留。原 215 项前端用例保留，新增 20 项，合计 235 项通过；TypeScript/Vite build、完整 422 项 Pytest、Ruff 应用范围及 diff 检查通过。

浏览器使用第二阶段真实演示数据的内存副本，磁盘开发库、演示库、.env 和后端代码均未改动。已验教师旧链接/版本刷新、学生小节/OJ/聊天导航及 390px 布局；双课边界属于 test_mock 回归，本轮未重验 AI/Embedding/Judge0 执行。范围、截图、完整文件清单和剩余问题见 [3.1 验收记录](STAGE31_FRONTEND_SHELL_ACCEPTANCE_20261030.md)。停止在 3.1，等待下一阶段指令。


## 2026-10-30：第三阶段 3.2 教师资料与知识工作台

- 在已有 3.1 工作区上实现独立资料列表/上传、真实原文侧面板、片段抽取、候选审核、已发布图谱及课程/小节编排定位；保留原接口、来源校验、整批候选处置与审核发布流程。
- 隔离副本真实检查原课 4 份资料（13 块 / 13 向量）、历史抽取来源及已发布 24 知识点 / 9 关系；真实检索预览返回来源。私有临时验收课真实上传 2 块并索引、AI 生成 1 章 / 6 知识点 / 1 关系、教师核对整批保存后进入编排。桌面与 390px 已实际操作。
- **未全链路通过：原含正文 V8 课程新增抽取时，LLM HTTP 200 后应用返回 409，候选未保存。** 基线复制并追加节点触发旧正文生成上下文校验；本轮没有改后端或绕过保护。前端显示真实失败、保留片段并提供历史审核入口，不自动重复调用。私有空课程的成功不替代此阻断验收。
- 两次 deepseek-flash、两次 BAAI/bge-m3 均真实 HTTP 200；usage 保守成本估算约 0.01853 元，低于授权 2 元。没有再次调用 Judge0、伪造学习成绩或重建原全部向量。
- 验收：Vitest 246 项（原 235 + 新 11）通过；TypeScript 与 build 通过；完整 Pytest 422 项通过；Ruff app/tests/seed/tools 与 git diff --check 通过。保留已有大包、弃用及部分测试 fixture 重复 key 提示。
- 开发数据库、源演示数据库及 .env 未修改；仅使用 outputs/stage32-workbench-20261030/workbench.db，无迁移、无提交推送合并。详细文件、截图路径、API 结果和未验收范围见 [3.2 验收记录](STAGE32_TEACHER_KNOWLEDGE_WORKBENCH_20261030.md)。


## 2026-10-30：3.2 原 V8 正文课程新增知识抽取 409 修复

- 已定位为 I2/I3 集成实现错误，而非前端基线传递错误或真实并发冲突：抽取服务自动扩展既有资料 ResourceBinding.knowledge_ids，改变了继承正文的生成上下文；原 V8 六节正文在修改前均可通过完整指纹校验。
- 最小修复仅在 course_extraction.py：正文生成记录引用的旧资料绑定保持不变，新节点/关系保留原文出处，返回关联需教师明确处理的警告；未放宽材料、上下文、发布基线、审核或发布校验。新文档和未被正文引用的映射继续原逻辑。前端成果未修改。
- 新增 test_extraction_with_lessons.py 的 6 项回归；同一成功用例在修复前代码中复现原 409。相关后端 36 项、完整 Pytest 428 项、Ruff app/tests/seed/tools、git diff --check 通过；前端 246 项及 TypeScript/build 通过。
- 新隔离库 outputs/stage32-extraction-fix-20261030/acceptance.db 上，原演示 V8 真实 AI 抽取 201，V9 候选 172e8fce2d874678b318ccdad6d4e6ea；逐字核对后 5 节点合并、1 关系保留，候选保存、送审和审核均 200，当前为 approved/revision=3，未发布。发布指针仍为 V8，六节正文及活动生成记录完整保留。
- 真正旧发布版、旧材料、旧审核修订号及实际小节上下文变更仍 409；未审核送审仍 422。新增真实 deepseek-flash 仅 1 次，本次 usage 保守估算 0.009648 元，连同上轮累计 0.028178 元，低于授权 2 元；未调用 Embedding/Judge0。
- 未修改开发数据库、.env 或旧演示源库，无迁移，无提交、推送、合并。完整请求/响应、日志、原因差异、测试结果及语义边界见 [V8 抽取修复验收](STAGE32_EXTRACTION_V8_FIX_20261030.md)。本轮未开展 3.3。


## 2026-10-31：3.3-A 代表性页面视觉重构

- 实际读取 LearnHouse DashboardHome/DashLeftMenu、Open edX CourseOutline/CoursewareContainer，并检查仓库界面图；采用深色空间导航、中性内容画布、课程封面、按章目录与真实进度分层。React/Vite/TypeScript 无迁移、无新增依赖。
- 新建设计 token 与 Studio 组件，完成教师首页、资料与知识构建工作台、学生课程首页及小节学习的布局与交互改造；保留真实 API、原五类正文、引用、版本、权限、保存和候选审核发布保护。
- 第二阶段真实课程的隔离副本实测：4 份资料/13 块/4 份索引就绪、原文行号和搜索、V9 候选来源、审核到编排回跳、V8 学生目录与五类正文、既有 AI 历史及来源、目录跳转/后退/刷新。桌面及 390px 无页面横向溢出。未执行新上传/生成/审核写入/发布/评测；模型、Embedding、Judge0 新调用为 0，不把历史记录展示当作本轮服务生成验收。
- 完整 Vitest 250 项（保留原 246 + 新 4）、TypeScript/生产构建、完整 Pytest 428 项、Ruff app/tests/seed/tools 和 git diff --check 通过；保留既有大 chunk、Starlette/httpx 弃用及 favicon 404 提示。
- .env、开发数据库、三个源演示库和后端代码未变；仅 UI 副本可记录学习位置，无迁移、无提交推送合并。完整修改清单、设计对应关系、规范及边界见 [3.3-A 设计与验收](STAGE33A_UI_DESIGN_20261031.md)。前后及移动截图对照为 outputs/stage33a-ui-20261030/visual-review.html。其他业务页面布局尚待逐页迁移，本轮停止在样板范围。


## 2026-10-31：3.3-B 教师课程编辑与发布工作台

- 沿用 3.3-A Studio token，整合顶部版本/保存/发布、左侧章节小节知识点目录、中间结构或逐块正文编辑、右侧知识/来源/资源属性；保留既有 API、I3 提案、候选审核、引用与版本恢复通道。按用户后续要求仅以 2560×1600 作为本轮桌面验收分辨率。
- 本地未保存正文可跨小节保留及刷新后明确恢复，旧 revision/content_revision 不自动升级；结构与正文写入互斥，离开提醒、409 保留输入、回读及明确采用服务器流程保留。修复切换版本残留节点属性与旧成功提示的问题。
- 真实隔离库 authoring.db 上查看 V8/V9 与历史 AI 提案；六节 V8 正文各五类内容均可读且只读。新建 V10 草稿，正文保存 200（正文 r3→r4），结构保存 200，另一请求更新后旧保存真实 409，核对与明确采用服务器成功。两个学生仍读 V8，指定 V9/V10 均 409。V8/V9 整行记录与源库一致，正式指针不变。
- 发布核对读取真实资料、资源、分页题目验证标记与选课统计。18 题有历史发布验证标记，但当前验证指纹与每名学生对未发布版资源准入不能可靠确认，页面显示“无法确认”。显式确认弹窗取消后无发布请求；未执行 V9 最终发布，新 AI/Embedding/Judge0 调用为 0。
- 完整 Vitest 260 项（保留原 250 + 新 10）、TypeScript/生产构建、完整 Pytest 428 项、Ruff app/tests/seed/tools、git diff --check 通过；保留现有大 chunk、弃用与 favicon 提示。
- 后端、学生端、题目管理、.env、开发库及源演示库未修改，无迁移、提交、推送、合并。详细文件、实际操作与未验收边界见 [3.3-B 验收记录](STAGE33B_TEACHER_AUTHORING_20261031.md)，截图入口 outputs/stage33b-authoring-20261031/visual-review.html。


## 2026-10-31：3.4-A 多题型题库管理

- 先审计原 ProblemDraft/TestCase/Judge0/Practice，再增量加入单选、多选、判断、填空及客观作答独立记录。复用课程权限、知识点、原编程编辑和真实评测，未改变原掌握度、路径或评分算法。
- 教师题型入口、独立编辑器、草稿/明确发布/发布后只读/复制新草稿；客观题 JSON 与编程用例 JSON 均先真实服务器预览检查，再明确确认保存。前者只新增草稿，后者只追加旧编程草稿且使旧验证失效。学生统一练习入口保留原 OJ，并支持四类客观题的后端确定性判分、提交后答案解析和本人结果回读。
- 仅从3.3B源库只读backup到 outputs/stage34a-question-bank-20261031/question-bank.db，验证0010→0011；所有旧表全行一致，新表初始为空。开发库及全部源演示库未迁移、未修改，.env未变。代码要求0011，开发库仍0008，不能声称可直接使用新题库。
- 真实浏览器2560×1600：教师手工创建并发布1题，真实JSON导入4种题共4题，再逐题显式发布；编程JSON从1例追加至4例。标准解真实Judge0验证4/4；仅在本轮副本新建、审核发布V11绑定新题，V8/V9原记录及六节正文保留，源库正式版本仍V8。
- 两个学生真实HTTP与浏览器验证：四题型均100，多选漏选0、填空部分正确50；学生编程API及Monaco正式提交两次均真实Judge0 Accepted/100，共12个真实用例执行（含标准解4例）。无LLM或Embedding新增调用，无宿主机执行，无mock服务冒充验收。未发布404、教师私有403、他人作答404、旧版409、提交前答案隔离和隐藏用例保护通过。
- 全量Pytest457（原428+新29）、Ruff app/tests/seed/tools、全量Vitest270（原260+新10）、TypeScript与生产构建、git diff --check通过；未修改原测试。保留既有大chunk与Starlette/httpx弃用提示。
- 客观题目前发布到课程题库，不写课程正文resource_link，不纳入原编程掌握度/路径/学情报告，已发布题修改需复制新草稿；未扩展考试计次、限时、撤回、删除。完整修改清单、真实API结果与边界见 [3.4-A验收记录](STAGE34A_QUESTION_BANK_ACCEPTANCE_20261031.md)。

## 2026-11-01：3.4-B 教师学情分析工作台

- 基于 `checkpoint/cpatheval-3.4a` 创建 `feature/3.4b-analytics`，增量扩展既有教师 overview/学生详情/CSV；没有改动掌握度更新、MasteryEvidence 或动态学习路径算法。
- 后端按课程和学生执行教师权限范围过滤，分别聚合 `objective_attempts` 与编程 `submissions`/`submission_test_results`；客观题返回四种题型正确率、平均分、错题及知识点关联，编程返回 Judge0 状态、得分、用例状态、诊断和知识点统计。学生详情提供客观题与编程历史时间线；隐藏用例不返回输入、期望值或输出。
- 前端教师班级学情页增加课程/学生筛选、客观题/编程分轨概览、题型正确率图、Judge0 状态图、知识点关联、错题分布、学生详情和阅读进度，延续现有 LearnHouse/Open edX 风格。
- 隔离验收库 `outputs/analytics-acceptance-20261101/analytics.db` 从 3.4-A 验收库只读 backup，迁移版本 `0011`；真实浏览器读取 11 条客观题作答、5 条 Judge0 提交，完成课程/学生筛选、学生详情和跨教师课程权限验证。截图见 `teacher-analytics-overview.png` 与 `teacher-analytics-detail.png`。
- 后端 `pytest` 全量、Ruff、前端 Vitest、TypeScript 与生产构建均通过；浏览器验收保留现有 Playwright/浏览器 console 的既有提示，未调用新的外部服务。未修改 `.env`、原开发数据库或 3.4-A 源库。

## 2026-11-01：3.5-A 学生端产品化改造

- 保留 3.4-B 检查点 `ac18921`，从 `checkpoint/cpatheval-3.4b` 创建 `feature/3.5a-student-product`；学生首页、课程学习中心、正文来源、AI 学伴、练习、路径与报告继续复用既有真实接口和业务逻辑。
- `/learning/report` 增加学生本人可见的客观题汇总与历史作答，按题型、正确率、平均分和知识点展示；前端学习报告新增客观题独立记录表，明确不计入编程掌握度或动态学习路径。
- 课程首页学习工具区补充学习路径和学习报告入口，保留课程版本、阅读进度、继续学习、知识图谱、编程题和客观题入口；AI 学伴沿用课程上下文、会话历史和真实 RAG 来源展示。
- 隔离库 `outputs/analytics-acceptance-20261101/analytics.db`（0011）真实桌面浏览器验收：学生首页课程/路径/继续学习、课程首页阅读进度与工具入口、学习报告客观题记录、课程上下文 AI 学伴及 RAG 来源、编程/客观题练习入口均通过。截图见 `outputs/3.5a-acceptance-20261101/`。
- 未修改评分、掌握度、路径算法、`.env` 或原开发数据库；不要求 390px 窄屏验收。本轮继续保留既有 Starlette/httpx 弃用、浏览器 console 提示与前端大 chunk 提示。

## 2026-11-02：3.5-B 真实教学业务闭环验收

- **PASS**：在 `feature/3.5b-workflow-acceptance`、基线 `a516841` 上完成真实桌面闭环。新建干净隔离库 `outputs/stage35b-workflow-20261102/acceptance.db`，仅迁移该库；原开发库和 `.env` 前后哈希一致，保留全部原有 worktree 与 `output/`。
- **PASS**：Stanford《Essential C》29 页真实 PDF 解析为 68 块并建立 Embedding 索引；AI 知识候选经教师处置，V1 目录与 V2 正文分别审核发布。主课 V2 含五类正文、资料引文、知识关系及经过真实 Judge0 验证的编程题；另完成非空 AI 关系专项抽取与人工保留/舍弃。
- **PASS**：学生两轮真实 AI/RAG 问答及历史、原件下载、图谱、9 块阅读记录、Judge0 正式提交 100 分、单选正确/错误判分、请求幂等及跨学生权限；同目标下无编程证据学生 3 项路径任务，通过学生 0 项待完成任务。教师学情正确回读 1 次编程通过、2 次客观作答及已阅 1/1。没有预置假成绩，客观题与阅读/聊天不增加编程掌握度证据。
- **PASS**：最小修复官方 DeepSeek 默认思考耗尽输出额度、英文抽取目录提示歧义、资料既有绑定访问范围、首次正文生成基线提示、阅读摘要缓存及已规划空路径提示；评分、掌握度、路径算法和冻结迁移均未修改。
- **PASS**：真实请求单列：BAAI/bge-m3 7 次、deepseek-flash 9 次、原配置 deepseek-chat 兼容探针 1 次；初始 4 次模型业务失败如实保留。Judge0 共 8 次用例/自测执行。保守费用预留估算 0.761147 元，流式精确 usage 与账单未采集，不冒充精确扣费。
- **PASS**：最终 Pytest 467、Ruff、Vitest 273（39 文件）、TypeScript、生产构建及 diff 检查。模拟测试与上述真实调用分开记录；保留 Starlette/httpx 弃用及既有大 chunk 提示。
- **NOT_RUN**：390px、其他格式新上传、多选/判断/填空新增真实浏览器作答、真实外部故障注入及新的自然语言 AI 路线生成。本轮完整结果、修复清单、费用边界和桌面截图见 [3.5-B 闭环验收报告](STAGE35B_WORKFLOW_ACCEPTANCE.md)。仅交付当前 Gitee 验收开发分支，不合并 master，不进入下一阶段。

## 2026-11-02：3.5-C1-A 全文分析与课程知识工作区

- **PASS**：从 `26b2187` 建立 `feature/3.5c1a-fullbook-workspace`。阅读固定提交的DeepTutor Books实际源码，先形成对照设计；复用FastAPI、SQLAlchemy、既有worker和React工作台，未引入Redis/Celery、多Agent或RAG2改造。
- **PASS**：新增持久化全文任务、批次、候选及调用账本；全部文档分块自动拆批归集到同一工作区。支持进度、暂停继续、重启恢复、失败单批重试、提示词显式升级、调用检查点及保守预算；完成批次不重调模型。候选来源逐字核验，教师编辑/合并保护、审核门槛与版本化规划输入导出通过。
- **PASS**：新隔离库迁移0012，真实Stanford《Essential C》29页→68块/50,812字符→9批，全部处理。证据覆盖60/68（88.235%），另外8块无独立候选原因可追溯。自动同名合并0、跨批已知节点复用1、教师语义合并4组；原105知识点/43关系经审核保留92知识点/18关系（其中1条明确先修），另有32章主题和9节主题。处理覆盖100%不等于知识召回完整。
- **PASS**：27次真实deepseek-flash请求，26次有usage，1次HTTP400未知usage；输入110,130/输出63,241 Token，有回执估算1.089282元，加未知预留0.104568元，共1.193850元，低于3元。18次历史失败均保留，最终9批成功，不冒充一次成功或精确账单。新增Embedding/Judge0调用均0。
- **PASS**：完整Pytest491（新增24）、全库Ruff、Vitest280（40文件，新增7）、TypeScript及生产构建。首次高负载前端全量1例旧用例超时，单独重跑6/6及2-worker全量280通过，未放宽测试。1440×1000真实Chrome完成上传、恢复、来源、合并、审核、409输入保护与导出。
- **PASS**：`.env`、原开发库哈希一致，正式seed图565节点/1102边字段一致；原课程、评分/掌握度/路径、OJ业务及冻结迁移未修改，仅Judge0探针拆分import以通过既有Ruff错误。全部任务结束后停止本轮成课worker，保留隔离现场。
- **NOT_RUN**：正式目录规划与全部正文生成、候选发布至Neo4j、专家召回评估、390px、真实付费调用中途kill、生产部署/大规模多文档性能。本轮输出为审核知识工作区，教师审核仍不可省略。设计、精确数据、文件清单、截图与限制见 [3.5-C1-A验收报告](STAGE35C1A_ACCEPTANCE.md)。完成本阶段后停止，不自动进入后续阶段。

## 2026-11-03：3.5-C1-B AI自动课程规划

- **PASS**：基于850da1a建立 `feature/3.5c1b-course-planning`；实际参考DeepTutor大纲合成/确认源码，复用C1-A的reviewed知识、LLM适配器、SQL及现有worker模型线程。新增独立规划/调用表及0013迁移，不重新上传或抽取教材，不改RAG、OJ、评分、掌握度或学习路径算法。
- **PASS**：真实Stanford《Essential C》29页/68块的92点、18关系直接输入。首提案6章23节只分配91/92，校验阻止确认；带具体遗漏反馈重新生成后92/92。教师最终确认6章23节、92个唯一知识、0未分配；96条知识来源范围及页码逐条匹配。只以1条必要先修约束顺序，17条普通关联不升格。
- **PASS**：可编辑课程/章/节/目标、重排、跨章移动小节、跨节移动/排序知识、拆分/合并章节。真实3次实质编辑保存、2次并发核对同内容保存；刷新恢复、旧修订409保留输入、明确采用服务器版本清除旧错误、确认冻结及浏览器导出均通过。
- **PASS**：3次真实deepseek-flash调用，输入33,818/输出8,412 Token，累计保守估算0.202398元，usage均可得，无未知预留，未核验提供商账单。第三份独立提案6章22节、92/92；原教师提案内容与再生成前完全一致，最终仍明确确认教师目录。新增Embedding/Judge0/知识抽取调用均0。
- **PASS**：完整Pytest510（新增19）、全库Ruff、Vitest286（41文件，新增6）、TypeScript与生产构建；1440×1000真实Chrome验收。保留既有弃用及大chunk提示。迁移只在C1-A只读backup的新隔离副本及临时测试库验证；.env、开发库、C1-A源库hash不变，42张原业务表所有行不变（真实登录会话单列）。
- **NOT_RUN**：正文批量生成、正式课程版本物化/发布、专家金标准课程质量、390px、真实付费调用中途kill及生产/大规模部署。本轮确认导出course-plan.v1及兼容course-ontology.v2的目录输入，lessons仍为空；没有自动发布。完整数据、代码清单、费用、截图和边界见 [3.5-C1-B验收报告](STAGE35C1B_ACCEPTANCE.md)。完成后停止，不进入下一阶段。

## 2026-11-04：3.6-B2 AI 学伴产品体验重构

- **PASS**：在 `feature/3.6-product-ux`（B1 审计分支）完成第二阶段。新建 `components/tutor/` 展示适配层（TutorReplyView、CitationList、TutorErrorNotice、AnswerMarkdown、displayModel），三个学伴入口（AI 聊天页/课程小节/编程工作台）统一复用；后端、RAG、评分、掌握度与路径算法零改动。
- **PASS**：回答正文与状态分离——llm 轮次正文优先取持久化 `validated_output.feedback.text`，依据徽标取 `course_answer_status`，假设收进折叠区；rules 轮次剥离已知状态行；失败轮次（model_error/warning）不再伪装成正常回答，改显示学生可读提示 + 重试入口，原始报错收进折叠「技术详情」。历史旧消息回退 content 渲染，既有会话兼容。
- **PASS**：引用默认折叠为「参考了 N 处教材依据」，展开见真实文档名、页码与核验原文，保留下载；未被引用的检索片段、资源缺口与内部诊断默认隐藏。工作台隐藏原始资源 ID 与内部状态（活动详情折叠、GuidanceNote 不再直出 ID），保留代码上下文、提示等级与评测分析能力。
- **PASS**：Pytest 531、Ruff、Vitest 302（新增 8 个 test_mock 组件测试、更新 2 个断言）、TypeScript 与生产构建全部通过。
- **PARTIAL（如实记录）**：真实桌面浏览器 + 隔离库（B1 审计副本）验收 9 项：失败提示/重试安全/三入口一致/两轮上下文/无内部信息泄漏/历史恢复等 8 项 PASS；**真实成功回答路径未能验证**——本轮 9 次真实 Qwen 调用全部因模型输出超限降级（provider_unavailable），根因是 A 线未提交修复的 `max_output_tokens` 限制，非展示层问题，成功路径待 A 线修复后复验，未用 Mock 冒充。已知边界：失败轮次重发会在服务端新增一轮（A 线提案 3 的 request_id 幂等落地前无法消除，客户端已保证无重复/幽灵消息）。
- **PASS**：A 线零覆盖——`chat.py`/`tutor_contract.py`/`materials.py`/`llm.py`/`adapters/*`/`CourseSources.tsx`/`AnswerText.tsx` 未改动；正文/状态解耦、warning 双段化、非 guided 重试幂等、evidence 瘦身四项接口提案已写入 [STAGE36B_B2_TUTOR_INTERFACE_PROPOSAL.md](STAGE36B_B2_TUTOR_INTERFACE_PROPOSAL.md) 待 A 线确认字段。
- **NOT_RUN**：知识图谱重构（B3）、教师工作台与学生空间其余审计项、390px；成功路径复验与重试幂等依赖 A 线。完整文件清单、错误文案映射、截图（`backend/outputs/stage36b-b2/` 01–05）与限制见 [B2 实施记录](STAGE36B_B2_IMPLEMENTATION.md)。不合并 master，不进入 B3。

## 2026-11-05：3.6.1 P0 审计与 P1 可用性收口

> 复核纠正：该节中的“Embedding 索引完成 / Judge0 已配置”不是本轮独立调用成功证据；地图已有节点关系与来源详情，不应据概览认定功能缺失。以 `STAGE361_AUDIT.md` 的纠正及下节实测为准。

- **PASS**：P0 在 `codex/3.6-release`（`7b061b7`）上完成现场审计。验收库复制到 `backend/outputs/stage361-20261105/acceptance.db`（原库 SHA-256 `5AB3D23F…9FA13`），未改 `.env`、开发库与历史课程版本。真实服务探测：DeepSeek 普通问答 6.8 秒成功、Embedding 索引完成、Judge0 已配置；reranker 未配置，本阶段不启用。
- **PASS**：教师/学生各 7–8 个页面桌面 Chromium 走查。确认断点：内部 chunk ID 进入学生回答正文；发布核对不检查练习覆盖（23 节仅 1 节有练习）；教师页残留 `COURSE STUDIO`/`PROPERTIES`/`RELEASE` 与 `V2/r5/原始版本 ID`；本节客观题入口缺少说明；知识地图只画目录归属。完整清单见 [STAGE361_AUDIT.md](STAGE361_AUDIT.md)。
- **PASS**：P1 修复上述可见问题：移除内部 ID（展示层 + 提示词）、术语与版本语境中文化、发布核对新增“练习覆盖”、本节练习空状态、修复既有 Vitest 失败。Pytest 623 项全量无失败、Ruff 通过、Vitest 46 文件/314 项通过、TypeScript 与生产构建通过。
- **NOT_RUN**：知识地图关系与来源展示（P4）、知识点命名整理（P4）、合同失败保留与引用语义一致性（P3）、全局异常堆栈与 ErrorBox 重试（P5）、真实 Judge0 提交与批量正文生成（P6）。详见 [P1 实施记录](STAGE361_P1.md)。不合并 master。

## 2026-11-05：3.6.1 P1-B 教师流程与使用可靠性

- **PASS**：统一资料 → 内容 → 题目 → 发布主线；AI 工具可选，URL 恢复位置，只挂载当前工作台。新增课程下一步提示、草稿离开保护、目录本地恢复、晚到编辑器请求卸载保护，发布覆盖统计完整分页且排除私有/无效映射。
- **PASS**：修复上一轮回答清理压缩代码缩进/段落问题、地图换课复用旧画布问题；保留历史项目说明但移除死链。不以共同关键词冒充语义验证，不自动跨课程绑题。
- **PASS**：有窗口 Chromium 1440×1000，隔离副本真实走完建课下一步、草稿离开取消与恢复、工具刷新/前进后退、发布检查→本课题目、历史问答格式复验。抓到晚到回调跳回旧编辑器后已修复并全组复验，前端未捕获异常 0 个。
- **PASS**：Pytest 623；Vitest 47 文件 / 328 项；Ruff、TypeScript、生产构建通过。未改 `.env`、开发库、历史版本或学习记录，副本历史行与源库逐行核对不变。详情见 [P1-B 记录](STAGE361_P1B_WORKFLOW.md)。
- **NOT_RUN**：本轮没有新的 LLM、Embedding、Judge0 调用；完整教师建课发布、学生作答/编程评测及外部故障恢复尚未完成，不宣称已达到“正式可用版”最终验收。不合并 master，不删除分支/worktree。
