# 验证计划

后端 Pytest：认证、token 失效、学生间与课堂间隔离；seed 数量/类型/关联/DAG；评分、诊断、掌握度重复/限额；先修补学、目标/负荷/排序；Judge0 编译/超时/错误/base64；隐藏用例保护；事务原子性；规则学伴与 session 所有权；API 提交至路径闭环（明确 mock）。

前端 Vitest + Testing Library：登录、错误态、提交/轮询、图谱筛选、学习路径、教师访问。TypeScript 类型检查与 Vite production build。

外部集成：可配置 PostgreSQL 迁移、Neo4j 同步查询、Judge0 正确/错误代码真实执行与 LLM。缺失服务记录为未验收。README 从干净环境启动步骤与本机 smoke 分别记录。
