"""Goal → model preview → explicit confirmation. All DBs/adapters are test_mock."""

import hashlib
import json
import pytest
from sqlalchemy import select, func, delete
from app.config import Settings
from app.models import (
    Classroom,
    Enrollment,
    LearningPath,
    PathItem,
    KnowledgeState,
    MasteryEvidence,
    Problem,
    ProjectKnowledge,
    ProjectWork,
    RouteProposal,
    Resource,
    User,
)
from app.services import goal_routes
from app.adapters.llm import LLMUnavailable
from .test_path_regressions import factory as chain_factory, request_path, assess
from .test_teaching import enrolled as enrolled
from .test_tutor_contract import business_snapshot

factory = chain_factory
pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("legacy_learning")]


def match():
    return dict(
        version="goal-match.v1",
        interpretation="学习数组并验证变量先修基础",
        knowledge_ids=["b"],
        coverage="covered",
        uncovered_topics=[],
    )


def step(kind, candidate, topic, entry="now"):
    return dict(
        kind=kind,
        candidate_id=candidate,
        topic=topic,
        entry=entry,
        reason="依据目标与当前观测选择；无记录不能判定薄弱。",
    )


def output():
    return dict(
        version="learning-route.v1",
        title="数组学习路线",
        personalization="目前没有有效评测记录，基础未知，先诊断再推进。",
        phases=[
            dict(
                title="确认基础",
                objective="阅读和诊断变量",
                steps=[
                    step("study", "knowledge:a", "变量基础"),
                    step("diagnostic", "exercise:problem-001", "验证变量"),
                ],
            ),
            dict(
                title="进入目标",
                objective="学习数组并有条件练习",
                steps=[
                    step("study", "knowledge:b", "数组基础"),
                    step("challenge", "exercise:problem-002", "尝试数组", "after_prerequisites"),
                ],
            ),
        ],
        course_citations=[],
    )


def model(monkeypatch, transform=None, matching=None):
    calls = []
    monkeypatch.setattr(
        goal_routes,
        "get_settings",
        lambda: Settings(llm_base_url="https://test.invalid", llm_model="test_mock", llm_api_key="test_mock"),
    )

    def complete(settings, messages, **kwargs):
        context = json.loads(messages[1]["content"])
        calls.append(context)
        if "known_topics" in context:
            value = matching if matching is not None else match()
        else:
            value = transform(context, output()) if transform else output()
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)

    monkeypatch.setattr(goal_routes, "complete", complete)
    return calls


def preview(client, h, **kwargs):
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    response = client.post(
        "/api/v1/teaching/routes",
        headers=h,
        json=dict(goal_text="我没有做过题，想学习数组", expected_path_id=current["id"] if current else None, **kwargs),
    )
    assert response.status_code == 202, response.text
    id = response.json()["data"]["id"]
    result = client.get(f"/api/v1/teaching/routes/{id}", headers=h)
    assert result.status_code == 200, result.text
    return result.json()["data"]


def confirm(client, h, proposal):
    return client.post(
        f"/api/v1/teaching/routes/{proposal['id']}/confirm",
        headers=h,
        json={"state_revision": proposal["state_revision"]},
    )


