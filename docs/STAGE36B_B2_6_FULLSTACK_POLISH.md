# CPathEval 3.6-B2.6：前后端一起收口（教师台 / 学习空间 / 视觉）

- 分支：`feature/3.6-product-ux`（worktree `D:\CPathEval-product`）
- 日期：2026-11-04
- 范围：第三阶段之后的第四（教师台）、第五（学生空间）、第六（视觉统一）在本轮合并收口；继续"砍繁就简"，并在不改变评分/掌握度/路径算法的前提下，修正后端学习口径、提升可解释性。

## 1. 后端改动

| 文件 | 改动 | 原因 |
|---|---|---|
| `app/db.py` | 结构检查由「每个请求」改为「每个引擎一次」 | 原先每个 API 请求都遍历全部表/列并建立 Alembic MigrationContext，是固定开销；行为不变，失败仍 503 |
| `app/services/course_scope.py` | 新增 `published_course_ids`、`ordered_knowledge_ids`、`learning_knowledge_ids` | 学生学习口径改为「有已发布课程时只看该课程知识点」；教师/管理员仍看完整授权范围 |
| `app/services/learning.py` | `states(..., learning_scope=False)`；生成路径时只保留可见先修边；无可见目标时从课程开头取 4 个知识点 | 修复「316 个知识点」「下一步指向遗留知识卡」「先修关系引用不存在知识点」三个真实问题 |
| `app/api/routes.py` | 学生端 `/learning/states`、报告、图谱掌握度改用 `learning_scope=True` | 学生看到的是自己课程的口径；教师学情仍显示真实提交证据 |

**效果（隔离库实测）**：学生知识点从 316 → **92**；学习计划从 4 条遗留知识卡变为课程开头 2 条；教师学情仍显示 2 个已观测知识点，未把真实提交显示成未观测。

## 2. 前端改动

### 教师工作台（第四阶段）
- 班级学情从 6 个图表 + 2 个列表收敛为「4 张统计卡 + 掌握度热力图 + 学生表 + 详情」，去掉题型正确率、评测状态、错误诊断、知识点关联、错题分布五块；
- 教学资料、AI 课程规划的三步主线与自动打开发布版沿用 B2.5；
- 错误提示：详情页保留「查看本课题目 / 查看本课知识地图」的动作。

### 学生学习空间（第五阶段）
- 提交结果页：去掉「Judge0 真实评测适配器」与提交编号；按状态给出可执行建议（编译错误/运行异常/样例未过/全部通过）；样例状态与推断证据改为中文；「获取分级提示」改为「问 AI 学伴」（聊天页已不绑定题目）；
- 学习记录：默认只列有练习记录的知识点，新增「显示还没开始的知识点」；三档状态 + 真实题名；
- 学习计划与首页「下一步」：知识点名称若是教材英文原句（数据质量问题），标题改用所属章节，原句降为「教材原文：…」，不编造名称。

### 视觉与交互（第六阶段）
- 全站 eyebrow 统一为中文（去掉 CONNECT THE CONCEPTS / PRACTICE MAKES PROGRESS / C PROGRAMMING LAB / COURSE LEARNING 等）；
- 加载态文案改为通用的「正在加载…」；
- `vite.config.ts` 测试超时统一 20 秒（课程编排类用例单跑约 4 秒，并行时超过默认 5 秒，属环境负载）。

## 3. 修改文件清单

后端：`app/db.py`、`app/services/course_scope.py`、`app/services/learning.py`、`app/api/routes.py`
前端：`pages/Teacher.tsx`、`pages/SubmissionResult.tsx`、`pages/Dashboard.tsx`、`pages/Path.tsx`、`pages/Practice.tsx`、`pages/Projects.tsx`、`pages/LegacyKnowledgeGraph.tsx`、`pages/courses/Courses.tsx`、`components.tsx`、`knowledgeDisplay.ts`（新增）、`vite.config.ts`、`test/result.test.tsx`

## 4. 验证

| 项 | 结果 |
|---|---|
| 前端 Vitest | 46 文件 / 311 项全部通过 |
| TypeScript / 生产构建 | 通过（保留既有大 chunk 提示） |
| 后端 Pytest | 607 项全部通过（统计行被沙箱钩子吞掉，逐行无 F/E） |
| Ruff | 通过 |
| 真实浏览器（隔离库） | 学生首页/计划/记录 + 教师学情，截图 `backend/outputs/stage36b-audit/browser-stage456/` |
| 接口实测 | 学生 states=92 且 observed=2；教师 overview observed=2；路径 goals 指向课程知识点 |

## 5. 未完成 / 建议下一步

1. **知识点命名**：教材英文原句仍是数据问题，本轮只做展示适配。建议在教师端加「一键整理名称」工作流（或抽取后处理归一化），这是当前最影响观感的数据债。
2. **AI 学伴成功路径**：仍受 A 线 `max_tokens=1000` 根因影响，真实回答失败时已能友好提示；成功展示需 A 线修复后复验。
3. 客观题课程选择器与 URL 参数同步未复验。
4. 项目/审核/旧知识库维护路由保留、入口已隐藏，是否彻底下线待确认。
