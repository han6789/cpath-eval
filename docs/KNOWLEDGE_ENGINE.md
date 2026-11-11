# 正式知识链路：RAG-Anything / LightRAG

实体关系视图已改为复用 LightRAG **v1.4.9.9 官方 WebUI 查看器源码**，位于 `frontend/src/vendor/lightrag/`；不是另画相似的 Cytoscape 页面。保留布局切换、力导向动画、拖动、搜索聚焦、图例、属性、缩放、旋转与全屏。课程目录地图仍承担原有课程导航用途。

图谱数据仍读取当前课程/师生范围的 SQL 授权投影，不直接开放上游管理后台或写图 API。只读接口额外支持 `depth=1..5`、`max_nodes=1..1000`；API 默认 200 节点，官方查看器显式请求 1000，边数按节点上限限制在 800–8000。邻域遍历只沿可追溯且获授权的边进行，不能经私有边桥接可见实体。超过限制如实显示截断。修剪仅隐藏当前画布节点，刷新恢复，不删除持久化数据。展示、搜索和布局均不调用模型、不重建索引。

更新：2026-11-11。用户明确开放实体关系图、图谱问答与视觉解析，并新增10元预算。SQL原文、课程权限、教师审核和发布快照仍为权威；引擎实体关系属于可重建的派生索引。

## 1. 当前链路

上传文字资料或显式选择视觉解析 → `CourseDocument` / `DocumentChunk` → 资料Embedding与发布绑定 → 教师显式排队构建实体图 → 原SQL worker处理 → 图就绪后问答使用LightRAG `mix` → 片段回查SQL → 学伴模型生成 → 引用、权限与版本复核。

没有就绪实体图时仍可明确使用现有向量索引 `naive`；界面显示实际检索方式。图不可用不会伪称图检索；没有旧 dense/rag2/rag_lexical 生产回退。引擎不直接修改课程知识关系、成绩或教师发布版。

## 2. 实现与接口

| 模块 | 当前职责 |
|---|---|
| `app/adapters/knowledge_engine.py` | RAG-Anything 1.4.4 / LightRAG 1.4.9.9；文本与Embedding适配、实体关系抽取、`mix`/`naive`结构化检索、GraphML只读投影与完整性校验 |
| `services/engine_retrieval.py` | 权限过滤后计算scope，图与向量分别隔离；图就绪时选择mix；命中片段映射回SQL原文 |
| `services/engine_graph.py` | 只读图谱、幂等任务排队、现有worker任务执行；新任务不等于已完成 |
| `services/engine_budget.py` | SQL持久预算池、并发原子预留、Token回执与未知结果保守记账 |
| `services/vision_parser.py` | 显式VLM解析PNG/JPEG/WebP及PDF，真实页码、机器提取标记，不冒充人工核验 |
| `services/chat.py` / `citation_policy.py` | 最终回答由本项目生成；引用对应SQL连续原文，失败引用被标记/移除，不自动证明每个结论正确 |
| `services/legacy_rag_evidence.py` | 历史证据只读兼容，不执行旧检索 |

- `GET /courses/{id}/engine-graph?scope=student|staff&q=关键词`：只读，默认最多200个实体/800条关系；搜索全图并显示匹配邻域。只暴露有当前SQL片段指针的节点和关系。
- `POST /teacher/courses/{id}/engine-graph`：显式排队；请求体 `scope`、`acknowledge_retry`。重复请求继续已有排队/运行任务，已就绪图直接复用。失败后需核对费用并明确重试。
- `GET /teacher/courses/{id}/engine-capabilities`：只读配置、PDF渲染器与预算/最近调用记录，不返回密钥。
- 原 `GET/POST /teacher/courses/{id}/knowledge-index` 保留向量索引操作，不会暗中生成实体图。

教师“知识地图 → 引擎实体关系图”或资料库“查看/构建引擎实体关系图”进入。点击节点/连线查看对应教材片段。学伴回答可展开“本次如何搜集教材证据”，查看真实mix/naive路径与命中实体，并跳转图谱。

## 3. 隔离与来源

索引身份包含课程、发布版、可见资料内容哈希、逐块文本/位置摘要、Embedding空间及格式版本。实体图另含图格式、抽取模型/接口身份；换文本模型不影响纯向量索引，但会自然更换实体图代次。SQL分块ID保留在引擎file_path中。

LightRAG存储的内存workspace也按绝对索引目录隔离，防止同一进程的不同课程/权限范围共享KV缓存。实体抽取给重复段落加来源标记，完成后恢复原始SQL检索文本；标记不是教学实体。只有完整处理、向量/映射有效的代次才有就绪标记。

学生只用当前发布版绑定的学生可见资料；教师范围也经真实资料权限过滤。学生不能访问staff图或构建接口。每次读取重新计算scope，不展示旧发布代次。模型抽取描述只是导航，不自动成为教师审核事实。隐藏测试、标准答案和个人成绩不作为索引输入。

