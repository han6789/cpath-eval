"""Course-bound reports/history; all records are isolated test_mock fixtures."""

import csv
import io

import pytest
from sqlalchemy import delete
from sqlalchemy.orm import sessionmaker

from app.db import Base, make_engine
from app.models import (
    Classroom, Course, CourseEdition, CourseLearningProgress, CoursePublication, Enrollment, GraphEdge, GraphNode,
    KnowledgeState, ObjectiveAttempt, ObjectiveQuestion, Problem, Submission, TestCase as Case,
    TestResult as Result, User,
)
from app.security import hash_password
from .conftest import PASSWORD


@pytest.fixture(params=[False, True], ids=["legacy", "published"])
def factory(tmp_path, request):
    engine = make_engine("sqlite:///" + str(tmp_path / "report-permissions.db"))
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    password = hash_password(PASSWORD)
    with factory() as db:
        for name, role in [("teacher", "teacher"), ("teacher-b", "teacher"), ("empty-teacher", "teacher"),
                           ("admin", "admin"), ("student", "student"), ("only-a", "student"), ("only-b", "student")]:
            db.add(User(id=name, username=name, display_name=name, role=role, password_hash=password))
        for cid in ("a", "b"):
            db.add(Course(id=cid, title=f"Course {cid}", description="test_mock"))
            db.add(GraphNode(id=cid, kind="Course", name=cid, description="test_mock"))
        db.flush()
        db.add_all([Classroom(id="class-a", title="A", teacher_id="teacher", course_id="a"),
                    Classroom(id="class-b", title="B", teacher_id="teacher-b", course_id="b")])
        db.flush()
        for student, classroom in [("student", "class-a"), ("student", "class-b"),
                                   ("only-a", "class-a"), ("only-b", "class-b")]:
            db.add(Enrollment(user_id=student, class_id=classroom))
        for kid, cid in [("ka", "a"), ("ka-private", "a"), ("kb", "b")]:
            db.add(GraphNode(id=kid, kind="KnowledgePoint", name=kid, description="test_mock"))
        db.flush()
        for kid, cid in [("ka", "a"), ("ka-private", "a"), ("kb", "b")]:
            db.add(GraphEdge(source=kid, target=cid, kind="PART_OF"))
        if request.param:
            for cid, kid in [("a", "ka"), ("b", "kb")]:
                db.add(CourseEdition(id=f"edition-{cid}", course_id=cid, number=1, author_id="teacher",
                                     status="published", payload=dict(nodes=[dict(id=kid)], resources=[], relations=[])))
            db.flush()
            db.add_all([CoursePublication(course_id=cid, edition_id=f"edition-{cid}") for cid in ("a", "b")])
        for cid in ("a", "b"):
            db.add(Problem(id=f"problem-{cid}", course_id=cid, title=cid, description="test_mock",
                           input_description="test_mock", output_description="test_mock", starter_code="", difficulty=1))
        db.flush()
        for cid in ("a", "b"):
            db.add(Submission(id=f"submission-{cid}", user_id="student", problem_id=f"problem-{cid}",
                              code="test_mock", code_hash=cid * 64, judge_mode="test_mock",
                              status="accepted" if cid == "a" else "wrong_answer", score=100 if cid == "a" else 0,
                              pass_ratio=1 if cid == "a" else 0,
                              diagnostics=[dict(knowledge_id=f"k{cid}", error_pattern=f"{cid}_ONLY_ERROR", evidence=[])]))
            db.add(KnowledgeState(user_id="student", knowledge_id=f"k{cid}",
                                  alpha=3 if cid == "a" else 1, beta=1 if cid == "a" else 3, observations=1))
        db.commit()
    factory.published = request.param
    yield factory
    engine.dispose()


def test_teacher_overview_counts_only_managed_courses(client, headers):
    result = client.get("/api/v1/teacher/overview", headers=headers("teacher"))
    assert result.status_code == 200
    data = result.json()["data"]
    assert data["classes"] == [dict(id="class-a", title="A", course_id="a")]
    assert data["submission_count"] == data["accepted_count"] == 1
    assert data["errors"] == {"a_ONLY_ERROR": 1}
    learners = {row["id"]: row for row in data["students"]}
    assert set(learners) == {"student", "only-a"}
    assert learners["student"]["submissions"] == learners["student"]["observed_knowledge"] == 1
    assert learners["student"]["mean_mastery"] == 0.75
    assert [state["knowledge_id"] for state in learners["student"]["states"]] == ["ka"]
    assert learners["only-a"]["mean_mastery"] is None
    assert "b_ONLY_ERROR" not in result.text and '"kb"' not in result.text


