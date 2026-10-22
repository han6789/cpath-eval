# 验证计划

后端 Pytest：认证、token 失效、学生间与课堂间隔离；seed 数量/类型/关联/DAG；评分、诊断、掌握度重复/限额；先修补学、目标/负荷/排序；Judge0 编译/超时/错误/base64；隐藏用例保护；事务原子性；规则学伴与 session 所有权；API 提交至路径闭环（明确 mock）。

前端 Vitest + Testing Library：登录、错误态、提交/轮询、图谱筛选、学习路径、教师访问。TypeScript 类型检查与 Vite production build。

外部集成：可配置 PostgreSQL 迁移、Neo4j 同步查询、Judge0 正确/错误代码真实执行与 LLM。缺失服务记录为未验收。README 从干净环境启动步骤与本机 smoke 分别记录。

## 第一阶段隔离回归

普通测试在导入应用前屏蔽.env和继承的服务环境，使用登记过的临时SQLite数据库；HTTP/网络误调用与开发库连接直接失败。原种子仅在临时模板中初始化，服务测试使用test_mock。真实外部测试须标记external并显式`--run-external`；不得默认读取开发凭证。

本轮后端66项、前端9项通过。新增覆盖四种知识状态、阅读不加分、先修诊断与资源不足、相同目标的不同状态路径、负荷、项目限额、有效评测、重复成功/失败代码、路径复用、历史未完成项保护、重复阅读幂等和刷新一致性。命令与实际输入/输出见PHASE1_PATH_REPAIR.md、PHASE1_TEST_PATHS.json。
