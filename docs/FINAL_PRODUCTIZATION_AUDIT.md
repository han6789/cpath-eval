# 最终收口审计与分阶段计划

审计日期：2026-10-30。以当前代码和只读查询为准，历史验收不代替本轮验证。

## 一、保护基线

- 当前 `master`，HEAD `0b19717b8704f97c26b1bb9f28b68df5281ff5ea`；本轮 `git fetch origin` 成功，`master...origin/master = 8 0`。
- 保留全部 7 个 worktree：主目录及 i2/i3/v1 前后端；6 个特性 worktree 均干净。主目录已有 25 个修改文件及未跟踪的演示脚本、图谱、测试、验收文档等，已在忽略目录 `outputs/productization-20261030/before/` 保存副本和原始 diff。
- 最新任务书优先：不提交、不推送、不合并、不 rebase、不删除 worktree，不改 `.env`、remote 或开发库。已记录 `.env` 和开发库文件摘要用于最终核对。
- 开发库只读检查：`backend/cpatheval.db` 为 **0008**，integrity_check=ok；当前代码要求 **0010**。1 门课程，0 课程版本/发布版/资料/分块，9 次提交、4 条证据、2 条知识状态。现有成绩保留，不导入种子或迁移开发库。

## 二、功能矩阵（实施前）

