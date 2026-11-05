import pytest
from sqlalchemy import select
from app.adapters.judge0 import JudgeResult, JudgeUnavailable
from app.models import KnowledgeState, Submission, TestCase as Case, TestResult as Result, User
from app.security import hash_password
from app.services.judging import process_one


class TestJudge:
    __test__ = False
    mode = "test_mock"

    def __init__(self, passed=True, status=None):
        self.passed = passed
        self.status = status
        self.calls = []

    def submit(self, code, stdin, expected, time_limit, memory_limit):
        self.calls.append((code, stdin, expected))
        return str(len(self.calls))

    def ensure_c(self):
        return {"language": "c", "language_id": 50, "compiler": "C (test_mock)"}

    def poll(self, token):
        return JudgeResult(
            status=self.status or ("Accepted" if self.passed else "Wrong Answer"),
            passed=self.passed,
            token=token,
            stdout=self.calls[int(token) - 1][2] if self.passed else "WRONG_PRIVATE_OUTPUT",
            stderr="PRIVATE_STDERR",
            compile_output="" if self.status != "Compilation Error" else "main.c:2: error: expected ;",
            time=0.01,
            memory=1000,
        )


def submit(client, header, code="int main(void){return 0;}"):
    response = client.post("/api/v1/submissions", headers=header, json={"problem_id": "problem-001", "code": code})
    assert response.status_code == 201, response.text
    return response.json()["data"]["id"]


def test_authentication_logout_and_role_isolation(client, headers):
    assert client.get("/api/v1/auth/me").status_code == 401
    assert client.post("/api/v1/auth/login", json={"username": "student", "password": "bad"}).status_code == 401
    student = headers()
    assert client.get("/api/v1/teacher/overview", headers=student).status_code == 403
    assert client.get("/api/v1/teacher/overview", headers=headers("teacher")).status_code == 200
    assert client.post("/api/v1/auth/logout", headers=student).status_code == 200
    assert client.get("/api/v1/auth/me", headers=student).status_code == 401


def test_password_change_revokes_all_sessions(client, headers):
    a, b = headers(), headers()
    response = client.post(
        "/api/v1/auth/password",
        headers=a,
        json={"current_password": "Tests-Only-Password!", "new_password": "New-Long-Password!"},
    )
    assert response.status_code == 200
    assert client.get("/api/v1/auth/me", headers=b).status_code == 401


@pytest.mark.usefixtures("legacy_learning")
def test_hidden_tests_protected_in_problem_and_result(client, headers, factory):
    student = headers()
    data = client.get("/api/v1/problems/problem-001", headers=student).json()["data"]
    assert len(data["samples"]) == 1 and "tests" not in data
    id = submit(client, student)
    assert process_one(factory, TestJudge(False))
    result = client.get(f"/api/v1/submissions/{id}", headers=student).json()["data"]
    with factory() as db:
        cases = list(db.scalars(select(Case).where(Case.problem_id == "problem-001")))
        hidden_ids = {t.id for t in cases if t.hidden}
        public_ids = {t.id for t in cases if not t.hidden}
        internal = db.get(Submission, id)
        assert hidden_ids & {e["test_id"] for d in internal.diagnostics for e in d["evidence"]}
    assert {t["test_case_id"] for t in result["tests"]} == public_ids
    assert all(not t["hidden"] for t in result["tests"])
    assert result["progress"] == {"completed": len(public_ids), "total": len(public_ids)}
    assert "timing" not in result["feedback"]
    assert {e["test_id"] for d in result["diagnostics"] for e in d["evidence"]} == public_ids
    assert all(d["confidence"] == 0.55 for d in result["diagnostics"])
    history = client.get("/api/v1/learning/knowledge/kp-01-01/history", headers=student).json()["data"]
    assert {e["test_id"] for s in history["submissions"] for d in s["diagnostics"] for e in d["evidence"]} <= public_ids
    for hidden_id in hidden_ids:
        assert hidden_id not in str(result) and hidden_id not in str(history)
    assert result["judge_mode"] == "test_mock" and result["score"] == 0
    assert result["created_at"].endswith("+00:00")
    assert client.get(f"/api/v1/submissions/{id}", headers=headers("student2")).status_code == 404


@pytest.mark.usefixtures("legacy_learning")
def test_hidden_only_failure_does_not_generate_public_diagnostics(client, headers, factory):
    class HiddenFailure(TestJudge):
        def poll(self, token):
            self.passed = token == "1"
            result = super().poll(token)
            if not self.passed:
                result.compile_output = "PRIVATE_HIDDEN_COMPILER_OUTPUT"
                result.stderr = "PRIVATE_HIDDEN_STDERR"
                result.time = 9.876
                result.memory = 98765
            return result

    student = headers()
    id = submit(client, student)
    assert process_one(factory, HiddenFailure())
    with factory() as db:
        internal = db.get(Submission, id)
        assert internal.diagnostics
        hidden_ids = set(db.scalars(select(Case.id).where(Case.problem_id == "problem-001", Case.hidden.is_(True))))
        for result in db.scalars(select(Result).where(Result.submission_id == id, Result.test_case_id.in_(hidden_ids))):
            result.status = "Processing"  # Simulate a hidden result still pending during student polling.
        internal.feedback = {**internal.feedback, "timing": {"judge": {"reported_cpu_ms_sum": 9.876}}}
        db.commit()
    response = client.get(f"/api/v1/submissions/{id}", headers=student)
    result = response.json()["data"]
    assert result["status"] == "wrong_answer" and result["score"] < 100
    assert result["diagnostics"] == []
    assert len(result["tests"]) == 1 and result["tests"][0]["passed"]
    assert result["progress"] == {"completed": len(result["tests"]), "total": len(result["tests"])}
    assert "timing" not in result["feedback"]
    history = client.get("/api/v1/learning/knowledge/kp-01-01/history", headers=student)
    assert history.json()["data"]["submissions"][0]["diagnostics"] == []
    report = client.get("/api/v1/learning/report", headers=student)
    assert report.json()["data"]["errors"] == {}
    for response_text in (response.text, history.text, report.text):
        assert "PRIVATE_HIDDEN" not in response_text
        assert "test-001-1" not in response_text
        assert "98765" not in response_text
        assert "9.876" not in response_text


