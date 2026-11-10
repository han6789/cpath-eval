"""I0/I1: isolated SQL only; any judge adapter in regression tests is test_mock."""

from copy import deepcopy
from .engine_support import install_test_engine

import pytest
from sqlalchemy import select, text

from app.models import (
    Classroom,
    Course,
    GraphEdge,
    GraphNode,
    ProblemKnowledge,
    Resource,
    User,
)
from app.services import course_scope
from app.services.curriculum import legacy_snapshot


def source():
    return dict(kind="manual", locator="隔离试点教师编排")


def pilot(factory):
    with factory() as db:
        tags = list(
            db.scalars(select(ProblemKnowledge.knowledge_id).where(ProblemKnowledge.problem_id == "problem-001"))
        )
        nodes = [
            dict(id="pilot-chapter", kind="Chapter", name="试点章", parent_id="course-c", source=source()),
            dict(id="pilot-section", kind="Section", name="试点节", parent_id="pilot-chapter", source=source()),
        ]
        nodes.extend(
            dict(
                id=k,
                kind="KnowledgePoint",
                name=db.get(GraphNode, k).name,
                description="经教师核对的知识",
                parent_id="pilot-section",
                source=source(),
            )
            for k in tags
        )
        return dict(
            nodes=nodes,
            relations=[],
            resources=[dict(kind="problem", target_id="problem-001", knowledge_ids=tags, source=source())],
        )


def draft(client, header, data, base=None):
    r = client.post(
        "/api/v1/teacher/courses/course-c/editions",
        headers=header,
        json=dict(expected_edition_id=base, origin="extraction_candidate", curriculum=data),
    )
    assert r.status_code == 201, r.text
    return r.json()["data"]


def transition(client, header, row, action, **extra):
    r = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/{action}",
        headers=header,
        json=dict(revision=row["revision"], **extra),
    )
    assert r.status_code == 200, r.text
    return r.json()["data"]


def publish(client, header, row):
    row = transition(client, header, row, "submit")
    row = transition(client, header, row, "review", approved=True, reason="核对结构、资源、来源与必要先修")
    return transition(client, header, row, "publish")


@pytest.mark.usefixtures("legacy_learning")
def test_teacher_arrange_review_publish_student_read_and_history(client, headers, factory):
    teacher, student = headers("teacher"), headers()
    data = pilot(factory)
    with factory() as db:
        kid = data["resources"][0]["knowledge_ids"][0]
        db.add(
            Resource(id="private-card", knowledge_id=kid, title="教师私有答案", content="NEVER_STUDENT", is_demo=True)
        )
        db.commit()
    data["resources"].append(
        dict(kind="card", target_id="private-card", knowledge_ids=[kid], visibility="teacher", source=source())
    )
    row = draft(client, teacher, data)
    assert (
        client.post(
            f"/api/v1/teacher/course-editions/{row['id']}/publish", headers=teacher, json=dict(revision=0)
        ).status_code
        == 409
    )
    assert client.get("/api/v1/courses/course-c/structure", headers=student).json()["data"]["edition_id"] is None
    with factory() as db:
        assert db.get(GraphNode, "pilot-section") is None
    row = publish(client, teacher, row)
    view = client.get("/api/v1/courses/course-c/structure", headers=student)
    assert view.status_code == 200
    assert view.json()["data"]["edition_id"] == row["id"]
    assert any(n["kind"] == "Section" for n in view.json()["data"]["nodes"])
    assert "NEVER_STUDENT" not in view.text and "教师私有答案" not in view.text
    assert [p["id"] for p in client.get("/api/v1/problems", headers=student).json()["data"]] == ["problem-001"]
    assert client.get("/api/v1/problems/problem-002", headers=student).status_code == 404
    assert client.post("/api/v1/projects/project-001/works", headers=student,
                       json=dict(artifact="test_mock unpublished project" * 3)).status_code == 404
    assert client.get("/api/v1/problems/problem-001", headers=student).status_code == 200
    assert client.get("/api/v1/knowledge/" + kid, headers=student).status_code == 200
    assert "NEVER_STUDENT" not in client.get("/api/v1/knowledge/" + kid, headers=student).text
    assert transition(client, teacher, row, "publish")["id"] == row["id"]
    assert (
        client.put(
            f"/api/v1/teacher/course-editions/{row['id']}",
            headers=teacher,
            json=dict(revision=row["revision"], curriculum=data),
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/api/v1/teacher/graph/edges",
            headers=teacher,
            json=dict(source=kid, target=data["nodes"][-1]["id"], kind="PREREQUISITE_OF", description="绕过审核"),
        ).status_code
        == 409
    )
    second = draft(client, teacher, row["curriculum"], row["id"])
    changed = deepcopy(second["curriculum"])
    changed["nodes"][0]["name"] = "修订后的试点章"
    second = client.put(
        f"/api/v1/teacher/course-editions/{second['id']}", headers=teacher, json=dict(revision=0, curriculum=changed)
    ).json()["data"]
    second = publish(client, teacher, second)
    old = client.get(f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher).json()["data"]
    assert old["curriculum"]["nodes"][0]["name"] == "试点章" and not old["current"]
    assert transition(client, teacher, row, "publish")["current"] is False
    assert (
        client.get("/api/v1/courses/course-c/structure", headers=student).json()["data"]["edition_id"] == second["id"]
    )


