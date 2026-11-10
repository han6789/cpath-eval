"""Read-only historical pass evidence and prerequisite ancestry for course context."""

from fastapi import HTTPException
from sqlalchemy import select
from app.models import (
    Submission,
    ProblemKnowledge,
    ProjectKnowledge,
    ProjectWork,
)


def admitted_knowledge(db, user_id):
    # Objective completion, not a fixed posterior mean or reading progress.
    passed = set(
        db.scalars(
            select(ProblemKnowledge.knowledge_id)
            .join(Submission, Submission.problem_id == ProblemKnowledge.problem_id)
            .where(Submission.user_id == user_id, Submission.status == "accepted", Submission.pass_ratio == 1)
        )
    )
    passed.update(
        db.scalars(
            select(ProjectKnowledge.knowledge_id)
            .join(ProjectWork, ProjectWork.project_id == ProjectKnowledge.project_id)
            .where(ProjectWork.user_id == user_id, ProjectWork.status == "reviewed", ProjectWork.score >= 60)
        )
    )
    return passed


def ancestors(edges, knowledge_ids):
    parents = {}
    for edge in edges:
        parents.setdefault(edge["target"], set()).add(edge["source"])
    seen, visiting = {}, set()

    def visit(k):
        if k in visiting:
            raise HTTPException(422, "相关知识先修图存在环，不能确认路线")
        if k not in seen:
            visiting.add(k)
            found = set()
            for p in parents.get(k, ()):
                found |= {p} | visit(p)
            visiting.remove(k)
            seen[k] = found
        return seen[k]

    return set().union(*(visit(k) for k in knowledge_ids)) if knowledge_ids else set()
