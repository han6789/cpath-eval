# CPathEval 交付与使用手册

更新：2026-11-19。本文统一部署、升级、启停、备份恢复及教师/学生快速上手；技术细节见 [知识引擎](KNOWLEDGE_ENGINE.md)，本轮检查见 [实施状态](IMPLEMENTATION_STATUS.md)。历史阶段报告不替代本手册。

这是收尾候选版。已有本机工程与限定真实流程记录；**独立人工签署、干净环境安装、许可证核对、完整真实故障演练、PostgreSQL 与正式服务器验收尚未完成**。下列命令是运维步骤，不表示本轮执行过安装、部署或恢复演练。

## 1. 配置与安装

本机使用 Miniconda `cpatheval` / Python 3.11、Node.js 22。已有环境直接激活；只有尚不存在该环境时才创建，不创建 venv。

```powershell
cd D:\CPathEval
# 仅首次：conda create -n cpatheval python=3.11 pip -y
conda activate cpatheval
python -m pip install -r backend/requirements.lock.txt
python -m pip install --no-deps -r backend/requirements-engine.lock.txt
python -m pip install --no-deps -e './backend[dev]'
cd frontend
npm ci
cd ..
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

两套 requirements 必须按顺序安装。引擎锁清单使用 `--no-deps`，未安装上游声明的完整MinerU栈；因此不能宣称 `pip check` 无缺项、完整依赖闭包或干净安装已验收。2026-11-11新增pypdfium2 5.9.0与显式视觉模型解析PDF/图片；本机已安装该增量依赖。普通文字、代码、表格继续用原解析器。`scripts/setup.ps1` 使用同一锁文件顺序。

编辑根目录 `.env`，保留已有秘密，不覆盖运行配置。至少核对：

```dotenv
DATABASE_URL=sqlite:///./cpatheval.db
GRAPH_BACKEND=sql
ALLOW_DEMO_ACCOUNTS=false
KNOWLEDGE_ENGINE_ENABLED=true
KNOWLEDGE_ENGINE_DIR=./knowledge_engine
EMBEDDING_BASE_URL=你的兼容服务地址
EMBEDDING_MODEL=你的向量模型
EMBEDDING_DIM=实际向量维数
EMBEDDING_API_KEY=仅本机填写
LLM_BASE_URL=你的兼容接口地址
LLM_MODEL=你的文本模型
LLM_API_KEY=仅本机填写
JUDGE0_URL=实际Judge0地址
JUDGE0_API_KEY=仅本机填写
JUDGE0_AUTH_HEADER=X-Auth-Token
JUDGE0_LANGUAGE_ID=实例实际C语言ID
```

上面是配置说明，须替换占位值。API 从 `backend/` 启动，SQLite 与相对索引目录均相对此目录。`KNOWLEDGE_ENGINE_ENABLED` 代码默认 true；false 只停用检索，没有旧链路回退。旧 `RAG_MODE` / `RAG_RERANKER_*` / `RAG_GRAPH_*` / `RAG_MIN_SIMILARITY` / `RAG_CONTEXT_CHARS` 已无作用，升级时可手工移除旧配置。

Judge0 必须为实际可用服务。按该实例语言清单核对 C 编译器，不能凭其他实例的 ID 推断。更改服务参数后重启 API 与 worker。生产不执行宿主机提交代码，不启用 mock；服务失败不计为学生错误成绩。

## 2. 已有环境升级与新库

已有库：先停服务并按第 5 节备份，保留对应程序版本和环境清单，再迁移。不要 bootstrap、重导 seed 或复制验收库到业务环境。

```powershell
cd D:\CPathEval\backend
conda activate cpatheval
python -m alembic upgrade head
python -m alembic current
```

全新库也只执行迁移，然后创建真实账户，不导入演示成绩：

```powershell
python -m tools.accounts create --username teacher01 --name 教师姓名 --role teacher
python -m tools.accounts create --username student01 --name 学生姓名 --role student
```

密码由隐藏提示输入，不写进参数或文档。教师建课后，运维人员查看教学班并加入学生：

```powershell
python -m tools.accounts classes
python -m tools.accounts enroll --username student01 --class-id 实际教学班ID
python -m tools.accounts password --username student01
```

重置密码会使旧会话失效；重复入班不产生重复记录。正式环境关闭演示账号。演示资源仍须保留来源/演示标记，不冒充真实教材授权或真实学生成绩。

## 3. 本机启停与运行检查

从仓库根目录打开三个终端分别运行：

```powershell
.\scripts\run-backend.ps1
.\scripts\run-worker.ps1
.\scripts\run-frontend.ps1
```

网页为 `http://127.0.0.1:5173`，API 文档为 `http://127.0.0.1:8000/docs`，健康接口为 `http://127.0.0.1:8000/api/v1/health`。检查健康响应和 schema 就绪，再登录。仅启动 API 不会完成正式提交；SQLite 本机只运行一个评测 worker。

