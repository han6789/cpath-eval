# CPathEval

**C 语言课程教学与在线编程学习系统 · 3.8 自适应与课程编排候选版**

教师整理教材、审核知识、编排并发布课程；学生阅读课程、使用 AI 学伴、完成客观题和 OJ 编程练习；教师查看真实阅读、作答与提交记录。不预置学生成绩，不以阅读或聊天推断掌握度。

学生可在课程中选择 **闯关学习**（按先修与课程顺序逐点检查）或 **迭代学习**（概览 → 巩固 → 深化，各练习轮要求新作答）。系统按知识点分别估计当前表现及不确定性，用题型、教师难度和去重后的间隔证据选择任务；同题立即重试和相同代码不增加独立能力证据。流程进度、能力估计和到期复习分别保留。教师可从学情页定位缺正文、缺题、先修问题和学习困难，进入相应补课、补题或学生详情入口。

能力模型是明确标注**尚未校准**的贝叶斯基线，不能当作考试成绩、真实掌握率或教学效果。只使用当前题目修订的本人客观题作答和正式 Judge0 结果；阅读、聊天、自测与服务失败不算能力证据。缺内容与先修环明确等待教师处理；复习答错不撤销历史过关。详见 [产品重构报告](docs/PRODUCT_REFACTOR_REPORT.md)、[独立验收标准](docs/PRODUCT_REFACTOR_ACCEPTANCE.md) 与 [机制调研](docs/PRODUCT_REFACTOR_RESEARCH.md)。

可用[离线预测评估工具](docs/ADAPTIVE_EVALUATION.md)对明确授权、去标识化的标量数据做时间顺序评估，比较预测误差和校准。工具不读取业务库、不拟合参数，也不把合成测试或预测准确率当作教学收益。

学习方式、基础支持偏好和进入下一轮均为明确保存操作；断网失败不会等重连自动补发。结果不明或有冲突时，先读取服务器进度，再决定是否重新操作。跨设备较新的计划和页面进度不会被旧回执覆盖。

**升级现有库前先备份，再审核并执行 `python -m alembic upgrade head`。** `0017` 添加自适应计划表，`0018` 添加迭代轮次时间边界，`0019` 添加按作者隔离的小节正文工作稿；不改冻结迁移或旧成绩。应用不会自动升级业务库；未升级时明确报告 schema 未就绪。

当前部署、升级、启停、备份恢复与师生快速上手统一见 **[交付与使用手册](docs/DEPLOYMENT_36.md)**。本机已有环境继续使用 Miniconda `cpatheval`，不要重建数据库或导入演示成绩。

教师备课统一为“准备资料 → 编排与完善 → 预览发布”：进入课程时继续已有任务或版本，已发布课程点击“修改课程”优先复用草稿；目录、正文与资源在同一编辑工作台处理，支持目录就地改名/新增、有效草稿自动保存和本标签页编辑位置恢复，版本历史和辅助工具按需展开。保存失败或冲突时保留输入、暂停自动保存并提示核对。尚未完成的正文可保存为[本人服务器工作稿](docs/LESSON_WORKING_DRAFTS.md)，换设备比较并恢复；恢复后明确核对并应用才写入正文。小节可就地[搜索、预览并关联四类课程资源](docs/LESSON_RESOURCES.md)，新增课程绑定与正文原子保存，受限资源显示具体原因。长讲义可按 `#` 章、`##` 节[预览拆分后一次追加到草稿](docs/MARKDOWN_IMPORT.md)，教师逐节确认真实知识点，冲突或超限时整份不导入。发布页先[对照本次改动](docs/PUBLICATION_DIFF.md)，保留前后文本、资源可见性和影响小节；一次明确确认完成送审与审核，最后单独确认正式发布。已有 AI 整课草稿仍可选用；本轮没有新增智能生成能力。工程检查、离线界面检查与真实服务验收的区别见实施状态。

## 当前检索链路

`materials.retrieve` → `engine_retrieval` → RAG-Anything / LightRAG → SQL 原文与引用复核。正式知识引擎默认启用；`KNOWLEDGE_ENGINE_ENABLED=false` 会明确停用检索，没有 dense/rag2 回退。旧 `RAG_MODE`、重排、图检索配置已退休。

SQL 保存课程、权限、发布版、教材原文和稳定片段 ID，是唯一权威；引擎索引可重建。教师资料或发布版变化后，在教学资料库或发布检查页查看“课程检索索引”提示并显式更新。更新索引会调用 Embedding 服务，不会由页面状态刷新自动触发。

