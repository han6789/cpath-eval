# 隔离 PostgreSQL 迁移与并发验收

本入口验证部署所用 PostgreSQL 16 上的迁移、真实双连接 CAS、SQL worker 与 API 题目验证的领取/恢复，以及 Markdown 讲义导入的事务与数据隔离。全部数据明确标记为 `test_mock`，不使用开发库、业务库或真实课堂记录。普通 `backend/tests/` 的临时 SQLite 连接保护保持原样。

## 运行

本机须已有运行中的 Docker、Miniconda `cpatheval` 及项目后端依赖。在仓库根目录执行：

```powershell
# rc.7 worker 专项，固定选择 32 项：
./scripts/test-postgres-isolation.ps1 -Suite worker
# rc.8 API 题目验证专项，固定选择 16 项：
./scripts/test-postgres-isolation.ps1 -Suite validation
# rc.10 Markdown 导入专项，固定选择 11 项：
./scripts/test-postgres-isolation.ps1 -Suite markdown-import
# 默认 all，当前收集 74 项；不代表本轮执行了历史全部测试：
./scripts/test-postgres-isolation.ps1
```

rc.6 的 15 项迁移与双连接验收及 rc.7 的 32 项 worker 专项保留原始结果；rc.8 只执行题目验证专项，不把历史 47 项记作本轮重跑。rc.7 在 PostgreSQL 16.16 的最终结果为 **32/32 通过，0 failure/error/skip**，pytest 退出码为 0；容器清理为 `removed`，临时凭据清理为 `absent`。rc.8 的实际结果另记于下文及[实施状态](IMPLEMENTATION_STATUS.md)。

脚本使用与 `compose.yaml` 一致的 `postgres:16-alpine`，记录实际镜像摘要和服务器版本。每轮创建全新容器、随机 `127.0.0.1` 端口、专用 `test_mock` 用户及随机库名；数据目录放在临时内存文件系统中，不挂载现有卷。首次运行可能需要下载镜像。

连接配置由启动器生成并暂存于本轮证据目录，验收夹具只接受仓库 `output/` 下的显式配置、指定回环端点和专用库名。应用导入前禁用 dotenv 并清除业务设置与 libpq 环境变量，所有 SQLAlchemy 连接精确绑定本轮端点。HTTP、模型和代码执行请求被阻止。不要把业务 `DATABASE_URL` 传给这个入口。

独立测试目录是 `backend/postgres_acceptance/`。直接运行但没有启动器配置时，测试会跳过且不会连接数据库；这不算验收通过。启动器要求实际执行非零测试、退出码为零且 JUnit 中无失败、错误或跳过。

## 覆盖范围

- 从空库通过完整 Alembic 链升级至当前 head，核对当前模型的表、列和可空性以及 schema readiness。
- `0018 → head → 0018` 往返保留旧业务行，新增工作稿表从空开始，并核对其唯一约束；最终恢复至 head。
- 自适应计划首次保存、已有计划更新和进入下一轮，在两个真实 PostgreSQL 后端连接中竞争同一修订，仅一个成功，另一个收到冲突。
- 当前题目作答的 PostgreSQL JSON/窗口查询、学生范围隔离，以及自适应和工作稿读取的零写入约束。
- 私人工作稿首次保存、更新、删除与保存竞争及相同写入身份重放；核对并发结果、作者隔离、其他业务行及学生正式正文保持不变。

单连接设置连接、语句、锁和空闲事务超时；并发使用显式同步屏障并核对不同的 `pg_backend_pid()`。整轮 pytest 有总时限。这里验证规定的竞争场景，不推断任意并发强度下都成立。

rc.7 的 32 项 worker 专项位于 `backend/postgres_acceptance/test_worker_claims.py`，使用生产服务函数和真实 PostgreSQL 事务，覆盖 Judge0 正式评测、教材全文分析、课程目录、课程正文与图谱构建五个通道：

