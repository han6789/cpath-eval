"""Reference-answer validation state machine, publication guards and hidden-data isolation."""

import logging
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.models import (
    GraphNode,
    Problem,
    ProblemDraft,
    ProblemValidation,
    now,
)
from app.models import TestCase as HiddenTestCase
from app.services import problem_authoring
from .problem_authoring_support import (
    COURSE,
    HIDDEN_EXPLANATION,
    HIDDEN_SENTINEL,
    KNOWLEDGE,
    FakeJudge,
    bind_problem_to_course,
    create_draft,
    db_counts,
    install_judge,
    override_runtime,
    problem_edges,
    problem_tags,
    problem_tests,
    publish_draft,
    read_validation,
    valid_content,
    validate_draft,
)


def test_validation_pass_publish_materialization_and_search_isolation(client, headers, factory, monkeypatch, caplog):
    caplog.set_level(logging.INFO)
    teacher, student = headers("teacher"), headers()
    judge = install_judge(monkeypatch, FakeJudge())
    draft = create_draft(client, teacher, content=valid_content(), request_id="pass-draft-001")
    before = db_counts(factory)

    response = client.post(
        f"/api/v1/teacher/problem-drafts/{draft['id']}/validate",
        headers=teacher,
        json={"revision": draft["revision"], "request_id": "pass-validation-001"},
    )
    assert response.status_code == 202, response.text
    validation = read_validation(client, teacher, draft, response.json()["data"]["id"])
    assert validation["status"] == "passed"
    assert validation["judge_mode"] == "test_mock"
    assert validation["progress"] == {"completed": 3, "total": 3}
    assert [item["status"] for item in validation["results"]] == ["Accepted"] * 3
    assert all(item["passed"] for item in validation["results"])
    assert len(judge.calls) == 3
    assert {call[1] for call in judge.calls} == {"3\n1 2 3\n", "1\n5\n", "2\n-1 1\n"}
    assert db_counts(factory) == before

    validated = client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher).json()["data"]
    assert validated["status"] == "validated"
    assert validated["last_validation_id"] == validation["id"]

    published = publish_draft(client, teacher, draft, validation["id"])
    assert published.status_code == 200, published.text
    result = published.json()["data"]
    problem_id = result["problem_id"]
    assert result["course_id"] == COURSE
    assert result["student_visible"] is False
    assert result["draft"]["status"] == "published"
    assert result["draft"]["published_problem_id"] == problem_id

    with factory() as db:
        problem = db.get(Problem, problem_id)
        assert problem is not None
        assert problem.title == "教师验证题：区间求和"
        assert "数据约束\n1<=n<=1000" in problem.description
        assert "公开样例1说明\n公开样例：三个整数相加" in problem.description
        assert HIDDEN_EXPLANATION not in problem.description
        assert HIDDEN_SENTINEL not in problem.description
        assert problem.difficulty == 2 and problem.time_limit == 2.0
        assert problem.source_type == "teacher_authored" and problem.is_demo is False
        row = db.get(ProblemDraft, draft["id"])
        assert row.published_problem_id == problem_id
        assert row.status == "published"
        assert [item["draft_test_id"] for item in row.published_case_map] == [
            "case-public-1",
            "case-hidden-1",
            "case-hidden-2",
        ]
        assert len({item["test_case_id"] for item in row.published_case_map}) == 3

    tests = problem_tests(factory, problem_id)
    assert [test.stdin for test in tests] == ["3\n1 2 3\n", "1\n5\n", "2\n-1 1\n"]
    assert [test.hidden for test in tests] == [False, True, True]
    assert all(test.knowledge_ids == [KNOWLEDGE] for test in tests)
    assert problem_tags(factory, problem_id) == {KNOWLEDGE}
    edges = problem_edges(factory, problem_id)
    assert {(edge.source, edge.target, edge.kind) for edge in edges} == {(problem_id, KNOWLEDGE, "TESTS")}
    with factory() as db:
        node = db.get(GraphNode, problem_id)
        assert node.kind == "Problem" and node.name == "教师验证题：区间求和"

    public_detail = client.get(f"/api/v1/problems/{problem_id}", headers=teacher)
    assert public_detail.status_code == 200
    assert public_detail.json()["data"]["samples"] == [{"stdin": "3\n1 2 3\n", "expected_output": "6\n"}]
    assert "reference_code" not in public_detail.text
    assert "case-hidden-1" not in public_detail.text
    assert HIDDEN_SENTINEL not in public_detail.text
    assert client.get(f"/api/v1/problems/{problem_id}", headers=student).status_code == 404

    private = client.get(f"/api/v1/teacher/problems/{problem_id}", headers=teacher)
    assert private.status_code == 200
    assert len(private.json()["data"]["tests"]) == 3
    assert private.json()["data"]["tests"][1]["stdin"] == "1\n5\n"

    student_search = client.get(
        "/api/v1/problems",
        headers=student,
        params={"page": 1, "course_id": COURSE, "q": "教师验证题"},
    ).json()["data"]
    assert student_search["total"] == 0 and student_search["items"] == []
    teacher_search = client.get(
        "/api/v1/problems",
        headers=teacher,
        params={"page": 1, "course_id": COURSE, "q": "教师验证题"},
    ).json()["data"]
    assert [row["id"] for row in teacher_search["items"]] == [problem_id]
    assert teacher_search["items"][0]["authoring_verification"] == "passed_at_publish"
    assert teacher_search["items"][0]["publication_scope"] == "teacher_only"
    assert problem_id not in {item["id"] for item in client.get("/api/v1/problems", headers=student).json()["data"]}
    for header in (student, teacher):
        assert (
            client.get(
                "/api/v1/problems",
                headers=header,
                params={"page": 1, "q": HIDDEN_SENTINEL},
            ).json()["data"]["total"]
            == 0
        )
    legacy_item = client.get(
        "/api/v1/problems",
        headers=student,
        params={"page": 1, "q": "problem-001"},
    ).json()["data"]["items"][0]
    assert legacy_item["authoring_verification"] == "legacy_unverified"

    repeated = publish_draft(client, teacher, draft, validation["id"])
    assert repeated.status_code == 200
    assert repeated.json()["data"]["problem_id"] == problem_id
    with factory() as db:
        assert db.scalar(select(Problem.id).where(Problem.title == "教师验证题：区间求和")) == problem_id
        assert len(list(db.scalars(select(HiddenTestCase).where(HiddenTestCase.problem_id == problem_id)))) == 3
    assert (
        client.put(
            f"/api/v1/teacher/problem-drafts/{draft['id']}",
            headers=teacher,
            json={"revision": draft["revision"], "content": valid_content(title="不能编辑")},
        ).status_code
        == 409
    )
    legacy_edit = client.put(
        f"/api/v1/teacher/problems/{problem_id}",
        headers=teacher,
        json={
            "course_id": COURSE,
            "title": "覆盖验证题",
            "description": "不应写入",
            "input_description": "不应写入",
            "output_description": "不应写入",
            "difficulty": 2,
            "knowledge_ids": [KNOWLEDGE],
            "tests": [
                {"stdin": "1\n", "expected_output": "1\n", "hidden": False},
                {"stdin": "2\n", "expected_output": "2\n", "hidden": True},
                {"stdin": "3\n", "expected_output": "3\n", "hidden": True},
            ],
        },
    )
    assert legacy_edit.status_code == 409
    with factory() as db:
        assert db.get(Problem, problem_id).title == "教师验证题：区间求和"
    assert (
        client.post(
            f"/api/v1/teacher/problem-drafts/{draft['id']}/validate",
            headers=teacher,
            json={"revision": draft["revision"], "request_id": "pass-validation-002"},
        ).status_code
        == 409
    )

    assert HIDDEN_SENTINEL not in caplog.text
    assert HIDDEN_EXPLANATION not in caplog.text


