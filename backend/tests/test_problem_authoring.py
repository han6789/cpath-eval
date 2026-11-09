"""Teacher problem draft CRUD, permissions, CAS and private-content isolation."""

from sqlalchemy import select

from app.models import ProblemDraft, ProblemValidation
from .problem_authoring_support import (
    COURSE,
    HIDDEN_EXPLANATION,
    HIDDEN_SENTINEL,
    add_foreign_teacher,
    create_draft,
    valid_content,
)


def test_draft_create_defaults_permissions_and_idempotency(client, headers, factory):
    student, teacher = headers(), headers("teacher")
    add_foreign_teacher(factory)
    teacher2 = headers("teacher2")
    payload = {"course_id": COURSE, "request_id": "draft-create-001"}

    assert client.post("/api/v1/teacher/problem-drafts", headers=student, json=payload).status_code == 403
    assert client.get("/api/v1/teacher/problem-drafts", headers=student).status_code == 403

    first = client.post("/api/v1/teacher/problem-drafts", headers=teacher, json=payload)
    assert first.status_code == 201, first.text
    draft = first.json()["data"]
    assert draft["course_id"] == COURSE
    assert draft["status"] == "draft" and draft["revision"] == 0
    assert draft["created_by"] == "teacher"
    assert draft["content"]["title"] == ""
    assert draft["content"]["knowledge_ids"] == [] and draft["content"]["tests"] == []
    assert draft["content"]["starter_code"].startswith("#include <stdio.h>")
    assert draft["published_problem_id"] is None and draft["last_validation_id"] is None

    replay = client.post("/api/v1/teacher/problem-drafts", headers=teacher, json=payload)
    assert replay.status_code == 200, replay.text
    assert replay.json()["data"]["id"] == draft["id"]
    assert replay.headers["Cache-Control"] == "no-store"

    conflict = client.post(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        json={**payload, "base_problem_id": "problem-001"},
    )
    assert conflict.status_code == 409
    assert client.post(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        json={"course_id": "course-missing", "request_id": "draft-create-002"},
    ).status_code == 404

    own = client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher)
    assert own.status_code == 200 and own.headers["Cache-Control"] == "no-store"
    assert client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher2).status_code == 404

    foreign = client.post(
        "/api/v1/teacher/problem-drafts",
        headers=teacher2,
        json={"course_id": "course-x", "request_id": "draft-create-foreign"},
    )
    assert foreign.status_code == 201, foreign.text
    foreign_id = foreign.json()["data"]["id"]
    assert client.get(f"/api/v1/teacher/problem-drafts/{foreign_id}", headers=teacher).status_code == 404
    assert client.get(f"/api/v1/teacher/problem-drafts/{foreign_id}", headers=teacher2).status_code == 200


def test_create_from_base_copies_formal_content_but_not_reference_code(client, headers):
    teacher = headers("teacher")
    response = client.post(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        json={"course_id": COURSE, "request_id": "copy-request-001", "base_problem_id": "problem-001"},
    )
    assert response.status_code == 201, response.text
    draft = response.json()["data"]
    assert draft["base_problem_id"] == "problem-001"
    assert draft["content"]["title"] == "两数之和"
    assert draft["content"]["reference_code"] == ""
    assert set(draft["content"]["knowledge_ids"]) == {"kp-01-01", "kp-01-09"}
    assert len(draft["content"]["tests"]) == 4
    assert sum(not test["hidden"] for test in draft["content"]["tests"]) == 1
    assert all(test["explanation"] == "" for test in draft["content"]["tests"])

    bad = client.post(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        json={"course_id": "course-c", "request_id": "copy-request-002", "base_problem_id": "missing"},
    )
    assert bad.status_code == 404


def test_draft_update_cas_and_content_bounds(client, headers, factory):
    teacher = headers("teacher")
    draft = create_draft(client, teacher)
    content = valid_content()

    first = client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": draft["revision"], "content": content},
    )
    assert first.status_code == 200, first.text
    assert first.json()["data"]["revision"] == 1
    assert first.json()["data"]["content"]["title"] == content["title"]

    stale = client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": 0, "content": content},
    )
    assert stale.status_code == 409

    add_foreign_teacher(factory)
    foreign_knowledge = client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": 1, "content": valid_content(knowledge_ids=["kp-x"])},
    )
    assert foreign_knowledge.status_code == 422

    bad_tag = valid_content()
    bad_tag["tests"][0]["knowledge_ids"] = ["kp-02-06"]
    assert client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": 1, "content": bad_tag},
    ).status_code == 422

    too_many = valid_content()
    too_many["tests"] = [
        {**too_many["tests"][0], "id": f"case-extra-{index:02}"} for index in range(31)
    ]
    assert client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": 1, "content": too_many},
    ).status_code == 422

    duplicate_test = valid_content()
    duplicate_test["tests"][1]["id"] = duplicate_test["tests"][0]["id"]
    assert client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": 1, "content": duplicate_test},
    ).status_code == 422

    second = client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": 1, "content": valid_content(title="第二版题面")},
    )
    assert second.status_code == 200, second.text
    assert second.json()["data"]["revision"] == 2
    conflict = client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": 1, "content": valid_content(title="并发旧版本")},
    )
    assert conflict.status_code == 409

    refreshed = client.get(f"/api/v1/teacher/problem-drafts/{draft['id']}", headers=teacher).json()["data"]
    assert refreshed["revision"] == 2
    assert refreshed["content"]["title"] == "第二版题面"


