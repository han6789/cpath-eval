# 3.4-A 多题型题库：实现与验收（2026-10-31）

本轮先审计已有 ProblemDraft、TestCase、Judge0、课程资源准入、Practice 和评测服务，再增量增加四种客观题。保留原编程编辑、标准解验证、公开/隐藏用例、课程绑定和 OJ 工作台。未引入依赖、未改变评分、掌握度或路径算法。审计依据见 [前置审计](STAGE34A_QUESTION_BANK_AUDIT_20261031.md)。

## 操作入口与流程

- 教师：课程工作区 → 题目管理（`/teacher/courses/:courseId/problems`）。先选编程题、单选、多选、判断或填空。编程题保留原全部功能；四种客观题使用对应编辑器。
- 客观题：新增 → 输入题干、选项或填空答案、解析 → 关联真实知识点及可选小节 → 保存私有草稿 → 明确确认发布到课程题库。发布后只读，可复制成新草稿。
- 客观 JSON：上传文件或粘贴 → 服务器检查格式、课程知识点、小节及答案一致性 → 展开核对题干、答案、解析 → 确认保存 → 新增草稿。不会自动发布、覆盖旧题。一次最多 100 题、2MiB。
- 编程用例 JSON：打开编程草稿 →「JSON 批量追加测试用例」→ 上传 → 预览公开/隐藏属性及内容 → 确认追加保存。保留旧用例和标准解，生成新用例 ID，使原验证失效，重新真实 Judge0 验证后才能发布。合计最多 30 条。
- 学生：课程首页或小节的客观题练习入口，或统一 `/practice?course=:courseId&type=single_choice`。五种题型可切换，原 `/practice/:problemId` 保留。提交客观题后显示服务器分数、正确答案、解析、知识点；URL 保留题目及本人作答记录，支持刷新回读。

## 数据与业务边界

1. `0011_objective_questions` 仅增加 `objective_questions`、`objective_attempts` 两张表；不复用知识卡冒充题库，不修改 ProblemDraft/TestCase/Submission 的原合同。冻结迁移快照未改。
2. 客观题发布属于课程题库，不切换课程正文版本，也不擅自扩展课程 ontology 的资源类型。学生须有课程权限、课程有正式版，且题目关联的知识点/小节仍在当前正式版内。旧 expected_edition_id 返回 409。正文编辑版本与课程题库是明确分开的范围。
3. 已发布客观题不可原位修改。每次作答保存题目修订、作答和判分快照，限定本人读取；撤销选课或当前正式课程移除相应知识点后，不能继续读取或提交。
4. 单选精确匹配；多选必须集合完全一致，漏选、多选、错选为 0；判断接受严格布尔值；填空各空等权，可配置大小写，去首尾空白、NFKC 标准化全半角、保留内部空格，最终分数保留两位小数。无正则、表达式执行或模型判分。
5. 客观练习独立记录，不计作编程掌握度与路径通过证据。编程题仍沿用真实 Judge0 与原证据更新逻辑。
6. 教师私有答案和解析只进入教师接口；学生题目列表/详情使用明确白名单 DTO，不含标准答案或解析。仅提交成功后及本人结果接口返回答案。教师/学生接口均 `Cache-Control: no-store`。
7. 创建、批量导入和作答使用稳定请求 ID；相同请求重放复用记录，改变内容返回冲突。编程用例通过预览生成的 ID 和内容核对重放；普通保存仍遵守原修订 CAS。网络结果未知时页面保留原请求供核对，不盲目生成新请求重试。

## 新增 API

| 操作 | API |
|---|---|
| 教师题库列表 / 新建 | GET / POST `/api/v1/teacher/courses/{course}/questions` |
| 教师私有读取 / 修订保存 | GET / PUT `/api/v1/teacher/questions/{id}` |
| 明确发布 | POST `/api/v1/teacher/questions/{id}/publish`，revision |
| 客观题 JSON 预览 / 确认 | POST `/api/v1/teacher/courses/{course}/question-import/{preview,confirm}` |
| 编程用例 JSON 预览 / 确认 | POST `/api/v1/teacher/problem-drafts/{draft}/test-import/{preview,confirm}` |
| 学生课程题库 | GET `/api/v1/courses/{course}/questions`，kind/section_id/expected_edition_id/分页 |
| 学生安全题目详情 | GET `/api/v1/questions/{id}` |
| 学生确定性判分 | POST `/api/v1/questions/{id}/answers` |
| 本人结果回读 | GET `/api/v1/question-attempts/{id}` |

