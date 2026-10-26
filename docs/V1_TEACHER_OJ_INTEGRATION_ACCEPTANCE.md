# V1 第二阶段：教师 OJ 题目管理集成验收

日期：2026-10-26。依据 [教师 OJ 契约](TEACHER_OJ_PROBLEM_AUTHORING_CONTRACT.md)、[第一阶段搜索验收](V1_SEARCH_INTEGRATION_ACCEPTANCE.md)。本轮集成题目草稿、真实标准解验证、正式题发布及原课程绑定；没有开发学生课程学习中心。

## 1. 基线、合并和范围

初始主工作区干净，`master / cdca538` 与远程相同。fetch后确认：

| 分支 | 实际交付 | 与主分支共同基线 | `--no-ff` 合并提交 |
|---|---|---|---|
| `origin/feature/v1-backend` | `9fe8e27`（代码在 `05c0e9a`） | `cdca538` | **dab46bf** |
| `origin/feature/v1-frontend` | `1c1509e` | `cdca538` | **5bd6a02** |

按后端、前端顺序合并，无冲突；已检查两侧diff，范围为本阶段模型/0009、草稿与验证服务/API、搜索可见性、教师表单和测试。保留全部特性分支与worktree，没有reset、clean、rebase、强推或删除旧题/隐藏测试。

## 2. 实际合同与集成修复

所有接口仍使用 `/api/v1`、原 `{data,meta,error}` 信封及教师/课程授权。新增成功的私有响应使用 `Cache-Control: no-store`。

| 接口 | 实际请求与响应 |
|---|---|
| POST `/teacher/problem-drafts` | `{course_id,request_id,base_problem_id?}` →完整Draft；新建201，同请求同参数重放200；冲突409 |
| GET `/teacher/problem-drafts` | page/page_size/q/course_id/difficulty/knowledge_ids/status →分页DraftSummary，不返回标准解/测试正文 |
| GET/PUT `/teacher/problem-drafts/{id}` | GET完整教师Draft；PUT `{revision,content}` →Draft；内容保存revision+1，旧通过指针失效 |
| POST `.../{id}/validate` | `{revision,request_id}` →202 Validation；queued/running由浏览器每2秒读取，终态停止轮询；同ID同内容只回读原报告 |
| GET `.../{id}/validations/{validation_id}` | 同草稿、同课程管理权限的完整私有报告 |
| POST `.../{id}/publish` | `{revision,validation_id}` →`{draft,problem_id,course_id,student_visible}`；重复发布返回原ID，student_visible按当前课程绑定计算 |

草稿状态：`draft / validating / validated / validation_failed / published`。报告状态：`queued / running / passed / failed / service_error / stale`。逐用例status实际沿用Judge0的 `Accepted / Wrong Answer / Compilation Error / Time Limit Exceeded` 等，以及服务器的 `Queued / Not Run`，并带 `passed/time/memory/stdout/stderr/compile_output/truncated/not_run`。前端已按这些真实值显示中文，不用测试夹具中的snake_case状态冒充真实DTO。

实际修复如下：

- **旧写口切换**：旧POST/PUT `/teacher/problems` 返回409并引导草稿流程，堵住绕过验证的入口；原教师私有GET、学生公开GET、题目ID与历史评测保留。原“题目管理”入口改接编写草稿/正式题库，项目编辑器保留；不保留重复的“题目编写”顶层页签。
- **验证状态同步**：发起后回读草稿，运行中锁定表单/保存/再次验证；报告终态再回读服务器状态后开放发布。保存新内容清除旧报告展示，已发布内容只读。修复原版可能收到passed报告却一直不能发布的问题。
- **未知结果与切课**：创建/复制结果未知时锁定重复操作，明确核对沿用原request_id；不自动生成另一个请求。正式题选择器随外层课程重建作用域并清选择，不再查询上一门课；切除跨课程旧列表占位。未知保存和409保留本地输入，核对后再操作。
- **错误与状态显示**：401会话失败沿用原api.ts；学生教师接口403、外课/未知ID404、非法内容422、版本/状态/配置冲突409、验证忙429、Judge0不可用503。结构错误在运行时探测前拒绝。服务错误报告中未完成用例显示“结果未确认”，不冒充仍在排队或答案错误，不自动重发。
- **幂等与发布保护**：已保存的验证/发布重放在服务不可用时仍可回读；新验证/首次发布仍要求真实运行时可用。运行指纹补入轮询次数/间隔/期限，配置变化需重验；发布摘要不再固定返回false。
- **SQLite与表单边界**：时间响应统一UTC `Z`，排序复用时间规范化，避免naive/aware混排；知识ID完整格式匹配；表单限制最多30个知识标签、30个测试。保存不完整草稿仍允许，验证/发布继续强校验3..30测试、公开与隐藏至少各一个、标准解非空和同课真实SQL知识映射。

