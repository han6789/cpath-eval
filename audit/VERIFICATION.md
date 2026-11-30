# 验证范围、执行记录与证据索引

日期：2026-11-30（Asia/Shanghai）。审计基线：`dd991ccf33a2ee57f30edc791f482946e2b68293`，分支 `codex/product-refactor`。本轮没有修改业务代码，没有迁移、重置或连接正式业务库。工程测试、真实浏览器体验及合成指标探针分别记录，不相互替代。

## 1. 环境与隔离

| 项目 | 本次实际环境 |
|---|---|
| Python | Miniconda `cpatheval`，Python 3.11.17；`D:/Users/30269/miniconda3/envs/cpatheval/python.exe` |
| Node / npm | Node v26.13.0 / npm 11.20.0 |
| 后端普通测试 | 现有 `tests/conftest.py` 创建临时 SQLite，清除 `.env` 配置，默认阻断外部网络；外部适配器为明确测试替身 |
| 既有浏览器验收 | 真 Uvicorn / Vite / Chrome / worker，全新隔离 `test_mock` 库；初始无作答或成绩，Judge0 使用正式适配器 |
| 产品体验走查 | 根代理另用 `output/playwright/audit-20261130/session.db` 和安全测试账号，从真实页面提交作答、确认阅读及查看教师学情 |

浏览器隔离预览工具明确禁用 AI 和 Embedding，未调用付费模型，不把禁用时的反馈视为模型内容质量验收。Judge0 故障没有转用 mock 或宿主机执行。客观题结果由真实页面操作生成；另有一项标量报表探针使用人工构造的 `test_mock` 分数，单独标注。

## 2. 工程验证：确切命令与实际结果

下列是本次实际执行的核心命令；PowerShell 外层还将 stdout/stderr 写入日志并记录 UTC 起止和退出码。`output/` 是本地证据目录，完整原生结果留存于本机；本报告引用的必要副本已放在 `audit/evidence/verification/`。

在 `D:/CPathEval/backend`：

```powershell
& 'D:/Users/30269/miniconda3/envs/cpatheval/python.exe' -m pytest --junitxml=D:/CPathEval/output/verification/audit-20261130/pytest.xml
& 'D:/Users/30269/miniconda3/envs/cpatheval/python.exe' -m ruff check app seed tests tools postgres_acceptance
```

在 `D:/CPathEval/frontend`：

```powershell
npm test -- --reporter=default --reporter=json --outputFile=D:/CPathEval/output/verification/audit-20261130/vitest.json
npm run build
```

| 检查 | 实际结果 | 公开审计证据 |
|---|---|---|
| Pytest 全量默认集 | **880 passed**；0 failures/errors/skipped，exit 0。JUnit 318.432 秒，终端 318.50 秒 | [终端](evidence/verification/pytest.txt)、[JUnit](evidence/verification/pytest-junit.xml) |
| Ruff 五个实际目录 | **All checks passed**，exit 0 | [终端](evidence/verification/ruff.txt) |
| Vitest 全量 | **69 个文件、659 项通过**，0 failed/pending，exit 0；套件 25.74 秒 | [终端](evidence/verification/frontend-test.txt) |
| TypeScript / Vite build | exit 0，Vite 9.59 秒 | [终端](evidence/verification/frontend-build.txt) |

[机器汇总](evidence/verification/summary.json)保留执行环境、命令结果和 UTC 时间。Pytest 从北京时间 19:12:16 至 19:17:54；前端测试从 19:12:16 至 19:12:45，随后构建至 19:13:03。没有为了增加通过次数重复执行全套。

前端测试保留既有测试夹具/jsdom 性能提示，构建保留大分包提示：CodeEditor 2,298.82 kB（gzip 596.44 kB）、charts 565.57 kB（gzip 192.43 kB）。包体积提示是后续测量线索，不能据此直接认定实际操作发生卡顿。本次未进行目标班级容量、长时间压力或受限网络性能验收。

## 3. 既有真实浏览器套件：失败阶段与未执行范围

在 `D:/CPathEval` 实际执行：

```powershell
./scripts/test-product.ps1 -ApiPort 18042 -WebPort 15196 -EvidenceRoot D:/CPathEval/output/playwright/audit-regression-20261130
```

本次运行 ID：`20261130T111216458Z-33e14b49`。隔离 API、worker、Vite 和 Chrome 均已启动，随后套件在编程自测阶段失败，进程 exit 1。[运行结果](evidence/verification/regression-run-results.json)为 `stage=browser`、`status=failed`。

**失败前实际通过三个汇总检查：**

1. 新学生能力未知，初始作答和成绩为零。
2. 答错后只在对应知识点进入基础支持；同日同题纠正不增加独立能力证据。
3. 两道不同检查答对后，下一知识点解锁。

**阻塞表现：**编程练习页提示 `Judge0 请求失败 (ConnectError)，请检查地址、认证和服务健康状态`，`运行自测`按钮禁用。脚本尝试点击该按钮，30 秒超时；浏览器关闭后，未完成的 `waitForResponse` 又报告目标已关闭，这是驱动器的次级错误。原始页面和失败没有删除或改写：