@pytest.mark.parametrize(
    "bad", ["parent", "cycle", "endpoint", "duplicate", "missing_resource", "mapping", "reserved_id"]
)
def test_invalid_candidate_never_becomes_formal(client, headers, factory, bad):
    teacher = headers("teacher")
    data = pilot(factory)
    keys = data["resources"][0]["knowledge_ids"]
    if bad == "parent":
        data["nodes"][-1]["parent_id"] = "course-c"
    elif bad == "cycle":
        data["nodes"].append(
            dict(id="extra-kp", kind="KnowledgePoint", name="补充", parent_id="pilot-section", source=source())
        )
        data["relations"] = [
            dict(source=a, target=b, kind="PREREQUISITE_OF", reason="需要基础", provenance=source())
            for a, b in [(keys[0], "extra-kp"), ("extra-kp", keys[0])]
        ]
    elif bad == "endpoint":
        data["relations"] = [
            dict(source="pilot-section", target=keys[0], kind="PREREQUISITE_OF", reason="类型不对", provenance=source())
        ]
    elif bad == "duplicate":
        data["nodes"].append(deepcopy(data["nodes"][-1]))
    elif bad == "missing_resource":
        data["resources"][0]["target_id"] = "invented-problem"
    elif bad == "mapping":
        data["resources"][0]["knowledge_ids"] = ["invented-kp"]
    else:
        data["nodes"][0]["id"] = "problem-001"
    row = draft(client, teacher, data)
    response = client.post(
        f"/api/v1/teacher/course-editions/{row['id']}/submit", headers=teacher, json=dict(revision=0)
    )
    assert response.status_code in {409, 422}, response.text
    with factory() as db:
        assert course_scope.published(db, "course-c") is None
        assert db.get(GraphNode, "pilot-section") is None