没有改Judge0适配器、学生评分/掌握度、worker、RAG、引导式教学或动态路径算法。标准解验证只写私有草稿/报告；正式发布沿用原Problem/TestCase/ProblemKnowledge和课程审核发布体系。

## 3. 数据库与保护验证

真实验收工具：`backend/tools/check_v1_authoring_live.py`，仅允许项目忽略的outputs目录，并要求上一轮隔离库标记匹配；拒绝覆盖已有验收数据库。

- 将上一轮搜索验收库只读备份到 `outputs/v1-authoring-20261026/live/authoring-live.db`，仅在该副本运行Alembic **0008→0009**。
- 迁移前后原有 **33张表逐表逐行摘要一致**；只增加空的problem_drafts/problem_validations，完整性检查ok，外键检查无错误。之后才更换隔离账号密码、建立验收题。
- 全流程结束再次按真实主键比对：原 **23道题、72个用例、45条题目知识映射**的全部原行保持一致；没有删除或覆盖原题/隐藏测试。
- 开发库仍为 **0008**，`.env`及开发库主文件SHA-256与开始时一致。**本轮没有部署迁移开发库；新代码需要0009，直接连接这个旧库会被schema就绪检查拒绝。**后续使用开发库前必须另行备份并获迁移授权。

## 4. 自动化结果

| 检查 | 实际结果 |
|---|---|
| 合并原版后端全量 | 375 passed / 1 warning，252.49秒 |
| 合并原版前端全量 | 28文件 / 161 passed |
| 修复后后端全量 | **378 passed / 1 warning**，286.93秒 |
| 修复后前端全量 | **28文件 / 166 passed** |
| Ruff `check app seed tests tools` | 通过 |
| TypeScript `tsc -b`、Vite生产构建 | 通过 |
| Git diff检查 | 通过 |

回归适配器为明确标记的 `test_mock`，与下节真实验收分开。原旧直写测试改验409及私有GET；课程新增题回归改走草稿/验证/发布；资源编辑的迟到读写保护转在保留的项目编辑器上继续验证，没有删除这些保护场景。新增覆盖运行中锁定与终态发布、真实逐例DTO、未知创建同ID核对、外层切课、服务异常未确认展示、发布后/服务故障时幂等、运行策略变化和结构错误先于探测。

保留既有Starlette/httpx弃用警告及Monaco/图表大chunk提示；不是本轮测试失败。

## 5. 真实Judge0、API和学习证据

真实配置探测返回 **C (GCC 9.2.0)，language_id=50**。使用隔离教师账号和标题带“隔离验收专用”的while累加题，CPU/内存限制沿用实际适配器。代码只提交给真实Judge0，未在宿主机编译执行，也没有替换网络响应。

| 场景 | 实际报告 | 逐用例结果 | 报告等待时间 |
|---|---|---|---|
| 正确标准解 | passed，judge0 | 3×Accepted，3/3 | 18.67秒 |
| 输出恒为0的错误答案 | failed，judge0 | Wrong Answer / Accepted / Wrong Answer，整体不通过 | 22.56秒 |
| C语法错误 | failed，judge0 | Compilation Error / Not Run / Not Run，完成1/3 | 6.50秒 |
| 无限循环，CPU限制0.2秒 | failed，judge0 | 3×Time Limit Exceeded | 20.66秒 |
| **受控轮询故障注入** | service_error，judge0，judge_unavailable | 轮询限1次；没有已确认结果，完成0/3 | 4.05秒 |
| **受控不可达配置** | HTTP503，草稿仍draft | 没有创建验证报告 | 非线上Judge0故障 |

后两项只改变另外两个验收API进程的环境变量，不修改`.env`；轮询故障仍向真实Judge0提交，但没有得到可采信的结果，不能记成通过或断言没有远端执行。不可达地址是人工故障注入，不能称正常Judge0服务发生故障。所有失败题发布均409。

正确题发布产生正式ID `e1df6d542e704cc79aa5b276426e9f91`，最初student_visible=false；重复验证/发布回读原ID，不重复执行或物化。再显式创建课程草稿、保存资源绑定、送审、审核、发布为课程版 `f9e4dc5a133a495fa983390ef0b4e83c`，学生才可搜索和查看；公开详情只有一个样例。

