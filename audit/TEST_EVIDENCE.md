# 真实体验场景与证据矩阵

日期：2026-11-30。浏览器为真实可见Chrome，访问本机隔离Uvicorn/Vite；初始test_mock库无成绩。编号是取证阶段，不代表自动测试数量；同一阶段PNG、TXT和JSON不能重复计数。省略的05不代表失败或补造记录。

## 1. 环境与复现

根体验库为`output/playwright/audit-20261130/session.db`，由官方`backend/tools/adaptive_preview.py`新建，后续仅由隔离API、worker及明确标注的审计账号工具使用。API端口18041，Vite端口15195；worker使用同一隔离库。账号密码只保存在ignored凭据文件，交付前删除，不进入证据。独立的默认测试和官方浏览器套件使用另一组临时库，见[VERIFICATION.md](VERIFICATION.md)。

浏览器正文文本在交付时统一为UTF-8/LF，并去掉表格抽取造成的行末空白；不改变文字和计数。PNG与接口JSON保留原内容，交付文件哈希见[证据清单](evidence/manifest.json)。

实际启动命令如下，API与worker分别运行；首次生成库时没有`--reuse`，重启时才使用该参数：

```powershell
# backend/，Miniconda cpatheval
& 'D:/Users/30269/miniconda3/envs/cpatheval/python.exe' tools/adaptive_preview.py --database D:/CPathEval/output/playwright/audit-20261130/session.db --port 18041 --judge0-live
& 'D:/Users/30269/miniconda3/envs/cpatheval/python.exe' tools/adaptive_preview.py --database D:/CPathEval/output/playwright/audit-20261130/session.db --reuse --worker --judge0-live
# frontend/
$env:CPATHEVAL_API_PROXY='http://127.0.0.1:18041'
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 15195 --strictPort
```

通过Playwright CLI启动浏览器后，主要走查使用仓库已有Playwright库与持久Node会话驱动真实Chrome；没有使用请求拦截、网络mock或预设成绩。辅助脚本见[probes说明](probes/README.md)，它们不是完整一键回放套件。

## 2. 已执行场景

| 阶段 | 实际操作及观察 | 状态 | 主要证据 |
|---|---|---|---|
| 01–04 | 登录、课程进入、新生规划 | 登录/进入通过；无公共注册和独立诊断入口 | [01](evidence/01-login-no-registration.txt)、[03](evidence/03-course-enter-no-diagnostic.txt)、[04](evidence/04-initial-plan.json) |
| 06 | 保存闯关计划 | 成功，后续读取保留 | [06](evidence/06-student-saved-plan.json) |
| 07–08 | 单选错后反馈与计划 | 正常判错、展示解析，进入support | [07](evidence/07-wrong-answer-feedback.txt)、[08](evidence/08-after-one-wrong.json) |
| 09 | 同题立即再次答错 | 历史2次，独立观察仍1、能力不变 | [09](evidence/09-same-question-retry.json) |
| 10–11 | 三道不同题全错，共4次；进入正文 | 估计约0.297，基础推荐及分步阅读出现 | [10](evidence/10-struggling-after-three-distinct-errors.json)、[11](evidence/11-struggling-reading-scaffold.txt) |
| 12–16 | 优秀学生9道不同客观题全对 | 每点challenge/0.7638，3/3完成；编程未尝试 | [14](evidence/14-excellent-after-three-correct.json)、[15](evidence/15-excellent-all-objectives-complete.json)、[16](evidence/16-excellent-reading-scaffold.txt) |
| 17–18 | 普通学生新生、两道不同题通过 | 第一关完成，第二解锁，第三仍锁定 | [17](evidence/17-ordinary-fresh-plan.json)、[18](evidence/18-ordinary-two-correct.json) |
| 19–20 | 切换并保存迭代，确认阅读3节 | 第1轮3/3；阅读不抬高能力 | [19](evidence/19-spiral-round1.json)、[20](evidence/20-spiral-reading-complete.json) |
| 21–22 | 进入第2轮；各点新答一题 | 旧通过不能直接完成本轮，新增通过后3/3 | [21](evidence/21-spiral-round2-old-passes-not-enough.json)、[22](evidence/22-spiral-round2-complete.json) |
| 23–24 | 进入第3轮；每点单选和高难填空 | 每点2道不同题、含难度4，3/3完成 | [23](evidence/23-spiral-round3-start.json)、[24](evidence/24-spiral-round3-complete.json) |
| 25–26 | 查看普通/困难学生学习报告 | 11次汇总但最近10条；有需复习无完整错题工作流 | [25](evidence/25-ordinary-learning-report.txt)、[26](evidence/26-struggling-report-no-wrongbook.txt) |
| 27 | 学生请求教师自适应汇总 | 403，已测角色边界正确 | [27](evidence/27-student-teacher-api-denied.json) |
| 28–29 | 教师总览和困难学生个人证据 | 24次=11+4+9；1需关注；个人逐点画像不足 | [28页面](evidence/28-teacher-overview-three-students.txt)、[28接口](evidence/28-teacher-adaptive-overview.json)、[29](evidence/29-teacher-individual-no-knowledge-profile.txt) |
| 30–33 | 教师创建空课程，手工章节/小节/知识点/正文 | 创建、自动保存、正文保存成功 | [32标识](evidence/32-created-course-ids.json)、[33](evidence/33-new-course-lesson-saved.txt) |
| 34–35 | 核对首次发布差异，审核，明确发布 | 第1版正式发布成功；披露无练习/无成员 | [34](evidence/34-publish-preflight-no-practice.txt)、[35](evidence/35-course-published.txt) |
| 36 | 课程设置加入普通学生3 | 成员由0变1 | [36](evidence/36-course-enrollment-saved.txt) |
| 37 | 手工创建判断题、关联小节和知识点、保存发布 | 成功，发布后只读 | [37](evidence/37-objective-created-published.txt) |
| 38–40 | 未选课学生访问；目标学生课程书架与概览 | 前者404/无权限；后者可见正式版和题目 | [38](evidence/38-unenrolled-access.json)、[39](evidence/39-target-student-course-visible.txt)、[40](evidence/40-new-course-student-reading.txt) |
| 41–43 | 目标学生确认正文阅读、答对新题，教师查看 | 1阅读/1作答/1学生一致；一题可完成1/1并披露深化题不足 | [41](evidence/41-new-course-reading-complete.txt)、[42](evidence/42-new-course-plan.json)、[43](evidence/43-teacher-new-course-learning-synced.txt) |
| 44–46 | 教师上传自行编写test_mock Markdown | 原件/解析/分块完成，1块；索引待处理 | [45](evidence/45-resource-upload-result.txt)、[46](evidence/46-resource-list-parsed-index-disabled.txt) |
| 47–48 | 困难学生同日订正3题，再看教师 | 估计仍0.2971/独立观察3；教师关注1→0；总作答27 | [47](evidence/47-struggling-corrected-all.json)、[48](evidence/48-teacher-after-corrections.txt) |
| 49 | 停止并以`--reuse`重启隔离API，再回读 | 27次作答、模式和进度保留，200 | [49](evidence/49-after-api-restart.json)、[页面](evidence/49-after-api-restart-persistence.txt) |
| 独立套件 | 官方真实浏览器产品验收 | 前3组通过，Judge0 ConnectError后失败，后续未执行 | [失败](evidence/verification/regression-browser-failure.txt)、[结果](evidence/verification/regression-run-results.json) |
| 指标探针 | 临时test_mock库两道不等分值题 | 两API正确率一致，average_score公式不同 | [证据](evidence/reporting-probe.json) |