def test_teacher_student_detail_and_csv_filter_other_courses(client, headers, factory):
    h = headers("teacher")
    result = client.get("/api/v1/teacher/students/student", headers=h)
    assert result.status_code == 200
    data = result.json()["data"]
    expected = {"ka"} if factory.published else {"ka", "ka-private"}
    assert {s["knowledge_id"] for s in data["states"]} == expected
    assert [s["id"] for s in data["submissions"]] == ["submission-a"]
    assert "b_ONLY_ERROR" not in result.text and "submission-b" not in result.text
    report = client.get("/api/v1/teacher/report.csv", headers=h)
    assert report.status_code == 200
    rows = list(csv.DictReader(io.StringIO(report.text.lstrip("\ufeff"))))
    assert "知识点ID" not in rows[0] and "掌握度" not in report.text
    assert all("编程提交数" in row and "客观题作答数" in row for row in rows)
    assert {row["学生ID"] for row in rows} == {"student", "only-a"}
    assert "kb" not in report.text and "only-b" not in report.text
    assert client.get("/api/v1/teacher/students/only-b", headers=h).status_code == 404


def test_other_teacher_admin_and_empty_scope_remain_valid(client, headers):
    result = client.get("/api/v1/teacher/overview", headers=headers("teacher-b")).json()["data"]
    assert result["submission_count"] == 1 and result["accepted_count"] == 0
    assert result["errors"] == {"b_ONLY_ERROR": 1}
    admin = client.get("/api/v1/teacher/overview", headers=headers("admin")).json()["data"]
    assert admin["submission_count"] == 2 and admin["accepted_count"] == 1
    assert admin["errors"] == {"a_ONLY_ERROR": 1, "b_ONLY_ERROR": 1}
    empty = client.get("/api/v1/teacher/overview", headers=headers("empty-teacher")).json()["data"]
    assert empty["classes"] == empty["students"] == [] and empty["submission_count"] == 0
    assert client.get("/api/v1/teacher/overview", headers=headers("student")).status_code == 403


def test_teacher_analytics_separates_objective_and_judge0_records(client, headers, factory):
    with factory() as db:
        question = ObjectiveQuestion(
            id="objective-a", course_id="a", created_by="teacher", question_type="single_choice",
            status="published", revision=1,
            content={"kind": "single_choice", "title": "指针基础", "prompt": "选择", "points": 10,
                     "options": [{"id": "A", "text": "正确"}], "correct_option_ids": ["A"],
                     "knowledge_ids": ["ka"]}, create_request_id="analytics-q", create_hash="q-hash",
        )
        db.add(question)
        db.flush()
        db.add(ObjectiveAttempt(
            id="objective-attempt-a", user_id="student", question_id=question.id, question_revision=1,
            request_id="analytics-attempt", request_hash="attempt-hash",
            result={"score": 10, "points": 10, "correct": True, "question": {"title": "指针基础"}},
        ))
        submission = Submission(
            id="judge0-submission-a", user_id="student", problem_id="problem-a", code="int main(){}",
            code_hash="judge0" * 10 + "12", judge_mode="judge0", status="accepted", score=100, pass_ratio=1,
            diagnostics=[], feedback={},
        )
        db.add(submission)
        db.flush()
        case = Case(id="analytics-case", problem_id="problem-a", stdin="", expected_output="", hidden=False,
                        knowledge_ids=["ka"], weight=1)
        db.add(case)
        db.flush()
        db.add(Result(submission_id=submission.id, test_case_id=case.id, token="judge-token",
                          status="Accepted", passed=True, stdout="ok", stderr="", compile_output="", time=0.01,
                          memory=1024))
        db.commit()

    result = client.get("/api/v1/teacher/overview?course_id=a", headers=headers("teacher"))
    assert result.status_code == 200
    data = result.json()["data"]
    assert data["objective"]["attempt_count"] == 1
    assert data["objective"]["accuracy"] == 1
    assert data["programming"]["submission_count"] == 2
    assert data["programming"]["judge0_count"] == 1
    assert data["programming"]["recent"][0]["test_results"][0]["status"] == "Accepted"
    detail = client.get("/api/v1/teacher/students/student?course_id=a", headers=headers("teacher"))
    assert detail.status_code == 200
    assert detail.json()["data"]["objective_attempts"][0]["title"] == "指针基础"
    assert detail.json()["data"]["submissions"][0]["judge_mode"] == "judge0"
    assert client.get("/api/v1/teacher/overview?course_id=a", headers=headers("teacher-b")).status_code == 403


