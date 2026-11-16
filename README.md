# CPathEval

**C 语言课程教学与在线编程学习系统 · 3.6 收尾候选版**

教师整理教材、审核知识、编排并发布课程；学生阅读课程、使用 AI 学伴、完成客观题和 OJ 编程练习；教师查看真实阅读、作答与提交记录。不预置学生成绩，不以阅读或聊天推断掌握度。

当前部署、升级、启停、备份恢复与师生快速上手统一见 **[交付与使用手册](docs/DEPLOYMENT_36.md)**。本机已有环境继续使用 Miniconda `cpatheval`，不要重建数据库或导入演示成绩。

教师备课统一为“准备资料 → 编排与完善 → 预览发布”：进入课程时继续已有任务或版本，已发布课程点击“修改课程”优先复用草稿；目录、正文与资源在同一编辑工作台处理，支持目录就地改名/新增、有效草稿自动保存和本标签页编辑位置恢复，版本历史和辅助工具按需展开。保存失败或冲突时保留输入、暂停自动保存并提示核对。预览页集中核对内容，一次明确确认完成送审与审核，最后单独确认正式发布。已有 AI 整课草稿仍可选用；本轮侧重简化操作，没有新增智能生成能力。工程检查、离线界面检查与真实服务验收的区别见实施状态。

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

这些检查不能替代独立教师人工签署、干净环境安装或正式服务器验收。本轮不重跑从零浏览器、固定 30 题、真实 Judge0 提交或备份恢复演练；剩余保守预算约 0.38 元，无新增付费评测。

## 代码与证据

- `backend/app/`：API、业务服务、适配器、SQL 模型；`backend/alembic/`：结构迁移。
- `frontend/src/`：React / TypeScript 教师与学生界面；`scripts/`：本机启动脚本。
- [当前架构与保留边界](docs/ARCHITECTURE.md)、[知识引擎技术边界](docs/KNOWLEDGE_ENGINE.md)。
- [实施状态与已知边界](docs/IMPLEMENTATION_STATUS.md)、[上轮真实验收记录](docs/PRODUCTIZATION_20261109.md)。

当前只维护 `master` 主线；过期分支、研究执行入口和阶段文档已清理，历史可从 Git 提交查阅。演示资源与隔离初始化见 [演示指南](docs/DEMO_GUIDE.md)。遵守 [AGENTS.md](AGENTS.md)：Gitee 托管、禁止强推，不提交 `.env`、密钥、数据库或 `.workbuddy/`。
