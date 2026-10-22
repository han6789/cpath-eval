# 架构

React/TypeScript/Vite 使用 React Router、TanStack Query 管理路由和服务端状态；Monaco 编辑代码，Cytoscape 展示局部知识图，ECharts 展示学习分析，Tailwind 提供统一样式。

FastAPI 的 API、服务、仓储、算法和外部适配器分层。SQLAlchemy 事务中原子保存用例结果、诊断、掌握度和路径。提交在数据库排队，由独立 worker 领取并调用 Judge0，避免请求阻塞及重启丢任务。开发默认一个 worker；PostgreSQL 通过行锁支持多 worker。

PostgreSQL 保存业务数据和可校验的图投影，Neo4j 保存异构图；Neo4j 模式查询失败明确报错。显式 sql 模式用于无 Neo4j 的本地开发，响应包含数据后端标记。无 Redis：数据库队列已经满足当前任务量。

Judge0 使用 base64 输入输出和逐用例 token 轮询。外部不可用将提交标记 service_error，不更新掌握度。任何路径均不执行用户代码。LLM 仅生成辅助提示，不参与客观评分。

认证使用 PBKDF2 哈希及有过期时间的随机 bearer token（数据库只保存 token 哈希）。课堂范围隔离，教师仅访问所属班级；管理员管理全局资源。生产部署要求 HTTPS、反向代理和非演示凭证。