def test_knowledge_history_requires_course_and_published_node_visibility(client, headers, factory):
    h = headers("only-a")
    assert client.get("/api/v1/learning/knowledge/ka/history", headers=h).status_code == 200
    foreign = client.get("/api/v1/learning/knowledge/kb/history", headers=h)
    assert foreign.status_code == 404 and "kb" not in foreign.text
    assert client.get("/api/v1/learning/knowledge/missing/history", headers=h).status_code == 404
    private = client.get("/api/v1/learning/knowledge/ka-private/history", headers=h)
    assert private.status_code == (404 if factory.published else 200)
    assert client.get("/api/v1/learning/knowledge/kb/history", headers=headers("student")).status_code == 200
    assert client.get("/api/v1/learning/knowledge/ka/history").status_code == 401
    with factory() as db:
        db.execute(delete(Enrollment).where(Enrollment.user_id == "only-a"))
        db.commit()
    assert client.get("/api/v1/learning/knowledge/ka/history", headers=h).status_code == 404


def test_student_report_scope_matches_course_navigation_and_rejects_stale_edition(client, headers, factory):
    """test_mock: a learner enrolled in two courses must see only the selected course."""
    h = headers("student")
    all_data = client.get("/api/v1/learning/report", headers=h).json()["data"]
    assert {row["id"] for row in all_data["trend"]} == {"submission-a", "submission-b"}
    recent = client.get("/api/v1/submissions", headers=h).json()["data"]
    assert {row["course_id"] for row in recent} == {"a", "b"}
    response = client.get("/api/v1/learning/report?course_id=a", headers=h)
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["course_id"] == "a"
    assert [row["id"] for row in data["trend"]] == ["submission-a"]
    assert data["trend"][0]["course_id"] == "a"
    assert "b_ONLY_ERROR" not in response.text and "submission-b" not in response.text
    assert {row["knowledge_id"] for row in data["states"]} <= {"ka", "ka-private"}
    assert client.get("/api/v1/learning/report?course_id=b", headers=headers("only-a")).status_code == 404
    assert client.get("/api/v1/learning/report?expected_edition_id=edition-a", headers=h).status_code == 422
    assert client.get("/api/v1/learning/report?course_id=a&expected_edition_id=stale", headers=h).status_code == 409
    if factory.published:
        assert client.get("/api/v1/learning/report?course_id=a&expected_edition_id=edition-a", headers=h).status_code == 200
    with factory() as db:
        db.execute(delete(Enrollment).where(Enrollment.user_id == "student", Enrollment.class_id == "class-b"))
        db.commit()
    data = client.get("/api/v1/learning/report", headers=h).json()["data"]
    assert [row["id"] for row in data["trend"]] == ["submission-a"]
    assert [row["course_id"] for row in client.get("/api/v1/submissions", headers=h).json()["data"]] == ["a"]


def test_student_report_normalizes_points_and_keeps_revision_provenance(client, headers, factory):
    """test_mock: historical results preserve their scale and are not current ability evidence."""
    with factory() as db:
        db.add(ObjectiveQuestion(id="report-question-a", course_id="a", created_by="teacher",
            question_type="true_false", status="published", revision=2, create_request_id="report-create",
            create_hash="test_mock", content=dict(title="Current revised title", points=20, knowledge_ids=["ka"])))
        db.flush()
        for index, (score, points) in enumerate(((5, 10), (20, 20))):
            db.add(ObjectiveAttempt(user_id="student", question_id="report-question-a", question_revision=1,
                request_id=f"report-attempt-{index}", request_hash="test_mock",
                result=dict(score=score, points=points, correct=index == 1,
                            question=dict(title="Historical title"))))
        db.commit()
    data = client.get("/api/v1/learning/report?course_id=a", headers=headers("student")).json()["data"]
    assert data["objective_summary"]["average_score"] == pytest.approx(25 / 30 * 100)
    assert all(row["current_revision"] is False and row["question_revision"] == 1
               and row["course_id"] == "a" and row["title"] == "Historical title"
               for row in data["objective_attempts"])