- **绑定前19项、绑定后17项真实HTTP/SQL检查通过**：包括无登录401、学生教师通道403、外课教师404、私有DTO隔离、未绑定题搜索为空/详情404/提交404/自测404、发布可见性与幂等。正常旧OJ自测真实Judge0返回Accepted，未写学习证据。
- **教师验证和自测结束时**：Submission/MasteryEvidence/KnowledgeState均0，验证没有伪造学生成绩。
- 随后隔离学生通过原提交API和原Judge0评测lane完成一次**真实正式提交**：`7e6011548726497dbfee09c0da091972`，accepted、pass_ratio=1、judge_mode=judge0。学生结果只有1个公开用例，隐藏用例暴露数0；这次真实评测产生Submission=1、MasteryEvidence=1、KnowledgeState=2。原路径/证据算法正常执行，未植入通过状态、未修改算法；未启动模型调整worker。
- I2/I3审核、来源、RAG、学伴、引导式教学和动态路径由完整回归覆盖；本轮**没有重新调用真实DeepSeek、Embedding或RAG会话**，不能把自动化结果写成这些外部服务的当前真实验收。

## 6. 真实Edge浏览器与移动端

从原“题目管理”入口进入新工作台，在正式题库选课、按真实ID搜索、选择并复制已发布题；复制草稿r0的标准解为空，由教师明确填写。完成标题编辑、保存到r1、发起真实Judge0、轮询、自动刷新服务器validated状态后显式发布。

- 验证中字段、保存、重复验证均锁定；终态显示真实中文逐用例结果，并出现发布按钮。
- 浏览器产生的验证报告 `9f14827a5919419fa2feb3bd0132d61f` 为真实passed；正式题 `7aba98a5f8a64aaebc2348af19ccbf36` 发布后只读，并明确提示尚未课程绑定、学生不可见。该浏览器题没有自动加入课程或路径。
- 在 **390×844** 实际完成编辑、保存、验证和发布，`scrollWidth=390`；截图已检查，操作控件可见。桌面也实际完成搜索/复制入口。
- 验收中另一路API发布新课程，浏览器旧发布指针查询曾收到两次预期409；旧结果未冒充新范围，随后范围重新读取、搜索恢复，保存和发布成功。未发生未处理脚本异常；控制台的两条网络409如实保留。

浏览器检验使用真实API/SQL/编译服务，没有route mock。最终小改动增加30项选择上限、核对期间和发布结果未知时的写入锁定，并通过完整前端回归；没有将静态截图当作完整流程验收。

## 7. 修改文件、复现与退出结论

分支新增模型、0009、草稿/验证服务和工作台按原交付保留。本次额外集成修改集中在：

- 后端 `api/problem_authoring.py`、`api/teacher.py`、`services/problem_authoring.py`；适配/补充 `test_management.py`、`test_curriculum.py`、`test_problem_validation.py`；新增隔离验收工具。
- 前端 `Teacher.tsx`、`teacher/ResourceManager.tsx`、`ProblemAuthoring.tsx`、`ProblemDraftEditor.tsx`、专用CSS、`problemAuthoring.ts`及Types；补充作者工作台/资源编辑器测试。
- 本记录和 `IMPLEMENTATION_STATUS.md`。没有改初始冻结迁移、Judge0适配器、OJ评测/掌握度/RAG/路径业务模块。

本机证据保存在忽略的 `outputs/v1-authoring-20261026/`：全量日志、migration.json、scenarios.json、私有报告、绑定前后audit、student-submission.json、原题保留校验以及output/playwright截图/快照。随机密码、会话、数据库、私有输出不提交。

复现使用cpatheval环境，在backend执行 `python -m tools.check_v1_authoring_live --live --directory ../outputs/<新目录> --step ...`：先prepare，再serve（正常18083）；依次run、audit、bind、audit、student。受控故障分别以另一个serve进程指定 `--fault unavailable --port 18084`、`--fault poll-timeout --port 18085`，再针对相同端口执行fault。只对明确标记的新副本迁移；prepare/bind/正式学生提交拒绝覆盖或重复；报告已落盘时不自动重发验证。不要用这些命令迁移开发库。

**结论：本阶段教师OJ题目管理最小闭环达到退出条件，代码集成与隔离真实验收通过。** 这不等于完整V1或I4学生中心完成，也不等于开发数据库已部署升级。

遗留边界：BackgroundTasks不是持久任务队列，进程中断依租约回收、人工核对并显式重验；服务异常的未确认结果不会自动续跑。未做PostgreSQL/Neo4j、多进程压力、容器部署、真实模型重新验收或真人课堂验证。开发库0009部署迁移仍待单独授权。保留全部特性分支与worktree，完成后停止。
