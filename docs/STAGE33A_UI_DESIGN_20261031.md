# 3.3-A 样板页面视觉重构与验收

日期：2026-10-31。范围：教师教学首页、教师资料与知识构建、学生课程首页及小节阅读（第三组含两个页面）。不包含完整课程正文编辑器、题目管理或学情页面重构。

## 1. 实际研究与设计落点

本轮读取了公开前端代码并查看实际仓库图像。没有访问参考产品的私有课程，也没有复制其业务代码、图片或框架。

| 参考证据 | 观察 | 本项目的具体落点 |
| --- | --- | --- |
| [LearnHouse DashboardHome](https://github.com/learnhouse/learnhouse/blob/main/apps/web/components/Dashboard/Home/DashboardHome.tsx) | 紧凑欢迎区域、真实统计、近期课程与快捷操作分栏 | 教师首页改为统计条、横向课程卡、备课捷径和次级流程说明 |
| [LearnHouse DashLeftMenu](https://github.com/learnhouse/learnhouse/blob/main/apps/web/components/Dashboard/Menus/DashLeftMenu.tsx) | 炭黑导航、白色图标、清楚的当前空间 | 保留 3.1 路由结构，侧栏改为 220px 深色、薄荷色选中态、独立白色顶部栏 |
| [LearnHouse 仓库 README](https://github.com/learnhouse/learnhouse) | README 宣传图内的课程目录界面：中性画布、课程封面、内容留白 | 采用课程视觉封面、浅灰画布、白色内容面板。封面用本项目 HTML/CSS 绘制，仅装饰，不表达学习成绩 |
| [Open edX CourseOutline](https://github.com/openedx/frontend-app-authoring/blob/master/src/course-outline/CourseOutline.tsx) | 课程层级树、状态栏、操作区域和弹窗分离 | 资料工作台采用左侧步骤、右侧任务区；原文放在原有详情面板，保留审核与发布分离 |
| [Open edX CoursewareContainer](https://github.com/openedx/frontend-app-learning/blob/master/src/courseware/CoursewareContainer.tsx) | 目录、学习序列、单元内容和位置分工 | 小节学习采用课程目录、正文、AI/练习栏；所有链接保留课程版本，复用现有学习位置服务 |
| [Open edX 课程目录截图](https://github.com/openedx/frontend-app-learning/blob/master/src/plugin-slots/CourseHomeSectionOutlineSlot/screenshot_default.png) | 可展开章节、完成标记、按章节进入内容 | 学生课程首页展示全部章节折叠目录；完成标记来自服务端 reading_state，与成绩分开 |

成功下载的源码和两张参考图保存在 `outputs/stage33a-ui-20261030/references/`。LearnHouse 图片是 README 宣传图而非本轮登录产品截图。下载日志也保留了 SSL、404 和限流失败，不将失败链接当作成功研究记录；已读取的本地前阶段研究材料仅作为补充。

## 2. 设计体系与后续迁移规范

实现集中在 `frontend/src/design-system.css`，由 `main.tsx` 在基础样式后引入。保持 React + Vite + TypeScript，无新增依赖、字体下载、富文本框架或设计组件库。

| 项目 | 已实施规范 |
| --- | --- |
| 色彩 | 文字 #20252b，次级 #657077，画布 #f6f7f9，面板白色，边界 #e4e7eb；操作强调 #176d5c，AI 强调 #7150a4 |
| 字体 | Inter / Segoe UI / PingFang SC / Microsoft YaHei / sans-serif 系统回退；页面标题 28px，移动端 24px；正文约 13px，标签 10–12px，正文行距约 1.95 |
| 布局 | 桌面侧栏 220px；内容 max-width 1520px、桌面水平留白 36px；面板间距 24px；面板圆角 14px，控件 8px |
| 响应式 | 1250px 学习目录移到上方；1000px 工作台流程栏横排、首页附栏换行；780px 阅读改为单列；650px 使用移动导航及 18px 内容留白，主要按钮至少 44px 高 |
| 按钮 | 同一任务区保留突出主操作，次操作白底描边，低频动作文字按钮；禁用保持真实原因，focus-visible 明确可见 |
| 表单/筛选 | 持久标签；搜索与筛选直接作用于实际数组，不修改后台状态；无结果时明确说明 |
| 卡片/表格 | 卡片代表课程、文件或独立任务，不为每条解释额外建卡；延续现有表格语义与滚动区域，不替换真实数据源 |
| 导航 | 顶部空间与课程上下文；保留既有侧栏、新旧路由、课程 ID、edition ID、小节上下文；页面内目录使用原生 details/summary |
| 加载/错误/空态 | 延用 Loading、ErrorBox、Empty 的真实查询状态；无数据不显示假成功，未知进度显示“进度待确认”，统计读取失败显示“—” |
| 成功/保存 | 继续使用服务端状态与现有保存状态机，不新增定时器模拟完成；阅读同步、冲突、未知写入、重试入口全部保留 |
| AI | 浅紫背景只表示 AI 辅助区域；保留来源、候选和教师审核文案。Embedding 是语义索引，候选审核后才能进入正式课程流程 |
| 无障碍 | 保留原生弹窗焦点管理、跳到主内容、键盘焦点；当前小节使用 aria-current，装饰封面 aria-hidden；支持 reduced-motion |

后续页面复用 `StudioHeading`、`CourseCover`、`LearningOutline` 和现有 Panel/Badge/ErrorBox/Empty，不再各自追加新色板和独立侧栏。优先使用 `studio-*` 局部布局类，新增样式不得改变版本、权限、来源和数据写入契约。迁移课程编辑器等页面前应分别做桌面、390px、失败态及未保存离开检查。

## 3. 页面与交互变化

- **教师首页**：四项实际统计、可搜索课程卡、当前正式版/未发布版数量、按当前课程版本定位的备课链接。统计接口失败时不展示零成绩。
- **资料工作台**：课程和实际资料统计在顶部；五步知识构建流程在左侧，文件检索/筛选、详情、抽取及上传入口在右侧。移除新资料列表中重复汇总，旧入口仍保留原汇总。上传、解析、分块、向量、检索、发布分别呈现。
- **学生课程首页**：课程封面与正式版本、继续学习、全部章节折叠目录、真实阅读进度和学习工具分区。此前仅展示最近五节，现在六节均可从本页目录进入。
- **小节学习**：左目录、中正文、右 AI/资源；移动端目录折叠、附栏移至正文后，顶部可直达本节学伴。现有五类正文、教师修订说明、来源展开、理解检查、局部图谱、OJ 回跳上下文保持可用。

## 4. 真实隔离验收

验收库：`outputs/stage33a-ui-20261030/ui-demo.db`，从 3.2.1 验收库复制；没有迁移。教师和学生使用第二阶段真实账号，密码未记录在本文。临时 API 使用 18096、前端 5177，仅进程配置。验收临时 runner 位于仓库外保护目录，不是后端业务修改。

为避免 UI 验收影响课程，临时 runner 除登录/退出和学习位置写入外，阻止课程写操作，并阻止外部模型、Embedding、Judge0 请求。真实读取来自实际 FastAPI/SQL 服务，未 mock 页面响应。自动化测试中的 mock 独立标记为 `test_mock`。

| 实际操作 | 结果及边界 |
| --- | --- |
| 教师首页与课程搜索 | 读取 1 门课程、4 份索引资料、2 位学生、3 次提交及 2 次通过；使用不存在搜索词显示空结果，不生成课程 |
| 资料列表和状态 | 实际 4 份资料、13 块、4 份索引就绪；私有筛选结果为 0（本课四份均已发布），恢复“全部”后仍为 4 |
| 原文详情与过滤 | 实际读取文档修订和行号，函数资料为 2 块/2 向量；搜索“返回值”返回对应原文；390px 下详情本身无横向溢出 |
| 原文到抽取 | 从资料详情进入选择片段界面，URL 保留文档、课程及 V9；未提交新抽取、不产生模型费用 |
| V9 候选审核 | 实际读取 5 节点、1 关系、合并/保留结果、逐字引文和来源警告；从审核进入编排、后退和刷新均保留 V9。未再次审核或发布 |
| 学生首页 | 实际已发布 V8、6 章/6 节/24 知识点；已阅 6/6 来自既有学习记录，不是本轮模拟成绩 |
| 小节正文 | 原五类内容块可读，正文 r3、引用、教师修订说明和真实历史通过记录保留 |
| 学伴历史 | 读取既有真实回答，展开“02-教师自编变量与分支.md · 第 1–23 行”来源；切换内容块后历史选择清空，不携带旧上下文 |
| 目录/返回/刷新 | 当前小节 aria-current 正确；从第 1 节跳至第 2 节，后退及刷新后仍为对应课程 V8 |
| OJ 入口 | 关联题链接仍带 from_course/from_section/from_edition/from_content_revision；没有提交新程序或重新调用 Judge0 |
| 桌面与移动 | 四个视图在 1440px 桌面与 390px 视口实测；页面 scrollWidth 不超过 clientWidth。移动端纵向滚动、代码块内部横向滚动为正常设计 |

请求状态记录见 `outputs/stage33a-ui-20261030/api-checks.jsonl`，截图见同目录 `output/playwright/`。记录中的已完成实际 API 请求均为 200；未把仅点击入口当作新生成、新上传或新发布验收。

## 5. 截图对照

统一对照页：`outputs/stage33a-ui-20261030/visual-review.html`，并排展示四个视图改造前后及移动版；参考图单列展示并标明出处。所有前后图都是真实浏览器截图，没有使用设计稿代替运行结果。

| 视图 | 改造前 | 改造后 |
| --- | --- | --- |
| 教师首页 | `before-teacher-home.png` | `after-teacher-home.png` |
| 资料工作台 | `before-teacher-materials.png` | `after-teacher-materials.png` |
| 学生课程首页 | `before-student-course.png` | `after-student-course.png` |
| 小节学习 | `before-student-lesson.png` | `after-student-lesson.png` |

补充截图：`mobile-*.png`、`after-knowledge-review.png`、`real-tutor-history.png`。

## 6. 修改文件与验证

| 文件 | 本轮变化 |
| --- | --- |
| frontend/src/design-system.css（新增） | 统一视觉 token、控件状态、响应式和样板布局 |
| frontend/src/components/Studio.tsx（新增） | 装饰封面、分区标题、版本化学习目录 |
| frontend/src/main.tsx | 引入设计系统样式 |
| frontend/src/pages/teacher/TeachingHome.tsx | 教学首页布局、真实课程搜索和版本化操作 |
| frontend/src/pages/teacher/MaterialsWorkspace.tsx | 流程侧栏与资料任务区 |
| frontend/src/pages/teacher/MaterialLibrary.tsx | 资料搜索、状态筛选和紧凑处理行 |
| frontend/src/pages/teacher/CourseMaterials.tsx | 工作台列表不重复显示汇总，旧入口保留 |
| frontend/src/pages/courses/CourseHome.tsx | 课程概览、章节目录和真实进度分区 |
| frontend/src/pages/courses/SectionPage.tsx | 阅读布局、目录与学伴位置，原状态机不变 |
| frontend/src/test/studio-design.test.tsx（新增） | 4 项 test_mock 回归：版本链接、统计失败、文件操作定位、版本目录 |
| docs/STAGE33A_UI_DESIGN_20261031.md（新增） | 参考映射、设计规范及验收 |
| docs/IMPLEMENTATION_STATUS.md | 追加本轮记录 |

- 完整 Vitest：250 项通过，保留此前 246 项及全部断言。
- TypeScript + Vite 生产构建：通过。仍有现有 Monaco/图表等大 chunk 提示，未为本轮视觉任务改依赖或打包策略。
- 完整 Pytest：428 项通过；Ruff `app tests seed tools` 通过；保留 Starlette/httpx 弃用警告。
- `git diff --check`：通过；本轮未改旧测试预期。
- 保护快照在仓库外：`C:/Users/30269/AppData/Local/Temp/cpatheval-stage33-protection-hb8x3dn8`。按开始时 SHA256 比对现有文件，既有改动仅在本轮列出的 7 个前端文件和状态文档上增量叠加；未删除任何基线文件。后端代码、.env、开发库和三份源演示库未变。
- HEAD 仍为 `0b19717b8704f97c26b1bb9f28b68df5281ff5ea`、master，本地对已记录 origin/master 领先 8 个提交；7 个 worktree 保留。没有 fetch 改远程引用、建分支、迁移、提交、推送或合并。

## 7. 未验收与下一步边界

本轮未重新执行上传、向量生成、知识抽取、候选写入、正文生成、最终发布或 Judge0 评测；其原有逻辑和保护没有修改。V9 仍待发布，学生仍使用 V8。演示仅一门课程，不能声称完成多课程数据切换的浏览器验收；跨课程与版本防串逻辑由既有测试及新增版本链接测试保护。

公共壳层与控件已采用新视觉，但课程完整编辑器、题目管理、学情、独立 OJ 等仍是后续业务布局迁移范围，没有宣称全站每页均完成。极端长文件名、大规模课程、特殊浏览器和屏幕阅读器尚未全矩阵验收。开发环境仍有既有 favicon 404、构建大包和测试弃用提示。本轮在样板页面交付后停止。