def test_draft_list_filters_pagination_and_private_content(client, headers, factory):
    student, teacher = headers(), headers("teacher")
    first = create_draft(
        client,
        teacher,
        content=valid_content(title="区间求和甲"),
        request_id="list-draft-001",
    )
    second_content = valid_content(
        title="矩阵转置乙",
        difficulty=4,
        knowledge_ids=["kp-02-06"],
    )
    second_content["tests"] = [
        {**test, "id": "second-" + test["id"]} for test in second_content["tests"]
    ]
    second = create_draft(
        client,
        teacher,
        content=second_content,
        request_id="list-draft-002",
    )

    response = client.get(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        params={"page": 1, "page_size": 1, "course_id": COURSE},
    )
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    data = response.json()["data"]
    assert data["total"] == 2 and len(data["items"]) == 1
    assert data["scope"] == {"course_id": COURSE, "edition_id": None, "edition_revision": None}
    assert "content" not in data["items"][0]
    assert {"id", "course_id", "title", "difficulty", "knowledge_ids", "status", "revision"} <= set(
        data["items"][0]
    )
    page_two = client.get(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        params={"page": 2, "page_size": 1, "course_id": COURSE},
    ).json()["data"]
    assert {row["id"] for row in data["items"]} | {row["id"] for row in page_two["items"]} == {
        first["id"],
        second["id"],
    }

    by_title = client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "q": "矩阵"}
    ).json()["data"]
    assert [row["id"] for row in by_title["items"]] == [second["id"]]
    by_knowledge_name = client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "q": "变量声明"}
    ).json()["data"]
    assert [row["id"] for row in by_knowledge_name["items"]] == [first["id"]]
    by_draft_id = client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "q": first["id"]}
    ).json()["data"]
    assert [row["id"] for row in by_draft_id["items"]] == [first["id"]]
    by_difficulty = client.get(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        params={"page": 1, "difficulty": 4, "knowledge_ids": ["kp-02-06"]},
    ).json()["data"]
    assert [row["id"] for row in by_difficulty["items"]] == [second["id"]]
    by_status = client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "status": "draft"}
    ).json()["data"]
    assert by_status["total"] == 2

    for needle in (HIDDEN_EXPLANATION, HIDDEN_SENTINEL):
        private = client.get(
            "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "q": needle}
        ).json()["data"]
        assert private["total"] == 0 and private["items"] == []

    detail = client.get(f"/api/v1/teacher/problem-drafts/{first['id']}", headers=teacher)
    assert detail.status_code == 200
    assert detail.json()["data"]["content"]["tests"][1]["stdin"] == "1\n5\n"
    assert detail.json()["data"]["content"]["reference_code"]
    assert client.get(f"/api/v1/teacher/problem-drafts/{first['id']}", headers=student).status_code == 403

    assert client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 0}
    ).status_code == 422
    assert client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "page_size": 101}
    ).status_code == 422
    assert client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "status": "unknown"}
    ).status_code == 422
    assert client.get(
        "/api/v1/teacher/problem-drafts",
        headers=teacher,
        params={"page": 1, "knowledge_ids": [f"kp-zz-{index:03}" for index in range(31)]},
    ).status_code == 422
    assert client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "course_id": "course-x"}
    ).status_code == 404
    assert client.get(
        "/api/v1/teacher/problem-drafts", headers=teacher, params={"page": 1, "knowledge_ids": ["bad id"]}
    ).status_code == 422


def test_validation_invalidates_on_edit_and_draft_id_is_stable(client, headers, factory):
    teacher = headers("teacher")
    draft = create_draft(client, teacher, content=valid_content(), request_id="edit-draft-001")
    with factory() as db:
        row = db.get(ProblemDraft, draft["id"])
        row.status = "validation_failed"
        row.last_validation_id = "old-validation"
        db.commit()
    changed = client.put(
        f"/api/v1/teacher/problem-drafts/{draft['id']}",
        headers=teacher,
        json={"revision": draft["revision"], "content": valid_content(title="修订后的题")},
    )
    assert changed.status_code == 200, changed.text
    updated = changed.json()["data"]
    assert updated["id"] == draft["id"]
    assert updated["status"] == "draft"
    assert updated["last_validation_id"] is None
    assert updated["revision"] == draft["revision"] + 1
    with factory() as db:
        assert db.scalar(select(ProblemValidation.id).where(ProblemValidation.draft_id == draft["id"])) is None


def test_teacher_can_bind_draft_edition_knowledge_before_first_publish(client, headers, factory):
    from app.models import Classroom, Course, CourseEdition, GraphNode

    teacher = headers("teacher")
    with factory() as db:
        db.add(Course(id="draft-course", title="草稿课程", description=""))
        db.flush()
        db.add(Classroom(id="draft-class", title="草稿班", teacher_id="teacher", course_id="draft-course"))
        db.add(
            CourseEdition(
                id="draft-edition",
                course_id="draft-course",
                number=1,
                author_id="teacher",
                status="draft",
                payload={
                    "nodes": [
                        {
                            "id": "draft-kp",
                            "kind": "KnowledgePoint",
                            "name": "草稿循环知识点",
                            "description": "首次发布前由教师确认",
                            "parent_id": "draft-course",
                            "position": 0,
                        }
                    ],
                    "relations": [],
                    "resources": [],
                    "lessons": [],
                },
            )
        )
        db.commit()
    content = dict(valid_content())
    content["knowledge_ids"] = ["draft-kp"]
    draft = create_draft(
        client, teacher, content=content, request_id="draft-before-publish-001", course_id="draft-course"
    )
    assert draft["content"]["knowledge_ids"] == ["draft-kp"]
    with factory() as db:
        assert db.get(GraphNode, "draft-kp") is not None
