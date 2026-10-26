"""Frozen shared-search contract: legacy arrays, page mode, scopes and permissions."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.models import (
    Classroom,
    Course,
    CourseEdition,
    CoursePublication,
    GraphEdge,
    GraphNode,
    Problem,
    ProblemKnowledge,
    Submission,
    User,
)
from app.models import TestCase as HiddenTestCase
from app.security import hash_password
from tests.conftest import PASSWORD

COURSE = "course-c"
CHAPTER = "search-chapter"
SECTION = "search-section"
EMPTY_SECTION = "search-empty-section"
EDITION = "search-edition"
KNOWLEDGE = ["kp-01-01", "kp-01-09"]


def source():
    return dict(kind="manual", locator="搜索契约隔离测试")


def paged(client, header, path, **params):
    response = client.get(path, headers=header, params=params)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def error_status(client, header, path, **params):
    return client.get(path, headers=header, params=params).status_code


def v2_payload():
    def attr(text):
        return {"text": text, "origin": "teacher", "citation_ids": [], "note": ""}

    nodes = [
        dict(
            id=CHAPTER,
            kind="Chapter",
            name="搜索试点章",
            description="章节说明 UNIQUE_DESC_TOKEN",
            parent_id=COURSE,
            position=0,
            source=source(),
        ),
        dict(
            id=SECTION,
            kind="Section",
            name="搜索试点节",
            description="",
            parent_id=CHAPTER,
            position=0,
            source=source(),
        ),
        dict(
            id=EMPTY_SECTION,
            kind="Section",
            name="搜索空节",
            description="",
            parent_id=CHAPTER,
            position=1,
            source=source(),
        ),
        dict(
            id=KNOWLEDGE[0],
            kind="KnowledgePoint",
            name="变量声明",
            description="变量声明的章节内说明 SEARCH_MARKER",
            parent_id=SECTION,
            position=0,
            source=source(),
        ),
        dict(
            id=KNOWLEDGE[1],
            kind="KnowledgePoint",
            name="字符编码",
            description="字符编码的章级说明",
            parent_id=CHAPTER,
            position=1,
            source=source(),
        ),
    ]
    blocks = [
        {"id": "search-objective", "type": "objective", "body": attr("理解变量声明")},
        {"id": "search-explanation", "type": "explanation", "body": attr("讲解变量声明")},
        {
            "id": "search-code",
            "type": "code",
            "language": "c",
            "code": attr("int x = 1;"),
            "explanation": attr("声明并初始化"),
            "execution_status": "not_run",
        },
        {
            "id": "search-pitfall",
            "type": "pitfall",
            "mistake": attr("忘记初始化"),
            "correction": attr("先初始化再使用"),
            "counterexample": None,
        },
        {
            "id": "search-check",
            "type": "check",
            "activity_id": "search-check-activity",
            "mode": "open_response",
            "prompt": attr("变量声明的作用是什么？"),
            "teacher_notes": "",
        },
    ]
    generation = {
        "id": "search-generation",
        "request_id": "search-request",
        "request_fingerprint": "a" * 64,
        "version": "lesson-generation.v1",
        "edition_id": EDITION,
        "section_id": SECTION,
        "input_edition_revision": 0,
        "base_edition_id": "search-base",
        "previous_content_revision": 0,
        "created_by": "teacher",
        "created_at": "2026-10-26T00:00:00+00:00",
        "model": "test_mock",
        "prompt_version": "search-v1",
        "inputs": [{"document_id": "search-doc", "document_revision": "search-rev", "chunk_ids": ["search-chunk"]}],
        "context_fingerprint": "b" * 64,
        "materials_fingerprint": "c" * 64,
        "teaching_focus": "",
        "knowledge_ids": KNOWLEDGE,
        "resource_refs": [],
        "candidate": {
            "title": "搜索试点节",
            "knowledge_ids": KNOWLEDGE,
            "relation_refs": [],
            "citations": [],
            "blocks": [],
            "resource_links": [],
            "warnings": [],
        },
        "disposition": "adopted",
        "decided_by": "teacher",
        "decided_at": "2026-10-26T00:00:00+00:00",
        "reason": "隔离测试采纳",
    }
    lesson = {
        "version": "lesson-content.v1",
        "section_id": SECTION,
        "content_revision": 1,
        "active_generation_id": "search-generation",
        "title": "搜索试点节",
        "knowledge_ids": KNOWLEDGE,
        "relation_refs": [],
        "citations": [],
        "blocks": blocks,
        "resource_links": [{"kind": "problem", "target_id": "problem-001"}],
        "resource_gaps": [],
        "generations": [generation],
        "last_edit": None,
    }
    return {
        "version": "course-ontology.v2",
        "nodes": nodes,
        "relations": [],
        "resources": [
            dict(
                kind="problem",
                target_id="problem-001",
                knowledge_ids=KNOWLEDGE,
                visibility="student",
                source=source(),
            )
        ],
        "extraction": None,
        "lessons": [lesson],
    }


def publish_v2(factory):
    with factory() as db:
        assert db.scalar(select(CoursePublication).where(CoursePublication.course_id == COURSE)) is None
        db.add(
            CourseEdition(
                id=EDITION,
                course_id=COURSE,
                number=1,
                author_id="teacher",
                revision=4,
                status="published",
                payload=v2_payload(),
            )
        )
        db.add(CoursePublication(course_id=COURSE, edition_id=EDITION))
        db.commit()


def add_foreign_course(factory):
    with factory() as db:
        db.add(
            User(
                id="teacher2",
                username="teacher2",
                display_name="第二位教师",
                role="teacher",
                password_hash=hash_password(PASSWORD),
            )
        )
        db.flush()
        db.add(Course(id="course-x", title="外部课程", description="不属于演示班"))
        db.flush()
        db.add(Classroom(id="class-x", title="外部班", teacher_id="teacher2", course_id="course-x"))
        db.add(GraphNode(id="course-x", kind="Course", name="外部课程", description=""))
        db.add(GraphNode(id="chapter-x", kind="Chapter", name="外部章", description="", chapter="外部章"))
        db.add(GraphNode(id="kp-x", kind="KnowledgePoint", name="外部知识", description="外部描述", chapter="外部章"))
        db.flush()
        db.add(GraphEdge(source="chapter-x", target="course-x", kind="PART_OF", description="外部课程结构"))
        db.add(GraphEdge(source="kp-x", target="chapter-x", kind="PART_OF", description="外部课程结构"))
        db.add(
            Problem(
                id="problem-x",
                course_id="course-x",
                title="外部题目",
                description="PRIVATE_COURSE_SENTINEL 仅外部教师可见",
                input_description="",
                output_description="",
                starter_code="",
                difficulty=1,
            )
        )
        db.flush()
        db.add(ProblemKnowledge(problem_id="problem-x", knowledge_id="kp-x"))
        db.commit()


def test_legacy_array_endpoints_stay_compatible(client, headers):
    student = headers()
    knowledge = client.get("/api/v1/knowledge", headers=student)
    assert knowledge.status_code == 200
    assert isinstance(knowledge.json()["data"], list)
    assert len(knowledge.json()["data"]) >= 200

    problems = client.get("/api/v1/problems", headers=student)
    assert problems.status_code == 200
    assert isinstance(problems.json()["data"], list)
    assert len(problems.json()["data"]) == 22

    legacy_title = client.get("/api/v1/problems", headers=student, params={"q": "判断"})
    assert [p["id"] for p in legacy_title.json()["data"]] == ["problem-002"]
    legacy_difficulty = client.get("/api/v1/problems", headers=student, params={"difficulty": 3})
    assert legacy_difficulty.json()["data"]
    assert all(p["difficulty"] == 3 for p in legacy_difficulty.json()["data"])

    for path, params in [
        ("/api/v1/knowledge", {"q": "循环"}),
        ("/api/v1/knowledge", {"course_id": COURSE}),
        ("/api/v1/knowledge", {"page_size": 10}),
        ("/api/v1/problems", {"course_id": COURSE}),
        ("/api/v1/problems", {"page_size": 10}),
        ("/api/v1/problems", {"knowledge_ids": "kp-02-06"}),
        ("/api/v1/problems", {"section_id": SECTION}),
        ("/api/v1/problems", {"expected_edition_id": EDITION}),
    ]:
        assert error_status(client, student, path, **params) == 422, (path, params)


def test_knowledge_pagination_keyword_sort_and_empty(client, headers):
    student = headers()
    response = client.get("/api/v1/knowledge", headers=student, params={"page": 1, "page_size": 5})
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    data = response.json()["data"]
    assert set(data) == {"items", "total", "page", "page_size", "scope"}
    assert data["total"] >= 200 and len(data["items"]) == 5
    assert data["scope"] == {"course_id": None, "edition_id": None, "edition_revision": None}
    item = data["items"][0]
    assert {
        "id",
        "name",
        "description_excerpt",
        "course_id",
        "chapter_id",
        "chapter_name",
        "section_id",
        "section_name",
        "persisted",
        "is_demo",
    } <= set(item)
    assert len(item["description_excerpt"]) <= 200 and item["persisted"] is True
    assert "_description" not in item

    second = paged(client, student, "/api/v1/knowledge", page=2, page_size=5)
    assert not ({row["id"] for row in data["items"]} & {row["id"] for row in second["items"]})
    beyond = paged(client, student, "/api/v1/knowledge", page=999, page_size=5)
    assert beyond["items"] == [] and beyond["total"] == data["total"]

    by_id = paged(client, student, "/api/v1/knowledge", page=1, q="kp-02-07")
    assert by_id["total"] == 1 and by_id["items"][0]["id"] == "kp-02-07"

    by_name = paged(client, student, "/api/v1/knowledge", page=1, q="WHILE")
    assert by_name["total"] >= 1
    assert all("while" in row["name"].lower() or "while" in row["description_excerpt"].lower() for row in by_name["items"])

    by_description = paged(client, student, "/api/v1/knowledge", page=1, q="指针算术仅限同一数组")
    assert by_description["total"] == 16

    wildcard = paged(client, student, "/api/v1/knowledge", page=1, q="100%_NOPE")
    assert wildcard["total"] == 0 and wildcard["items"] == []

    whitespace = paged(client, student, "/api/v1/knowledge", page=1, q="   ", page_size=1)
    assert whitespace["total"] == data["total"]

    exact = paged(client, student, "/api/v1/knowledge", page=1, ids=["kp-02-07", "kp-02-08", "missing-id"])
    assert exact["total"] == 2
    assert {row["id"] for row in exact["items"]} == {"kp-02-07", "kp-02-08"}

    duplicated = paged(
        client, student, "/api/v1/knowledge", page=1, ids=["kp-02-07"] * 101
    )
    assert duplicated["total"] == 1
    assert error_status(
        client, student, "/api/v1/knowledge", page=1, ids=[f"kp-99-{n:03}" for n in range(101)]
    ) == 422
    assert error_status(client, student, "/api/v1/knowledge", page=1, ids=["bad id"]) == 422
    assert error_status(client, student, "/api/v1/knowledge", page=0) == 422
    assert error_status(client, student, "/api/v1/knowledge", page=1, page_size=101) == 422
    assert error_status(client, student, "/api/v1/knowledge", page=1, chapter_id=CHAPTER) == 422
    assert error_status(client, student, "/api/v1/knowledge", page=1, section_id=SECTION) == 422
    assert error_status(client, student, "/api/v1/knowledge", page=1, course_id="bad id") == 422
    assert error_status(
        client, student, "/api/v1/knowledge", page=1, course_id=COURSE, chapter_id="bad id"
    ) == 422


def test_problem_pagination_filters_and_personal_evidence(client, headers, factory):
    student = headers()
    response = client.get(
        "/api/v1/problems", headers=student, params={"page": 1, "page_size": 5, "course_id": COURSE}
    )
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    data = response.json()["data"]
    assert set(data) == {"items", "total", "page", "page_size", "scope"}
    assert data["total"] == 22 and len(data["items"]) == 5
    assert data["scope"] == {"course_id": COURSE, "edition_id": None, "edition_revision": None}
    item = data["items"][0]
    assert {
        "id",
        "course_id",
        "title",
        "difficulty",
        "is_demo",
        "description_excerpt",
        "knowledge_ids",
        "knowledge_tags",
        "publication_scope",
        "authoring_verification",
        "latest_submission_id",
        "latest_status",
        "has_accepted",
    } <= set(item)
    assert item["course_id"] == COURSE
    assert item["publication_scope"] == "legacy_compatibility"
    assert item["authoring_verification"] == "legacy_unverified"
    assert all(len(row["description_excerpt"]) <= 200 for row in data["items"])

    seen = set()
    for page in range(1, 6):
        rows = paged(client, student, "/api/v1/problems", page=page, page_size=5, course_id=COURSE)["items"]
        assert not seen & {row["id"] for row in rows}
        seen.update(row["id"] for row in rows)
    assert len(seen) == 22

    by_knowledge = paged(client, student, "/api/v1/problems", page=1, knowledge_ids=["kp-02-06"])
    assert {row["id"] for row in by_knowledge["items"]} == {"problem-005", "problem-021"}
    by_knowledge_name = paged(client, student, "/api/v1/problems", page=1, q="for循环")
    assert {row["id"] for row in by_knowledge_name["items"]} == {"problem-005", "problem-021"}
    by_public_description = paged(client, student, "/api/v1/problems", page=1, q="判断 n 是否为质数")
    assert [row["id"] for row in by_public_description["items"]] == ["problem-021"]
    legacy_title_only = client.get("/api/v1/problems", headers=student, params={"q": "判断 n 是否为质数"})
    assert legacy_title_only.json()["data"] == []
    assert paged(client, student, "/api/v1/problems", page=1, q="%")["total"] == 0
    assert paged(client, student, "/api/v1/problems", page=1, difficulty=3)["total"] == 8
    combined = paged(
        client, student, "/api/v1/problems", page=1, knowledge_ids=["kp-02-06"], difficulty=1
    )
    assert {row["id"] for row in combined["items"]} == {"problem-005", "problem-021"}
    empty = paged(client, student, "/api/v1/problems", page=1, q="no-such-problem")
    assert empty["items"] == [] and empty["total"] == 0

    assert paged(
        client, student, "/api/v1/problems", page=1, knowledge_ids=["kp-02-06"] * 31
    )["total"] == 2
    assert error_status(
        client, student, "/api/v1/problems", page=1, knowledge_ids=[f"kp-99-{n:03}" for n in range(31)]
    ) == 422
    assert error_status(client, student, "/api/v1/problems", page=1, ids=["bad id"]) == 422
    assert error_status(client, student, "/api/v1/problems", page=1, section_id=SECTION) == 422
    assert error_status(client, student, "/api/v1/problems", page=1, course_id="bad id") == 422
    assert error_status(
        client, student, "/api/v1/problems", page=1, course_id=COURSE, section_id="bad id"
    ) == 422

    exact = paged(client, student, "/api/v1/problems", page=1, ids=["problem-001", "problem-021", "missing"])
    assert {row["id"] for row in exact["items"]} == {"problem-001", "problem-021"}

    with factory() as db:
        now = datetime.now(timezone.utc)
        db.add_all(
            [
                Submission(
                    user_id="student",
                    problem_id="problem-001",
                    code="old accepted",
                    code_hash="old-accepted",
                    status="accepted",
                    score=100,
                    pass_ratio=1.0,
                    created_at=now - timedelta(minutes=5),
                ),
                Submission(
                    user_id="student",
                    problem_id="problem-001",
                    code="new failure",
                    code_hash="new-failure",
                    status="wrong_answer",
                    score=50,
                    pass_ratio=0.5,
                    created_at=now,
                ),
                Submission(
                    user_id="student",
                    problem_id="problem-002",
                    code="service failure",
                    code_hash="service-failure",
                    status="service_error",
                    score=None,
                    pass_ratio=None,
                    created_at=now,
                ),
            ]
        )
        db.commit()

    one = paged(client, student, "/api/v1/problems", page=1, q="problem-001")["items"][0]
    assert one["latest_status"] == "wrong_answer" and one["has_accepted"] is True
    two = paged(client, student, "/api/v1/problems", page=1, q="problem-002")["items"][0]
    assert two["latest_status"] == "service_error" and two["has_accepted"] is False
    teacher = headers("teacher")
    teacher_row = paged(client, teacher, "/api/v1/problems", page=1, q="problem-002")["items"][0]
    assert "latest_submission_id" not in teacher_row and "has_accepted" not in teacher_row


def test_published_scope_knowledge_problem_and_section_filters(client, headers, factory):
    student, teacher = headers(), headers("teacher")
    publish_v2(factory)

    knowledge = paged(client, student, "/api/v1/knowledge", page=1, course_id=COURSE)
    assert knowledge["scope"] == {"course_id": COURSE, "edition_id": EDITION, "edition_revision": 4}
    assert {row["id"] for row in knowledge["items"]} == set(KNOWLEDGE)
    assert all(row["persisted"] is True for row in knowledge["items"])

    chapter = paged(client, student, "/api/v1/knowledge", page=1, course_id=COURSE, chapter_id=CHAPTER)
    assert {row["id"] for row in chapter["items"]} == set(KNOWLEDGE)
    assert {row["section_id"] for row in chapter["items"]} == {None, SECTION}
    section = paged(client, student, "/api/v1/knowledge", page=1, course_id=COURSE, section_id=SECTION)
    assert [row["id"] for row in section["items"]] == [KNOWLEDGE[0]]
    assert section["items"][0]["chapter_name"] == "搜索试点章"
    assert section["items"][0]["section_name"] == "搜索试点节"
    marker = paged(client, student, "/api/v1/knowledge", page=1, q="SEARCH_MARKER")
    assert [row["id"] for row in marker["items"]] == [KNOWLEDGE[0]]
    assert error_status(
        client, student, "/api/v1/knowledge", page=1, course_id=COURSE, chapter_id=KNOWLEDGE[0]
    ) == 422
    assert error_status(
        client, student, "/api/v1/knowledge", page=1, course_id=COURSE, chapter_id=EMPTY_SECTION
    ) == 422
    assert error_status(
        client,
        student,
        "/api/v1/knowledge",
        page=1,
        course_id=COURSE,
        chapter_id=SECTION,
        section_id=SECTION,
    ) == 422
    assert error_status(
        client, student, "/api/v1/knowledge", page=1, chapter_id=CHAPTER, q="x"
    ) == 422

    problems = paged(client, student, "/api/v1/problems", page=1, course_id=COURSE)
    assert problems["total"] == 1
    assert problems["items"][0]["id"] == "problem-001"
    assert problems["items"][0]["publication_scope"] == "published"
    linked = paged(
        client, student, "/api/v1/problems", page=1, course_id=COURSE, section_id=SECTION
    )
    assert [row["id"] for row in linked["items"]] == ["problem-001"]
    empty_section = paged(
        client, student, "/api/v1/problems", page=1, course_id=COURSE, section_id=EMPTY_SECTION
    )
    assert empty_section["items"] == [] and empty_section["total"] == 0
    assert error_status(
        client, student, "/api/v1/problems", page=1, course_id=COURSE, section_id="missing-section"
    ) == 422
    combined = paged(
        client,
        student,
        "/api/v1/problems",
        page=1,
        course_id=COURSE,
        section_id=SECTION,
        knowledge_ids=KNOWLEDGE[0],
        difficulty=1,
    )
    assert [row["id"] for row in combined["items"]] == ["problem-001"]
    none = paged(
        client,
        student,
        "/api/v1/problems",
        page=1,
        course_id=COURSE,
        section_id=SECTION,
        knowledge_ids=["kp-99-001"],
    )
    assert none["total"] == 0

    student_unbound = paged(client, student, "/api/v1/problems", page=1, q="奇偶")
    assert student_unbound["total"] == 0
    teacher_unbound = paged(client, teacher, "/api/v1/problems", page=1, q="奇偶")
    assert [row["id"] for row in teacher_unbound["items"]] == ["problem-002"]
    assert teacher_unbound["items"][0]["publication_scope"] == "teacher_only"
    teacher_all = paged(client, teacher, "/api/v1/problems", page=1, course_id=COURSE, page_size=100)
    assert teacher_all["total"] == 22

    assert paged(
        client, student, "/api/v1/knowledge", page=1, course_id=COURSE, expected_edition_id=EDITION
    )["scope"]["edition_id"] == EDITION
    assert error_status(
        client, student, "/api/v1/knowledge", page=1, course_id=COURSE, expected_edition_id="stale"
    ) == 409
    assert error_status(
        client, student, "/api/v1/knowledge", page=1, expected_edition_id=EDITION
    ) == 422
    assert error_status(
        client, student, "/api/v1/problems", page=1, course_id=COURSE, expected_edition_id="stale"
    ) == 409


def test_hidden_tests_and_unpublished_data_never_match(client, headers, factory):
    student, teacher = headers(), headers("teacher")
    with factory() as db:
        db.add(
            HiddenTestCase(
                problem_id="problem-001",
                stdin="HIDDEN_SEARCH_SENTINEL",
                expected_output="hidden",
                hidden=True,
                knowledge_ids=[],
                weight=1.0,
            )
        )
        db.get(Problem, "problem-002").description = "PRIVATE_STUDENT_SENTINEL 仅供教师"
        db.commit()

    for header in (student, teacher):
        hidden = paged(client, header, "/api/v1/problems", page=1, q="HIDDEN_SEARCH_SENTINEL")
        assert hidden["total"] == 0 and hidden["items"] == []
        assert "HIDDEN_SEARCH_SENTINEL" not in str(hidden)
        assert paged(client, header, "/api/v1/problems", page=1, q="PRIVATE_STUDENT_SENTINEL")["total"] == 1

    publish_v2(factory)
    student_unbound = paged(client, student, "/api/v1/problems", page=1, q="PRIVATE_STUDENT_SENTINEL")
    assert student_unbound["total"] == 0
    teacher_unbound = paged(client, teacher, "/api/v1/problems", page=1, q="PRIVATE_STUDENT_SENTINEL")
    assert teacher_unbound["total"] == 1
    assert teacher_unbound["items"][0]["publication_scope"] == "teacher_only"
    assert "HIDDEN_SEARCH_SENTINEL" not in str(teacher_unbound)


def test_foreign_course_is_not_searchable(client, headers, factory):
    student, teacher = headers(), headers("teacher")
    add_foreign_course(factory)
    teacher2 = headers("teacher2")

    assert error_status(client, student, "/api/v1/knowledge", page=1, course_id="course-x") == 404
    assert error_status(client, student, "/api/v1/problems", page=1, course_id="course-x") == 404
    assert error_status(client, teacher, "/api/v1/knowledge", page=1, course_id="course-x") == 404
    assert error_status(client, teacher, "/api/v1/problems", page=1, course_id="course-x") == 404

    foreign = paged(client, teacher2, "/api/v1/knowledge", page=1, course_id="course-x")
    assert [row["id"] for row in foreign["items"]] == ["kp-x"]
    foreign_problems = paged(client, teacher2, "/api/v1/problems", page=1, course_id="course-x")
    assert [row["id"] for row in foreign_problems["items"]] == ["problem-x"]

    for header in (student, teacher):
        sentinel = paged(client, header, "/api/v1/problems", page=1, q="PRIVATE_COURSE_SENTINEL")
        assert sentinel["total"] == 0 and sentinel["items"] == []
    assert paged(client, teacher2, "/api/v1/problems", page=1, q="PRIVATE_COURSE_SENTINEL")["total"] == 1
    assert error_status(
        client, teacher2, "/api/v1/knowledge", page=1, course_id=COURSE
    ) == 404


def test_teacher_draft_scope_is_isolated_and_version_checked(client, headers):
    teacher, student = headers("teacher"), headers()
    curriculum = {
        "nodes": [
            dict(id="draft-chapter", kind="Chapter", name="草稿章", parent_id=COURSE, source=source()),
            dict(id="draft-section", kind="Section", name="草稿节", parent_id="draft-chapter", source=source()),
            dict(
                id="draft-kp",
                kind="KnowledgePoint",
                name="草稿知识点 DRAFT_SEARCH_MARKER",
                description="草稿描述",
                parent_id="draft-section",
                source=source(),
            ),
        ],
        "relations": [],
        "resources": [],
    }
    created = client.post(
        f"/api/v1/teacher/courses/{COURSE}/editions",
        headers=teacher,
        json={"expected_edition_id": None, "curriculum": curriculum},
    )
    assert created.status_code == 201, created.text
    draft = created.json()["data"]

    scoped = paged(
        client,
        teacher,
        "/api/v1/knowledge",
        page=1,
        course_id=COURSE,
        q="DRAFT_SEARCH_MARKER",
        edition_id=draft["id"],
        expected_revision=draft["revision"],
    )
    assert [row["id"] for row in scoped["items"]] == ["draft-kp"]
    assert scoped["items"][0]["persisted"] is False
    assert scoped["items"][0]["chapter_id"] == "draft-chapter"
    assert scoped["items"][0]["section_id"] == "draft-section"
    assert scoped["scope"] == {
        "course_id": COURSE,
        "edition_id": draft["id"],
        "edition_revision": draft["revision"],
    }
    by_chapter = paged(
        client,
        teacher,
        "/api/v1/knowledge",
        page=1,
        course_id=COURSE,
        chapter_id="draft-chapter",
        edition_id=draft["id"],
        expected_revision=draft["revision"],
    )
    assert [row["id"] for row in by_chapter["items"]] == ["draft-kp"]
    by_section = paged(
        client,
        teacher,
        "/api/v1/knowledge",
        page=1,
        course_id=COURSE,
        section_id="draft-section",
        edition_id=draft["id"],
        expected_revision=draft["revision"],
    )
    assert [row["id"] for row in by_section["items"]] == ["draft-kp"]

    params = {
        "page": 1,
        "course_id": COURSE,
        "q": "DRAFT_SEARCH_MARKER",
        "edition_id": draft["id"],
        "expected_revision": draft["revision"],
    }
    assert error_status(client, student, "/api/v1/knowledge", **params) == 403
    assert error_status(client, student, "/api/v1/problems", **params) == 403
    assert paged(client, teacher, "/api/v1/knowledge", page=1, q="DRAFT_SEARCH_MARKER")["total"] == 0
    assert paged(client, student, "/api/v1/knowledge", page=1, q="DRAFT_SEARCH_MARKER")["total"] == 0
    assert error_status(
        client,
        teacher,
        "/api/v1/knowledge",
        page=1,
        course_id=COURSE,
        edition_id=draft["id"],
        expected_revision=draft["revision"] + 1,
    ) == 409
    assert error_status(
        client, teacher, "/api/v1/knowledge", page=1, course_id=COURSE, edition_id=draft["id"]
    ) == 422
    assert error_status(
        client, teacher, "/api/v1/knowledge", page=1, edition_id=draft["id"], expected_revision=draft["revision"]
    ) == 422
    assert error_status(
        client,
        teacher,
        "/api/v1/knowledge",
        page=1,
        course_id=COURSE,
        edition_id=draft["id"],
        expected_revision=draft["revision"],
        expected_edition_id=draft["id"],
    ) == 422
    assert error_status(
        client,
        teacher,
        "/api/v1/knowledge",
        page=1,
        course_id="course-missing",
        edition_id=draft["id"],
        expected_revision=draft["revision"],
    ) == 404


def test_exact_id_sort_precedes_partial_title_match(client, headers, factory):
    student = headers()
    with factory() as db:
        db.get(Problem, "problem-002").title = "problem-001 复习题"
        db.get(GraphNode, "kp-02-08").name = "kp-02-07 复习卡"
        db.commit()
    problems = paged(client, student, "/api/v1/problems", page=1, q="problem-001")
    assert [row["id"] for row in problems["items"]][:2] == ["problem-001", "problem-002"]
    knowledge = paged(client, student, "/api/v1/knowledge", page=1, q="kp-02-07")
    assert [row["id"] for row in knowledge["items"]][:2] == ["kp-02-07", "kp-02-08"]


def test_search_hides_stale_cross_course_and_unpublished_tags(client, headers, factory):
    student = headers()
    add_foreign_course(factory)
    publish_v2(factory)
    with factory() as db:
        db.add(ProblemKnowledge(problem_id="problem-001", knowledge_id="kp-x"))
        db.commit()
    for params in ({"q": "kp-x"}, {"knowledge_ids": "kp-x"}):
        assert paged(client, student, "/api/v1/problems", page=1, **params)["total"] == 0
    row = paged(client, student, "/api/v1/problems", page=1, ids="problem-001")["items"][0]
    assert "kp-x" not in row["knowledge_ids"]
    with factory() as db:
        db.add(ProblemKnowledge(problem_id="problem-001", knowledge_id="kp-02-07"))
        db.commit()
    assert paged(client, student, "/api/v1/problems", page=1, q="kp-02-07")["total"] == 0
    row = paged(client, student, "/api/v1/problems", page=1, ids="problem-001")["items"][0]
    assert set(row["knowledge_ids"]) <= set(KNOWLEDGE)


def test_search_ids_reject_trailing_newlines(client, headers):
    for path in ("/api/v1/knowledge", "/api/v1/problems"):
        for params in ({"ids": "problem-001\n"}, {"course_id": COURSE + "\n"}):
            assert error_status(client, headers(), path, page=1, **params) == 422