@pytest.fixture
def class_report_scope(factory):
    """test_mock: same-course classes, a duplicate member and another teacher."""
    with factory() as db:
        if not factory.published:
            db.add(CourseEdition(id="edition-b", course_id="b", number=1, author_id="teacher",
                status="draft", payload={}))
        db.add_all([
            Classroom(id="class-a-second", title="A second", teacher_id="teacher", course_id="a"),
            Classroom(id="class-a-empty", title="A empty", teacher_id="teacher", course_id="a"),
            Classroom(id="class-a-foreign", title="A foreign", teacher_id="teacher-b", course_id="a"),
            Classroom(id="class-b-own", title="B own", teacher_id="teacher", course_id="b"),
        ])
        db.flush()
        db.execute(delete(Enrollment).where(Enrollment.user_id == "only-a", Enrollment.class_id == "class-a"))
        db.add_all([Enrollment(user_id="only-a", class_id="class-a-second"),
                    Enrollment(user_id="student", class_id="class-a-second"),
                    Enrollment(user_id="only-b", class_id="class-a-foreign")])
        db.add(ObjectiveQuestion(id="class-report-question", course_id="a", created_by="teacher",
            question_type="true_false", status="published", revision=1,
            create_request_id="test_mock_class_question", create_hash="test_mock",
            content=dict(title="test_mock class report", points=10, knowledge_ids=["ka"])))
        db.flush()
        for learner, correct in [("student", True), ("only-a", False)]:
            db.add(ObjectiveAttempt(user_id=learner, question_id="class-report-question", question_revision=1,
                request_id="test_mock_class_" + learner, request_hash="test_mock",
                result=dict(correct=correct, score=10 if correct else 0, points=10)))
        db.add(ObjectiveQuestion(id="foreign-course-question", course_id="b", created_by="teacher-b",
            question_type="true_false", status="published", revision=1,
            create_request_id="test_mock_foreign_course_question", create_hash="test_mock",
            content=dict(title="test_mock foreign course", points=10, knowledge_ids=["kb"])))
        db.flush()
        db.add(ObjectiveAttempt(user_id="student", question_id="foreign-course-question", question_revision=1,
            request_id="test_mock_foreign_course_attempt", request_hash="test_mock",
            result=dict(correct=False, score=0, points=10)))
        db.add(CourseLearningProgress(user_id="student", course_id="b", edition_id="edition-b",
            revision=1, position={}, sections={}))
        db.commit()


def test_class_filters_match_overview_detail_and_csv_without_cross_teacher_learners(
    client, headers, class_report_scope,
):
    teacher = headers("teacher")
    params = dict(course_id="a", class_id="class-a-second")
    response = client.get("/api/v1/teacher/overview", headers=teacher, params=params)
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["filters"] == dict(course_id="a", class_id="class-a-second", student_id=None)
    assert {s["id"] for s in data["students"]} == {"student", "only-a"}
    assert data["objective"]["attempt_count"] == 2 and data["objective"]["accuracy"] == 0.5
    assert data["submission_count"] == 1 and data["errors"] == {"a_ONLY_ERROR": 1}
    detail = client.get("/api/v1/teacher/students/only-a", headers=teacher, params=params)
    assert detail.status_code == 200
    learner = detail.json()["data"]
    assert learner["user"]["id"] == "only-a" and learner["course_id"] == "a"
    assert learner["class_id"] == "class-a-second" and learner["objective"]["attempt_count"] == 1
    report = client.get("/api/v1/teacher/report.csv", headers=teacher, params=params)
    rows = list(csv.DictReader(io.StringIO(report.text.lstrip("\ufeff"))))
    assert {row["学生ID"] for row in rows} == {"student", "only-a"}
    assert sum(int(row["客观题作答数"]) for row in rows) == data["objective"]["attempt_count"]
    assert sum(int(row["编程提交数"]) for row in rows) == data["programming"]["submission_count"]
    filtered = client.get("/api/v1/teacher/overview", headers=teacher, params={**params, "student_id": "only-a"})
    one = filtered.json()["data"]
    assert [s["id"] for s in one["students"]] == ["only-a"] and one["objective"]["accuracy"] == 0
    assert one["filters"]["student_id"] == "only-a"
    report = client.get("/api/v1/teacher/report.csv", headers=teacher, params={**params, "student_id": "only-a"})
    rows = list(csv.DictReader(io.StringIO(report.text.lstrip("\ufeff"))))
    assert len(rows) == 1 and rows[0]["学生ID"] == "only-a" and rows[0]["客观题作答数"] == "1"
    # Course aggregation deduplicates the student enrolled in both owned classes.
    all_own = client.get("/api/v1/teacher/overview", headers=teacher, params=dict(course_id="a")).json()["data"]
    assert len(all_own["students"]) == 2 and all_own["objective"]["attempt_count"] == 2
    assert "only-b" not in response.text and "b_ONLY_ERROR" not in response.text