默认本地解析文字、代码和表格；扫描PDF及PNG/JPEG/WebP可显式使用视觉模型解析，保留机器提取与待核对标记，费用计入知识引擎预算。教师可构建并查看真实实体关系图，图就绪后问答使用mix检索并核对SQL原文；完整上游原生多模态栈与DOCX/PPTX内嵌图片自动处理尚未实现。Judge0仍是唯一代码执行服务，故障时不转用宿主机执行或生产mock。Neo4j不是正式课程使用的前置依赖。

## 本地工程检查

后端使用隔离临时 SQLite 和显式 `test_mock`；普通测试禁止真实网络。以下命令不会启动从零浏览器验收或付费评测：

```powershell
conda activate cpatheval
cd D:\CPathEval\backend
python -m pytest
python -m ruff check app seed tests tools
cd ..\frontend
npm test
npm run build
```

3.8可用 `./scripts/test-product.ps1` 复现真实Uvicorn、Vite、Chrome与Judge0的完整浏览器验收。课程和账户均标为 `test_mock`，初始没有学生成绩；结果来自实际作答和正式判题，不连接业务库。已验证SQLite副本升级与历史数据保留；没有付费AI评测、真实课堂或正式服务器验收。PostgreSQL 使用下述独立专项，不由浏览器验收替代。范围和结果见 [实施状态](docs/IMPLEMENTATION_STATUS.md)。

发布对照单独使用 `./scripts/test-publication.ps1`，在新建的 `test_mock` 库连接真实 API 和浏览器；此脚本禁用模型和代码执行。每轮证据独立保存于本机 `output/playwright/publication-diff/`。

小节资源关联单独使用 `./scripts/test-lesson-resources.ps1`，新建隔离 `test_mock` 库验证四类安全预览、关联、原子保存、冲突保稿和发布隔离；不调用外部模型或执行代码。证据位于本机 `output/playwright/lesson-resources/`。

自适应操作可靠性单独使用 `./scripts/test-adaptive-reliability.ps1`，新建隔离 `test_mock` 库，真实断网检查学习方式、支持偏好和轮次推进，验证失败重读、双设备冲突及普通换号；不执行代码。证据位于本机 `output/playwright/adaptive-reliability/`，迟到响应保护另由前端回归覆盖。

PostgreSQL 单独使用 `./scripts/test-postgres-isolation.ps1`，自动创建并清理全新隔离 `test_mock` 容器，记录真实镜像、服务器版本和 JUnit；不使用现有数据库或数据卷。rc.6 的 15 项迁移/双连接验收和 rc.7 的 32 项五通道领取与恢复验收保留为历史记录，本轮不重跑；`-Suite worker` 固定选择后者。rc.8 新增 `-Suite validation`，固定选择 16 项教师题目验证的领取、过期回收与迟到结果保护；默认 `-Suite all` 当前选择全部 63 项，本轮不把历史套件记作重新执行。专项使用真实 PostgreSQL 连接和生产领取/恢复函数，外部边界为 `test_mock`，不调用模型、Judge0 或执行代码；不代表生产压力、备份恢复、完整 Compose、正式部署或课堂效果已验收。实际结果、首轮失败与重跑证据见[隔离 PostgreSQL 验收](docs/POSTGRES_ACCEPTANCE.md)和[实施状态](docs/IMPLEMENTATION_STATUS.md)。

## 代码与证据

- `backend/app/`：API、业务服务、适配器、SQL 模型；`backend/alembic/`：结构迁移。
- `frontend/src/`：React / TypeScript 教师与学生界面；`scripts/`：本机启动脚本。
- [当前架构与保留边界](docs/ARCHITECTURE.md)、[知识引擎技术边界](docs/KNOWLEDGE_ENGINE.md)。
- [实施状态与已知边界](docs/IMPLEMENTATION_STATUS.md)、[上轮真实验收记录](docs/PRODUCTIZATION_20261109.md)。

`master` 是主线，本轮重构保存在 `codex/product-refactor`，通过阶段检查点回退；合并前核对 [实施状态](docs/IMPLEMENTATION_STATUS.md) 中未验收事项。演示资源与隔离初始化见 [演示指南](docs/DEMO_GUIDE.md)。遵守 [AGENTS.md](AGENTS.md)：Gitee 托管、禁止强推，不提交凭据、数据库或 `.workbuddy/`。