- 两连接竞争同一任务时，仅一个持久化领取成功；有两项排队任务时，竞争失败的调用不会阻止后续任务推进。
- 候选选择/领取边界的状态变化须重新复核：Judge0 在锁定 SELECT 执行前设置交错，其余四通道在候选 SELECT 后、领取前设置交错；未到期的 running 任务不得回收。正文和教材同工作区的任务互斥，前一任务结束后下一项仍可推进。
- 教材、目录与正文三类备课模型任务在两个恢复者竞争时保留响应、使用量与费用预留；仅复用已持久化的响应检查点，没有响应的在途结果保持未知，不自动再次调用供应方。
- Judge0 与图谱过期任务进入明确终态，不自动重试外部工作；迟到 worker 的异常不能覆盖真实数据库中已提交的恢复终态。

正文逐例检查所有权、续租并保存代码检查点，已完成的失败检查也保留；`unavailable` 不算已完成。相关隔离 SQLite 回归补充验证长任务、暂停、修订号和重启恢复，不把这些回归冒作真实 Judge0 验收。外部执行与检查点提交之间仍有在途未知窗口。

rc.8 的 16 项题目验证专项位于 `backend/postgres_acceptance/test_problem_validation.py`。它直接调用 API 后台任务所用的生产领取、回收和中断处理函数，保持 Validation→Draft 锁序：

- queued/running 候选被读出后，另一连接续租或提交终态；分别覆盖按草稿及全局两种回收入口，共 8 项。
- 旧报告回收不能回退新的 validation 身份、草稿修订及内容；两个清理者竞争只完成一次状态转移，两入口各自验证，共 4 项。
- 迟到 `_finish_interrupted` 保留已提交的恢复终态及更新后的草稿，共 1 项。
- `ensure_c` 或首例 `poll` 期间由另一连接执行真实过期回收，旧任务不写迟到结果、不再提交后续例，共 2 项。
- 两个独立连接竞争同一 queued 报告，只允许一个持久化领取，共 1 项。

并发线程显式持有 Connection，跨 commit 仍占用各自后端，核对不同 `pg_backend_pid()`；用 Event/Barrier 控制交错。外部适配器及所有输入/响应是明确的 `test_mock`，单领取在首个运行检查边界截停，不把它当作真实判题完成。

rc.10 的 11 项 Markdown 导入专项位于 `backend/postgres_acceptance/test_markdown_import.py`，直接调用生产预览、导入、普通编辑及审核发布服务，不替换课程锁、修订检查或 commit：

- 预览核对无 DML；无效指纹、旧修订和缺失知识点的应用被拒绝，回滚后全表与基线相同。拒绝的应用可以取得真实课程锁，不把它描述成从未发出 SQL UPDATE。
- 同预览与同修订不同预览分别双连接竞争，只允许一次完整追加、修订只增一；再次重放返回 409。
- 普通编辑、提交审核与完整审核发布路径分别与导入按两种锁顺序竞争，共 6 项。发布路径真实执行提交、审核及发布；发布胜出时修订为 4、正式指针更新，导入胜出时草稿修订为 2、正式指针不变。这不表示另一个版本发布后，本草稿的导入必然冲突。
- 真实 PostgreSQL 延迟约束触发器在 commit 阶段注入明确的 `test_mock` 故障，检查其他连接看不到未提交内容，回滚后没有半份目录、正文或修订。
- 导入真实 commit 后，另一连接将草稿推进到修订 3；本次导入回执仍为自身修订 2，不把后续编辑误报成本次结果。

两个业务连接显式持有并核对不同 PID；Event/Barrier 规定交错，另一个只读观察连接用 `pg_blocking_pids()` 确认实际锁等待。非空资源卡片、旧正文与关系、两位作者的私人工作稿均纳入保留检查；学生当前正式正文在指定交错中保持一致。这里只验证列出的事务边界。

## 证据和清理

证据保存在 `output/verification/postgres-isolation/<run-id>/`：命令结果、JUnit、pytest stdout/stderr、数据库日志及镜像身份。失败轮次保留，不能用后续成功覆盖。

rc.7 首轮 31 项通过、1 项失败的证据保留在 `20261129T092721201Z-6687f5a6/`。失败来自图谱测试释放连接后又核对历史 PID，连接池复用使不同后端断言失败；测试改为 Judge0/图谱两分支都持有显式连接，保留不同后端断言与业务逻辑。最终 32 项全部通过的独立证据在 `20261129T092854511Z-c1c3448d/`，没有覆盖首轮记录。

