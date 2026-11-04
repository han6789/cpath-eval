# CPathEval 3.6-B2.5：砍繁就简 · 可用性改造记录

- 分支：`feature/3.6-product-ux`（worktree `D:\CPathEval-product`）
- 日期：2026-11-04
- 目标：去掉复杂且低价值的输入项与调试式模块，让教师和学生不需要说明书就能用
- 边界：只改前端展示与导航；不重写 RAG、不改评分/掌握度/学习路径算法、不改后端契约（唯一后端改动来自并行的知识地图线，见 §5）

## 1. 砍掉了什么

### 学生端

| 位置 | 删除 | 理由 |
|---|---|---|
| 侧边导航 | 学习路径、知识图谱浏览、实践项目、「更多学习工具」折叠 | 6 项 → 5 项；路径与地图改由首页/课程内部进入 |
| 学习首页 | 4 张统计卡、「知识掌握概览」20 条章节进度、「路径中的练习」、「我的下一步」4 条列表 | 与「下一步」卡片重复；316 个旧目录知识点造成口径失真 |
| AI 学伴 | 「当前题目」下拉、「提示层级」下拉、「实时接收生成状态」开关、模型配置说明 | 自由问答不需要 hint level；技术开关无学生价值 |
| 学习路径 | 目标多选（最多 10 项）、认知负荷滑块、「高级选项：规则规划」、AI 路线预览面板、`推荐证据与权重` 原始 JSON | 学生无法判断「认知负荷」「规则规划」；JSON 是调试信息 |
| 学习记录 | 「近似置信区间」列、Beta 后验说明、知识点/章节双筛选 + 观测开关 | 改为「已掌握 / 需巩固 / 未开始」三档；默认只看有练习记录的 |
| 知识图谱 | 力导向画布、章节/类型/关系/深度 4 个筛选器、独立「已发布课程结构」树 | 改为课程 → 章 → 节 → 知识点地图（见 §5） |
| 编程练习 | 无课程时「请先选择课程，再搜索题目」空态 | 默认选中第一门可访问课程 |
| 小节页 | 「缺口（视频）：现有课程资源模型不提供视频」、「（CAS 冲突）」 | 学生无法处理的内部状态与并发术语 |

### 教师端

| 位置 | 删除 | 理由 |
|---|---|---|
| 侧边导航 | 「其他教学工具」折叠（实践项目、项目审核、旧知识库维护） | 减少与主线无关的入口；路由保留 |
| 课程页底部 | 重复的「其他教学工具」按钮组 | 与导航重复 |
| 教学资料 | 「检索预览」调试页签；侧栏改为「1 资料 → 2 分析与审核 → 3 编排发布」 | 编号混乱（补充/历史混排）且检索预览属调试能力 |
| AI 课程规划 | 三个平行页签改为「课程内容与发布 / AI 自动规划 / 批量生成正文」；进入时自动选课程并打开发布版 | 消除「请选择课程」「请选择版本」双空态 |

## 2. 修改文件

前端（我这一轮）：
- `src/app/StudentLayout.tsx`、`src/app/TeacherLayout.tsx`
- `src/pages/Dashboard.tsx`、`Chat.tsx`、`Path.tsx`、`Report.tsx`、`Teacher.tsx`
- `src/pages/WorkbenchTutor.tsx`、`src/pages/courses/SectionPage.tsx`、`src/pages/courses/LearningCourseCard.tsx`
- `src/pages/teacher/MaterialsWorkspace.tsx`
- `src/components/ProblemPicker.tsx`
- 测试：`dashboard.next-step`、`path`、`chat.contract`、`course-rag`、`demo-workflow`、`student-learning`、`workbench-tutor`

并行知识地图线（同一 worktree，未提交，本轮一并验证并提交，见 §5）：
- `src/features/knowledge-map/*`、`src/pages/Graph.tsx`、`src/pages/LegacyKnowledgeGraph.tsx`
- `src/pages/teacher/CourseKnowledgeGraph.tsx`、`backend/app/services/course_knowledge_map.py`、`backend/app/api/curriculum.py`、`backend/tests/test_course_knowledge_map.py`
- 测试：`knowledge-map*.test.*`、`materials-workspace.test.tsx`

## 3. 效果（真实浏览器，隔离库）

- 学生导航 5 项；首页只剩「我的课程 → 下一步 → 最近提交」
- 课程排序：有发布正文的课程在前（Essential C 第 1，演示目录第 2）
- 编程练习打开即有题目，不再出现「请先选择课程」
- 学习记录：裸提交 ID 改为题名；默认 2 条已掌握记录，可勾选「显示还没开始的知识点」
- AI 学伴失败时显示：「学伴刚才没能完成这次回答，可能是模型服务暂时不可用。请重试，或换个问法再问一次。」+「技术详情」折叠 +「参考的课程资料（5 处，供核对）」折叠
- 教师直接进入 AI 课程规划时自动打开发布版 V2 并显示目录与正文

截图：`backend/outputs/stage36b-audit/browser-simplified/`

## 4. 验证

| 项 | 结果 |
|---|---|
| 前端 Vitest | 46 文件 / 311 项全部通过 |
| TypeScript (`tsc -b`) | 通过 |
| 生产构建 | 通过（保留既有大 chunk 提示） |
| 后端 Pytest | 607 项全部通过（统计行被沙箱钩子吞掉，逐行统计无 F/E） |
| Ruff | All checks passed |
| 真实浏览器 | 学生首页/学伴/路径/记录/练习/小节 + 教师首页/资料/规划 共 13 张截图 |

## 5. 与并行开发线的说明

- `feature/3.6-rag2`（A 线）：未接触；`llm.py` 的 max_tokens 根因仍由 A 线负责。本轮学伴展示使用 B2 已提交的 `TutorReplyView/TutorErrorNotice`，失败提示已完全学生化。
- 同 worktree 的 B3 知识地图改动（19:50–20:26，未提交）已被本轮复用：教师/学生图谱页现在共用 `features/knowledge-map`，`CourseKnowledgeGraph` 成为薄封装。因前端已依赖该模块，本轮将其一并纳入提交并做了全量验证；其产品验收仍应作为 B3 单独进行。

## 6. 未完成 / 待确认

1. 教师「班级学情」仍有 6 张图表（热力图、题型正确率、评测状态、错误诊断、知识点关联、错题分布），信息密度偏高，建议下一轮收敛为「概览卡 + 学生表 + 详情」；
2. 首页「下一步」仍可能指向 legacy 知识卡（路径默认目标来自旧目录），需在学习路径的数据口径上把默认目标锚定到当前课程；
3. 客观题练习页的课程选择器是否随 URL 参数高亮，需再验一次；
4. 项目/审核/旧知识库维护路由保留但入口已隐藏，是否彻底下线待确认。