所有新增接口先检查数据库结构就绪；旧数据库不会被应用自动迁移，未就绪时明确返回 503。

## JSON 格式

以下为人工格式模板，必须换成所在课程真实知识点 ID；不自动初始化为演示题。

```json
{
  "version": "objective-bank.v1",
  "questions": [
    {"kind":"single_choice","title":"单选模板","prompt":"选择一项","options":[{"id":"A","text":"甲"},{"id":"B","text":"乙"}],"correct_option_ids":["A"],"knowledge_ids":["真实知识点ID"],"explanation":"教师解析"},
    {"kind":"multiple_choice","title":"多选模板","prompt":"选择全部正确项","options":[{"id":"A","text":"甲"},{"id":"B","text":"乙"},{"id":"C","text":"丙"}],"correct_option_ids":["A","C"],"knowledge_ids":["真实知识点ID"]},
    {"kind":"true_false","title":"判断模板","prompt":"判断陈述","correct_boolean":true,"knowledge_ids":["真实知识点ID"]},
    {"kind":"fill_blank","title":"填空模板","prompt":"填写第1空","blanks":[{"accepted_answers":["scanf"],"case_sensitive":true}],"knowledge_ids":["真实知识点ID"]}
  ]
}
```

可选 `section_id`、`points`（默认100）、`difficulty`（默认1）。确认请求使用服务器归一化 questions、preview_digest 和稳定 request_id。

```json
{"version":"programming-tests.v1","tests":[{"stdin":"2 3\n","expected_output":"5\n","hidden":false,"weight":1,"knowledge_ids":[],"explanation":"教师手工公开样例"}]}
```

文件用例不携带 ID；前端提交预览时追加当前草稿 revision，确认时沿用预览返回的 tests、revision、preview_digest。只能追加到可编辑草稿；不能直接覆盖正式用例。

## 真实隔离验收

- 源：`outputs/stage33b-authoring-20261031/authoring.db`，只读 SQLite backup 到 `outputs/stage34a-question-bank-20261031/question-bank.db`。仅新副本升级 0010→0011。迁移前后逐表全行比较一致，新表初始为空，详见 `migration-checks.json`。
- 原课程：`stage2-c-foundations`。复用 Stage 2 教师和两个学生账号，凭据沿用原 private 文件，不写入本文。
- 真实 API 端口 18098，前端 5179；仅进程指定数据库、SQL 图和代理，没有修改 `.env`。本轮未调用 LLM 或 Embedding；网络保护只允许配置的 Judge0 服务。

| 验收 | 实际结果 |
|---|---|
| 教师手工创建、保存、发布单选题 | 浏览器操作真实 201/200；发布确认、发布后只读成立 |
| 客观题 JSON 上传预览、确认 | 真实文件上传，4种题型各1题；先预览200，再新增4份私有草稿201，随后逐题显式发布 |
| 编程用例 JSON 上传预览、确认 | 真实文件，1条原用例追加为4条，原ID/内容保留 |
| 标准解真实验证 | `c8b6e73398ad4c96b2d9776ed9f6a4b5`，judge0，4/4通过，C (GCC 9.2.0) |
| 编程题发布但尚未课程绑定 | 学生读取真实404；不能靠题目发布越过正式课程准入 |
| 新题课程绑定 | 只在本轮副本新建、审核并发布V11，绑定新题；没有发布V9，也没有修改V8/V9原记录和原六节正文 |
| 四类客观题真实判分 | API正确答案均100；第二学生多选漏选0、填空部分正确50；重复请求无重复成绩 |
| 四类客观题浏览器提交 | 单选、多选、判断、填空实际点击提交，结果均100；单选刷新后回读成功 |
| 编程题学生提交 | API `e306f0ab609249a2aa15203619bb1913`；浏览器Monaco实际输入并正式提交 `a27f8f5a260e42cb86db88ee178434b8`；均judge0、Accepted、100分 |
| 学生安全性 | 未发布题404；教师私有题目/草稿/验证报告403；他人作答404；旧正式版本409；提交前无答案/解析；编程结果只有2条公开用例，无隐藏输入/输出/私有说明/标准解标记 |
| 学习证据边界 | 客观作答前后原Submission/MasteryEvidence计数不变；编程学生真实提交继续走原证据更新 |