def test_zero_observation_goal_preview_confirmation_and_reload(client, headers, factory, monkeypatch):
    h = headers()
    before = business_snapshot(factory)
    calls = model(monkeypatch)
    proposal = preview(client, h)
    assert proposal["status"] == "ready", proposal
    assert business_snapshot(factory) == before
    assert len(calls) == 2 and "我没有做过题" in calls[0]["goal_text"]
    context = calls[1]
    assert all(s["mastery"] is None and s["observations"] == 0 for s in context["learner"])
    assert "exercise:problem-002" in {c["id"] for c in context["candidates"]}  # Not filtered by prior mean.
    assert not proposal["result"]["phases"][1]["steps"][1]["executable"]
    response = confirm(client, h, proposal)
    assert response.status_code == 200, response.text
    saved = response.json()["data"]
    assert saved["planning"]["origin"] == "llm_goal" and len(saved["planning"]["phases"]) == 2
    assert [i["target_id"] for i in saved["items"]] == ["a", "problem-001", "b", "problem-002"]
    assert saved["items"][-1]["admission"]["ready"] is False
    assert client.get("/api/v1/learning/path", headers=h).json()["data"] == saved
    assert confirm(client, h, proposal).json()["data"]["id"] == saved["id"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 1
        assert db.scalar(select(func.count()).select_from(KnowledgeState)) == 0
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
    assert client.get(f"/api/v1/teaching/routes/{proposal['id']}", headers=h).json()["data"]["status"] == "confirmed"


def test_challenging_root_task_not_removed_by_fixed_threshold(client, headers, factory, monkeypatch):
    with factory() as db:
        db.get(Problem, "problem-001").difficulty = 5
        db.commit()
    calls = model(
        monkeypatch,
        lambda c, o: {
            **o,
            "phases": [
                dict(
                    title="挑战诊断",
                    objective="先尝试再决定帮助",
                    steps=[step("challenge", "exercise:problem-001", "尝试挑战")],
                )
            ],
        },
    )
    proposal = preview(client, headers(), max_load=6)
    assert proposal["status"] == "ready", proposal
    candidate = next(c for c in calls[1]["candidates"] if c["id"] == "exercise:problem-001")
    assert candidate["difficulty"] == 5
    assert confirm(client, headers(), proposal).status_code == 200
    from app.models import User
    from app.services.teaching_context import assemble
    from app.services.teaching_contract import DecisionRequest

    with factory() as db:
        advice = assemble(db, db.get(User, "student"), DecisionRequest(problem_id="problem-001"))
        assert any(c["target_id"] == "problem-001" and c["difficulty"] == 5 for c in advice["candidates"])
        assert advice["planner_fallback"][0] == "problem-001"


def test_outside_course_conceptual_route_has_no_invented_tasks(client, headers, factory, monkeypatch):
    conceptual = dict(
        version="goal-match.v1",
        interpretation="课程未覆盖动态规划",
        knowledge_ids=[],
        coverage="conceptual",
        uncovered_topics=["动态规划"],
    )
    model(
        monkeypatch,
        lambda c, o: {
            **o,
            "title": "动态规划概念计划",
            "phases": [
                dict(
                    title="状态与递推",
                    objective="学习概念，等待课程资源",
                    steps=[step("concept", None, "状态表示", "concept_only")],
                ),
                dict(
                    title="验证与优化",
                    objective="仅概念规划，没有已验证练习",
                    steps=[step("concept", None, "转移方程", "concept_only")],
                ),
            ],
        },
        matching=conceptual,
    )
    h = headers()
    proposal = preview(client, h)
    assert proposal["status"] == "ready", proposal
    saved = confirm(client, h, proposal).json()["data"]
    assert saved["planning"]["status"] == "conceptual" and saved["goals"] == [] and saved["items"] == []
    assert saved["planning"]["uncovered_topics"] == ["动态规划"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(PathItem)) == 0


@pytest.mark.parametrize("invalid", ["candidate", "admission", "order", "json", "load"])
def test_invalid_route_cannot_be_saved(client, headers, factory, monkeypatch, invalid):
    def transform(c, o):
        if invalid == "candidate":
            o["phases"][0]["steps"][1]["candidate_id"] = "exercise:invented"
        elif invalid == "admission":
            o["phases"][1]["steps"][1]["entry"] = "now"
        elif invalid == "order":
            o["phases"].reverse()
        elif invalid == "load":
            c["max_load"] = 1  # Model is untrusted; immutable request still defines the context ceiling.
        else:
            return "not json"
        return o

    model(monkeypatch, transform)
    h = headers()
    proposal = preview(client, h, **({"max_load": 1} if invalid == "load" else {}))
    assert proposal["status"] == "failed", proposal
    assert confirm(client, h, proposal).status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 0


def test_invalid_goal_reference_is_rejected_before_route_call(client, headers, monkeypatch):
    calls = model(monkeypatch, matching={**match(), "knowledge_ids": ["fake"]})
    proposal = preview(client, headers())
    assert proposal["status"] == "failed" and proposal["error_code"] == "unknown_goal"
    assert len(calls) == 1


def test_confirmation_permissions_tokens_and_expired_state(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    model(monkeypatch)
    proposal = preview(client, h)
    assert client.get(f"/api/v1/teaching/routes/{proposal['id']}", headers=headers("student2")).status_code == 404
    assert confirm(client, headers("student2"), proposal).status_code == 404
    tampered = client.post(
        f"/api/v1/teaching/routes/{proposal['id']}/confirm",
        headers=h,
        json={"state_revision": proposal["state_revision"], "tasks": []},
    )
    assert tampered.status_code == 422
    assert confirm(client, h, {**proposal, "state_revision": "0" * 64}).status_code == 409
    assess(client, h, factory, code="real-pipeline-test_mock", passed=True)
    assert confirm(client, h, proposal).status_code == 409
    assert client.get(f"/api/v1/teaching/routes/{proposal['id']}", headers=h).json()["data"]["status"] == "stale"


def test_reading_and_assessment_preserve_ai_path_and_unlock_real_prerequisite(client, headers, factory, monkeypatch):
    h = headers()
    model(monkeypatch)
    saved = confirm(client, h, preview(client, h)).json()["data"]
    blocked = client.post("/api/v1/submissions", headers=h, json={"problem_id": "problem-002", "code": "trial"})
    assert blocked.status_code == 409
    reading = client.post(f"/api/v1/learning/items/{saved['items'][0]['id']}/complete", headers=h)
    assert reading.status_code == 200 and reading.json()["data"]["id"] == saved["id"]
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
    assert (
        client.post("/api/v1/submissions", headers=h, json={"problem_id": "problem-002", "code": "trial"}).status_code
        == 409
    )
    assess(client, h, factory, code="objective-pass-test_mock", passed=True)
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert current["id"] == saved["id"] and current["items"][1]["completed"]
    assert current["items"][-1]["admission"]["ready"]
    assert current["planning"]["phases"][1]["steps"][-1]["executable"]
    assert client.post("/api/v1/learning/path", headers=h, json={"goals": ["b"]}).status_code == 409
    switched = client.post("/api/v1/learning/path", headers=h, json={"goals": ["b"], "replace_ai": True})
    assert switched.status_code == 200 and switched.json()["data"]["id"] != saved["id"]
    with factory() as db:
        assert not db.get(LearningPath, saved["id"]).active
        assert db.get(PathItem, saved["items"][0]["id"]).completed


def test_deduplication_failure_retry_and_resource_revision(client, headers, factory, monkeypatch):
    calls = model(monkeypatch, lambda c, o: "bad json")
    h = headers()
    proposal = preview(client, h)
    again = preview(client, h)
    assert proposal["id"] == again["id"] and len(calls) == 3
    model(monkeypatch)
    retry = client.post(f"/api/v1/teaching/routes/{proposal['id']}/retry", headers=h)
    assert retry.status_code == 202
    ready = client.get(f"/api/v1/teaching/routes/{proposal['id']}", headers=h).json()["data"]
    assert ready["status"] == "ready"
    with factory() as db:
        db.get(Resource, "card-a").content = "修改后的真实知识卡"
        db.commit()
    assert confirm(client, h, ready).status_code == 409
    with factory() as db:
        assert db.get(RouteProposal, proposal["id"]).failures[0]["code"] == "invalid_model_output"


def test_provider_unavailable_never_saves_rule_replacement(client, headers, factory, monkeypatch):
    model(monkeypatch)

    def fail(*args, **kwargs):
        raise LLMUnavailable("test_mock provider failure")

    monkeypatch.setattr(goal_routes, "complete", fail)
    proposal = preview(client, headers())
    assert proposal["status"] == "failed" and proposal["error_code"] == "model_unavailable"
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 0


def test_no_hidden_test_data_or_other_student_evidence_in_route_context(client, headers, factory, monkeypatch):
    h = headers()
    request_path(client, h)
    assess(client, h, factory, code="first-public-test_mock", passed=False)
    calls = model(monkeypatch)
    proposal = preview(client, h)
    assert proposal["status"] == "ready", proposal
    context = calls[-1]
    assert len(context["recent_assessments"][0]["public_results"]) == 1
    from app.models import TestCase as Case

    with factory() as db:
        hidden = list(db.scalars(select(Case.id).where(Case.hidden.is_(True))))
    assert not any(x in json.dumps(calls) for x in hidden)


def test_model_repair_is_bounded_and_still_requires_valid_references(client, headers, factory, monkeypatch):
    attempts = []

    def transform(context, value):
        attempts.append(1)
        if len(attempts) == 1:
            value["phases"][0]["steps"][0]["candidate_id"] = "unknown"
        return value

    calls = model(monkeypatch, transform)
    proposal = preview(client, headers())
    assert proposal["status"] == "ready", proposal
    assert len(calls) == 3 and len(proposal["result"]["model_repairs"]) == 1
    assert proposal["result"]["model_repairs"][0]["code"] == "illegal_candidate"
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 0


def test_two_previews_cannot_both_replace_same_state(client, headers, factory, monkeypatch):
    h = headers()
    model(monkeypatch)
    first = preview(client, h)
    response = client.post(
        "/api/v1/teaching/routes", headers=h, json={"goal_text": "请制定数组学习的另一种路线", "expected_path_id": None}
    )
    assert response.status_code == 202
    second = client.get("/api/v1/teaching/routes/" + response.json()["data"]["id"], headers=h).json()["data"]
    assert confirm(client, h, first).status_code == 200
    assert confirm(client, h, second).status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath).where(LearningPath.active.is_(True))) == 1


