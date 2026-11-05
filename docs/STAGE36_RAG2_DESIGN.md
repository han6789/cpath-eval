# 3.6 RAG 2.0 增量设计

最终实验与交付边界见 [验收报告](STAGE36_RAG2_ACCEPTANCE.md)。2026-11-04补充：V4保持V3真实检索结果、查询向量、4500字符上下文和1200输出Token不变，仅将实验回答提示改为按问题需要展开，取消固定字数建议。128次回答重新真实调用，检索不重调；不是新的独立检索实验。线上普通学伴使用4096输出Token及16000字符正文合同，实验简化JSON合同与线上完整教学合同分开验证。

最终浏览器复验另发现选课后仍带入其他课程路径目标和复习卡。`services/tutor_contract.py:build_context`在已有课程发布范围内过滤知识、先修、路径目标与相关资源；后续请求即使省略course_id，也沿用会话首条消息的课程范围。只过滤对话上下文投影，不写入学习路径或掌握度。冻结检索实验没有使用学生路径，因此其四组指标不受此修复影响；线上新会话另做真实验证。

2026-11-03，基线 Gitee `feature/3.5c1d-course-release` / `fe6d4ccbc5f75f5cc813e0fa55e1a0041a80d408`。现有 `feature/3.6-rag2` 已位于该基线，直接复用。7 个 worktree 均已检查；保留研究草稿与所有既有修改，不 reset/clean。

## 实际代码审计与旧架构

```mermaid
flowchart LR
  A[资料上传] --> B[document_parser: 真实页码 / 900字符 / 100重叠]
  B --> C[CourseDocument / DocumentChunk SQL]
  C --> D[Embedding OpenAI兼容接口 BGE-M3 Dense]
  D --> E[归一化向量存入SQL JSON]
  F[学生问题 / 当前公开小节块 / 任务公开证据] --> G[materials.retrieve 课程及发布资料过滤]
  E --> G
  G --> H[单次查询向量 / 全部合法块余弦 / 门槛 / top5]
  H --> I[TutorContext + 最多6条历史]
  I --> J[DeepSeek JSON输出]
  J --> K[逐字quote校验 / 生成后依赖再核对 / 保存消息]
  L[SQL GraphNode/GraphEdge及发布版知识] --> M[Neo4j 可选手动投影]
  M -. 原RAG没有图查询 .-> G
```

依据实际文件：`backend/app/api/materials.py` 上传、索引、发布及撤回；`services/document_parser.py` 页内分块；`adapters/embedding.py` 只读取 embedding 字段并归一化；`services/materials.py` 课程/资料权限、Dense逐块内积、5条全文片段及 sources_current；`services/course_scope.py` SQL发布指针与资源权限；`services/chat.py` 与 `tutor_contract.py` 小节绑定、多轮、引用合同及生成前后检查。`adapters/graph.py` 已有同步和指定节点间边查询，但没有从命中节点出发的邻居扩展。2026-11-03 实际只读连接确认 Neo4j Kernel 5.15.0、693 个 Entity，未修改数据库。

可复用：所有资料ID、分块/页码、向量空间身份、来源版本、发布课程载荷、正文合同、DeepSeek适配器及失败反馈。问题：单通道中文问英文教材易漏术语；top5前无重排序；未消费知识关系；原通用会话历史缺少完整资料撤回/新发布检查。保留旧Dense实现作为回退和A组，避免用新链路冒充基线。

## 开源源码对照

各源码固定提交及阅读路径记录于验收证据；研究缓存保留在 output，不整套引入框架。