@pytest.mark.usefixtures("legacy_learning")
def test_stale_review_rejection_foreign_course_and_schema(client, headers, factory):
    teacher, student = headers("teacher"), headers()
    data = pilot(factory)
    a, b = draft(client, teacher, data), draft(client, teacher, data)
    a = publish(client, teacher, a)
    b = transition(client, teacher, b, "submit")
    b = transition(client, teacher, b, "review", approved=True, reason="核对完成")
    assert (
        client.post(
            f"/api/v1/teacher/course-editions/{b['id']}/publish", headers=teacher, json=dict(revision=b["revision"])
        ).status_code
        == 409
    )
    assert client.get(f"/api/v1/teacher/course-editions/{a['id']}", headers=student).status_code == 403
    assert (
        client.get("/api/v1/teacher/curriculum/schema", headers=teacher).json()["data"]["version"]
        == "course-ontology.v1"
    )
    with factory() as db:
        db.add(Course(id="foreign", title="其他课程", description="隔离"))
        db.add(
            User(
                id="foreign-teacher",
                username="foreign-teacher",
                display_name="隔离教师",
                password_hash="unused",
                role="teacher",
            )
        )
        db.flush()
        db.add(Classroom(id="foreign-class", course_id="foreign", teacher_id="foreign-teacher", title="其他班级"))
        db.add(GraphNode(id="foreign-root", kind="Chapter", name="其他章", description="私有"))
        db.add(GraphNode(id="foreign-kp", kind="KnowledgePoint", name="OTHER_COURSE", description="私有"))
        db.flush()
        # Root points to a real course graph node, never an untyped dangling entity.
        db.add(GraphNode(id="foreign", kind="Course", name="其他课程", description="隔离"))
        db.flush()
        db.add_all(
            [
                GraphEdge(source="foreign-root", target="foreign", kind="PART_OF"),
                GraphEdge(source="foreign-kp", target="foreign-root", kind="PART_OF"),
            ]
        )
        db.commit()
        from app.services.curriculum import own

        with pytest.raises(Exception) as err:
            own(db, db.get(User, "foreign-teacher"), a["id"])
        assert err.value.status_code == 404
    assert client.get("/api/v1/courses/foreign/structure", headers=student).status_code == 404
    assert "OTHER_COURSE" not in client.get("/api/v1/knowledge", headers=student).text
    assert client.get("/api/v1/graph?center=foreign-kp", headers=student).status_code == 404


def test_full_legacy_draft_roundtrip_and_review_references(client, headers, factory):
    teacher = headers("teacher")
    with factory() as db:
        original = legacy_snapshot(db, "course-c")
    row = draft(client, teacher, original)
    row = publish(client, teacher, row)
    copy = draft(client, teacher, row["curriculum"], row["id"])
    copy = transition(client, teacher, copy, "submit")
    rejected = transition(client, teacher, copy, "review", approved=False, reason="调整下一章后重新送审")
    assert rejected["status"] == "rejected" and rejected["reviews"][-1]["approved"] is False
    assert course_id_from_api(client, headers()) == row["id"]


def course_id_from_api(client, student):
    return client.get("/api/v1/courses/course-c/structure", headers=student).json()["data"]["edition_id"]


