from sqlalchemy import select
from app.models import GraphNode, ProblemKnowledge, ProjectKnowledge, ProjectProblem, TestCase


def knowledge_ids(db, target, id):
    model = ProblemKnowledge if target == "problem" else ProjectKnowledge
    column = model.problem_id if target == "problem" else model.project_id
    return list(db.scalars(select(model.knowledge_id).where(column == id)))


def problem_public(db, p, detail=False):
    data = {
        k: getattr(p, k)
        for k in (
            "id",
            "course_id",
            "title",
            "description",
            "difficulty",
            "time_limit",
            "memory_limit",
            "source_type",
            "is_demo",
        )
    }
    data["knowledge_ids"] = knowledge_ids(db, "problem", p.id)
    if detail:
        data.update({k: getattr(p, k) for k in ("input_description", "output_description", "starter_code", "weights")})
        data["samples"] = [
            {"stdin": t.stdin, "expected_output": t.expected_output}
            for t in db.scalars(
                select(TestCase).where(TestCase.problem_id == p.id, TestCase.hidden.is_(False)).order_by(TestCase.id)
            )
        ]
    return data


def project_public(db, p):
    data = {
        k: getattr(p, k)
        for k in (
            "id",
            "course_id",
            "title",
            "description",
            "difficulty",
            "cognitive_load",
            "skills",
            "recommendation_conditions",
            "rubric",
            "source_type",
            "is_demo",
        )
    }
    data["knowledge_ids"] = knowledge_ids(db, "project", p.id)
    data["problem_ids"] = list(db.scalars(select(ProjectProblem.problem_id).where(ProjectProblem.project_id == p.id)))
    return data


def node_public(n):
    return {
        k: getattr(n, k)
        for k in ("id", "kind", "name", "chapter", "knowledge_type", "description", "source_type", "is_demo")
    }


def validate_knowledge_ids(db, ids):
    valid = set(db.scalars(select(GraphNode.id).where(GraphNode.id.in_(ids), GraphNode.kind == "KnowledgePoint")))
    return bool(ids) and valid == set(ids)
