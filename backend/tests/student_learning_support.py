"""Isolated I4 fixtures built on the existing I3 lesson publication flow."""

from copy import deepcopy

from sqlalchemy import func, select

from app.models import CourseLearningProgress, LearningPath, PathItem
from app.services.judging import process_one
from .test_api import TestJudge
from .test_lesson_content import (
    DOC_ID,
    SECTION,
    generate,
    install_model,
    lesson_of,
    new_draft,
    prepare_base,
    publish_row,
    resolve,
    sample_output,
)

COURSE = "course-c"
EXTRA_SECTION = "i4-empty-section"


def publish_learning_course(client, headers, factory, monkeypatch):
    teacher, head, _ = prepare_base(client, headers, factory)
    draft = new_draft(client, teacher, head)
    install_model(monkeypatch, sample_output())
    generated = generate(client, teacher, draft, head)
    assert generated.status_code == 200, generated.text
    row = generated.json()["data"]
    adopted = resolve(client, teacher, row, lesson_of(row), "adopt")
    assert adopted.status_code == 200, adopted.text
    row = adopted.json()["data"]
    curriculum = deepcopy(row["curriculum"])
    curriculum["nodes"].append(
        {
            "id": EXTRA_SECTION,
            "kind": "Section",
            "name": "4.3 尚未编写的空小节",
            "description": "",
            "parent_id": "i3-chapter",
            "position": 1,
            "source": {"kind": "manual", "locator": "I4 隔离测试"},
        }
    )
    edited = client.put(
        f"/api/v1/teacher/course-editions/{row['id']}",
        headers=teacher,
        json={"revision": row["revision"], "curriculum": curriculum},
    )
    assert edited.status_code == 200, edited.text
    row = publish_row(client, teacher, edited.json()["data"])
    return teacher, row


def set_document_published(client, teacher, published):
    response = client.put(
        f"/api/v1/teacher/materials/{DOC_ID}",
        headers=teacher,
        json={"published": published, "knowledge_ids": ["kp-02-06", "kp-02-07"]},
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def make_accepted_submission(client, student, factory):
    response = client.post(
        "/api/v1/submissions",
        headers=student,
        json={"problem_id": "problem-005", "code": "int main(void){return 0;}"},
    )
    assert response.status_code == 201, response.text
    submission_id = response.json()["data"]["id"]
    assert process_one(factory, TestJudge(True)) is True
    return submission_id


def force_llm_path_with_missing_admission(factory):
    with factory() as db:
        for path in db.scalars(
            select(LearningPath).where(LearningPath.user_id == "student", LearningPath.active.is_(True))
        ):
            path.active = False
        path = LearningPath(
            user_id="student",
            goals=[],
            max_load=6,
            active=True,
            planning={"origin": "llm_goal", "status": "confirmed"},
        )
        db.add(path)
        db.flush()
        db.add(
            PathItem(
                path_id=path.id,
                position=0,
                task_type="exercise",
                target_id="problem-005",
                title="缺少先修准入的练习",
                reason="I4 准入隔离测试",
                knowledge_ids=["kp-02-06"],
                prerequisites=[],
                evidence={
                    "candidate_id": "exercise:problem-005",
                    "admission_knowledge_ids": ["kp-01-01"],
                },
                difficulty=1,
                completed=False,
            )
        )
        db.commit()
        return path.id


def summary(client, headers, course_id=COURSE, **params):
    response = client.get(f"/api/v1/courses/{course_id}/learning", headers=headers, params=params)
    assert response.status_code == 200, response.text
    return response


def section_view(data, section_id=SECTION):
    return next(row for row in data["sections"] if row["section_id"] == section_id)


def position_body(data, section_id=SECTION, **overrides):
    section = section_view(data, section_id)
    body = {
        "version": "course-position-write.v1",
        "edition_id": data["edition_id"],
        "revision": data["progress_revision"],
        "write_id": "i4-write-0001",
        "section_id": section_id,
        "content_revision": section["content_revision"],
        "block_id": section["block_ids"][0],
        "offset_ratio": 0.25,
        "read_block_ids": [section["block_ids"][0]],
    }
    body.update(overrides)
    return body


def write_position(client, headers, body, course_id=COURSE):
    return client.put(f"/api/v1/courses/{course_id}/learning-position", headers=headers, json=body)


def progress_count(factory):
    with factory() as db:
        return db.scalar(select(func.count()).select_from(CourseLearningProgress))


def progress_rows(factory):
    with factory() as db:
        return list(db.scalars(select(CourseLearningProgress)))
