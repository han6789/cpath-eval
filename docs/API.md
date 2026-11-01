# API 使用说明

运行后访问 http://127.0.0.1:8000/docs 获取自动生成的完整 OpenAPI。所有业务接口前缀 `/api/v1`，成功格式 `{data, meta, error:null}`，错误格式 `{data:null,meta:{},error:{code,message,fields?}}`。唯一导出例外是 `text/csv` 报告。

登录 `POST /auth/login` 传 `{username,password}`，将返回 token 放到 `Authorization: Bearer <token>`。token 12小时过期；登出和改密会撤销会话；数据库只保存摘要。用户密码是 PBKDF2-SHA256、60万迭代、随机盐。

| 范围 | 主要接口 |
|---|---|
| 服务 | GET /health（数据库状态、所选图后端、外部服务是否配置，不代表已连通） |
| 认证 | POST /auth/login、/auth/logout、/auth/password；GET /auth/me |
| 课程/题目 | GET /courses、/problems?q=&difficulty=、/problems/{id} |
| 项目 | GET /projects、/projects/{id}；POST /projects/{id}/works；GET /project-works |
| 评测 | POST /submissions `{problem_id,code}`；GET /submissions、/submissions/{id} |
| 图谱 | GET /knowledge、/knowledge/{id}、/graph?q=&chapter=&knowledge_type=&center=&depth=&relation= |
| 学习 | GET /learning/states、/learning/path、/learning/report、/learning/knowledge/{id}/history |
| 路径 | POST /learning/path `{goals:[知识ID],max_load:6}`；POST /learning/items/{id}/complete（仅学习任务） |
| 学伴 | POST /chat `{session_id?,problem_id?,message,hint_level:1..3}`；GET /chat/sessions、/chat/sessions/{id} |
| 教师 | GET /teacher/overview、/teacher/students/{id}、/teacher/report.csv（均支持 `course_id`；overview/report 另支持 `student_id`） |
| 资源管理 | POST /teacher/problems、/teacher/projects、/teacher/knowledge；PUT 相应路径/{id} |
| 图管理 | GET/POST /teacher/graph/edges；DELETE /teacher/graph/edges/{id}（仅先修）；POST /teacher/graph/sync |
| 项目审核 | GET /teacher/project-works；POST /teacher/project-works/{id}/review `{scores:{分项:得分},review}` |

题目私有用例仅允许有相应课程权限的教师通过 `/teacher/problems/{id}` 读取。学生的题目 API 只有公开样例。评测结果中隐藏用例只包含 ID、状态、时间、内存和编译信息，不返回输入、期望值、stdout 或 stderr。聊天上下文不包含隐藏用例。

提交状态为 queued → judging → accepted/wrong_answer/compile_error/runtime_error/service_error。轮询建议 1–2秒。每用户最多3个未完成提交，代码最多30000字符。服务错误无评分、无掌握度更新。数据库 worker 重启后会处理 queued 状态，过期的 judging 状态明确转 service_error，请重新提交。

已有提交的题目和已有作品的项目不可原地修改，返回409，应新建版本。先修关系写入检查端点类型和环路。CSV 导出只包含所属班级，文本字段进行公式注入转义。

教师学情分析接口会在授权课程/班级范围内分别返回 `objective` 与 `programming` 两组统计。`objective` 来自 `objective_attempts`，包含四种题型正确率、平均分、知识点关联和错题分布；`programming` 来自 `submissions`、`submission_test_results` 与题目知识点映射，包含 Judge0 状态、得分、用例通过情况和诊断。客观题记录不会写入 `learner_knowledge_states`、`mastery_evidence` 或动态学习路径。学生详情额外返回合并时间线 `objective_attempts` 与编程提交明细；隐藏用例只返回状态、耗时、内存和编译信息。

学生 `GET /learning/report` 额外返回 `objective_summary` 与 `objective_attempts`，用于展示四种客观题的真实正确率、平均分和历史作答；这些数据保持独立，不写入编程掌握度或学习路径。