def test_published_problem_is_searchable_after_course_binding(client, headers, factory, monkeypatch):
    teacher, student = headers("teacher"), headers()
    install_judge(monkeypatch, FakeJudge())
    draft = create_draft(client, teacher, content=valid_content(), request_id="bind-draft-001")
    validation = validate_draft(client, teacher, draft, request_id="bind-validation-001")
    assert read_validation(client, teacher, draft, validation["id"])["status"] == "passed"
    published = publish_draft(client, teacher, draft, validation["id"])
    assert published.status_code == 200, published.text
    problem_id = published.json()["data"]["problem_id"]

    before = client.get(
        "/api/v1/problems",
        headers=student,
        params={"page": 1, "course_id": COURSE, "q": "教师验证题"},
    ).json()["data"]
    assert before["total"] == 0
    assert client.get(f"/api/v1/problems/{problem_id}", headers=student).status_code == 404

    edition = bind_problem_to_course(client, teacher, problem_id)
    assert edition["status"] == "published"

    after = client.get(
        "/api/v1/problems",
        headers=student,
        params={"page": 1, "course_id": COURSE, "q": "教师验证题"},
    ).json()["data"]
    assert [row["id"] for row in after["items"]] == [problem_id]
    assert after["items"][0]["publication_scope"] == "published"
    assert after["items"][0]["authoring_verification"] == "passed_at_publish"
    detail = client.get(f"/api/v1/problems/{problem_id}", headers=student)
    assert detail.status_code == 200
    assert detail.json()["data"]["samples"] == [{"stdin": "3\n1 2 3\n", "expected_output": "6\n"}]
    assert HIDDEN_SENTINEL not in detail.text