rc.8 前两轮各 **13 通过 / 3 失败，0 error/skip**，JUnit 分别为 **23.953 秒**和 **24.063 秒**，证据分别在 `20261129T094538858Z-19bbc918/`、`20261129T095151094Z-84e1a4c0/`。三项均因 worker 在预定外部边界前退出而失败，原始门、PID、状态和调用次数断言没有放宽。先修正了新增草稿夹具的正式输入约束（知识点、至少 3 例及公开/隐藏组合）；第二轮仍失败，随后 DTO 往返诊断定位默认整型数值与重载浮点值造成内容指纹差异。两轮的自有容器均为 `removed`、临时凭据均为 `absent`，未覆盖失败记录。

新增夹具在存储及计算指纹前使用真实 DTO 校验路径规范化数值，并在入库后回读 `_content()` 断言指纹一致；失败诊断透传原中断函数，不改变生产控制流或并发断言。最终在 PostgreSQL **16.16** 执行 **16/16 通过，0 failure/error/skip，JUnit 3.875 秒**，pytest exit 0，证据 `20261129T095617600Z-527b9fdb/`；自有容器为 `removed`、临时凭据为 `absent`。三轮镜像 digest 相同。最终测试文件 SHA256 为 `A09C0F43D0CB03059BC1B8E660243D674FE8914994B0C7F34477FB927E0A8733`；修正后的全库 Ruff 通过，记录在 `output/verification/validation-rc8-final-ruff-20261129T095617593Z/`。纯 DTO 诊断另存于 `output/verification/validation-dto-fingerprint-20261129T095546658Z/diagnosis.json`，不将它当作 PG 或教学效果证据。

rc.10 新导入专项首次在 PostgreSQL **16.16** 执行 **11/11 通过，0 failure/error/skip，JUnit 4.541 秒**，runner 与 pytest 均 exit 0。原始运行在 `output/verification/pg-markdown-runtime-20261129T1200272780393Z/suite/20261129T120031885Z-74f75286/`；验收根目录 `output/verification/pg-markdown-runtime-20261129T1200272780393Z/` 的 `verification.final.json`、`junit.checked.json` 保存核验结论。完整输入前后指纹在 `inputs.before.json`、`inputs.after.json`，双归属标签原值在 `ownership.observed.json`，独立容器不存在核验在 `container.absence.json`。容器清理为 `removed`，两份临时凭据均为 `absent`；镜像 digest 与上述 rc.8 相同。静态检查在 `output/verification/pg-markdown-static-20261129T115655960044Z/`。本轮默认 all 只执行 collect-only，实际收集 **74 项**，没有重跑历史 63 项。新测试文件 SHA256 为 `106bb576a9daed556b8922862d296bbd43f96eb79c49634de52d9924d5cc334d`，runner 为 `28e79d6bb9435aca06599530d7f9f32049094be90bc791f43a51f5619bba77e0`。

容器带本轮运行 ID 和 `test_mock` 双标签；清理只作用于匹配归属的容器。即使容器检查或日志保存异常，也独立尝试删除临时凭据并恢复进程环境。容器删除、凭据删除或清理核验失败都会使整轮失败，结果中保留阶段和清理状态。日志与报告不保存连接密码。

## 验收边界

这套入口调用生产事务及 SQL 领取/恢复服务；资料检查、外部调用边界和故障注入显式标记 `test_mock`，不启动完整 worker 服务，不调用 Judge0、模型、Embedding 或索引，不执行学生代码，不导入学生成绩。它不证明外部任务 exactly-once，也不覆盖生产容量、多实例压力、大班集中提交、PostgreSQL 备份恢复、持久卷断电恢复、完整 Compose、正式服务器安装或完整外部 AI 故障演练。题目验证使用 API 的 `BackgroundTasks`，不属于五个 worker 通道，rc.8 由独立 validation 专项覆盖指定的并发恢复和迟到写入交错；rc.10 的 Markdown 专项不重跑其他通道。

测试通过表示这些 PostgreSQL 工程场景有实际证据；自适应参数校准、预测比较及教学收益仍需授权课堂数据和单独研究。当前版本的实际执行结果与未验收范围见[实施状态](IMPLEMENTATION_STATUS.md)。
