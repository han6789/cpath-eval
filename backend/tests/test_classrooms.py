"""test_mock: isolated classroom/roster lifecycle, never a production roster."""

from sqlalchemy import select

from app.models import Classroom, Enrollment, ObjectiveAttempt, ObjectiveQuestion, User
from app.security import hash_password, verify_password
from app.services.course_scope import course_ids
from .conftest import PASSWORD


def setup_course(client, headers, course_id="test-roster-course"):
    auth = headers("teacher")
    response = client.post("/api/v1/teacher/course-management", headers=auth,
                           json={"id": course_id, "title": "test_mock 名单课程", "student_ids": []})
    assert response.status_code == 201, response.text
    response = client.get(f"/api/v1/teacher/courses/{course_id}/classes", headers=auth)
    assert response.status_code == 200, response.text
    return auth, response.json()["data"]


def new_student_payload(token, **values):
    return dict(id="test-roster-student", username="test_roster_student", display_name="test_mock 新生",
                initial_password="Test-Only-Initial-Password!", expected_roster_token=token) | values


def test_new_empty_class_can_create_student_without_opening_global_directory(client, headers, factory, caplog):
    auth, initial = setup_course(client, headers)
    course_id = initial["course_id"]
    first = client.post(f"/api/v1/teacher/courses/{course_id}/classes", headers=auth,
                        json={"id": "test-empty-class", "title": "test_mock 新班"})
    assert first.status_code == 201, first.text
    classroom = first.json()["data"]
    assert classroom["members"] == []
    assert first.headers["cache-control"] == "no-store"
    assert client.post(f"/api/v1/teacher/courses/{course_id}/classes", headers=auth,
                       json={"id": classroom["id"], "title": classroom["title"]}).json()["data"] == classroom
    assert client.post(f"/api/v1/teacher/courses/{course_id}/classes", headers=auth,
                       json={"id": classroom["id"], "title": "different"}).status_code == 409
    payload = new_student_payload(classroom["roster_token"])
    response = client.post(f"/api/v1/teacher/classes/{classroom['id']}/students", headers=auth, json=payload)
    assert response.status_code == 201, response.text
    created = response.json()["data"]
    assert created["members"] == [{"id": payload["id"], "username": payload["username"],
                                    "display_name": payload["display_name"]}]
    assert "password" not in response.text and payload["initial_password"] not in response.text
    with factory() as db:
        student = db.get(User, payload["id"])
        original_hash = student.password_hash
        assert verify_password(payload["initial_password"], original_hash)
        assert course_id in course_ids(db, student)
    # A lost response retry keeps the same account and never resets its password.
    payload["initial_password"] = "Do-Not-Reset-This-Password!"
    repeated = client.post(f"/api/v1/teacher/classes/{classroom['id']}/students", headers=auth, json=payload)
    assert repeated.status_code == 201
    assert repeated.json()["data"] == created
    with factory() as db:
        assert db.get(User, payload["id"]).password_hash == original_hash
        assert len(list(db.scalars(select(Enrollment).where(Enrollment.user_id == payload["id"])))) == 1
    assert "Test-Only-Initial-Password!" not in caplog.text
    assert payload["initial_password"] not in caplog.text and original_hash not in caplog.text


def test_roster_conflicts_are_explicit_and_removal_preserves_original_attempts(client, headers, factory):
    auth, initial = setup_course(client, headers)
    classroom = initial["classes"][0]
    class_id = classroom["id"]
    path = f"/api/v1/teacher/classes/{class_id}/members"
    payload = new_student_payload(classroom["roster_token"])
    added = client.post(f"/api/v1/teacher/classes/{class_id}/students", headers=auth, json=payload).json()["data"]
    stale = client.put(path, headers=auth, json={"expected_roster_token": classroom["roster_token"], "student_ids": []})
    assert stale.status_code == 409
    with factory() as db:
        question = ObjectiveQuestion(id="test-roster-question", course_id=initial["course_id"], created_by="teacher",
                                     question_type="true_false", status="published", revision=1, content={},
                                     source_type="test_mock", create_request_id="test-roster-q", create_hash="test_mock")
        db.add(question)
        db.flush()
        db.add(ObjectiveAttempt(id="test-roster-attempt", user_id=payload["id"], question_id=question.id,
                                question_revision=1, request_id="test-roster-answer", request_hash="test_mock",
                                result={"correct": True}))
        db.commit()
    removed = client.put(path, headers=auth, json={"expected_roster_token": added["roster_token"], "student_ids": []})
    assert removed.status_code == 200, removed.text
    assert removed.json()["data"]["members"] == []
    # Retrying a completed replacement leaves the enrollment epoch untouched.
    assert client.put(path, headers=auth, json={"expected_roster_token": added["roster_token"], "student_ids": []}).status_code == 200
    with factory() as db:
        assert db.get(User, payload["id"]) is not None
        assert db.get(ObjectiveAttempt, "test-roster-attempt").result == {"correct": True}
        assert initial["course_id"] not in course_ids(db, db.get(User, payload["id"]))


