# 第三阶段 3.1：前端布局与路由验收

日期：2026-10-30。范围为页面骨架、导航与课程/版本上下文；复用现有业务页面、API 和算法，不进入资料管理、编辑器或 OJ 的整体改版。

## 基线与原有工作保护

- master，HEAD `0b19717b8704f97c26b1bb9f28b68df5281ff5ea`。
- 使用只读 `git ls-remote --heads origin` 核实远程 master 为 `b93a4dac80bdbaf55ed66c3a85d92d41a2bcd851`，本地领先 8 个提交；逐一检查了这 8 个提交，没有同步、重写或移动分支。
- 开始时 42 个已修改文件、38 个未跟踪文件；仓库外备份：`C:/Users/30269/AppData/Local/Temp/cpatheval-stage31-protection-7rhx1fjk`，包含 baseline.json、before.patch 和前端原文件副本。
- 当前 checkout 以外的六个 worktree 保持干净；HEAD、refs、暂存区不变。未提交、推送、合并、reset、clean 或 rebase。
- 后端原文件、根目录 .env、开发数据库、第二阶段隔离演示库逐一 SHA256 验证不变。开发库仍为 0008，演示库仍为 0010，无迁移。
- 本轮在已有前端实现上增量调整；原有未提交工作未被恢复成 HEAD 或删除。完整本轮增量差异和文件保护结果保存于忽略目录 outputs/stage31-verification/。

## 页面与路由

教师与学生各有独立布局、导航组件，公共外框负责宽度、侧栏、顶栏、移动账户菜单和课程上下文；业务页面通过嵌套 Outlet 接入。

| 范围 | 入口 |
|---|---|
| 教师首页、课程 | `/teacher`、`/teacher/courses` |
| 教师课程内工作区 | `/teacher/courses/:courseId/materials`、`curriculum`、`graph`、`problems` |
| 教师学情 | `/teacher/analytics`，明确统计全部授权班级，不冒充当前单课统计 |
| 其他教师工具 | `/teacher/projects`、`/teacher/reviews`、`/teacher/maintenance/graph` |
| 学生课程空间 | `/courses`、`/courses/:courseId`、`/chapters`、`/sections/:sectionId` |
| 学生独立工具 | 原 `/practice/:id?`、`/chat`、`/graph`、`/path`、`/report`、`/projects/:id?` |
| 账户 | 原 `/settings` |

- 教师旧 `/teacher?workspace=...&course=...&edition=...` 使用 replace 导向对应入口，保留额外查询参数。
- 导航保留课程 ID 和 edition；显式切课清除旧版 ID、旧小节及 OJ 来源，不沿用上一门课的本地选择和对话。
- 课程首页和目录按 expected_edition_id 读取摘要；旧版链接给出版本变化提示，不将当前目录冒充旧版。
- 课程编排的版本载入/创建回写路由；拒绝另一门课的版本响应；原 revision/CAS、候选审核及未知写入恢复继续保留。
- 同一教师课程工作区切页保留已经挂载的课程规划状态。错误边界用 resetKey 恢复异常，避免用 React key 强制清空健康页面状态。
- OJ 保留原完整来源核验、提交、草稿和评测逻辑；题库返回、课程目录和侧栏保留上下文。聊天内部切课、历史选择与 URL 同步。
- 本轮不拆分正文编辑器、不改变图谱/RAG/路径/OJ 算法，不创建占位业务页。教师图谱继续展示现有 API 的当前发布快照；全局报告与路径保持原接口范围，导航参数不被解释为新增历史查询或独立课程路径。

## 修改文件（相对本轮开始时的工作树）

新增：

1. `frontend/src/app/StudentLayout.tsx`
2. `frontend/src/app/TeacherLayout.tsx`
3. `frontend/src/app/WorkspaceShell.tsx`
4. `frontend/src/app/navigation.ts`
5. `frontend/src/app/workspace.css`
6. `frontend/src/test/workspace-routing.test.tsx`
7. `frontend/src/test/workspace-course-contract.test.tsx`
8. `docs/STAGE31_FRONTEND_SHELL_ACCEPTANCE_20261030.md`

增量修改：

