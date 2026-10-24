# 开发计划入口

后续需求、优先级、依赖和验收边界统一维护在 [产品架构与开发路线图](docs/PRODUCT_ROADMAP.md)。
该路线图以当前代码和数据库只读检查为基线；新增需求先归入现有迭代，避免另起重复计划。
具体实现与历次测试记录仍见 [IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md)。

## 初始建设清单（历史记录，不表示当前完成状态）

0. 检查 Git/环境，保存任务与设计文档。
1. FastAPI/SQLAlchemy/Alembic、认证、Docker Compose、React/Vite 基础设施。
2. 可重复种子导入、图谱验证、Neo4j 适配、资源和图谱查询。
3. Monaco、Judge0 异步轮询、隐藏测试保护与持久化。
4. 证据诊断、抗重复掌握度、先修约束路径规划。
5. 规则反馈、可选 OpenAI 兼容服务与对话留存。
6. 教师分析、管理操作、报告和前端联调。
7. 自动化测试、启动验证、复现和演示文档。

阶段进展和真实验收结果见 docs/IMPLEMENTATION_STATUS.md。外部依赖验证单独记录，不能把 mock 测试算作真实服务验收。