PNG与同名TXT对应同一次保存；JSON是对应阶段真实API回读。40是课程概览截图，实际进入正文和确认阅读是41，不能把40单独称作已完成正文阅读。

## 3. 未执行/受阻矩阵

| 场景 | 状态与原因 |
|---|---|
| 公共注册、完整首批名册管理 | 当前产品无完整页面流程；账号工具存在，未测新教师从零导入名册 |
| 独立入门诊断 | 当前活动流程未实现，不能编造诊断结果 |
| 任务发布、定向干预、干预复评 | 当前完整工作流未实现；自主订正不算教师干预 |
| 编程自测/正式评测成功 | Judge0连接失败，不能替代为mock或宿主执行 |
| AI学伴、视觉解析、知识抽取、Embedding索引 | 隔离预览明确禁用；未调用，不评价质量或断言生产故障 |
| 资料公开、版本绑定后的学生下载/检索 | 本次只完成教师私有原件上传解析，未完整走两层公开 |
| 长期衰减、24h后复做、到期复习 | 短时会话未跨相应时间；源码和默认测试只提供工程补充 |
| 全权限矩阵 | 只验证学生→教师API和未选课→课程；未动态覆盖第二教师、多班、移除成员等分支 |
| 规模、真实课堂、教学增益 | 仅3名受控测试学生；无真实学生纵向研究或目标容量压测 |
| PostgreSQL、Compose、干净安装、备份恢复 | 本轮未执行 |

## 4. 取证注意事项

`browser-network.json`只记录路径、方法、状态和pageerror，不含请求头、token、密码或完整响应。它记录了探索过程：两次访问并不存在的`/teacher/objective-questions`、`/teacher/adaptive-overview`是审计探针猜错地址，404不是前端无效按钮或产品接口故障；正式页面使用的对应API均成功。未选课课程的404和学生请求教师API的403则是有意验证访问拒绝。对超时先核对控件实际角色、异步加载和确认对话框，不把自动化定位错误直接列缺陷。

此目录不包含数据库、凭据、正式用户个人信息或隐藏测试输入输出。安全扫描与进程清理回执见[evidence/final-audit-check.json](evidence/final-audit-check.json)；完整产物清单见[evidence/manifest.json](evidence/manifest.json)。