def test_report_filter_options_remain_available_before_student_filtering(client, headers, class_report_scope):
    teacher = headers("teacher")
    base = dict(course_id="a", class_id="class-a-second", student_id="only-a")
    data = client.get("/api/v1/teacher/overview", headers=teacher, params=base).json()["data"]
    options = data["filter_options"]
    assert {row["id"] for row in options["courses"]} == {"a", "b"}
    assert {row["id"] for row in options["classes"]} == {"class-a", "class-a-second", "class-a-empty"}
    assert all(row["course_id"] == "a" for row in options["classes"])
    assert {row["id"] for row in options["students"]} == {"student", "only-a"}
    assert all(set(row) == {"id", "display_name"} for row in options["students"])
    first = client.get("/api/v1/teacher/overview", headers=teacher,
        params=dict(course_id="a", class_id="class-a")).json()["data"]
    assert [s["id"] for s in first["filter_options"]["students"]] == ["student"]
    assert first["objective"]["attempt_count"] == 1
    inferred = client.get("/api/v1/teacher/overview", headers=teacher,
        params=dict(class_id="class-a-second")).json()["data"]
    assert inferred["filters"] == dict(course_id=None, student_id=None, class_id="class-a-second")
    assert inferred["courses"] == [dict(id="a", title="Course a")]
    assert len(inferred["filter_options"]["classes"]) == 4
    assert {row["id"] for row in inferred["filter_options"]["students"]} == {"student", "only-a"}