停止时先停止接收新操作，等待正在执行的提交完成，再在各终端 Ctrl+C；重启使用同一脚本，不删库、不重新 seed。维护中断后的任务状态须核对，不把未完成任务写为成功。依赖 SSH 隧道的 Judge0 需保持 `scripts/run-judge0-tunnel.ps1` 终端运行；隧道中断会导致服务不可用，实际网络/认证/超时全套演练仍未验收。

当前脚本使用 Vite 开发服务器，不能作为正式公网部署验收。目标服务器需由部署人员配置进程守护、HTTPS 反向代理、访问策略、备份权限、容量与监控，不能把本机成功当作目标机通过。

### 已有自托管 Judge0 的启停

仓库保留 `deploy/judge0/compose.yaml` 与配置辅助脚本。历史实例目录为服务器 `/opt/cpatheval-judge0/judge0-v1.13.1`；下列命令仅适用于已经配置密码和 API token 的该实例，新服务器需另行核对配置，不能盲目重新生成运行中数据库密码。

```bash
cd /opt/cpatheval-judge0/judge0-v1.13.1
docker compose -f compose.yaml up -d
docker compose -f compose.yaml ps
docker compose -f compose.yaml logs --tail=100 server workers
# 停止并保留数据卷：
docker compose -f compose.yaml stop
```

该配置 API 仅绑定服务器 `127.0.0.1:2358`，数据库与 Redis 不发布端口；Judge0 特权沙箱仍需独立安全运维。日志不得包含源代码、隐藏用例或凭据。首次使用本机隧道辅助工具时，另装 `scripts/requirements-judge0-tunnel.txt`，然后从根目录运行隧道脚本，核验 SSH 主机身份并交互输入密码，不保存密码到仓库。

```powershell
cd D:\CPathEval
conda run -n cpatheval python -m pip install -r scripts/requirements-judge0-tunnel.txt
.\scripts\run-judge0-tunnel.ps1
```

此历史隧道将本机 `127.0.0.1:12358` 转发到远端回环 API；匹配配置 `JUDGE0_URL=http://127.0.0.1:12358`、私密 token 和实际 C 编译器 ID，再启动 API/worker。隧道终端须持续运行。以上是现有部署的操作说明，本轮没有执行服务部署、Judge0 探针或真实提交，正式服务器与完整故障演练仍未验收。

## 4. 容器部署候选流程

`compose.yaml` 默认 PostgreSQL + SQL，不依赖 Neo4j。后端镜像配置为安装两套依赖并包含账户/备份工具；API 与 worker 共享持久化知识引擎卷，索引目录固定为 `/data/knowledge_engine`。`.env` 配置独立 `POSTGRES_PASSWORD` 与外部服务；密码若含 URL 特殊字符须处理连接字符串。构建使用 Linux 依赖，**本轮未构建镜像或实测容器**。

```powershell
cd D:\CPathEval
docker compose config --quiet
docker compose up --build -d
docker compose ps
docker compose logs --tail=100 init api worker
# 停止，保留卷：
docker compose stop
# 再启动已有容器：
docker compose start
```

首次启动按 PostgreSQL 健康 → Alembic init → API/worker/web 顺序；使用 `docker compose exec api python -m tools.accounts ...` 管理真实账户。宿主端口绑定回环地址；不要使用 `down -v` 删除已有数据卷。Neo4j 的 `legacy-graph` profile 只为历史投影兼容。

PostgreSQL 迁移、并发领取任务、备份/恢复、容器依赖与卷权限、HTTPS 及正式服务器均为 **NOT_RUN**，部署人员需在目标环境逐项验收后再作上线判断。