def test_schema_0006_0007_head_preserves_rows_and_readiness(tmp_path, monkeypatch):
    from alembic import command
    from alembic.config import Config
    from app.config import get_settings
    from app.db import make_engine
    from app.schema_readiness import schema_status
    from sqlalchemy.orm import sessionmaker
    from seed.import_data import import_seed

    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "compatibility.db"))
    get_settings.cache_clear()
    config = Config("alembic.ini")
    command.upgrade(config, "0006")
    engine = make_engine(get_settings().database_url)
    with sessionmaker(engine)() as db:
        import_seed(db)
        # Synthetic historical rows exist BEFORE either migration. No real judge
        # result is claimed here: this is compatibility data marked test_mock.
        from app.models import (
            ChatMessage,
            ChatSession,
            KnowledgeState,
            LearningPath,
            MasteryEvidence,
            PathItem,
            Submission,
            TestCase,
            TestResult,
        )

        db.add(
            User(
                id="migration-test",
                username="test_mock",
                display_name="test_mock",
                role="student",
                password_hash="test_mock",
            )
        )
        db.flush()
        kid = db.scalar(select(ProblemKnowledge.knowledge_id).where(ProblemKnowledge.problem_id == "problem-001"))
        case = db.scalar(select(TestCase).where(TestCase.problem_id == "problem-001"))
        sub = Submission(
            user_id="migration-test",
            problem_id="problem-001",
            code="test_mock",
            code_hash="test_mock",
            status="wrong_answer",
            pass_ratio=0,
            score=0,
            judge_mode="test_mock",
        )
        path = LearningPath(user_id="migration-test", goals=[kid], active=True)
        chat = ChatSession(user_id="migration-test", problem_id="problem-001")
        db.add_all([sub, path, chat])
        db.flush()
        db.add_all(
            [
                TestResult(submission_id=sub.id, test_case_id=case.id, status="Wrong Answer", passed=False),
                MasteryEvidence(
                    user_id="migration-test", problem_id=sub.problem_id, code_hash=sub.code_hash, submission_id=sub.id
                ),
                KnowledgeState(user_id="migration-test", knowledge_id=kid, alpha=1, beta=2, observations=1),
                PathItem(
                    path_id=path.id,
                    position=0,
                    task_type="knowledge",
                    target_id=kid,
                    title="test_mock",
                    reason="test_mock",
                    knowledge_ids=[kid],
                    prerequisites=[],
                    evidence={},
                    difficulty=1,
                    completed=True,
                ),
                ChatMessage(session_id=chat.id, role="user", content="test_mock", mode="test_mock"),
            ]
        )
        db.commit()
    with engine.connect() as conn:
        tables = list(
            conn.scalars(
                text("SELECT name FROM sqlite_master WHERE type='table' AND name != 'alembic_version' ORDER BY name")
            )
        )
        before = {t: conn.exec_driver_sql(f'SELECT * FROM "{t}" ORDER BY id').fetchall() for t in tables}
        assert not schema_status(conn)["ready"]
    command.upgrade(config, "0007")
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT version_num FROM alembic_version")) == "0007"
        assert conn.scalar(text("SELECT count(*) FROM teaching_activities")) == 0
        assert conn.scalar(text("SELECT count(*) FROM teaching_activity_steps")) == 0
        assert {t: conn.exec_driver_sql(f'SELECT * FROM "{t}" ORDER BY id').fetchall() for t in tables} == before
    command.upgrade(config, "head")
    with engine.connect() as conn:
        assert schema_status(conn)["ready"]
        assert {t: conn.exec_driver_sql(f'SELECT * FROM "{t}" ORDER BY id').fetchall() for t in tables} == before
    with engine.begin() as conn:
        conn.exec_driver_sql("ALTER TABLE course_editions RENAME COLUMN payload TO broken_payload")
    with engine.connect() as conn:
        check = schema_status(conn)
        assert not check["ready"] and check["missing_columns"]["course_editions"] == ["payload"]
    engine.dispose()


def test_health_reports_schema_not_ready_without_writes(client, factory):
    with factory() as db:
        db.execute(text("UPDATE alembic_version SET version_num='0006'"))
        db.commit()
    r = client.get("/api/v1/health")
    assert r.status_code == 503 and r.json()["error"]["code"] == "SCHEMA_NOT_READY"
    assert r.json()["data"]["schema"]["current"] == ["0006"]
    with factory() as db:
        assert db.scalar(text("SELECT version_num FROM alembic_version")) == "0006"
        from app.schema_readiness import require_schema

        with pytest.raises(Exception) as err:
            require_schema(db.connection())
        assert err.value.status_code == 503