1. `frontend/src/App.tsx`
2. `frontend/src/ErrorBoundary.tsx`
3. `frontend/src/components/ProblemPicker.tsx`
4. `frontend/src/pages/Chat.tsx`
5. `frontend/src/pages/Practice.tsx`
6. `frontend/src/pages/Teacher.tsx`
7. `frontend/src/pages/courses/Courses.tsx`
8. `frontend/src/pages/courses/CourseHome.tsx`
9. `frontend/src/pages/courses/CourseChapters.tsx`
10. `frontend/src/pages/courses/SectionPage.tsx`
11. `frontend/src/pages/teacher/CurriculumManager.tsx`
12. `frontend/src/pages/teacher/ProblemAuthoring.tsx`
13. `frontend/src/pages/teacher/ResourceManager.tsx`
14. `frontend/src/pages/teacher/TeachingHome.tsx`
15. `frontend/src/test/app-mobile-account.test.tsx`
16. `frontend/src/test/navigation-role.test.tsx`
17. `frontend/src/test/error-boundary.test.tsx`
18. `docs/IMPLEMENTATION_STATUS.md`（仅在末尾追加本轮记录）

原 215 项测试用例全部保留。两份导航/账户测试的定位随本轮明确要求的新菜单名称和 DOM 范围调整，角色隔离、href、退出登录断言继续执行；没有删除用例或跳过测试。新增 20 项回归，包括双课程切换、版本隔离、同课状态保留、旧入口、角色保护、浏览器历史、聊天上下文与异常恢复。

## 验证结果

| 检查 | 结果 |
|---|---|
| 完整前端测试 | 35 文件、235 项通过（原 215 + 新增 20） |
| TypeScript 与 Vite 生产构建 | `npm run build` 通过 |
| 完整 Pytest | 422 项通过，退出码 0 |
| Ruff | `python -m ruff check app tests seed tools` 通过 |
| diff 检查 | `git diff --check` 通过 |
| 原文件和数据库保护 | 见 protection.json；后台、配置、磁盘数据库和其他 worktree 不变 |

日志：`outputs/stage31-tests.log`、`outputs/stage31-build.log`、`outputs/stage31-pytest.log`。保留已有 React 重复 key、测试 query 数据及 Starlette/httpx 弃用提示；Vite 的 Monaco/图表大块警告仍在。没有把应用范围 Ruff 通过扩大为整个 backend 目录通过：历史 `scripts_verify_judge0.py` E401 本轮未修改。

## 浏览器验收与截图

通过 Playwright CLI 验证真实 React 页面、真实后端路由及第二阶段真实数据。为保护磁盘数据库，启动器仅放在上述仓库外备份目录：只读打开 stage2 演示库，SQLite backup 到共享内存数据库，真实认证和页面读取使用内存副本；登录/阅读位置只影响进程内存。没有生成新课程、试题、成绩或掌握度，没有改后端文件。验收服务为临时用途，结束后停止。

真实浏览器已核对：

- 教师旧资料链接跳到新课程路由，4 份资料、13 个文本块保持可读。
- 教师资料页进入课程规划保留版本；刷新后真实选择器恢复第 8 版及原审核记录；后退返回资料页。
- 学生直接打开带版小节，读取正文、引用、知识关系与已有通过记录。
- 小节进入原 OJ，Monaco 可用；刷新保留来源；返回原小节成功。
- 从小节侧栏进入 AI 学伴时，URL 与真实课程选择器一致；后退恢复小节。
- 桌面 1440×1000、手机 390×844；实测文档宽度分别为 1440、390，没有横向溢出。

截图均位于 `outputs/stage2-c-demo-20261030/output/playwright/`：

- `stage31-teacher-home.png`
- `stage31-teacher-materials.png`
- `stage31-teacher-curriculum.png`
- `stage31-student-lesson.png`
- `stage31-student-oj.png`
- `stage31-student-mobile.png`

双课切换、跨课程版本和本地草稿等边界使用明确的 test_mock 回归；真实演示库只有一门课程，不宣称完成真实两课程浏览器验收。本轮未重新执行 AI 问答、Embedding 或 Judge0 提交；OJ 仅有原编译器只读探测，不将布局验收写成外部生成/评测重新验收。初次浏览器访问仍有已有 favicon 404，业务页面未观察到未处理脚本异常。

## 停止点

3.1 到此完成。资料页去重、正文编辑器拆分、学生三栏学习布局、OJ 操作区优化、学伴和学习报告产品化均留待后续阶段。本轮不提交、不推送、不合并。
