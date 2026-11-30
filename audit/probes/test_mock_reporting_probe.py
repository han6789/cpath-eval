"""Audit-only, explicit test_mock fixtures; no business database or external calls.

Run from backend with cpatheval Python:
  python ../audit/probes/test_mock_reporting_probe.py
"""

import json
import os
import secrets
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.config import Settings, get_settings  # noqa: E402


def main():
    with tempfile.TemporaryDirectory(prefix="cpatheval-audit-test_mock-") as directory:
        for field in Settings.model_fields:
            os.environ.pop(field.upper(), None)
        Settings.model_config["env_file"] = None
        os.environ["DATABASE_URL"] = "sqlite:///" + str(Path(directory) / "audit.db")
        os.environ["KNOWLEDGE_ENGINE_ENABLED"] = "false"
        get_settings.cache_clear()

        from fastapi.testclient import TestClient
        from sqlalchemy.orm import sessionmaker
        from app.db import Base, get_db, make_engine
        from app.main import app
        from app.models import Classroom, Course, Enrollment, ObjectiveAttempt, ObjectiveQuestion, User
        from app.security import hash_password

        engine = make_engine(os.environ["DATABASE_URL"])
        Base.metadata.create_all(engine)
        factory = sessionmaker(engine, expire_on_commit=False)
        password = secrets.token_urlsafe(30)
        with factory() as db:
            for role in ("teacher", "student"):
                db.add(User(id="test_mock_" + role, username="test_mock_" + role,
                            display_name="test_mock " + role, role=role,
                            password_hash=hash_password(password)))
            db.add(Course(id="test_mock_course", title="test_mock reporting", description="audit fixture"))
            db.flush()
            db.add(Classroom(id="test_mock_class", title="test_mock class", teacher_id="test_mock_teacher",
                             course_id="test_mock_course"))
            db.flush()
            db.add(Enrollment(user_id="test_mock_student", class_id="test_mock_class"))
            for i, (score, points) in enumerate(((5, 10), (20, 20))):
                qid = f"test_mock_question_{i}"
                title = f"test_mock question {i}"
                db.add(ObjectiveQuestion(id=qid, course_id="test_mock_course", created_by="test_mock_teacher",
                                         question_type="fill_blank", status="published", revision=1,
                                         create_request_id=qid, create_hash=qid,
                                         content=dict(kind="fill_blank", title=title, points=points,
                                                      knowledge_ids=[])))
                db.flush()
                db.add(ObjectiveAttempt(user_id="test_mock_student", question_id=qid, question_revision=1,
                                        request_id=qid, request_hash=qid,
                                        result=dict(score=score, points=points, correct=i == 1,
                                                    question=dict(title=title))))
            db.commit()

        def override():
            with factory() as db:
                yield db

        app.dependency_overrides[get_db] = override
        try:
            with TestClient(app) as client:
                auth = {}
                for role in ("teacher", "student"):
                    response = client.post("/api/v1/auth/login", json=dict(username="test_mock_" + role,
                                                                         password=password))
                    assert response.status_code == 200
                    auth[role] = {"Authorization": "Bearer " + response.json()["data"]["token"]}
                teacher = client.get("/api/v1/teacher/overview?course_id=test_mock_course", headers=auth["teacher"])
                student = client.get("/api/v1/learning/report?course_id=test_mock_course", headers=auth["student"])
                assert teacher.status_code == student.status_code == 200
                t = teacher.json()["data"]["objective"]
                s = student.json()["data"]["objective_summary"]
                evidence = dict(
                    evidence_kind="isolated_test_mock_API_probe",
                    production_data_accessed=False,
                    browser_test=False,
                    fixture_scores=[[5, 10], [20, 20]],
                    endpoints=["GET /api/v1/teacher/overview?course_id=test_mock_course",
                               "GET /api/v1/learning/report?course_id=test_mock_course"],
                    http_statuses=[teacher.status_code, student.status_code],
                    teacher_average_score=t["average_score"],
                    student_average_score=s["average_score"],
                    teacher_accuracy=t["accuracy"],
                    student_accuracy=s["accuracy"],
                    interpretation="average_score formula differs; current UI exposes accuracy, which matches",
                )
                assert evidence["teacher_average_score"] == 75.0
                assert abs(evidence["student_average_score"] - 83.33333333333333) < 1e-8
                path = ROOT / "audit" / "evidence" / "reporting-probe.json"
                path.write_text(json.dumps(evidence, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
                print(json.dumps(evidence, ensure_ascii=False))
        finally:
            app.dependency_overrides.clear()
            engine.dispose()


if __name__ == "__main__":
    main()