@pytest.mark.usefixtures("legacy_learning")
def test_published_course_preserves_judge_tutor_and_planner_chain(client, headers, factory):
    from app.models import ChatSession, MasteryEvidence, KnowledgeState, LearningPath
    from app.schemas import ChatInput
    from app.services.tutor_contract import build_context
    from app.services.route_catalog import snapshot
    from app.services.judging import process_one
    from .test_api import TestJudge, submit

    h, teacher = headers(), headers("teacher")
    data = pilot(factory)
    row = publish(client, teacher, draft(client, teacher, data))
    sub = submit(client, h, code="test_mock published course program")
    assert process_one(factory, TestJudge(False))
    result = client.get(f"/api/v1/submissions/{sub}", headers=h).json()["data"]
    assert result["status"] == "wrong_answer", result
    assert result["judge_mode"] == "test_mock"
    assert result["tests"] and all(not t["hidden"] for t in result["tests"])
    with factory() as db:
        user = db.get(User, "student")
        assert db.scalar(select(MasteryEvidence).where(MasteryEvidence.submission_id == sub))
        assert db.scalar(select(KnowledgeState).where(KnowledgeState.user_id == user.id)).observations == 1
        context = build_context(
            db,
            user,
            ChatSession(id="test_mock", user_id=user.id, problem_id="problem-001"),
            ChatInput(message="帮助理解错误", problem_id="problem-001"),
        )
        assert context.assessment.submission_id == sub
        assert {k.id for k in context.knowledge} == set(data["resources"][0]["knowledge_ids"])
        from app.services.route_contract import RouteRequest

        path = db.scalar(select(LearningPath).where(LearningPath.user_id == user.id, LearningPath.active.is_(True)))
        facts = snapshot(db, user, RouteRequest(goal_text="学习本课", course_id="course-c", expected_path_id=path.id))
        assert facts["course_versions"] == {"course-c": row["id"]}


def test_draft_prerequisite_not_used_until_publish(client, headers, factory):
    data = pilot(factory)
    kid = data["resources"][0]["knowledge_ids"][0]
    data["nodes"].append(
        dict(id="pilot-prereq", kind="KnowledgePoint", name="试点必要基础", parent_id="pilot-section", source=source())
    )
    data["relations"].append(
        dict(
            source="pilot-prereq",
            target=kid,
            kind="PREREQUISITE_OF",
            reason="教师核对确属必要基础",
            provenance=source(),
        )
    )
    row = draft(client, headers("teacher"), data)
    with factory() as db:
        assert not any(e.source == "pilot-prereq" for e in course_scope.prerequisites(db, db.get(User, "student")))
    publish(client, headers("teacher"), row)
    with factory() as db:
        assert any(
            e.source == "pilot-prereq" and e.target == kid
            for e in course_scope.prerequisites(db, db.get(User, "student"))
        )


def test_document_provenance_and_private_rag_resource_scope(client, headers, factory, monkeypatch, tmp_path):
    from app.adapters.embedding import space
    from app.config import get_settings
    from app.models import CourseDocument, DocumentChunk
    from app.services import materials

    data = pilot(factory)
    tags = data["resources"][0]["knowledge_ids"]
    with factory() as db:
        for name in ("shared", "private"):
            doc = CourseDocument(
                id=name,
                course_id="course-c",
                owner_id="teacher",
                filename=name + ".txt",
                original=b"test_mock",
                content_hash=name,
                knowledge_ids=tags,
                status="indexed",
                published=True,
                embedding_space=space(get_settings()),
            )
            db.add(doc)
            db.flush()
            db.add(
                DocumentChunk(
                    id=name + "-chunk",
                    document_id=name,
                    position=0,
                    content="课程资料说明整数输入输出。",
                    locator="第1行",
                    vector=[1.0, 0.0],
                )
            )
        db.commit()
        revision = db.get(CourseDocument, "shared").updated_at.isoformat()
    data["nodes"][-1]["source"] = dict(
        kind="document", reference_id="shared", revision=revision, locator="第1行", quote="课程资料说明整数输入输出。"
    )
    data["resources"] += [
        dict(kind="document", target_id=k, knowledge_ids=tags, visibility=v, source=source())
        for k, v in (("shared", "student"), ("private", "teacher"))
    ]
    teacher, student = headers("teacher"), headers()
    bad = deepcopy(data)
    bad["nodes"][-1]["source"]["quote"] = "编造的原文"
    row = draft(client, teacher, bad)
    assert (
        client.post(
            f"/api/v1/teacher/course-editions/{row['id']}/submit", headers=teacher, json=dict(revision=0)
        ).status_code
        == 422
    )
    publish(client, teacher, draft(client, teacher, data))
    assert client.get("/api/v1/materials/shared/source", headers=student).status_code == 200
    assert client.get("/api/v1/materials/private/source", headers=student).status_code == 404
    assert client.delete("/api/v1/teacher/materials/shared", headers=teacher).status_code == 409
    install_test_engine(monkeypatch, factory, tmp_path, [1.0, 0.0])
    with factory() as db:
        result = materials.retrieve(db, db.get(User, "student"), query="整数输入", course_scope=["course-c"])
        assert {s.document_id for s in result.sources} == {"shared"}
    assert (
        client.put(
            "/api/v1/teacher/materials/shared", headers=teacher, json=dict(published=False, knowledge_ids=tags)
        ).status_code
        == 200
    )
    view = client.get("/api/v1/courses/course-c/structure", headers=student).json()["data"]
    assert view["nodes"][-1]["source"]["kind"] == "restricted"
    assert not next(r for r in view["resources"] if r["target_id"] == "shared")["available"]