| 项目 / 固定提交 | 实际阅读 | 本次采用 |
|---|---|---|
| [FlagEmbedding](https://github.com/FlagOpen/FlagEmbedding/tree/897baa67c0ffddbfccf4e6776ff55310d67809d4) | inference/embedder/encoder_only/m3.py、inference/reranker/encoder_only/base.py、research/BGE_M3/README.md | 多路召回与交叉编码器独立排序。模型支持 lexical_weights，现有API合同只提供Dense，不能把Dense向量伪称Sparse |
| [Haystack](https://github.com/deepset-ai/haystack/tree/b8d27b4f4b378a178ed1e4ba67a59bc1998ef1ee) | components/joiners/document_joiner.py、utils/misc.py、document_stores/in_memory/document_store.py | 模块化召回与RRF，1-based rank公式 sum(weight/(60+rank))；BM25使用显式参数，不融合不可比原分数 |
| [Neo4j GraphRAG](https://github.com/neo4j/neo4j-graphrag-python/tree/b24014f6d58e5c068ca8c14ef65e29594e0f8711) | retrievers/hybrid.py、vector.py的HybridRetriever/VectorCypherRetriever | 借鉴检索后图扩展，使用现有驱动和5.15兼容有界Cypher；不安装要求更高Neo4j版本的包 |
| [LightRAG](https://github.com/HKUDS/LightRAG/tree/aaebfe1bb8d55deb6a4304d357a3bf4c92fcd40a) | operate.py的实体/关系检索、local/global与文本组合 | 只借鉴实体→关系→证据文本组织，不引入其存储、自动抽取或额外LLM路由 |

官方资料：[BGE-M3](https://bge-model.com/bge/bge_m3.html)、[Haystack DocumentJoiner](https://docs.haystack.deepset.ai/docs/documentjoiner)、[Neo4j包兼容范围](https://neo4j.com/docs/neo4j-graphrag-python/current/)、[Rerank接口](https://siliconflow.readme.io/reference/creatererank)。

## 新链路与实现约束

```mermaid
flowchart TD
  A[原学生学伴入口及发布小节上下文] --> B[复用权限过滤后的课程文档/块]
  B --> C[Dense BGE-M3]
  B --> D[BM25: C标识符/运算符/中文词项及已审核知识元数据]
  C --> E[轻量规则路由 / 加权RRF候选池]
  D --> E
  E --> F[命中块定位已发布知识点]
  F --> G[Neo4j 1至2跳 / 类型与节点白名单 / 数量限制]
  G --> H[SQL发布版再核对节点/边/证据，关联真实教材块]
  E --> I[BGE Reranker服务]
  H --> I
  I --> J[同一上下文预算 / 可核验来源 / 已审核关系]
  J --> K[原学伴 OpenAI兼容 DeepSeek或Qwen / 引文核验 / 写前复核]
  L[RAG_MODE=dense] --> M[保留原向量链路]
```

- 不新增数据库表/迁移，不改已有向量或解析；BM25从权限过滤的合法分块构建。标准BM25、英文标识符与C运算符以及中文字符/二元词项，不新增本地大模型或分词服务。发布知识点名称只添加到其真实来源块的词法索引，不使用评测标签改检索。
- 概念类提高Dense权重；C术语/函数/代码使用均衡混合；比较/关联/先修类扩图；小节上下文保留严格课程/版本/资料交集，对小节真实来源提供有限优先权。路由不调用LLM。
- Reranker单独可配置模型/URL/密钥；使用同一Embedding提供方时才显式复用其凭据，不把旧密钥发送到新主机。响应索引、完整性、有限分数全部校验。失败保留RRF排序并明确降级，不能假称重排成功。
- Neo4j只读：从命中块的已发布知识出发，最多2跳、小种子集及有限结果；只允许 PREREQUISITE_OF / SIMILAR_TO，不改变方向或混同含义。SQL发布载荷是权威，Neo4j只负责发现候选，未审核/跨课程/陈旧边全部丢弃；关系原文也须可追溯。Neo4j故障明确标记，不伪装SQL查询为Neo4j成功。
- RAG新增来源与策略字段向后兼容旧消息；查询和回答前后检查来源、课程权限及发布版本。历史依赖失效则要求新会话，不把已撤回或越权旧资料继续送入模型。
- 原始Dense保留。先用进程配置启用隔离RAG2演示，不编辑.env，也不自动切换原开发服务。

## 评测冻结与成本

从既有草稿重新逐题核对原文建立32题冻结集，覆盖全23节及概念、代码和关联问题；每题保存知识、分块分级相关度、答案要点与错误边界。标注由本助手逐题核对，不冒称独立C教师专家金标。草稿原件不覆盖。必须在跑新方案指标前固定标签与哈希；所有方案使用同一语料、问题和生成模型/预算，不用术语命中率冒充答案正确率。

A保留Dense，B混合，C增加真实Reranker，D再增加真实Neo4j。比较Recall@5、MRR@10、nDCG@10、引用逐字有效率/证据相关率、人工逐答核对的正确/部分/错误、检索耗时及真实usage。失败单列；检索输出与生成输入预算分别记录，避免用更多上下文冒充提升。生成前按固定上下文字符上限、输出Token上限及保守单价估算成本，并用持久化调用账本防止重跑重复计费。已有未提交预实验仅作历史记录，不作本次结论，先为其已知费用预留额度。

初始预算3元，后续经用户授权先提高至5元，2026-11-04明确提高至累计20元；所有历史费用及未知预留保留在同一账本。运行中不能把失败/未知调用当作免费。真实付费接口与test_mock自动化分开。本阶段不改OJ、评分、掌握度或路径，不升级Neo4j。

## 2026-11-04 独立验收后的修复与 V3

- 阿里云 Qwen 是用户后续明确指定的模型；仅按该授权改过 `.env` 中三个 LLM 设置。其余环境设置及原开发数据库不变。阿里云 Qwen 单独关闭思考并请求流式 usage，DeepSeek 兼容路径保留。
- 自由/小节问答输出预算为4096 Token，必要时最多一次重新生成、最多8192 Token；正文上限16000字符。区分截断、认证、限流、空响应、传输不完整及超时。截断流在拒绝前仍读取末尾 usage。普通问答误填引导活动等上下文字段时只允许一次格式修复，所有业务约束重新校验。
- 原文校验与正文可读性分开：只做空白排版对齐并回填真实原文；无效来源、改写、过长/短/空引文标为未核验，不使整段合法正文失效。被移除的原始引文仍接受提示等级、确定性诊断等内容校验。严格 `validate_output` 默认契约保留；聊天宽松归属策略独立于 `RAG_MODE`，这是用户要求的体验政策，不是检索回退缺陷。
- 引文原文匹配不代表结论被教材证明。来源区持久展示核验状态；错误提示在历史加载前过渡显示，加载后不重复。React 文本渲染支持标题、列表及完整代码块，不执行模型 HTML 或自动信任资源链接。
- V2 暴露了均分上下文的缺陷：每个分块都截取短前缀，定义可能全部位于截断后的部分。V3 按排名优先保留完整分块，最后一块尽量在自然断点结束；最多5块。模型只收到图谱事实的紧凑投影，完整来源/版本/字符范围仍保存于服务器并复核。图谱投影最多占证据预算四分之一，所有方案预算一致。
- BM25 增加有限的通用 C 中英术语扩展，只影响词法召回；Dense 原查询不变。不含问题ID、教材分块ID或评测答案，不生成新关系。由于同一开发集用于迭代，实验只能说明该集结果，不能作为未见问题的泛化证明。
- V3 评测与生产证据预算对齐到4500字符，四组同用 Qwen、1200输出Token及同一提示词。每题只真实生成一次查询向量，持久化于隔离实验目录，四组共用；旧V2有9题的四组向量哈希不完全相同，作为历史限制保留，不覆盖旧结果。V3 同时保存真实生成输入，避免事后用新代码重建旧上下文。
- 评测账本显式指定、跨输出目录共用，调用键带独立实验名；预留/结算在OS文件锁内重读写。连续两次模型失败停止该轮，不自动无限重试。未知重排用量仍保留预留；Qwen北京估算使用[官方公开单价](https://help.aliyun.com/zh/model-studio/qwen3-8-flash)，不当作实际账单。
