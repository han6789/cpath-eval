"""Shared isolated fixtures for teacher problem authoring tests (test_mock only)."""

from sqlalchemy import func, select

from app.adapters.judge0 import JudgeResult, JudgeUnavailable
from app.main import app
from app.models import (
    Classroom,
    Course,
    CourseEdition,
    CoursePublication,
    GraphEdge,
    GraphNode,
    KnowledgeState,
    MasteryEvidence,
    Problem,
    ProblemKnowledge,
    Submission,
    TestCase,
    TestResult,
    User,
)
from app.security import hash_password
from app.services.execution import runtime_status
from app.services import problem_authoring
from tests.conftest import PASSWORD

COURSE = "course-c"
KNOWLEDGE = "kp-01-01"
HIDDEN_SENTINEL = "HIDDEN_AUTHORING_SENTINEL"
HIDDEN_EXPLANATION = "隐藏说明不得公开"
PUBLIC_EXPLANATION = "公开样例：三个整数相加"
REFERENCE_CODE = """#include <stdio.h>
int main(void) {
    int n;
    long long x, sum = 0;
    scanf("%d", &n);
    while (n-- > 0) { scanf("%lld", &x); sum += x; }
    printf("%lld\\n", sum);
    return 0;
}
"""


def valid_content(**overrides):
    data = {
        "title": "教师验证题：区间求和",
        "description": "读取 n 个整数并输出它们的和。",
        "input_description": "n 与 n 个整数",
        "output_description": "一个整数和",
        "constraints_text": "1<=n<=1000",
        "starter_code": "#include <stdio.h>\nint main(void) { return 0; }",
        "reference_code": REFERENCE_CODE,
        "difficulty": 2,
        "time_limit": 2.0,
        "memory_limit": 128000,
        "weights": {"correctness": 1.0},
        "knowledge_ids": [KNOWLEDGE],
        "tests": [
            {
                "id": "case-public-1",
                "stdin": "3\n1 2 3\n",
                "expected_output": "6\n",
                "hidden": False,
                "weight": 1,
                "knowledge_ids": [],
                "explanation": PUBLIC_EXPLANATION,
            },
            {
                "id": "case-hidden-1",
                "stdin": "1\n5\n",
                "expected_output": "5\n",
                "hidden": True,
                "weight": 1,
                "knowledge_ids": [],
                "explanation": HIDDEN_EXPLANATION,
            },
            {
                "id": "case-hidden-2",
                "stdin": "2\n-1 1\n",
                "expected_output": "0\n",
                "hidden": True,
                "weight": 1,
                "knowledge_ids": [],
                "explanation": HIDDEN_SENTINEL,
            },
        ],
    }
    data.update(overrides)
    return data


class FakeJudge:
    __test__ = False
    mode = "test_mock"

    def __init__(self, outcomes=None, fail_at=None):
        self.outcomes = list(outcomes or [])
        self.fail_at = fail_at
        self.polls = 0
        self.calls = []
        self.closed = False

    def ensure_c(self):
        return {"language": "c", "language_id": 50, "compiler": "C (test_mock)"}

    def submit(self, code, stdin, expected, time_limit, memory_limit):
        self.calls.append((code, stdin, expected, time_limit, memory_limit))
        return str(len(self.calls))

    def poll(self, token):
        self.polls += 1
        if self.fail_at == self.polls:
            raise JudgeUnavailable("test_mock judge timeout")
        status = self.outcomes[self.polls - 1] if self.polls <= len(self.outcomes) else "Accepted"
        return JudgeResult(
            status=status,
            passed=status == "Accepted",
            token=token,
            stdout=self.calls[int(token) - 1][2] if status == "Accepted" else "WRONG_PRIVATE_OUTPUT",
            stderr="PRIVATE_STDERR",
            compile_output="main.c:2: error: expected ';'" if status == "Compilation Error" else "",
            time=0.012,
            memory=2048,
        )

    def close(self):
        self.closed = True


def install_judge(monkeypatch, judge):
    monkeypatch.setattr(problem_authoring, "make_judge", lambda: judge)
    return judge


def override_runtime(*, status="ready", compiler="C (test_mock)", message="test_mock"):
    app.dependency_overrides[runtime_status] = lambda: {
        "status": status,
        "language": "c",
        "language_id": 50,
        "compiler": compiler,
        "message": message,
    }


def create_draft(client, teacher, *, content=None, request_id="draft-request-001", course_id=COURSE, base=None):
    payload = {"course_id": course_id, "request_id": request_id}
    if base is not None:
        payload["base_problem_id"] = base
    response = client.post("/api/v1/teacher/problem-drafts", headers=teacher, json=payload)
    assert response.status_code == 201, response.text
    draft = response.json()["data"]
    if content is not None:
        updated = client.put(
            f"/api/v1/teacher/problem-drafts/{draft['id']}",
            headers=teacher,
            json={"revision": draft["revision"], "content": content},
        )
        assert updated.status_code == 200, updated.text
        draft = updated.json()["data"]
    return draft