## 5. 备份与恢复步骤

本轮不重跑备份恢复。SQL 是权威数据：包括用户、课程版、教材原件/片段、题目、成绩、阅读与会话记录及 `alembic_version`。备份含教材与个人数据，保存在受控目录，不上传 Git。

SQLite：先停止 API/worker，确认 `.env` 实际数据库路径；以下示例按默认路径，每次使用尚不存在的目标文件名：

```powershell
cd D:\CPathEval\backend
conda activate cpatheval
python -m tools.database_backup --source .\cpatheval.db --destination D:\CPathEval-backups\before-upgrade-唯一时间.db
# 恢复到新路径，不覆盖现库：
python -m tools.database_backup --source D:\CPathEval-backups\before-upgrade-唯一时间.db --destination D:\CPathEval-restored\cpatheval.db
```

工具使用 SQLite backup API，包含 WAL 中已提交数据并检查完整性。不要仅复制运行中的主 `.db` 而漏掉 WAL；目标必须是新文件。恢复后将 `DATABASE_URL` 指向恢复副本，使用对应程序版本，必要时只对副本迁移；核对健康、账户、课程、原件、历史记录和权限，再恢复业务。

`KNOWLEDGE_ENGINE_DIR` 是派生索引，可停服务后整体备份，也可由 SQL 原文重建；丢弃索引不丢业务数据，但重建会调用 Embedding 并可能收费。恢复或升级后，教师显式检查学生与教师索引状态；只复用匹配当前发布版、资料、分块和向量空间的完整索引。

`.env`、外部 Judge0 及其数据库/队列不在上述 SQLite 备份内，须独立受控保管。PostgreSQL 应使用目标环境的数据库备份工具（如 `pg_dump`/`pg_restore`）并在新库恢复核对；本项目尚未完成该验收，不套用 SQLite 命令。旧版 SQLite 成功记录不等于本轮恢复、真实灾难或 PostgreSQL 演练通过。

## 6. 教师快速上手

在“我的课程”点击“创建课程”。填课程名后，选“直接编写”可打开草稿编辑器，选“用教材生成草稿”可进入 AI 备课。课程介绍和学生为选填，也可稍后通过“更多课程操作 → 课程设置”补写介绍、添加可管理的现有学生。直接编写时，从目录添加一章和第一节，目录保存后焦点进入正文。正文保存需要有关联的知识点。可以在本节正文下选已有知识点，或填写本节实际讲授的知识点并添加，已输入的正文会保留。

“继续编辑”会打开已有草稿，并尽可能恢复本标签页上次打开的小节和滚动位置。已发布课程可点击“修改课程”：优先复用基于当前发布版的草稿，否则创建新版草稿；学生继续读取当前发布版，直到教师明确发布新版。“更多课程操作”提供发布版、资料、题库和备课进度等入口。

1. 准备资料：上传页默认“上传并解析”，完成后点击“下一步：分析与知识审核”。索引管理、局部抽取和历史审核记录按需展开；全文分析仍需显式发起，知识仍需教师核对。
2. 编排与完善：左侧选择章或小节，目录旁“···”可就地改名或添加小节，“添加章节”可直接建章；章、节可拖动或用上下箭头调整同级顺序。目录应用修改后和有效正文暂停输入约 1.8 秒后自动保存草稿，也可手动保存；修改说明可选。保存后继续编辑，失败或冲突时暂停自动保存，保留输入并按提示核对。未补全正文仍需继续补写，离开前确认“已保存到服务器”；已有恢复副本先恢复或舍弃。练习和资料通过“练习与资料”关联；同一标签页会记住该课程版本上次编辑的小节与滚动位置。新课也可选择“手动编写课程”，无需使用 AI。
3. 预览发布：点击“预览与发布”，可展开整课学生视角预览并切换小节。缺正文、正文待核对或有待处理提案时，可从清单直接打开相应的小节；已知有问题的教学资料也可直接打开详情。勾选教师审核确认后点击“确认审核并准备发布”，系统在同一事务完成送审与审核，失败整体回滚。审核通过后仍须单独确认正式发布；未知结果和版本冲突需要回读核对，不自动重发。

**可选 AI 整课草稿：** 在“更多备课工具 → AI 整课草稿”中，沿用已有生成能力：