@pytest.mark.usefixtures("legacy_learning")
def test_submission_to_mastery_and_path_end_to_end_mock(client, headers, factory):
    student = headers()
    first = submit(client, student)
    process_one(factory, TestJudge())
    result = client.get(f"/api/v1/submissions/{first}", headers=student).json()["data"]
    assert result["status"] == "accepted" and result["score"] == 100 and result["feedback"]["mastery_updated"]
    state = client.get("/api/v1/learning/states", headers=student).json()["data"][0]
    assert state["mastery"] == 0.75 and state["observations"] == 1
    path = client.get("/api/v1/learning/path", headers=student).json()["data"]
    assert path and path["items"] and all(i["target_id"] != "problem-001" for i in path["items"])
    second = submit(client, student)
    process_one(factory, TestJudge())
    r = client.get(f"/api/v1/submissions/{second}", headers=student).json()["data"]
    assert not r["feedback"]["mastery_updated"]
    assert client.get("/api/v1/learning/states", headers=student).json()["data"][0] == state


def test_service_error_does_not_change_mastery(client, headers, factory):
    class Failed(TestJudge):
        def poll(self, token):
            raise JudgeUnavailable("测试服务不可用")

    student = headers()
    id = submit(client, student)
    process_one(factory, Failed())
    result = client.get(f"/api/v1/submissions/{id}", headers=student).json()["data"]
    assert result["status"] == "service_error" and result["score"] is None
    with factory() as db:
        assert not list(db.scalars(select(KnowledgeState)))


def test_pending_limit_and_code_validation(client, headers):
    student = headers()
    for _ in range(3):
        submit(client, student)
    assert (
        client.post("/api/v1/submissions", headers=student, json={"problem_id": "problem-001", "code": "x"}).status_code
        == 429
    )
    assert (
        client.post(
            "/api/v1/submissions", headers=student, json={"problem_id": "problem-001", "code": "x" * 30001}
        ).status_code
        == 422
    )


@pytest.mark.usefixtures("legacy_learning")
def test_graph_search_and_path_ownership(client, headers):
    s = headers()
    other = headers("student2")
    g = client.get("/api/v1/graph?q=指针", headers=s).json()["data"]
    assert g["nodes"] and all("指针" in n["name"] for n in g["nodes"])
    path = client.post("/api/v1/learning/path", headers=s, json={"goals": ["kp-03-01"], "max_load": 5}).json()["data"]
    item = path["items"][0]
    assert client.post(f"/api/v1/learning/items/{item['id']}/complete", headers=other).status_code == 404
    assert client.post(f"/api/v1/learning/items/{item['id']}/complete", headers=s).status_code == 200
    assert client.post("/api/v1/learning/path", headers=s, json={"goals": ["bad"]}).status_code == 422


def test_chat_rule_mode_multi_turn_and_private_session(client, headers):
    s = headers()
    r = client.post(
        "/api/v1/chat", headers=s, json={"message": "请给我提示", "problem_id": "problem-001", "hint_level": 1}
    )
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["mode"] == "rules" and "尚无评测" in data["content"]
    id = data["session_id"]
    assert (
        client.post(
            "/api/v1/chat", headers=s, json={"session_id": id, "message": "详细解释", "hint_level": 3}
        ).status_code
        == 200
    )
    assert len(client.get(f"/api/v1/chat/sessions/{id}", headers=s).json()["data"]) == 4
    assert client.get(f"/api/v1/chat/sessions/{id}", headers=headers("student2")).status_code == 404


def test_teacher_class_boundary_and_export(client, headers, factory):
    with factory() as db:
        db.add(
            User(
                id="outsider",
                username="outsider",
                display_name="其他教师",
                password_hash=hash_password("Tests-Only-Password!"),
                role="teacher",
            )
        )
        db.commit()
    outsider = headers("outsider")
    assert client.get("/api/v1/teacher/overview", headers=outsider).json()["data"]["students"] == []
    assert client.get("/api/v1/teacher/students/student", headers=outsider).status_code == 404
    report = client.get("/api/v1/teacher/report.csv", headers=headers("teacher"))
    assert report.status_code == 200 and "编程提交数" in report.text
    assert "掌握度" not in report.text


@pytest.mark.usefixtures("legacy_learning")
def test_dag_mutation_cycle_rejected(client, headers):
    r = client.post(
        "/api/v1/teacher/graph/edges",
        headers=headers("teacher"),
        json={"source": "kp-01-02", "target": "kp-01-01", "kind": "PREREQUISITE_OF", "description": "非法环"},
    )
    assert r.status_code == 422