def test_unfiltered_reports_preserve_authorized_course_learner_pairs(client, headers, class_report_scope):
    """test_mock: owning an empty B class must not expose the learner's foreign B facts."""
    teacher = headers("teacher")
    response = client.get("/api/v1/teacher/overview", headers=teacher)
    assert response.status_code == 200
    overview = response.json()["data"]
    assert overview["submission_count"] == 1 and overview["accepted_count"] == 1
    assert overview["errors"] == {"a_ONLY_ERROR": 1}
    assert overview["objective"]["attempt_count"] == 2
    assert {row["id"] for row in overview["objective"]["by_knowledge"]} == {"ka"}
    assert overview["progress"] == {"learners": 0, "courses": []}
    assert {row["id"] for row in overview["filter_options"]["courses"]} == {"a", "b"}
    assert {row["id"] for row in overview["filter_options"]["classes"]} >= {"class-a", "class-b-own"}
    student = {row["id"]: row for row in overview["students"]}["student"]
    assert student["objective_attempts"] == student["submissions"] == 1
    assert student["observed_knowledge"] == 1 and student["mean_mastery"] == 0.75
    assert student["read_sections"] == student["tracked_sections"] == 0
    assert {state["knowledge_id"] for state in student["states"]} == {"ka"}
    assert "kb" not in response.text and "foreign-course-question" not in response.text
    assert "submission-b" not in response.text and "b_ONLY_ERROR" not in response.text

    detail_response = client.get("/api/v1/teacher/students/student", headers=teacher)
    assert detail_response.status_code == 200
    detail = detail_response.json()["data"]
    assert detail["objective"]["attempt_count"] == 1
    assert [row["question_id"] for row in detail["objective_attempts"]] == ["class-report-question"]
    assert [row["id"] for row in detail["submissions"]] == ["submission-a"]
    assert detail["progress"] == {"learners": 0, "courses": []}
    assert "kb" not in detail_response.text and "submission-b" not in detail_response.text

    csv_response = client.get("/api/v1/teacher/report.csv", headers=teacher)
    assert csv_response.status_code == 200
    rows = list(csv.DictReader(io.StringIO(csv_response.text.lstrip("\ufeff"))))
    student_row = next(row for row in rows if row["学生ID"] == "student")
    assert student_row["客观题作答数"] == "1" and student_row["编程提交数"] == "1"
    assert "foreign-course-question" not in csv_response.text and "submission-b" not in csv_response.text

    selected_response = client.get("/api/v1/teacher/overview", headers=teacher, params={"student_id": "student"})
    assert selected_response.status_code == 200
    selected = selected_response.json()["data"]
    assert [row["id"] for row in selected["students"]] == ["student"]
    assert selected["submission_count"] == selected["objective"]["attempt_count"] == 1
    assert selected["programming"]["by_status"] == {"accepted": 1}
    assert selected["objective"]["by_type"]["true_false"]["accuracy"] == 1
    assert selected["progress"] == {"learners": 0, "courses": []}
    assert "kb" not in selected_response.text and "submission-b" not in selected_response.text
    selected_csv = client.get("/api/v1/teacher/report.csv", headers=teacher, params={"student_id": "student"})
    selected_rows = list(csv.DictReader(io.StringIO(selected_csv.text.lstrip("\ufeff"))))
    assert selected_rows == [student_row]

    # The responsible teacher and admin retain access to B-course evidence.
    other_teacher = client.get("/api/v1/teacher/overview", headers=headers("teacher-b")).json()["data"]
    assert other_teacher["submission_count"] == 1
    assert other_teacher["objective"]["attempt_count"] == 1
    assert other_teacher["progress"]["learners"] == 1
    admin = client.get("/api/v1/teacher/overview", headers=headers("admin")).json()["data"]
    assert admin["submission_count"] == 2 and admin["objective"]["attempt_count"] == 3
    assert admin["progress"]["learners"] == 1


@pytest.mark.parametrize("endpoint", ["overview", "students/student", "report.csv"])
def test_report_class_scope_rejects_foreign_missing_and_mismatched_classes(
    client, headers, class_report_scope, endpoint,
):
    teacher = headers("teacher")
    for classroom in ("class-a-foreign", "class-b-own", "missing"):
        result = client.get("/api/v1/teacher/" + endpoint, headers=teacher,
            params=dict(course_id="a", class_id=classroom))
        assert result.status_code == 404
    assert client.get("/api/v1/teacher/" + endpoint, headers=headers("student"),
        params=dict(class_id="class-a")).status_code == 403


def test_report_empty_class_and_student_class_mismatch_are_consistent(client, headers, class_report_scope):
    teacher = headers("teacher")
    empty = dict(course_id="a", class_id="class-a-empty")
    data = client.get("/api/v1/teacher/overview", headers=teacher, params=empty).json()["data"]
    assert data["students"] == [] and data["submission_count"] == data["objective"]["attempt_count"] == 0
    assert data["filter_options"]["students"] == []
    report = client.get("/api/v1/teacher/report.csv", headers=teacher, params=empty)
    assert list(csv.DictReader(io.StringIO(report.text.lstrip("\ufeff")))) == []
    assert client.get("/api/v1/teacher/students/student", headers=teacher, params=empty).status_code == 404
    mismatch = dict(course_id="a", class_id="class-a", student_id="only-a")
    assert client.get("/api/v1/teacher/overview", headers=teacher, params=mismatch).status_code == 404
    assert client.get("/api/v1/teacher/report.csv", headers=teacher, params=mismatch).status_code == 404
    assert client.get("/api/v1/teacher/students/only-a", headers=teacher,
        params=dict(course_id="a", class_id="class-a")).status_code == 404
    # Admin and the responsible teacher can read the other teacher's class.
    for actor in ("admin", "teacher-b"):
        foreign = client.get("/api/v1/teacher/overview", headers=headers(actor),
            params=dict(course_id="a", class_id="class-a-foreign")).json()["data"]
        assert [row["id"] for row in foreign["students"]] == ["only-b"]
        assert foreign["submission_count"] == 0