1. 选择已审核教材知识，用自然语言说明学生基础、教学重点与讲授方式，点击“AI 生成目录和全部正文”。AI 先生成未审核目录，再依次生成正文，无需中途先确认目录或建立正文工作区。章节数量和讲义栏目不固定，来源、知识覆盖和现有正文容量限制仍保留。
2. 在同一页左侧选章/节，右侧阅读全文。点“修改这一节”直接改写 AI 提案并保存，不必先单独采纳；教材依据和代码记录折叠查看。未保存修改有离开保护和本标签页恢复副本。正文中的代码变更仍须在 Judge0 重新验证。
3. 点“修改课程目录”调整名称、顺序、章/节与知识分配。已有正文时会另存草稿，保留旧稿并复用未受影响小节；受影响小节须继续生成或补写。后台生成期间先暂停并等待在途调用结束，再改目录。暂停后的“继续生成”恢复原任务，不另建重复任务。
4. 全部小节就绪后，勾选明确核对并点击“通过整课审核”。目录和正文一起审核；失败时不会留下目录单独确认的半成品。通过后可创建待发布课程版本并进入原版本审核/发布确认，也可“继续修改这份草稿”建立未审核副本。草稿和审核操作均不自动对学生发布。

生成仍使用原模型配置、SQL worker 和目录/正文各自累计预算；只读、复制和手工编辑不调用模型，预算不足或来源变化会停止。目录副本的正文预算按共同来源合并记账，未知费用预留保留。旧分阶段工具在“更多备课工具”中，历史任务和版本链接继续有效。本轮没有用真实模型重新验收这条交互。

实体图与视觉能力：升级到Alembic 0016后，配置 `VISION_MODEL`（可复用原文本平台地址/密钥）、知识引擎目录与10元SQL预算池，重启API和worker。进入“知识地图 → 引擎实体关系图”，选择学生或教师资料范围，显式排队构建；只有真实就绪图才能用于mix问答。点击节点/关系查看SQL教材片段；回答下方可展开本次检索路径与实体。图未就绪时明确走现有向量检索，不假装已经用图。

上传扫描PDF或PNG/JPEG/WebP时勾选“使用AI视觉解析”，会调用视觉模型并计入预算；PDF默认每份最多20页、文件10MB，须核对原件与机器提取标记。DOCX/PPTX内嵌图片、音视频及完整上游原生多模态管线尚未实现。费用、范围与接口详见[知识引擎](KNOWLEDGE_ENGINE.md)。本轮10元池覆盖引擎、视觉、Embedding与学伴回答；其他既有备课任务仍沿用原预算。

从首页或“我的课程”进入备课，系统只读取已保存进度并定位原任务或版本，不自动创建工作区、重调模型、采纳提案或发布。新的整课草稿会回到原工作台；资料、整课草稿及版本编辑页共用三阶段导航。可刷新进度，保存、审核或发布成功后会更新下一步；仅有运行中的任务时定时刷新。

默认优先继续当前发布版之后的未发布版本；没有此类版本时，查找已有资料分析、目录或正文任务，再回到发布版。明确打开的历史版本和任务深链仍保留当前位置；准备新课时可使用“直接编写课程”跳过 AI 路线。模型、估算费率及其他备课工具折叠展示，费用提示和明确触发生成的按钮仍保留。进度栏只说明已保存记录，不替代来源、知识覆盖、代码执行或发布校验；导入正文所要求的资料索引/可见性仍须满足。

1. 使用运维创建的教师账户登录，在“我的课程”建课；安排学生入班。
2. 进入教学资料，导入有使用授权的 TXT/MD/DOCX/PPTX/PDF 文字层文件。仅解析不调用 Embedding；资料“建立/检查索引”准备 SQL 向量。失败时保留原文，修正配置后再重试。
3. 在全文分析/候选审核中逐项核对来源、知识和关系；编排章、节、正文及练习。AI 生成内容需教师审核，不能把自动结果视为人工确认。
4. 需要学生使用的原件先发布资料，并在课程版中关联为“课程学生”资源。资料发布与课程版发布是两个步骤；不把教师私有资料带入学生范围。
5. 保存草稿 → 预览发布 → 确认审核并准备发布 → 明确发布。发布检查页与资料库的展开工具中均有“课程检索索引”；资料或当前发布版变化后会重新读取状态，提示“课程检索索引需要更新”。点击建立/更新，等待实际就绪。
6. 核对“学生检索”和“教师备课检索”各自状态；等待发布、缺失、损坏或失败不会显示为就绪。状态刷新只读，不自动发起付费建索引。无学生可见资料时先完成两层发布。
7. 查看真实阅读、客观题与编程提交记录；资料未覆盖、服务错误或学生尚未提交时保留真实空态。

