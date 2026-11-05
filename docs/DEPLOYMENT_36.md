# 3.6 部署与运维

本页面向部署人员。教师和学生通过网页使用课程、练习与问答，无须处理模型、数据库或 Git。

## 本机升级

使用 Miniconda `cpatheval`，后端命令始终从 `backend/` 执行。升级已有库时不要运行 bootstrap/seed，不要覆盖 `.env`。

停止当前 API 和 worker。先备份 SQLite，再执行迁移：

```powershell
cd D:\CPathEval\backend
conda activate cpatheval
python -m tools.database_backup --source .\cpatheval.db --destination D:\CPathEval-backups\before-36.db
python -m alembic upgrade head
python -m alembic current
```

目标备份文件必须不存在；每次使用新的文件名。备份包含课程原件、正文、题目及学习记录。保留旧程序版本，迁移后先检查健康接口和原有数据，再恢复服务。

根目录 `.env` 配置实际数据库、Judge0、Embedding 和模型。`GRAPH_BACKEND=sql`，`RAG_MODE=rag2`，正式部署保持 `LEGACY_LEARNING_ENABLED=false`；先不启用图谱检索或付费重排，按真实效果决定是否启用。模型认证错误必须修正，不能用规则回复冒充 AI 回答。

从仓库根目录分别运行 `scripts/run-backend.ps1`、`scripts/run-worker.ps1`、`scripts/run-frontend.ps1`。仅 API 启动不会完成正式判题。公网教学应使用受控的 Judge0 实例；不运行宿主机编译器，不把公共 CE 队列视为可保证的教学基础设施。

## 新数据库与真实账户

正式部署 `ALLOW_DEMO_ACCOUNTS=false`。全新库只执行 `python -m alembic upgrade head`，不需要导入演示资源。通过本地运维命令创建实际账户；密码从隐藏输入提示读取，不作为命令参数或写入文档：

```powershell
python -m tools.accounts create --username teacher01 --name 教师姓名 --role teacher
python -m tools.accounts create --username student01 --name 学生姓名 --role student
```

教师登录后建立课程。运维人员查看已创建教学班并加入学生：

```powershell
python -m tools.accounts classes
python -m tools.accounts enroll --username student01 --class-id 实际教学班ID
python -m tools.accounts password --username student01
```

重复入班不生成重复记录；重置密码使旧登录会话失效。创建账户不会生成成绩、知识掌握度或学习路径。命令需要服务器数据库访问权，仅由部署人员执行。

## 容器部署

Compose 默认使用 PostgreSQL + SQL 图谱，不再要求 Neo4j，初始化只执行 Alembic 迁移，不导入演示用户和资源。先在 `.env` 配置独立的数据库密码和外部服务，再执行：

```powershell
docker compose config --quiet
docker compose up --build -d
docker compose exec api python -m tools.accounts create --username teacher01 --name 教师姓名 --role teacher
docker compose logs --tail=100 api worker
```

默认端口只绑定回环地址，公网访问需要由部署人员配置反向代理、HTTPS 和访问策略。`legacy-graph` profile 仅保留旧投影容器，不属于正式使用的必需服务。不要使用 `down -v` 清理教学数据。

本轮未将 Docker/PostgreSQL 正式服务器部署写为通过；部署到目标机器后必须重新验收。

## 恢复与验收

SQLite 恢复时先停止 API/worker，把已核验备份恢复到新路径，不直接覆盖原库：

```powershell
python -m tools.database_backup --source D:\CPathEval-backups\before-36.db --destination D:\CPathEval-restored\cpatheval.db
```

工具使用 SQLite backup API，包含 WAL 中已提交数据，并执行完整性检查；它不备份 `.env` 或外部 Judge0 服务。旧库恢复后配合对应程序版本，或在恢复副本上重新执行迁移。PostgreSQL 使用部署环境的数据库备份工具，另做实际恢复演练，不能把 SQLite 验收当成 PostgreSQL 已通过。

交付前至少检查：健康接口 schema ready、原用户可登录、学生之间/教师课程之间隔离、阅读记录恢复、客观题判分、Judge0 自测和正式提交、学伴成功/失败提示、教师回读结果。外部故障时保留已有成绩与草稿，不伪造成功或启用 mock。
