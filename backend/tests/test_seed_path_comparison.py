"""Inspect the existing 22/52 resource pool in a copied temporary seed database."""

import pytest

from sqlalchemy import select
from app.models import GraphNode, KnowledgeState
from app.services.learning import generate_path, path_public


def test_seed_pool_selection_and_explanations(factory, path_cases):
    goals = [f"kp-{n:02}-01" for n in range(1, 11)]
    with factory() as db:
        new = path_public(db, generate_path(db, "student", goals, max_load=6))
        db.commit()
        for n in db.scalars(select(GraphNode).where(GraphNode.kind == "KnowledgePoint")):
            db.add(KnowledgeState(user_id="student2", knowledge_id=n.id, alpha=7, beta=1, observations=3))
        db.flush()
        advanced = path_public(db, generate_path(db, "student2", goals, max_load=6))
        db.commit()
    assert new["planning"]["stats"]["raw_candidates"] == {"exercise": 22, "project": 52}
    assert not any(t["task_type"] == "project" for t in new["items"])
    assert any(t["task_type"] == "diagnostic" for t in new["items"])
    assert advanced["planning"]["stats"]["selected"].get("project", 0) <= 2
    assert advanced["planning"]["stats"]["selected"]["exercise"] >= 2
    reasons = [t["reason"] for t in advanced["items"]]
    assert len(set(reasons)) > 1
    for name, p in [("已有种子库-新学生", new), ("已有种子库-有通过证据学生", advanced)]:
        path_cases.append(
            {
                "scenario": name,
                "input": {
                    "goals": goals,
                    "load": 6,
                    "data": "temporary seed copy; advanced observations are explicit test fixtures",
                },
                "expected": "新学生先基础诊断；已有证据学生保留专项练习且项目不超过2",
                "actual": {
                    "stats": p["planning"]["stats"],
                    "warnings": p["planning"]["warnings"],
                    "tasks": [
                        {"type": t["task_type"], "target": t["target_id"], "reason": t["reason"]} for t in p["items"]
                    ],
                },
            }
        )


# Historical research contracts are tested explicitly; production defaults remain off.
pytestmark = pytest.mark.usefixtures("legacy_learning")