单份文件/格式限制见知识引擎格式矩阵及界面提示。换 Embedding 模型/维数、修改资料分块或发布新版本会更换索引身份；只换文本模型不会使纯向量索引失效。发布旧版本的历史原件受保护，不通过删除它们绕过发布约束。

正文可从“从空白编写小节”开始，直接写一段讲义；也可采纳 AI 提案后改写。目标、讲解、代码、易错点、理解检查是可选内容块，不必凑齐五类。小节编辑默认连续写作，也可切回逐块编辑；每段讲解最多 6000 字符，每节最多 18 块。Markdown 支持标题、列表、强调、引用和代码围栏；预览与学生阅读使用同一安全渲染组件，不支持任意 HTML、图片或完整富文本排版。

来源、引文和说明折叠查看；直接改写文字会标为教师编写，并保留原引用供核对。批量正文可追加自由讲义段落，也可移除非知识覆盖所需的段落；知识点的审核证据与讲解映射仍须保留。没有代码块的概念课不要求示例测试，也不会请求 Judge0；已有代码块仍须逐个提供示例用例并由 Judge0 验证。Markdown 围栏只是排版展示，不代表运行通过。保存、教师审核和明确发布仍按原流程执行。

## 7. 学生快速上手

1. 用学校/运维分配的账户登录；没有课程时联系教师核对入班与发布状态。
2. 从课程首页继续阅读章、节，阅读位置可恢复。阅读与 AI 问答不增加客观成绩或推断掌握度。
3. 在当前课程/小节向 AI 学伴提问，展开来源核对原文与位置。无课程证据、未核验引文或服务失败按真实状态显示；逐字匹配不保证每项推论正确。
4. 完成客观题；编程练习先编辑 C 代码与公开样例输入。“运行自测”仅检查这份输入的运行输出，不计分；“正式提交”才由 worker 调用 Judge0 判题。隐藏用例不展示。
5. 在学习记录回读自己的作答和提交。排队、网络错误或服务错误时保留代码，按页面状态处理，不反复点击制造重复提交；访问不到他人成绩或未发布资料。

## 8. 已知边界与验收口径

| 项目 | 当前事实 |
|---|---|
| 人工质量签署 | 固定 30 题有助手预审；独立教师逐题正确性、逐结论引用支持性及正式签署未完成。 |
| 干净安装 | 两套锁文件的全新环境安装、完整依赖闭包及 Linux 镜像构建未验收；MinerU 是上游声明但首版未装的解析路径依赖。 |
| 许可证/授权 | 依赖、模型/权重、教材及再分发条件的完整核对未完成；已有资源来源/演示标记保留，不宣称许可证审计通过。 |
| 真实故障演练 | 有个别历史失败记录和本地 test_mock 故障回归；完整真实认证失败、超时、断网、恢复演练未完成。 |
| PostgreSQL/服务器 | 正式数据库迁移/并发/恢复、HTTPS、目标班级容量与正式服务器均未验收。 |
| 备份恢复 | 保留以前限定 SQLite 记录；本轮按要求不重跑，不宣称正式灾备通过。 |
| 内容与产品范围 | 显式视觉解析与实体图已增加；OCR准确性、完整原生多模态、SSO、教学质量实验及正式容量保证未验收。旧路径、引导式活动和掌握度更新执行入口已删除。 |

2026-11-10 完成旧检索入口清理与界面提示后，本次继续收敛 master、删除退休功能和过期文档，并进行本地回归。不重跑从零浏览器验收、30 题、真实 Judge0 提交与备份恢复；不新增付费评测，保守余额约 0.38 元，未把估算当作提供商账单。最终本地测试数与提交结果记录在 [实施状态](IMPLEMENTATION_STATUS.md)。