def test_move_among_owned_classes_creates_new_epoch_without_clearing_course_access(client, headers, factory):
    auth, initial = setup_course(client, headers)
    one = initial["classes"][0]
    two = client.post(f"/api/v1/teacher/courses/{initial['course_id']}/classes", headers=auth,
                      json={"id": "test-roster-two", "title": "test_mock 二班"}).json()["data"]
    def path(cid):
        return f"/api/v1/teacher/classes/{cid}/members"
    one = client.put(path(one["id"]), headers=auth,
                     json={"expected_roster_token": one["roster_token"], "student_ids": ["student"]}).json()["data"]
    two = client.put(path(two["id"]), headers=auth,
                     json={"expected_roster_token": two["roster_token"], "student_ids": ["student"]}).json()["data"]
    with factory() as db:
        old_epoch = db.scalar(select(Enrollment.id).where(Enrollment.class_id == one["id"], Enrollment.user_id == "student"))
    empty = client.put(path(one["id"]), headers=auth,
                       json={"expected_roster_token": one["roster_token"], "student_ids": []}).json()["data"]
    with factory() as db:
        assert initial["course_id"] in course_ids(db, db.get(User, "student"))
    response = client.put(path(one["id"]), headers=auth,
                          json={"expected_roster_token": empty["roster_token"], "student_ids": ["student"]})
    assert response.status_code == 200, response.text
    with factory() as db:
        assert db.scalar(select(Enrollment.id).where(Enrollment.class_id == one["id"], Enrollment.user_id == "student")) != old_epoch


def test_teacher_class_scope_and_student_role_are_enforced(client, headers, factory):
    auth, initial = setup_course(client, headers)
    classroom = initial["classes"][0]
    with factory() as db:
        db.add(User(id="test-other-teacher", username="test_other_teacher", display_name="test_mock 他班教师",
                    role="teacher", password_hash=hash_password(PASSWORD)))
        db.add(User(id="test-private-student", username="test_private_student", display_name="test_mock 私有学生",
                    role="student", password_hash=hash_password(PASSWORD)))
        db.flush()
        db.add(Classroom(id="test-other-class", title="test_mock 他班", teacher_id="test-other-teacher", course_id=initial["course_id"]))
        db.flush()
        db.add(Enrollment(class_id="test-other-class", user_id="test-private-student"))
        db.commit()
    other = headers("test_other_teacher")
    own_list = client.get(f"/api/v1/teacher/courses/{initial['course_id']}/classes", headers=auth)
    assert "test-private-student" not in own_list.text
    assert "test-other-class" not in own_list.text
    assert client.put(f"/api/v1/teacher/classes/{classroom['id']}/members", headers=other,
                      json={"expected_roster_token": classroom["roster_token"], "student_ids": []}).status_code == 404
    assert client.post(f"/api/v1/teacher/classes/{classroom['id']}/students", headers=other,
                       json=new_student_payload(classroom["roster_token"])).status_code == 404
    assert client.get(f"/api/v1/teacher/courses/{initial['course_id']}/classes", headers=headers()).status_code == 403
    response = client.put(f"/api/v1/teacher/classes/{classroom['id']}/members", headers=auth,
                          json={"expected_roster_token": classroom["roster_token"], "student_ids": ["test-private-student"]})
    assert response.status_code == 422
    assert client.put(f"/api/v1/teacher/classes/{classroom['id']}/members", headers=auth,
                      json={"expected_roster_token": classroom["roster_token"], "student_ids": ["teacher"]}).status_code == 422
    # Exact username collisions disclose no existing person's name or password.
    collision = client.post(f"/api/v1/teacher/classes/{classroom['id']}/students", headers=auth,
                            json=new_student_payload(classroom["roster_token"], username="test_private_student"))
    assert collision.status_code == 409
    assert "test_mock 私有学生" not in collision.text
    with factory() as db:
        assert not db.scalar(select(Enrollment).where(Enrollment.class_id == classroom["id"], Enrollment.user_id == "test-private-student"))


def test_opening_student_conflict_never_partially_creates_user(client, headers, factory):
    auth, initial = setup_course(client, headers)
    classroom = initial["classes"][0]
    response = client.post(f"/api/v1/teacher/classes/{classroom['id']}/students", headers=auth,
                           json=new_student_payload("0" * 64))
    assert response.status_code == 409
    with factory() as db:
        assert db.get(User, "test-roster-student") is None
    response = client.post(f"/api/v1/teacher/classes/{classroom['id']}/students", headers=auth,
                           json=new_student_payload(classroom["roster_token"], initial_password="short"))
    assert response.status_code == 422
    assert "short" not in response.text
