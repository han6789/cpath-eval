# 数据模型

所有表使用稳定字符串 ID 与 UTC 时间戳。users/course_enrollments/classes 表示角色和课堂边界。courses、problems、test_cases、projects、project_problem_mappings、problem_knowledge_mappings、project_knowledge_mappings 和 learning_resources 建立资源模型。

graph_nodes/graph_edges 是可重复导入、校验、同步到 Neo4j 的图投影。节点类型包括 Course、Chapter、KnowledgePoint、Skill、Problem、PracticeProject、LearningResource、ErrorPattern；边类型包含 PREREQUISITE_OF、PART_OF、TESTS、COVERS、INDICATES_GAP_IN、EXPLAINS、SIMILAR_TO。

submissions/submission_test_results 保存代码摘要、Judge0 token、状态、资源消耗、证据与评分。learner_knowledge_states 保存 beta 参数与最近证据；mastery_evidence 以学生/题目/代码摘要唯一约束抗重复提升。learning_paths/learning_path_items 保存顺序、原因、前置要求及完成状态。chat_sessions/chat_messages 保存所有者与提示依据；auth_sessions 仅保存 token 哈希。

外键与索引见 backend/app/models.py，版本迁移见 backend/alembic/versions。初始 schema 通过 Alembic 建立；业务启动不隐式建表。

project_works 保存学生文本作品、内容摘要、提交时评分标准快照、审核分数/意见与审核人。学生/项目/作品哈希唯一，审核一次后不可重复计入；项目有作品后应新建版本，避免修改历史知识关联。第二版迁移单独增加此表。

主键和关联表使用唯一约束去重。状态表 beta 参数有正值约束；题目难度、时间/内存、项目负荷和作品分数有检查约束。私人查询均按认证用户或所属课堂限定，不接受任意学生ID修改学习状态。
