# 真实桌面浏览器验收（2026-11-09）

隔离环境：Miniconda `cpatheval`；API `http://127.0.0.1:8021`、前端 `http://127.0.0.1:5189`；
数据库 `backend/outputs/rag-browser/e2e.db`（由 release36 验收快照复制的真实 Essential C 课程，
6 章 / 23 小节 / 92 知识点，均来自授权教材 Stanford Essential C 1996）；知识引擎启用，索引目录
`backend/outputs/rag-browser/e2e-indexes`。文本模型：阿里云 DashScope `deepseek-v4.1-flash`（关闭 thinking）；
Embedding：bge-m3（1024 维）；代码执行：Judge0 `ce.judge0.com`（GCC 9.2.0）。**无页面/API mock**。
`.env` 的 LLM 段按用户要求改为 DashScope（密钥仅在本地 gitignored 文件；未提交）。

## 教师端

1. `teacher` 登录 → 教学首页显示课程与统计。截图 `01-teacher-home`。
2. 我的课程 → 验收课程“已发布 · 第 1 版 · 1 份资料 · 1 份已索引 · 1 道题目”。
3. 教学资料页：`C_Programming_Loops_Chapter.docx`，**158 个文本块**，文件上传/文本解析/文本分块/
   向量生成/检索索引全部“已完成”，资料已发布。截图 `02-teacher-materials-indexed`。

> 说明：教师备课主线（创建→上传→解析→审核→编排→正文→题目→发布）由产品既有界面提供，
> 本轮重点验证“索引就绪 + 发布可见”与知识引擎接线；从零建整门课的多步 AI 编排属 R2/R4 范畴。

## 学生端（真实浏览器闭环）

1. 登录 → 我的课程显示真实课程“3.5-C1-A · Essential C 全文分析”。截图 `05-student-real-course`。
2. 进入课程：6 章 / 23 小节 / 92 知识点，进度“1 / 23 小节已阅”，章节目录可下钻。截图 `05`。
3. **按进度阅读正文**：打开第 8/23 节“while、do-while与for循环”，正文含学习目标、4 段文字讲解（每段
   带“来源引用 1–2”）、4 个代码示例、2 个易错点、理解检查，共 12 个块；可下载原资料
   `Essential_C.pdf`；有上一节/下一节。截图 `06-student-section-reading`。
4. **AI 问答与查看依据**：
   - 课程级 AI 学伴：问“用简单例子解释 while 循环…” → 真实回答“AI 学伴依据教材回答”，正确讲解
     while 先判断后执行、可能零次执行、边界提醒，**“参考了 2 处教材依据”**，可下载原资料。截图 `04-student-tutor-answer`。
   - 本节级 AI 学伴：问本节 while/do-while 执行次数区别 → 正确回答，标注“依据教材回答”“参考了 2 处教材依据”。截图 `07-student-section-tutor`。
5. **客观题**：编程练习页含单选/多选/判断/填空分栏；学习记录显示客观题作答“正确率 100%（3 次作答）”。
6. **编程题（真实 Judge0）**：OJ 工作台加载“两数之和”（GCC 9.2.0，隐藏测试受保护）。浏览器内自测返回
   真实 Judge0 `Compilation Error`（因 Monaco 自动化输入叠加导致重复 `main`，属编辑器自动化限制，非产品缺陷，
   同时也证明 Judge0 真实执行）。随后经产品 API `POST /submissions` 提交正确代码，真实判分
   **`accepted`，100 分**（`outputs/rag-browser/oj-result.json`）。
7. **学习记录**：`/report` 显示正式提交 3 次全部通过、客观题 100%、成绩趋势；提交历史含本轮
   `2026/11/9 16:30:18 两数之和 全部通过 100`。截图 `09-student-records`。

截图目录：`.openchamber/screenshots/`（本机浏览器产物，不提交）。

## 固定 30 题真实评测（DashScope）

- `outputs/rag-browser/eval-30.json`：30/30 检索 `available` 且有真实来源；**28/30 真实 LLM 回答且正确切题**，
  26/30 引用逐字核验通过；2 题（学习目标/边界测试）被合同 `unsupported_certainty_claim` 安全拒绝并回退
  （模型写了掌握度/确定性断言，属正确安全拦截）。逐题清单 `outputs/rag-browser/eval-review.json`。
- 检索质量对比 `outputs/rag-browser/quality-compare.json`：快速 `naive` vs 原 dense，top-5 平均重合
  **4.93/5**、Jaccard **0.978**、28/30 完全相同 → **速度优化未降低检索质量**。

## 未完成 / 边界（如实）

- 从零“新建课程”的整条 AI 编排（分析→审核→编排→批量正文）未在本轮浏览器中重走；本轮用真实授权课程
  验证了阅读/问答/依据/练习/记录闭环与资料索引/发布。
- 30 题的**最终人工逐题签署**建议由教师完成（目标禁止以 AI 自评替代人工）；本报告为助手预审。
- 图示/扫描 OCR 按用户决定不在首版范围。