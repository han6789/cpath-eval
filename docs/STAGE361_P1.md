# CPathEval 3.6.1 P1：可用性收口（术语、内部 ID、练习覆盖）

- 分支：`codex/3.6-release`
- 日期：2026-11-05
- 对应审计编号：T1、T2、T3、T4、T5、S1、S2、S3、S4、V1

## 1. 修改内容

| 文件 | 行为变化 |
|---|---|
| `frontend/src/app/WorkspaceShell.tsx` | 顶栏不再显示原始课程版本 ID（`b1da779ee4`），改为“课程版本已固定” |
| `frontend/src/pages/teacher/CurriculumManager.tsx` | `COURSE STUDIO`、`PROPERTIES` 改中文；`V2 / r5 / 当前工作区` 改为“学生当前看到：第 2 版 · 正在查看：第 2 版（已发布）” |
| `frontend/src/pages/teacher/PublicationCheck.tsx` | `RELEASE` 改中文；修订号改“第 N 次修订”；新增“练习覆盖”核对项 |
| `frontend/src/pages/teacher/MaterialsWorkspace.tsx` | `COURSE STUDIO / 备课工作台` 改为“备课工作台” |
| `frontend/src/pages/teacher/TeachingHome.tsx` | `COURSES`、`AI ASSISTED TEACHING` 改中文 |
| `frontend/src/pages/teacher/LessonContentEditor.tsx` | `LESSON`、`V9 · 正文 r3` 改为中文版本与修订表述 |
| `frontend/src/pages/courses/CourseHome.tsx` | `COURSE`、`CURRICULUM` 改中文 |
| `frontend/src/pages/courses/SectionPage.tsx` | `LESSON 01 / 23` 改为“第 1 / 23 节”；`正文修订 r3` 改为“正文已保存” |
| `frontend/src/components/tutor/displayModel.ts` | 新增 `stripInternalIds`：正文中的 32 位 chunk/知识点 ID 不再展示（历史消息同样生效） |
| `backend/app/services/chat.py` | 提示词明确要求正文不写 chunk_id 等内部标识 |
| `frontend/src/features/knowledge-map/CourseKnowledgeMap.tsx` | 固定课程版本时不再闪空画布（修复既有 Vitest 失败） |
| `frontend/src/pages/ObjectivePractice.tsx` | 按小节筛选时标题为“本节练习”；本节无题时说明并提供“查看本课程全部题目” |
| `frontend/src/components/ProblemPicker.tsx` | 已有选中题目时，空结果提示改为“没有更多可添加的题目；已选题目保留在上方” |

## 2. 解决的实际问题

- **S1 内部 ID 泄漏**：真实 AI 回答正文曾出现 `（818d6d559e9e4e74862028294af9fc81）`；现在展示层与提示词双重收口，历史消息也不再显示。
- **T4 发布核对缺少练习覆盖**：验收课程 23 节只有 1 节有练习，旧核对仍显示“已核对”；现在明确显示“23 节中 1 节至少有一道练习，22 节暂无练习”，状态为“需处理”。
- **T1/T2/T3/S3/S4 术语与版本语境**：默认视图不再出现英文 overline、原始版本 ID、`V2/r5` 混排。
- **S2 本节练习入口**：按小节筛选时标题、空状态与下一步动作一致。
- **T5 关联页状态矛盾**：已选题目与“没有匹配”不再同时让人误解。
- **V1 前端基线失败**：`knowledge-map.test.tsx` 恢复通过。

## 3. 真实浏览器验收

环境：API `127.0.0.1:8000` + 前端 `127.0.0.1:5173`，验收库副本，真实 LLM。

| 检查 | 结果 |
|---|---|
| 教师编排页顶栏 | 无 `b1da779ee4`、无 `V2`、无 `r5` |
| 发布核对 | 出现“练习覆盖 / 需处理 / 23 节中 1 节至少有一道练习；22 节暂无练习” |
| 学生小节页 | 显示“第 1 / 23 节 · 小节学习”，无 `LESSON`、无“正文修订 r3” |
| 学生历史 AI 回答 | 32 位十六进制 ID 数量为 0，回答正文完整 |
| 本节客观题空状态 | 有说明和“查看本课程全部单选题”动作 |

截图：`backend/outputs/stage361-20261105/shots/after-publish-coverage.png`、`after-section.png`、`after-chat-history.png`。

## 4. 测试结果

| 检查 | 结果 |
|---|---|
| 后端 Pytest | 623 项全量运行，无失败（日志 `backend/outputs/stage361-20261105/pytest.log`） |
| Ruff | All checks passed |
| 前端 Vitest | 46 个文件 / 314 项全部通过（修复前为 313 通过 / 1 失败） |
| TypeScript | `npx tsc -b` 通过 |
| 生产构建 | `npm run build` 通过（仅有既有的大 chunk 提示） |

## 5. 未解决 / 下一阶段

- 知识地图仍只画目录归属，未展示先修/相关与节点来源（P4）。
- 57/92 知识点仍是英文原句；本阶段只收口展示，未改历史课程版本（P4）。
- 合同失败整轮丢弃、引用语义一致性未处理（P3）。
- 全局异常无堆栈/错误码、`ErrorBox` 无重试（P5）。
- 真实 Judge0 提交与批量正文生成未在本阶段重跑（P6）。