def test_resource_changed_after_review_and_revision_conflict(client, headers, factory):
    from app.models import Problem

    teacher = headers("teacher")
    data = pilot(factory)
    row = draft(client, teacher, data)
    updated = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher, json=dict(revision=0, curriculum=data)
    ).json()["data"]
    assert (
        client.put(
            f"/api/v1/teacher/course-editions/{row['id']}", headers=teacher, json=dict(revision=0, curriculum=data)
        ).status_code
        == 409
    )
    row = transition(client, teacher, updated, "submit")
    row = transition(client, teacher, row, "review", approved=True, reason="核对完成")
    with factory() as db:
        db.get(Problem, "problem-001").title = "test_mock changed after review"
        db.commit()
    assert (
        client.post(
            f"/api/v1/teacher/course-editions/{row['id']}/publish", headers=teacher, json=dict(revision=row["revision"])
        ).status_code
        == 409
    )
    assert course_id_from_api(client, headers()) is None


def test_new_teacher_problem_can_join_next_publication_without_duplicate_mapping(client, headers, factory, monkeypatch):
    from .test_management import problem_payload

    teacher, student = headers("teacher"), headers()
    data = pilot(factory)
    current = publish(client, teacher, draft(client, teacher, data))
    payload = problem_payload()
    from .problem_authoring_support import create_draft, install_judge, FakeJudge, validate_draft, read_validation, publish_draft
    install_judge(monkeypatch, FakeJudge())
    content = {k: v for k, v in payload.items() if k != "course_id"}
    content["reference_code"] = "/* test_mock reference implementation */"
    content["tests"] = [{**t, "id": f"case-{i}"} for i, t in enumerate(content["tests"])]
    authored = create_draft(client, teacher, content=content)
    validation = validate_draft(client, teacher, authored)
    assert read_validation(client, teacher, authored, validation["id"])["status"] == "passed"
    created = publish_draft(client, teacher, authored, validation["id"])
    assert created.status_code == 200, created.text
    pid = created.json()["data"]["problem_id"]
    assert client.get(f"/api/v1/problems/{pid}", headers=student).status_code == 404
    data["resources"].append(dict(kind="problem", target_id=pid, knowledge_ids=payload["knowledge_ids"], source=source()))
    next_edition = publish(client, teacher, draft(client, teacher, data, current["id"]))
    assert next_edition["number"] == 2
    assert client.get(f"/api/v1/problems/{pid}", headers=student).status_code == 200
    with factory() as db:
        links = list(db.scalars(select(GraphEdge).where(GraphEdge.source == pid, GraphEdge.kind == "TESTS")))
        assert {e.target for e in links} == set(payload["knowledge_ids"])
        assert len(links) == len(payload["knowledge_ids"])
