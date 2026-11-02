# 3.5-C1-A：DeepTutor 对照设计

研究日期：2026-11-02；CPathEval 基线 `26b2187`。DeepTutor 源码固定到 `f7aed0744c36c5afef16a4261c31ebee1208cac2`，不直接移植其代码和技术栈。

## 实际源码结论

| DeepTutor 源码 | 真实机制 | CPathEval 的采用方式 |
|---|---|---|
| [BookEngine](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/engine.py#L560) | create_book → confirm_proposal → 来源探索、SpineSynthesizer → confirm_spine → 章节 page shells → 后台编译；大纲确认是独立阶段 | 资料选择 → 全文分析 → 知识审核 → 课程规划准备。本阶段止于审核通过的知识工作区，不自动发布或生成全部正文 |
| [SourceExplorer](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/agents/source_explorer.py#L187) | 设计查询、检索多个来源、去重、汇总 ExplorationReport；`_dedupe_and_clip` 最多保留96块，不能据此声称遍历整本教材 | 不复制有限召回策略；读取所选文档的全部 DocumentChunk，按8块/8000字符自动拆批，保存完整分块及处理状态，不修改 RAG |
| [SpineSynthesizer](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/agents/spine_synthesizer.py#L119) | 草案→评议→修订，汇总章节、概念图、学习目标和来源锚点 | 本阶段先汇总章节、知识与带证据关系；严格教师审核门槛，整体课程规划和正文留待后续，避免增加本阶段模型轮次 |
| [BookStorage](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/storage.py#L98) | manifest/spine/page/progress 分开保存，以原子文件替换写入；代码明确依赖单进程同步写入假设 | 使用已有 SQLAlchemy、Alembic 与数据库事务；工作区、批次、候选和调用账本分表，不塞进有1MiB限制的 CourseEdition.payload |
| [暂停与恢复](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/engine.py#L1030) | 先持久化暂停，再停止后台任务；resume 重新排队未完成章节，保留 READY；手动暂停不会因打开页面自动恢复 | SQL 状态和 lease 领取，已成功批次不可重新领取；暂停停止领取新批次，正在进行的调用完成后安全保存。异常中断的外部调用标记结果未知、保留费用预留，由教师明确重试，不能虚称远端恰好一次 |
| [后台编译](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/engine.py#L1356) | 每书 asyncio.Queue、worker、按 page_id 的 in-flight 表；连续服务失败熔断暂停 | 复用现有 worker 的独立模型线程模式，新增 SQL 成课队列；无 Redis/Celery/多 Agent。数据库领取和调用账本防并发重复，单批失败可独立重试，其余批次继续 |
| [模型与来源](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/models.py#L367)、[BlockContext](https://github.com/HKUDS/DeepTutor/blob/f7aed0744c36c5afef16a4261c31ebee1208cac2/deeptutor/book/blocks/base.py#L88) | ExplorationReport、SourceChunk、Spine、Page、Block 独立结构；生成器复用来源报告，记录失败分类 | 复用现有 ExtractOutput、引用连续原文和层级校验；保存文档hash、块ID、页码、位置与引文范围。聚合时保留全部证据及章节归属，不将Embedding视为图谱 |

## 数据与行为边界

- 新增 `BookAnalysis`、`BookBatch`、`BookNode`、`BookRelation`、`BookCall` SQL 表。一个 analysis 就是一个课程工作区；所有自动批次写入同一工作区。节点与关系按行保存、分页读取，只有单次模型请求受原有数量限制。
- 教材快照记录全部块ID、内容hash和原件hash；worker在调用前后复查课程权限和材料快照。原件不复制、不删除；已有发布课程和教师修改不被自动改写。
- 同类型、归一化同名候选自动归并，保留所有证据和章节归属；语义别名由教师显式合并，避免错合。关系重映射并保留多条证据；先修环和无效层级阻止审核通过。
- 模型每批必须返回逐块覆盖说明，包括“发现候选”和“无教学知识及原因”；缺失任一块则该批失败，不能用请求成功冒充资料覆盖完成。来源证据覆盖率与已分析块覆盖率分别统计。
- 任务可暂停/继续，失败或结果未知的批次需显式重试；重启后数据库队列继续未开始批次，过期运行项保留失败及未知费用信息，不重复已完成项。
- 每次调用前持久化请求指纹、模型、费率、预算预留；记录 provider token usage，按公开说明的预算费率计算估算费用。拿不到usage时明确标记未知，保守计入预留；估算不是提供商账单。预算最大3元，超预算停止并等待授权，不自动提高预算。
- 教师可逐项修改、通过、舍弃、合并；每次写入携带工作区修订。全部批次完成且全部候选处置、来源有效、无先修环后，显式审核知识体系，进入 `reviewed`。课程规划只接受 reviewed 工作区；本阶段不把候选写入正式 SQL 图谱或 Neo4j 投影。后续正式课程仍复用现有审核发布及 Neo4j 同步体系。
- 教师工作台新增“全文分析”区域，轮询服务器状态；显示覆盖、批次、合并、来源与费用。保留原单批抽取入口，不重写既有编辑器。

## 费用与验收计划

保持 `.env` 不变。默认模型为当前配置；允许在任务中显式指定模型和保守的人民币费率，并在账本固定该选择。DeepSeek官方当前[模型与价格](https://api-docs.deepseek.com/quick_start/pricing/)及[更新说明](https://api-docs.deepseek.com/updates/)显示现用旧别名存在退役风险；真实验收可通过任务参数选择 `deepseek-flash`，不改全局配置。输入3元/百万token、输出12元/百万token作为高于当前Flash峰时美元价按人民币10:1折算的预算费率；只称费用估算，不称真实账单。

先离线验证全覆盖、重复合并、失败/重启/暂停、幂等、预算、权限、来源撤回与教师编辑保护，再在新的隔离库上传Stanford《Essential C》29页PDF，以实际块数计算任务计划和费用。预计总费用超过3元时先暂停询问。最终分别记录真实AI与test_mock结果，执行完整后端与前端检查、桌面浏览器验收。

## 真实验收后的实现补充

- 提示词版本和正文随任务固定；修复提示词后，已有失败批次只有在教师显式勾选升级时才采用新版本，保留版本历史，避免同一任务暗中换规则。
- 模型契约错误最多自动完整修复一次；若节点已有效而关系端点或关系引文不合格，可用不可变节点检查点单独修复关系。每次修复都是独立付费请求，先预留预算并记录用量，不能隐藏在一次“成功”中。
- 引文恢复只允许在本批资料中唯一精确回定位，或消除空白排版差异后回到原始连续子串；保存模型原引文、原块ID及修正标记。不纠正字母、大小写、标点或C符号，不进行模糊语义匹配；歧义与无证据仍失败。
- 自动合并采用同类型、NFKC/大小写/空白归一化同名规则，Section还区分父级；语义相似名称仍由教师显式合并。真实教材中自动同名合并为0、跨批已知节点复用1次、教师语义合并4组；不能将模拟合并测试当作真实模型表现。
- 全部块被处理不等于全部知识被完整抽出。逐块无独立候选的原因可见，处理覆盖与引文覆盖分别展示；1996年教材的技术内容及模型推断必须经教师核对。本阶段输出是审核知识工作区，不是完整课程目录或正文。

实际数据、失败调用、费用估算、测试与限制见 [3.5-C1-A验收报告](STAGE35C1A_ACCEPTANCE.md)。