def validate_draft(client, teacher, draft, request_id="validation-request-001"):
    response = client.post(
        f"/api/v1/teacher/problem-drafts/{draft['id']}/validate",
        headers=teacher,
        json={"revision": draft["revision"], "request_id": request_id},
    )
    assert response.status_code == 202, response.text
    return response.json()["data"]


def read_validation(client, teacher, draft, validation_id):
    response = client.get(
        f"/api/v1/teacher/problem-drafts/{draft['id']}/validations/{validation_id}",
        headers=teacher,
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def publish_draft(client, teacher, draft, validation_id):
    return client.post(
        f"/api/v1/teacher/problem-drafts/{draft['id']}/publish",
        headers=teacher,
        json={"revision": draft["revision"], "validation_id": validation_id},
    )


def add_foreign_teacher(factory, *, course_id="course-x"):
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
        db.add(Course(id=course_id, title="外部课程", description="不属于演示班"))
        db.flush()
        db.add(Classroom(id="class-x", title="外部班", teacher_id="teacher2", course_id=course_id))
        db.add(GraphNode(id=course_id, kind="Course", name="外部课程", description=""))
        db.add(GraphNode(id="kp-x", kind="KnowledgePoint", name="外部知识", description="外部描述"))
        db.commit()


def add_published_course(factory, edition_id="authoring-edition", revision=3):
    with factory() as db:
        db.add(
            CourseEdition(
                id=edition_id,
                course_id=COURSE,
                number=1,
                author_id="teacher",
                revision=revision,
                status="published",
                payload={
                    "version": "course-ontology.v1",
                    "nodes": [
                        {
                            "id": "authoring-chapter",
                            "kind": "Chapter",
                            "name": "验证章",
                            "description": "",
                            "parent_id": COURSE,
                            "source": {"kind": "manual", "locator": "隔离测试"},
                        },
                        {
                            "id": KNOWLEDGE,
                            "kind": "KnowledgePoint",
                            "name": "变量声明",
                            "description": "变量声明",
                            "parent_id": "authoring-chapter",
                            "source": {"kind": "manual", "locator": "隔离测试"},
                        },
                    ],
                    "relations": [],
                    "resources": [],
                },
            )
        )
        db.add(CoursePublication(course_id=COURSE, edition_id=edition_id))
        db.commit()


def bind_problem_to_course(client, teacher, problem_id):
    source = {"kind": "manual", "locator": "题目发布绑定测试"}
    curriculum = {
        "nodes": [
            {
                "id": "bind-chapter",
                "kind": "Chapter",
                "name": "题目绑定章",
                "parent_id": COURSE,
                "source": source,
            },
            {
                "id": KNOWLEDGE,
                "kind": "KnowledgePoint",
                "name": "变量声明",
                "description": "变量声明",
                "parent_id": "bind-chapter",
                "source": source,
            },
        ],
        "relations": [],
        "resources": [
            {
                "kind": "problem",
                "target_id": problem_id,
                "knowledge_ids": [KNOWLEDGE],
                "visibility": "student",
                "source": source,
            }
        ],
    }
    created = client.post(
        f"/api/v1/teacher/courses/{COURSE}/editions",
        headers=teacher,
        json={"expected_edition_id": None, "curriculum": curriculum},
    )
    assert created.status_code == 201, created.text
    row = created.json()["data"]
    for action, extra in (
        ("submit", {}),
        ("review", {"approved": True, "reason": "核对题目绑定、知识映射与真实测试"}),
        ("publish", {}),
    ):
        response = client.post(
            f"/api/v1/teacher/course-editions/{row['id']}/{action}",
            headers=teacher,
            json={"revision": row["revision"], **extra},
        )
        assert response.status_code == 200, response.text
        row = response.json()["data"]
    return row


def db_counts(factory):
    with factory() as db:
        return {
            model.__tablename__: db.scalar(select(func.count()).select_from(model))
            for model in (Submission, TestResult, MasteryEvidence, KnowledgeState, Problem, TestCase)
        }


def published_problem(factory, problem_id):
    with factory() as db:
        return db.get(Problem, problem_id)


def draft_row(factory, draft_id):
    from app.models import ProblemDraft

    with factory() as db:
        return db.get(ProblemDraft, draft_id)


def validation_row(factory, validation_id):
    from app.models import ProblemValidation

    with factory() as db:
        return db.get(ProblemValidation, validation_id)


def problem_tests(factory, problem_id):
    with factory() as db:
        return list(db.scalars(select(TestCase).where(TestCase.problem_id == problem_id).order_by(TestCase.id)))


def problem_tags(factory, problem_id):
    with factory() as db:
        return set(
            db.scalars(select(ProblemKnowledge.knowledge_id).where(ProblemKnowledge.problem_id == problem_id))
        )


def problem_edges(factory, problem_id):
    with factory() as db:
        return list(
            db.scalars(select(GraphEdge).where(GraphEdge.source == problem_id, GraphEdge.kind == "TESTS"))
        )