- [浏览器结果](evidence/verification/regression-browser-results.json)
- [异常与页面文本](evidence/verification/regression-browser-failure.txt)
- [失败截图](evidence/verification/regression-failure.png)

`pageerror` 数组为空仅表示没有捕获到页面 JavaScript 异常，不能将这次业务失败解释为通过。单次连通失败也不能推断 Judge0 适配器本身存在确定缺陷；当前事实是所配置服务不可连接、编程主流程被阻塞，需要先恢复依赖后再验证。

**该次套件未执行到：**真实 Judge0 自测成功、正式判题、失败后的复习检查、三轮迭代、教师汇总和个体详情。没有重试以覆盖失败，没有借用历史通过记录。套件的教师部分本身只查学情和详情，不创建课程、发布任务或保存干预，因此即使未来整套通过，也不能单独证明完整师生协同闭环。

## 4. 根代理另行浏览器体验：已核对的证据

根代理使用独立浏览器会话继续体验不依赖 Judge0 的流程。本节只列已存在且本次核对过的证据；它与上节失败套件不是同一个运行，不应合并声称“套件全通过”。更完整的业务测试矩阵由产品报告汇总。

| 已确认事实 | 可复核证据 | 结论边界 |
|---|---|---|
| 登录页提供账号密码登录；新生进入课程后可进入学习规划 | [登录页](evidence/01-login-no-registration.txt)、[进入课程](evidence/03-course-enter-no-diagnostic.txt)、[新生规划](evidence/04-fresh-checkpoint-plan.txt) | 没有通过页面完成新账号注册或独立入学诊断 |
| 学习困难场景已实际产生错误和支持建议；另两类学生也形成独立记录 | [连续不同题错误](evidence/10-struggling-after-three-distinct-errors.txt)、[优秀学生](evidence/14-excellent-after-three-correct.txt)、[普通学生](evidence/18-ordinary-two-correct.txt) | 这是短期脚本化学习表现，不代表真实学生长期能力或教学收益 |
| 迭代模式可依次进入三轮；第一轮确认阅读后可推进；历史通过不直接完成第二轮；第三轮显示各知识点检查 2/2 和全轮完成 | [首轮](evidence/19-spiral-round1.txt)、[阅读完成](evidence/20-spiral-reading-complete.txt)、[第二轮旧记录不够](evidence/21-spiral-round2-old-passes-not-enough.txt)、[第三轮完成](evidence/24-spiral-round3-complete.txt) | 本轮主要是客观题和阅读，未覆盖成功的正式 OJ 判题或跨日复习 |
| 学生查看学习记录；教师汇总可见三位测试学生，只有困难学生被标为需要支持 | [学生记录](evidence/25-ordinary-learning-report.txt)、[教师汇总接口](evidence/28-teacher-adaptive-overview.json)、[教师页面](evidence/28-teacher-overview-three-students.txt) | 汇总一致不等于教师干预已下达或效果已评估 |
| 学生调用教师自适应汇总接口返回 403 | [拒绝回执](evidence/27-student-teacher-api-denied.json) | 只证明这一已执行接口的角色拦截，不概括所有跨教师/跨班权限 |
| 教师页面创建了新课程并进入编排工作台 | [创建后的标识](evidence/32-created-course-ids.json)、[工作台](evidence/32-new-course-authoring.txt) | 此条只确认创建与进入工作台；发布、学生可见性等以后续独立证据为准 |
| 教师手工保存正文，经预检、审核并显式发布课程第1版，随后给已有学生选课并发布一道判断题 | [正文保存](evidence/33-new-course-lesson-saved.txt)、[课程发布](evidence/35-course-published.txt)、[选课保存](evidence/36-course-enrollment-saved.txt)、[题目发布](evidence/37-objective-created-published.txt) | 证明课程准备和已有学生选课链，不证明首批名册建立或学习任务发布 |
| 未选课学生访问新课返回404；目标学生可进入、确认阅读并答题，教师随后看到1名学生、1次客观题作答、1节阅读 | [访问拒绝](evidence/38-unenrolled-access.json)、[学生可见](evidence/39-target-student-course-visible.txt)、[正文阅读确认](evidence/41-new-course-reading-complete.txt)、[作答后计划](evidence/42-new-course-plan.json)、[教师同步](evidence/43-teacher-new-course-learning-synced.txt) | 阶段40仅为课程概览，实际阅读确认是41；一题后1/1完成符合当前门槛，不等于能力证据充分或任务/干预闭环已实现 |
| 教师上传自写Markdown资料并解析为1个文本块 | [上传结果](evidence/45-resource-upload-result.txt)、[解析完成](evidence/46-resource-list-parsed-index-disabled.txt) | Embedding在隔离预览禁用且索引未触发，不能称为索引运行失败；未完成两层公开及学生下载/检索验收 |
| 困难学生同日订正3题后，独立观察仍3、估计仍约0.297，关卡进度变1/3且安排明日复查；教师建议关注由1变0，全班作答24变27 | [订正后学生计划](evidence/47-struggling-corrected-all.json)、[订正后教师接口](evidence/48-teacher-after-corrections.json)、[教师页面](evidence/48-teacher-after-corrections.txt) | 24次=11+4+9为订正前，27次=11+7+9为订正后，不是两端数据冲突；自主订正不算教师定向干预，也未产生独立改善证据 |
| 隔离API重启后，页面回读27次作答及三位学生各自模式、轮次与进度 | [重启后页面](evidence/49-after-api-restart-persistence.txt)、[重启后接口](evidence/49-after-api-restart.json) | 只证明本次重启后的持久化回读，不等同于备份恢复、迁移或生产可靠性验收 |