构建采用文件锁、检查点和原子替换。失败保留旧就绪索引；实体图的未就绪付费检查点保留供明确重试，不能被查询。中断任务由worker标为需处理，不自动重调未知结果请求。

## 4. 配置、迁移与预算

先在Miniconda `cpatheval` 安装两套锁文件，再在backend执行 `python -m alembic upgrade head`。本次新增迁移0016：`engine_budgets`、`engine_calls`、`engine_graph_jobs`，以及资料 `parse_method`。冻结初始迁移不改写。

```dotenv
KNOWLEDGE_ENGINE_ENABLED=true
KNOWLEDGE_GRAPH_ENABLED=true
KNOWLEDGE_ENGINE_DIR=./knowledge_engine
KNOWLEDGE_ENGINE_MAX_ASYNC=4
KNOWLEDGE_ENGINE_TIMEOUT_SECONDS=180
KNOWLEDGE_ENGINE_OUTPUT_TOKENS=4096
KNOWLEDGE_ENGINE_BUDGET_ENABLED=true
KNOWLEDGE_ENGINE_BUDGET_ID=knowledge-engine-20261111
KNOWLEDGE_ENGINE_BUDGET_CNY=10
ENGINE_INPUT_PER_MILLION_CNY=8
ENGINE_OUTPUT_PER_MILLION_CNY=32
ENGINE_EMBEDDING_PER_MILLION_CNY=2
ENGINE_VISION_INPUT_PER_MILLION_CNY=8
ENGINE_VISION_OUTPUT_PER_MILLION_CNY=32
VISION_MODEL=qwen3-vl-plus
VISION_BASE_URL=
VISION_API_KEY=
VISION_MAX_PAGES=20
```

文本模型使用原 `LLM_BASE_URL/LLM_API_KEY/LLM_MODEL`，向量使用原 `EMBEDDING_*`，维度须匹配（当前bge-m3为1024）。视觉接口/密钥留空时复用文本平台；视觉模型名必须显式配置。凭据只存本机受控配置，不上传Git。百炼的相关模型使用 `enable_thinking=false`；首次真实片段因默认推理输出截断失败后已修正，没有把失败代次当就绪。

10元是本轮SQL预算池的保守估算上限，覆盖引擎抽取/检索、视觉解析、资料Embedding和学伴回答（含修复重试）。目录、正文等既有工作流仍使用原有预算，非本池承诺范围。不得通过随意更换budget_id或删除账本来重置余额。

每次调用前按有界输入/输出预留，收到有效usage后按配置费率结算；未知结果保守占用，进程崩溃的预留不自动退款。余额不足阻止新调用，不能据此宣称提供商账单的精确硬上限。通用默认文本费率8/32，视觉另用8/32。核对本机百炼文本模型高峰价2/8后，本机文本费率配置为3/12，保留50%余量；管理员对已有有效Token回执校准估算时，在原记录的 `estimate_revisions` 中保留原估计与理由，未知usage不退款，不通过更换预算池重置余额。视觉、优惠与真实扣款仍以供应商账单为准。[文本模型官方说明](https://help.aliyun.com/en/model-studio/deepseek-v4-1-flash)

## 5. 资料支持与明确边界

| 输入 | 当前支持 |
|---|---|
| TXT/MD、DOCX正文/表格、PPTX文字/表格、PDF文字层 | 沿用本地有界解析，保存段落/幻灯片/页码 |
| 扫描PDF及PDF中的图示 | 上传时勾选AI视觉解析；pypdfium2渲染后VLM识别，每份最多20页、10MB，图片缩放到1024范围 |
| PNG/JPEG/WebP | 显式视觉解析，生成机器识别文字及图示描述 |
| DOCX/PPTX内嵌图片自动抽取、视频/音频、完整MinerU/Docling原生多模态管线 | 本轮未实现；不能声称全部上游模态已开启 |

视觉结果以 `parse_method=vision`、页码与“待核对”标记进入SQL片段；引用只证明对应识别文本，不能冒充原件逐字OCR正确或已人工审阅。模型看不清时应保留无法辨认标记，不补造内容。同一原件不同解析方式不能覆盖已有引用版本；重复已保存上传先回读，不重复收费解析。长扫描资料请先拆分。

本轮路径是“视觉预解析 → SQL文本证据 → LightRAG实体/关系”，不是安装并验收了完整上游MinerU多模态栈。`RAGAnythingConfig`的原生图片/表格/公式处理仍关闭，避免对已解析SQL文本重复抽取。

## 6. 运维与验收口径

升级、启停、备份恢复见[交付手册](DEPLOYMENT_36.md)。预算/任务/原文在SQL中，派生索引与检查点目录需持久化。丢弃索引不会恢复已用预算；重建有费用。真实功能联通结果与本地回归见[实施状态](IMPLEMENTATION_STATUS.md)。

独立人工签署、干净安装与完整依赖闭包、第三方许可证逐项核对、完整真实故障演练、PostgreSQL和正式服务器验收仍未完成。本轮不重跑固定30题、Judge0提交或备份恢复，不新增付费评测套件。
