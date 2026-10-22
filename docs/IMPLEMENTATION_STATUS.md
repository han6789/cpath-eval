# 实施进度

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
