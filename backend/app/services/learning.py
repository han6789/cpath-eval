from sqlalchemy import select
from app.algorithms.assessment import posterior
from app.algorithms.evidence_status import knowledge_status
from app.config import get_settings
from app.models import (
    GraphNode,
    KnowledgeState,
    LearningPath,
    PathItem,
    User,
)
from . import course_scope


def states(db, user_id, *, learning_scope: bool = False):
    """学生自己的学习视图用 learning_scope=True（只看已发布课程）；
    教师查看学生证据时保持完整口径，避免把真实提交显示成未观测。"""
    user = db.get(User, user_id)
    visible = course_scope.learning_knowledge_ids(db, user) if learning_scope else course_scope.knowledge_ids(db, user)
    existing = {s.knowledge_id: s for s in db.scalars(select(KnowledgeState).where(KnowledgeState.user_id == user_id))}
    policy = get_settings().evidence_display_policy
    read = set(
        db.scalars(
            select(PathItem.target_id)
            .join(LearningPath, PathItem.path_id == LearningPath.id)
            .where(LearningPath.user_id == user_id, PathItem.task_type == "knowledge", PathItem.completed.is_(True))
        )
    )
    return [
        {
            "knowledge_id": n.id,
            "name": n.name,
            "chapter": n.chapter,
            **(posterior(existing[n.id].alpha, existing[n.id].beta) if n.id in existing else posterior(1, 1)),
            "observations": existing[n.id].observations if n.id in existing else 0,
            "data_source": "submission_evidence"
            if n.id in existing and existing[n.id].observations
            else "unobserved_prior",
            "knowledge_status": knowledge_status(
                existing[n.id].alpha / (existing[n.id].alpha + existing[n.id].beta), existing[n.id].observations, policy
            )
            if n.id in existing
            else "unobserved",
            "reading_completed": n.id in read,
        }
        for n in db.scalars(select(GraphNode).where(GraphNode.id.in_(visible)).order_by(GraphNode.id))
    ]
