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