@pytest.mark.parametrize(
    "status",
    ["Wrong Answer", "Time Limit Exceeded", "Runtime Error (NZEC)"],
)
def test_failed_validation_blocks_publish(client, headers, factory, monkeypatch, status):
    teacher = headers("teacher")
    install_judge(monkeypatch, FakeJudge(["Accepted", status]))
    draft = create_draft(client, teacher, content=valid_content(), request_id=f"fail-draft-{status[:4]}")
    before = db_counts(factory)
    validation = validate_draft(client, teacher, draft, request_id=f"fail-validation-{status[:4]}")
    final = read_validation(client, teacher, draft, validation["id"])
    assert final["status"] == "failed"
    assert final["progress"] == {"completed": 3, "total": 3}
    assert final["results"][1]["status"] == status
    assert final["results"][1]["passed"] is False
    assert db_counts(factory) == before
    draft_view = client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher).json()["data"]
    assert draft_view["status"] == "validation_failed"
    response = publish_draft(client, teacher, draft, validation["id"])
    assert response.status_code == 409
    with factory() as db:
        assert db.scalar(select(Problem.id).where(Problem.title == "教师验证题：区间求和")) is None


def test_compilation_error_stops_remaining_cases(client, headers, factory, monkeypatch):
    teacher = headers("teacher")
    judge = install_judge(monkeypatch, FakeJudge(["Compilation Error"]))
    draft = create_draft(client, teacher, content=valid_content(), request_id="compile-draft-001")
    validation = validate_draft(client, teacher, draft, request_id="compile-validation-001")
    final = read_validation(client, teacher, draft, validation["id"])
    assert final["status"] == "failed"
    assert final["progress"] == {"completed": 1, "total": 3}
    assert final["results"][0]["status"] == "Compilation Error"
    assert final["results"][1]["status"] == "Not Run"
    assert final["results"][2]["status"] == "Not Run"
    assert final["results"][1]["not_run"] is True
    assert len(judge.calls) == 1
    assert publish_draft(client, teacher, draft, validation["id"]).status_code == 409


def test_judge_service_error_returns_draft_to_editing(client, headers, factory, monkeypatch):
    teacher = headers("teacher")
    judge = install_judge(monkeypatch, FakeJudge(fail_at=2))
    draft = create_draft(client, teacher, content=valid_content(), request_id="service-draft-001")
    validation = validate_draft(client, teacher, draft, request_id="service-validation-001")
    final = read_validation(client, teacher, draft, validation["id"])
    assert final["status"] == "service_error"
    assert final["error_code"] == "judge_unavailable"
    assert final["results"][0]["status"] == "Accepted"
    assert final["results"][1]["status"] == "Queued"
    assert final["progress"] == {"completed": 1, "total": 3}
    assert len(judge.calls) == 2
    draft_view = client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher).json()["data"]
    assert draft_view["status"] == "draft"
    assert publish_draft(client, teacher, draft, validation["id"]).status_code == 409


def test_validation_rejects_incomplete_content_without_network(client, headers, factory, monkeypatch):
    teacher = headers("teacher")
    judge = install_judge(monkeypatch, FakeJudge())
    draft = create_draft(client, teacher, request_id="structure-draft-001")

    def rejected(revision, request_id):
        response = client.post(
            f"/api/v1/teacher/problem-drafts/{draft['id']}/validate",
            headers=teacher,
            json={"revision": revision, "request_id": request_id},
        )
        assert response.status_code == 422, response.text
        return response

    rejected(0, "structure-validation-000")
    assert judge.calls == []
    with factory() as db:
        assert db.scalar(select(ProblemValidation.id).where(ProblemValidation.draft_id == draft["id"])) is None

    def save(revision, content):
        response = client.put(
            f"/api/v1/teacher/problem-drafts/{draft['id']}",
            headers=teacher,
            json={"revision": revision, "content": content},
        )
        assert response.status_code == 200, response.text
        return response.json()["data"]

    draft = save(0, valid_content(reference_code=""))
    rejected(draft["revision"], "structure-validation-001")

    draft = save(draft["revision"], valid_content(tests=valid_content()["tests"][:2]))
    rejected(draft["revision"], "structure-validation-002")

    public_only = valid_content()
    public_only["tests"] = [{**test, "hidden": False} for test in public_only["tests"]]
    draft = save(draft["revision"], public_only)
    rejected(draft["revision"], "structure-validation-003")

    too_long = valid_content(description="A" * 9500, constraints_text="B" * 2000)
    draft = save(draft["revision"], too_long)
    rejected(draft["revision"], "structure-validation-004")

    assert judge.calls == []
    assert (
        client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher).json()["data"]["status"] == "draft"
    )