def test_resource_and_enrollment_changes_are_not_confirmable(client, headers, factory, monkeypatch):
    from app.models import Enrollment

    h = headers()
    model(monkeypatch)
    proposal = preview(client, h)
    with factory() as db:
        db.query(Enrollment).filter(Enrollment.user_id == "student").delete()
        db.commit()
    assert confirm(client, h, proposal).status_code == 409
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(LearningPath)) == 0


def test_withdrawn_official_cases_disable_saved_task(client, headers, factory, monkeypatch):
    from app.models import TestCase as Case

    h = headers()
    model(monkeypatch)
    saved = confirm(client, h, preview(client, h)).json()["data"]
    with factory() as db:
        db.query(Case).filter(Case.problem_id == "problem-001").delete()
        db.commit()
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert current["id"] == saved["id"] and not current["items"][1]["admission"]["ready"]
    assert "资源" in current["items"][1]["admission"]["message"]
    assert (
        client.post("/api/v1/submissions", headers=h, json={"problem_id": "problem-001", "code": "trial"}).status_code
        == 409
    )


def test_project_hard_admission_is_enforced_by_backend(client, headers, factory, monkeypatch):
    with factory() as db:
        db.get(User, "student2").role = "teacher"
        db.get(Classroom, "class").teacher_id = "student2"
        # A tagged ancestor remains a prerequisite even when the project also
        # assesses it; only the new target can start without evidence.
        db.add(ProjectKnowledge(project_id="project-002", knowledge_id="a"))
        db.commit()
    calls = model(
        monkeypatch,
        lambda c, o: {
            **o,
            "phases": [
                dict(title="基础", objective="复习", steps=[step("study", "knowledge:a", "学习变量")]),
                dict(
                    title="项目",
                    objective="通过必要先修后用项目取得目标首次证据",
                    steps=[
                        step("project", "project:project-002", "数组项目", "after_prerequisites"),
                        step("project", "project:project-003", "综合项目", "after_prerequisites"),
                    ],
                ),
            ],
        },
        matching={**match(), "interpretation": "学习综合应用", "knowledge_ids": ["c"]},
    )
    h = headers()
    proposal = preview(client, h)
    assert proposal["status"] == "ready", proposal
    candidates = {c["id"]: c for c in calls[1]["candidates"]}
    assert candidates["project:project-002"]["knowledge_ids"] == ["a", "b"]
    assert candidates["project:project-002"]["prerequisites"] == ["a"]
    assert candidates["project:project-003"]["prerequisites"] == ["a", "b"]
    saved = confirm(client, h, proposal).json()["data"]
    assert not saved["items"][-2]["admission"]["ready"]
    assert not saved["items"][-1]["admission"]["ready"]
    assert (
        client.post(
            "/api/v1/projects/project-002/works", headers=h, json={"artifact": "test_mock project artifact"}
        ).status_code
        == 409
    )
    assess(client, h, factory, code="test_mock prerequisite accepted")
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert current["items"][-2]["admission"]["ready"]
    assert not current["items"][-1]["admission"]["ready"]
    assert (
        next(s for s in client.get("/api/v1/learning/states", headers=h).json()["data"] if s["knowledge_id"] == "b")[
            "observations"
        ]
        == 0
    )
    response = client.post(
        "/api/v1/projects/project-002/works", headers=h, json={"artifact": "test_mock project artifact"}
    )
    assert response.status_code == 201, response.text
    work = response.json()["data"]
    assert not client.get("/api/v1/learning/path", headers=h).json()["data"]["items"][-1]["admission"]["ready"]
    reviewed = client.post(
        f"/api/v1/teacher/project-works/{work['id']}/review",
        headers=headers("student2"),
        json={"scores": work["rubric_snapshot"], "review": "test_mock reviewed project evidence"},
    )
    assert reviewed.status_code == 200, reviewed.text
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert current["items"][-1]["admission"]["ready"]
    assert (
        next(s for s in client.get("/api/v1/learning/states", headers=h).json()["data"] if s["knowledge_id"] == "b")[
            "observations"
        ]
        == 1
    )
    with factory() as db:
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student"))
        db.commit()
    denied = client.get("/api/v1/learning/path", headers=h).json()["data"]["items"][-1]["admission"]
    assert not denied["ready"] and "资源" in denied["message"]
    assert (
        client.post(
            "/api/v1/projects/project-003/works",
            headers=h,
            json={"artifact": "test_mock comprehensive project artifact"},
        ).status_code
        == 404
    )