[浏览器网络记录](evidence/browser-network.json)仅保存 API 路径、HTTP 方法、状态码及页面错误，不保存请求鉴权头和登录响应。它是辅助回执，不能单凭状态码证明每项教学语义正确。

本节已补充核对至阶段49。根代理18041/15195会话的最终进程和凭据清理状态仍以其最终清理回执为准，本验证子任务不提前确认。

## 5. 两份隔离探针的安全审查

本节为源码审查，未重新运行探针或全套测试，也未修改探针或业务代码。

### `test_mock_reporting_probe.py`

- 在导入数据库和应用前，清除 Settings 对应的进程环境、禁用 `.env`，把数据库指向 `TemporaryDirectory` 下的 SQLite，禁用知识引擎。
- 所有账号、课程、班级、题目和分数都在临时库内创建并标为 `test_mock`；没有访问正式库或读取 `TestCase`、隐藏用例、正式学生记录。
- 两个预置标量分数只用于验证报表公式，不是浏览器作答成绩。输出显式包含 `evidence_kind=isolated_test_mock_API_probe`、`browser_test=false` 和 `production_data_accessed=false`。
- 鉴权令牌只在内存中用于 TestClient 请求，证据只输出指标，不输出密码、令牌或隐藏测试内容。
- 已有[指标证据](evidence/reporting-probe.json)显示：两端 HTTP 都为 200，正确率均为 0.5；`average_score` 分别为 75 与 83.333…，对应平均分口径不同。不能据此声称当前页面展示的正确率不一致，也不能把合成输入当作教学效果。

### `provision_test_mock_student3.py`

- 数据库被固定为 `D:/CPathEval/output/playwright/audit-20261130/session.db`；执行前检查数据库和凭据文件存在，连接后再用 `PRAGMA database_list` 核对真实路径并检查 schema。
- 只允许在既有 `test_mock_class` 为 `test_mock_student3` 创建账号并选课；实际调用 `save_account` 和 `enroll`，不写任何作答、评测或掌握度记录。
- 密码随机生成，只写入 ignored 的本机凭据文件；终端只打印无秘密的操作结果。既有账号分支只验证身份和选课后退出。
- 未导入判题或模型调用流程，没有读取隐藏测试。当前明确路径和普通 Python 执行方式下符合隔离账号要求。

**可复用性限制：**两份一次性脚本的保护大量使用 `assert`，`python -O` 会移除断言；第三账号的数据库提交与凭据文件替换也不是一个跨文件原子事务，异常可能留下已创建但未写凭据的测试账号。当前限定运行没有据此造成正式数据风险；若将它们发展为长期工具，应改用显式异常检查、可恢复的凭据交接，并增加统一的测试网络隔离。这里记录限制，不为本次审计扩展业务功能。

## 6. 清理、公开证据和未验收事项

既有套件自有的 18042/15196 进程已停止，端口无监听，生成的凭据文件已删除，见[清理记录](evidence/verification/cleanup.json)。该清理记录只涵盖本验证子任务；根代理的 18041/15195 审计会话由其单独清理。

删除凭据前，16 份已完成文本证据未匹配本次生成的密码；当时仍被独立 Pytest 进程占用的日志被明确排除。全部测试结束后，又对 23 份文本证据扫描鉴权/密码模式及隐藏用例 ID 标记，匹配为零，见[最终文本扫描](evidence/verification/final-text-scan.json)。扫描结果限定于相应文件与模式；截图仅取学生或教师正常页面，不展示数据库或隐藏测试。

必要验证证据按明确清单复制到 `audit/evidence/verification/`，没有复制数据库、凭据、完整服务日志或整个 `output/`。文本副本只统一为无 BOM 的 UTF-8 与 LF 换行，图片原样复制；副本与原始文件各自的来源、长度、SHA-256 及转换说明见[清单](evidence/verification/manifest.json)。完整 Vitest 原生 JSON 和其余本机记录仍留在 ignored 的 `output/verification/audit-20261130/`。

本次没有验证：成功 Judge0 评测、真实 AI/Embedding 内容质量与全部故障分支、跨日学习与长期能力校准、教学干预收益、真实课堂、目标班级压力、PostgreSQL 专项、完整 Compose、干净安装、生产部署或全链路备份恢复。现有单元测试与历史记录不能替代这些本轮未执行项。