实际 Judge0：1次标准解验证（4例）、2次学生正式提交（各4例），合计12个真实用例执行；未在宿主机编译/运行代码，未启用 mock。普通单元测试的 test_mock 与此真实 HTTP 验收分开记录。

真实接口证据：`outputs/stage34a-question-bank-20261031/real-api-results.json`、`acceptance-ids.json`、`api-checks.jsonl`（只记录方法/路径/状态，不记录请求体）。浏览器操作记录与截图见同目录 `visual-review.html`。验收编排脚本 `verify_real_api.py` 可核对既有记录，不会重新提交已有编程题；它只面向本轮隔离副本。

## 自动化检查

- 全量 Pytest：457通过（原428保留 + 新29）；包含权限、答案隔离、精确判分、非法答案、创建/作答重放、CAS、课程正式版本变化、选课撤销、导入原子性、用例追加、迁移全旧表数据保留。
- Ruff：`app tests seed tools` 通过。
- 全量 Vitest：270通过（原260保留 + 新10）；包括答案提交前隔离、服务器结果为准、错误题目结果拒绝展示、独立题型编辑器、JSON预览不写入、文件替换与大小/BOM处理、未知结果原请求核对、保存后明确发布。
- `npm run build`：TypeScript `tsc -b` 和生产构建通过。
- `git diff --check` 通过。仍有原先的较大 bundle 警告、Starlette/httpx 弃用提示，未为此扩大重构。
- 所有真实浏览器验收使用2560×1600；不将390px或其他桌面尺寸计为已验收。

## 本轮代码文件

修改已有文件（与进入本轮时的工作区比较）：

- `backend/app/models.py`：追加客观题与作答模型。
- `backend/app/main.py`：挂载新路由。
- `frontend/src/pages/teacher/ProblemAuthoring.tsx`、`ProblemDraftEditor.tsx`：题型入口、原编程草稿中的JSON追加入口。
- `frontend/src/pages/Practice.tsx`：统一题型练习入口，保留原OJ分支。
- `frontend/src/pages/courses/CourseHome.tsx`、`SectionPage.tsx`：带课程/版本/小节上下文的练习入口。
- `docs/IMPLEMENTATION_STATUS.md`：仅追加本轮状态。

新增：

- `backend/alembic/versions/0011_objective_questions.py`
- `backend/app/question_contract.py`、`backend/app/api/questions.py`、`backend/app/services/questions.py`
- `backend/tests/test_question_bank.py`
- `frontend/src/questions.ts`、`frontend/src/questionBank.css`
- `frontend/src/components/QuestionTypeNav.tsx`、`JsonImport.tsx`
- `frontend/src/pages/teacher/ObjectiveQuestionBank.tsx`、`ObjectiveQuestionEditor.tsx`、`TestCaseImport.tsx`
- `frontend/src/pages/ObjectivePractice.tsx`、`frontend/src/test/question-bank.test.tsx`
- 本验收文档及前置审计文档。

## 保留和未完成边界

- `.env`、开发数据库、Stage2源库、3.2.1源验收库、3.3B源库与本轮开始时的哈希一致。原有修改不清理、不覆盖，原测试文件未修改，其他6个worktree不变。本轮独立修改补丁及最终哈希报告在 outputs 下。
- 开发库当前仍为 0008，代码现在要求 0011；本轮没有升级开发库。运行新增题库必须显式指向已升级的隔离副本，不能拿旧库冒充就绪。迁移推广须另行安排。
- 客观题库独立发布，不嵌入课程正文resource_link，也未加入3.3B发布检查聚合；课程/小节已有真实练习入口。历史客观作答目前通过结果URL回读，未扩展学习报告、教师学情和掌握度算法。
- 已发布客观题采用复制新草稿修改；本轮未新增撤回、删除或考试计次/限时策略。
- 只验证SQLite隔离迁移，未声称完成PostgreSQL部署验收；批量导入按明确确认操作追加，不跨不同批次自动判重题意。