def test_project_outside_route_and_legacy_pending_work_require_prerequisite(client, headers, factory):
    h = headers()
    route = request_path(client, h, goal="a")
    assert all(item["target_id"] != "project-002" for item in route["items"])
    artifact = "test_mock legacy pending array project artifact"
    with factory() as db:
        db.get(User, "student2").role = "teacher"
        work = ProjectWork(
            user_id="student",
            project_id="project-002",
            artifact=artifact,
            artifact_hash=hashlib.sha256(artifact.encode()).hexdigest(),
            rubric_snapshot={"功能": 100},
        )
        db.add(work)
        db.commit()
        work_id = work.id
    teacher = headers("student2")

    def review():
        return client.post(
            f"/api/v1/teacher/project-works/{work_id}/review",
            headers=teacher,
            json={"scores": {"功能": 100}, "review": "test_mock review after prerequisite"},
        )

    assert review().status_code == 409
    assert client.post("/api/v1/projects/project-002/works", headers=h, json={"artifact": artifact}).status_code == 409
    assert (
        client.post(
            "/api/v1/projects/project-002/works",
            headers=h,
            json={"artifact": "test_mock new array project artifact"},
        ).status_code
        == 409
    )
    with factory() as db:
        assert db.get(ProjectWork, work_id).status == "pending_review"
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
    assess(client, h, factory, code="test_mock accepted variable prerequisite")
    assert all(
        item["target_id"] != "project-002"
        for item in client.get("/api/v1/learning/path", headers=h).json()["data"]["items"]
    )
    duplicate = client.post("/api/v1/projects/project-002/works", headers=h, json={"artifact": artifact})
    assert duplicate.status_code == 201 and duplicate.json()["data"]["id"] == work_id
    assert review().status_code == 200
    state = next(s for s in client.get("/api/v1/learning/states", headers=h).json()["data"] if s["knowledge_id"] == "b")
    assert state["observations"] == 1