def test_runtime_unavailable_returns_503_without_creating_report(client, headers, factory):
    teacher = headers("teacher")
    override_runtime(status="unavailable", compiler="", message="未配置 JUDGE0_URL")
    draft = create_draft(client, teacher, content=valid_content(), request_id="offline-draft-001")
    response = client.post(
        f"/api/v1/teacher/problem-drafts/{draft['id']}/validate",
        headers=teacher,
        json={"revision": draft["revision"], "request_id": "offline-validation-001"},
    )
    assert response.status_code == 503
    with factory() as db:
        assert db.scalar(select(ProblemValidation.id).where(ProblemValidation.draft_id == draft["id"])) is None
        assert db.get(ProblemDraft, draft["id"]).status == "draft"


def test_validation_idempotency_active_limit_and_stale_lease(client, headers, factory, monkeypatch):
    teacher = headers("teacher")
    judge = install_judge(monkeypatch, FakeJudge())
    first = create_draft(client, teacher, content=valid_content(), request_id="idem-draft-001")
    validation = validate_draft(client, teacher, first, request_id="idem-validation-001")
    final = read_validation(client, teacher, first, validation["id"])
    assert final["status"] == "passed" and len(judge.calls) == 3

    replay = validate_draft(client, teacher, first, request_id="idem-validation-001")
    assert replay["id"] == validation["id"]
    assert len(judge.calls) == 3

    edited = client.put(
        f"/api/v1/teacher/problem-drafts/{first['id']}",
        headers=teacher,
        json={"revision": first["revision"], "content": valid_content(title="改题后")},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["data"]["status"] == "draft"
    assert edited.json()["data"]["last_validation_id"] is None
    stale_replay = client.post(
        f"/api/v1/teacher/problem-drafts/{first['id']}/validate",
        headers=teacher,
        json={"revision": edited.json()["data"]["revision"], "request_id": "idem-validation-001"},
    )
    assert stale_replay.status_code == 409

    monkeypatch.setattr(problem_authoring, "process_validation", lambda *args: None)
    second = create_draft(client, teacher, content=valid_content(title="第二题"), request_id="idem-draft-002")
    third = create_draft(client, teacher, content=valid_content(title="第三题"), request_id="idem-draft-003")
    active = validate_draft(client, teacher, second, request_id="active-validation-001")
    same_draft = client.post(
        f"/api/v1/teacher/problem-drafts/{second['id']}/validate",
        headers=teacher,
        json={"revision": second["revision"], "request_id": "active-validation-002"},
    )
    assert same_draft.status_code == 409
    other_draft = client.post(
        f"/api/v1/teacher/problem-drafts/{third['id']}/validate",
        headers=teacher,
        json={"revision": third["revision"], "request_id": "active-validation-003"},
    )
    assert other_draft.status_code == 429

    with factory() as db:
        row = db.get(ProblemValidation, active["id"])
        row.status = "running"
        row.lease_until = now() - timedelta(seconds=1)
        db.commit()
    recovered = client.get(f"/api/v1/teacher/problem-drafts/{second['id']}", headers=teacher).json()["data"]
    assert recovered["status"] == "draft"
    report = client.get(
        f"/api/v1/teacher/problem-drafts/{second['id']}/validations/{active['id']}",
        headers=teacher,
    ).json()["data"]
    assert report["status"] == "service_error"
    assert report["error_code"] == "validation_interrupted"
    assert publish_draft(client, teacher, second, active["id"]).status_code == 409


def test_content_change_during_validation_marks_stale(client, headers, factory, monkeypatch):
    teacher = headers("teacher")
    judge = install_judge(monkeypatch, FakeJudge())
    draft = create_draft(client, teacher, content=valid_content(), request_id="stale-draft-001")
    original_process = problem_authoring.process_validation
    monkeypatch.setattr(problem_authoring, "process_validation", lambda *args: None)
    validation = validate_draft(client, teacher, draft, request_id="stale-validation-001")
    with factory() as db:
        row = db.get(ProblemDraft, draft["id"])
        content = dict(row.content)
        content["title"] = "并发修改的题面"
        row.content = content
        row.revision += 1
        db.commit()

    original_process(factory, validation["id"])
    final = read_validation(client, teacher, draft, validation["id"])
    assert final["status"] == "stale"
    assert final["error_code"] == "content_changed"
    assert judge.calls == []
    draft_view = client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher).json()["data"]
    assert draft_view["status"] == "draft"
    assert draft_view["revision"] == draft["revision"] + 1
    assert publish_draft(client, teacher, draft, validation["id"]).status_code == 409