| 功能 | 分类 | 当前代码入口与真实边界 | 本轮处理 |
|---|---|---|---|
| 登录、角色、班级授权 | 后端已实现、前端已展示 | security、course_scope、App；教师/学生导航已有未提交改善 | 保留，完善首页和角色文案 |
| 新建一门课程 | 尚未实现 | Course/Classroom 模型已有；API 只能新建版本，不能新建课程 | 增量 API 与课程管理页，复用班级授权 |
| 章/节/知识点编辑、审核、发布 | 后端已实现、前端已展示 | curriculum、CurriculumManager；CAS/审核指纹/显式发布 | 保留安全流程，分开课程管理与 AI 规划 |
| PDF/PPTX/DOCX/TXT/MD 解析分块 | 后端已实现、前端已展示 | document_parser/docx_parser、materials、CourseMaterials；同步解析，失败返回422 | 展示真实分阶段结果与片段预览；不虚构后台队列 |
| Embedding、向量索引与检索 | 后端已实现、前端已展示 | embedding、materials.retrieve；向量保存在 SQL，索引为显式调用 | 展示错误、索引数量与重试；保留发布/资源权限 |
| OCR、旧 PPT 转换 | 尚未实现 | 扫描 PDF 给警告，旧 PPT 提示另存 PPTX | 如实说明支持范围，不扩展无关解析架构 |
| 从资料抽取知识/关系 | 后端已实现、前端已展示 | course_extraction、CandidateReview；最多8块/8000字，模型只生成候选 | 保留人工处置和逐字来源；不将向量当图谱 |
| 已发布知识图谱 | 后端已实现、前端已展示 | curriculum.student_structure、Graph、LessonGraph；教师新增 CourseKnowledgeGraph 尚未提交 | 补章/节归属与清晰来源，保留学生真实掌握状态 |
| 资料→AI候选→人工编排→正文→审核发布 | 部分实现，需要完善 | extraction、lesson_content、CurriculumManager 均有；入口拆散，缺新课创建 | 串联课程导航与明确下一步；不新建第二套规划器 |
| 小节正文生成、教师编辑 | 后端已实现、前端已展示 | lesson_content、LessonContentEditor；来源/生成记录/教师修订分开 | 保留并纳入完整演示课程 |
| 学生课程首页、目录、正文、续学 | 后端已实现、前端已展示 | student_learning、courses/*；块级CAS位置、版本/撤回门禁 | 改进首页课程入口，跨节与OJ回读验收 |
| 普通问答、OJ学伴、历史与RAG引用 | 后端已实现、前端已展示 | chat、tutor_contract、Chat、WorkbenchTutor；普通问答限制已有未提交修复 | 区分自由问答/课程/小节/OJ上下文，移除原始调试JSON |
| 小节绑定问答 | 后端已实现、前端未展示 | ChatInput.lesson_context、build_lesson_context 已校验；LessonTutor发送禁用 | 按正式合同接入、历史隔离、迟到响应保护 |
| 流式回答 | 尚未实现 | 目前同步POST /chat与complete，界面只显示等待 | 在保留结构/引文校验的前提下增加真实服务流式通道 |
| 教师题目草稿→答案验证→发布 | 后端已实现、前端已展示 | problem_authoring、ProblemAuthoring；Judge0验证和公开/隐藏用例 | 保留，真实验证后才能发布新题 |
| Monaco、自测、正式OJ评测 | 后端已实现、前端已展示 | execution、judging、worker、Practice；只用Judge0 | 隔离数据跑真实评测，故障如实记录 |
| 学习证据→掌握状态→动态路径/报告 | 后端已实现、前端已展示 | learning、goal_routes、route_adjustments、Path/Report | 不预置成绩，真实提交后回读闭环 |
| 教师分析、CSV、项目及审核 | 后端已实现、前端已展示 | teacher、ResourceManager、ProjectReviews | 独立入口保留 |
| 完整可重复演示课程 | 部分实现，需要完善 | 原seed为224知识点/22题的旧通用目录；未提交脚本只复制单节旧试点 | 新建幂等隔离初始化，6节/24知识/18题/4资料，来源明确 |

开发库不能直接运行新版全部接口：需要另行备份和明确授权后才可升级。隔离数据库升级不代表开发库已部署。

## 三、参考项目研究

本轮实际读取 GitHub 仓库、递归源码树和下列源码，不直接复制实现。参考项目使用 AGPL，当前改造仅借鉴交互组织，不引入其源码或 Next.js。

- [LearnHouse](https://github.com/learnhouse/learnhouse)，本轮源码快照 `3b13dae544e12faeff04812f142460ce1206e185`：`apps/web/app/orgs/[orgslug]/dash/ClientAdminLayout.tsx`、`components/Objects/Activities/AI/AIActivityAsk.tsx`、`components/Objects/Courses/CourseProgress/CourseProgress.tsx`。学习全局工作区、内容旁的 AI 面板、课程进度与活动导航；活动 AI 采用流式会话，教学上下文由活动决定。
- [Open edX Authoring](https://github.com/openedx/frontend-app-authoring)，`a3a7e085d99b2f32fb4475ac94d41cad9abaf95c`：`src/course-outline/CourseOutline.tsx`、OutlineTree/OutlineNode 目录。借鉴创作端课程层级、状态与局部编辑；在 CPathEval 映射为章→节→正文块，审核发布仍由原后端负责。
- [Open edX Learning](https://github.com/openedx/frontend-app-learning)，`230799eb258f0434a56a87c88e18c920e30f67f3`：`docs/decisions/0002-courseware-page-decisions.md`、`0003-course-home-decisions.md` 与 `src/course-home`。课程首页/目录/进度与正文学习分层，创作与学习职责分开。
- 页面结构检查采用上述页面级组件与官方项目展示，未声称登录其私有演示环境。源文件和树保存在忽略的审计目录，可复核。后续浏览器截图核对本项目界面。

映射：教师首页→课程列表→课程资料/AI规划/编辑发布/题目；学生首页→我的课程→目录→小节正文+AI侧栏→OJ→证据/路径。保留 React+Vite+TypeScript、现有API与SQL图谱。

## 四、实施及验收顺序

1. **审计完成**：保护快照、只读数据库核验、功能矩阵和参考源码研究。
2. **后端定向补缺**：课程创建/管理、资料阶段读投影、学伴课程范围及流式；沿用已有权限、RAG、发布和OJ。
3. **前端产品化**：教师首页/课程管理与资料/规划职责分开；学生课程续学；正式小节学伴和引用；统一中文状态与390px布局，保留其他工具。
4. **演示数据**：只在显式outputs隔离库初始化；通过Alembic迁移、真实审核发布合同建立6节/24知识/18题/4资料；账号随机密码存忽略目录。无假AI历史、无预置学生证据或成绩。
5. **完整联调**：启动隔离API、worker、Vite，使用已有配置的真实服务，分别记录教师链和学生链；不可用服务保留真实失败。
6. **最终验收**：Pytest、Ruff、Vitest、TypeScript、Vite build、桌面与390px浏览器；核对保护摘要，交付修改清单、启动与5–10分钟演示说明。

每阶段结果追加到 IMPLEMENTATION_STATUS；测试适配器标记 test_mock，和真实服务验收分别记录。