def test_state_changed_during_model_generation_returns_stale(client, headers, factory, monkeypatch):
    def change(c, o):
        with factory() as db:
            db.get(Resource, "card-a").content = "新课程内容"
            db.commit()
        return o

    model(monkeypatch, change)
    proposal = preview(client, headers())
    assert proposal["status"] == "stale" and proposal["result"] is None


def test_upgrade_preserves_completed_legacy_path(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import text
    from app.db import make_engine
    from app.config import get_settings

    url = "sqlite:///" + str(tmp_path / "old-path.db")
    monkeypatch.setenv("DATABASE_URL", url)
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0004")
    engine = make_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id,username,display_name,password_hash,role,created_at,updated_at) VALUES ('old','old','test_mock','test_mock','student',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO learning_paths (id,user_id,goals,max_load,active,created_at,updated_at) VALUES ('old-path','old','[]',6,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO learning_path_items (id,path_id,position,task_type,target_id,title,reason,knowledge_ids,prerequisites,evidence,difficulty,completed,created_at,updated_at) VALUES ('old-item','old-path',0,'knowledge','a','retained','retained','[]','[]','{}',1,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"
            )
        )
    command.upgrade(config, "head")
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT completed FROM learning_path_items WHERE id='old-item'")) == 1
        assert conn.scalar(text("SELECT active FROM learning_paths WHERE id='old-path'")) == 1
        assert conn.scalar(text("SELECT planning FROM learning_paths WHERE id='old-path'")) is None
        assert conn.scalar(text("SELECT count(*) FROM route_proposals")) == 0
    engine.dispose()


@pytest.mark.parametrize("change", ["withdraw", "revise"])
def test_material_step_opens_actual_source_and_rechecks_reading(client, headers, factory, monkeypatch, change):
    from app.models import CourseDocument, DocumentChunk, now
    from app.adapters.embedding import space
    from app.config import get_settings
    from app.services.materials import Retrieval, Source

    with factory() as db:
        doc = CourseDocument(
            id="test_mock-doc",
            course_id="course-c",
            owner_id="student",
            filename="test_mock-课程资料.txt",
            content_hash="test_mock",
            original=b"test_mock",
            status="indexed",
            published=True,
            knowledge_ids=["a"],
            embedding_space=space(get_settings()),
        )
        db.add(doc)
        db.flush()
        db.add(
            DocumentChunk(
                id="test_mock-chunk",
                document_id=doc.id,
                position=0,
                page=1,
                locator="第1页",
                content="变量需要先声明再赋值，阅读不代表已经掌握。",
                vector=[1.0],
            )
        )
        db.commit()
        db.refresh(doc)
        source = Source(
            chunk_id="test_mock-chunk",
            document_id=doc.id,
            document_name=doc.filename,
            course_id=doc.course_id,
            page=1,
            chapter="",
            locator="第1页",
            excerpt="变量需要先声明再赋值，阅读不代表已经掌握。",
            similarity=1.0,
            document_revision=doc.updated_at.isoformat(),
        )
    monkeypatch.setattr(
        goal_routes, "retrieve", lambda *a, **kw: Retrieval(status="available", message="test_mock", sources=[source])
    )
    model(
        monkeypatch,
        lambda c, o: {
            **o,
            "phases": [
                dict(
                    title="课程阅读",
                    objective="先了解变量",
                    steps=[step("study", "material:test_mock-chunk", "阅读变量讲义")],
                )
            ],
            "course_citations": [dict(chunk_id=source.chunk_id, quote="变量需要先声明再赋值")],
        },
    )
    h = headers()
    proposal = preview(client, h)
    assert proposal["status"] == "ready", proposal
    saved = confirm(client, h, proposal).json()["data"]
    item = saved["items"][0]
    assert item["evidence"]["course_source"] == source.model_dump()
    assert item["admission"]["ready"]
    with factory() as db:
        doc = db.get(CourseDocument, source.document_id)
        if change == "withdraw":
            doc.published = False
        else:
            doc.updated_at = now()
            db.get(DocumentChunk, source.chunk_id).content = "更新后的课程内容"
        db.commit()
    current = client.get("/api/v1/learning/path", headers=h).json()["data"]
    assert not current["items"][0]["admission"]["ready"]
    assert client.post(f"/api/v1/learning/items/{item['id']}/complete", headers=h).status_code == 409
    with factory() as db:
        assert not db.get(PathItem, item["id"]).completed
        assert db.scalar(select(func.count()).select_from(MasteryEvidence)) == 0