def test_publish_requires_current_runtime_and_matching_validation(client, headers, factory, monkeypatch):
    teacher = headers("teacher")
    install_judge(monkeypatch, FakeJudge())
    draft = create_draft(client, teacher, content=valid_content(), request_id="guard-draft-001")
    validation = validate_draft(client, teacher, draft, request_id="guard-validation-001")
    final = read_validation(client, teacher, draft, validation["id"])
    assert final["status"] == "passed"

    wrong_revision = client.post(
        f"/api/v1/teacher/problem-drafts/{draft['id']}/publish",
        headers=teacher,
        json={"revision": draft["revision"] + 1, "validation_id": validation["id"]},
    )
    assert wrong_revision.status_code == 409

    other = create_draft(client, teacher, content=valid_content(title="另一题"), request_id="guard-draft-002")
    other_validation = validate_draft(client, teacher, other, request_id="guard-validation-002")
    assert read_validation(client, teacher, other, other_validation["id"])["status"] == "passed"
    wrong_validation = publish_draft(client, teacher, draft, other_validation["id"])
    assert wrong_validation.status_code == 404

    override_runtime(compiler="C (different compiler)")
    assert publish_draft(client, teacher, draft, validation["id"]).status_code == 409
    with factory() as db:
        assert db.scalar(select(Problem.id).where(Problem.title == "教师验证题：区间求和")) is None

    override_runtime()
    published = publish_draft(client, teacher, draft, validation["id"])
    assert published.status_code == 200, published.text
    problem_id = published.json()["data"]["problem_id"]
    repeated = publish_draft(client, teacher, draft, validation["id"])
    assert repeated.status_code == 200 and repeated.json()["data"]["problem_id"] == problem_id
    with factory() as db:
        assert db.scalar(select(Problem.id).where(Problem.title == "教师验证题：区间求和")) == problem_id
        assert db.get(ProblemDraft, draft["id"]).published_problem_id == problem_id


def test_idempotent_reports_and_publish_remain_readable_during_outage(client, headers, monkeypatch):
    teacher = headers("teacher")
    judge = install_judge(monkeypatch, FakeJudge())
    draft = create_draft(client, teacher, content=valid_content())
    report = validate_draft(client, teacher, draft)
    result = publish_draft(client, teacher, draft, report["id"])
    assert result.status_code == 200
    pid = result.json()["data"]["problem_id"]
    calls = len(judge.calls)
    override_runtime(status="unavailable")
    assert validate_draft(client, teacher, draft)["id"] == report["id"]
    assert publish_draft(client, teacher, draft, report["id"]).json()["data"]["problem_id"] == pid
    assert len(judge.calls) == calls
    assert client.get("/api/v1/graph", headers=headers(), params={"center": pid}).status_code == 404
    override_runtime()
    bind_problem_to_course(client, teacher, pid)
    assert publish_draft(client, teacher, draft, report["id"]).json()["data"]["student_visible"] is True


def test_validation_policy_change_requires_revalidation(client, headers, monkeypatch):
    from app.config import get_settings

    teacher = headers("teacher")
    install_judge(monkeypatch, FakeJudge())
    draft = create_draft(client, teacher, content=valid_content())
    report = validate_draft(client, teacher, draft)
    monkeypatch.setattr(get_settings(), "judge0_poll_limit", 1)
    assert publish_draft(client, teacher, draft, report["id"]).status_code == 409


def test_invalid_draft_is_rejected_before_runtime_probe(client, headers):
    from app.main import app
    from app.services.execution import runtime_status

    teacher = headers("teacher")
    draft = create_draft(client, teacher)

    def unexpected_probe():
        pytest.fail("test_mock: incomplete drafts must not probe the remote runtime")

    app.dependency_overrides[runtime_status] = unexpected_probe
    response = client.post(
        f"/api/v1/teacher/problem-drafts/{draft['id']}/validate",
        headers=teacher,
        json={"revision": 0, "request_id": "incomplete-validation"},
    )
    assert response.status_code == 422
