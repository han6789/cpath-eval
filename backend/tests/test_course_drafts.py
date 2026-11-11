"""test_mock: durable whole-course coordination; no paid model/Judge0 calls."""
from copy import deepcopy

from sqlalchemy import select

from app.models import BodyGeneration, BodyJob, CourseBody, CoursePlan, User, uid
from app.services import course_bodies as bodies, course_drafts, course_plans as plans
from tests.test_book_analysis import book, formal_counts  # noqa: F401
from tests.test_course_plans import planning, ready  # noqa: F401
from tests.test_course_bodies import body, queue, drain, detail, read  # noqa: F401


def test_whole_course_continues_without_teacher_confirmation_and_survives_resume(client, factory, planning):  # noqa: F811
    before = formal_counts(factory)
    response = client.post(f"/api/v1/teacher/book-analyses/{planning['source']}/course-plans", headers=planning["teacher"],
        json=dict(request_id="test_mock-whole", whole_course=True, requirements="零基础，围绕实例自由编排"))
    assert response.status_code == 201, response.text
    plan_id = response.json()["data"]["id"]
    assert plans.process_next(factory)
    with factory() as db:
        plan = db.get(CoursePlan, plan_id)
        assert plan.status == "draft" and plan.confirmed_at is None
        body = db.scalar(select(CourseBody).where(CourseBody.plan_id == plan_id))
        assert body and body.status == "draft" and body.snapshot["draft_plan"]
        assert len(bodies.generations(db, body)) == 2
        assert body.snapshot["source"]["requirements"] == "零基础，围绕实例自由编排"
        # Simulate an interruption after the plan committed but before continuation was marked.
        plan.snapshot = {**plan.snapshot, "whole_course": {"state": "pending"}}
        db.commit()
        assert course_drafts.continue_pending(db)
        assert len(bodies.generations(db, body)) == 2
        assert db.scalar(select(BodyJob).where(BodyJob.body_id == body.id))
    assert planning["calls"][0]["teacher_requirements"] == "零基础，围绕实例自由编排"
    assert formal_counts(factory) == before


def test_teacher_can_edit_an_unadopted_candidate_in_one_save_without_losing_proposal(client, factory, body):  # noqa: F811
    assert queue(client, body).status_code == 201
    drain(factory)
    item = detail(client, body)
    proposal = item["generations"][-1]
    edited = deepcopy(proposal["candidate"])
    lecture = next(b for b in edited["content"]["blocks"] if b["type"] == "explanation")
    lecture["body"].update(text="test_mock 教师直接修改 AI 草稿", origin="teacher")
    response = client.put(f"/api/v1/teacher/course-bodies/{body['id']}/sections/{item['section_id']}", headers=body["teacher"],
        json=dict(revision=item["revision"], generation_id=proposal["id"], reason="test_mock direct save",
                  content=edited["content"], coverage=edited["coverage"], example_tests=edited["example_tests"]))
    assert response.status_code == 200, response.text
    saved = response.json()["data"]
    assert saved["content"] != proposal["candidate"]["content"]
    assert saved["generations"][-1]["candidate"] == proposal["candidate"]
    assert saved["teacher_edits"] == 1
    stale = client.put(f"/api/v1/teacher/course-bodies/{body['id']}/sections/{item['section_id']}", headers=body["teacher"],
        json=dict(revision=item["revision"], generation_id=proposal["id"], reason="test_mock stale",
                  content=edited["content"], coverage=edited["coverage"], example_tests=edited["example_tests"]))
    assert stale.status_code == 409


def test_combined_review_is_atomic_and_confirmation_does_not_invalidate_draft_sources(client, factory, body):  # noqa: F811
    # Use an existing real SQL fixture; convert its source to the new draft-origin format.
    with factory() as db:
        row = db.get(CourseBody, body["id"])
        plan = db.get(CoursePlan, row.plan_id)
        plan.status, plan.confirmed_at, plan.confirmation_note = "draft", None, ""
        source = plans.export(db, db.get(User, plan.created_by), plan.id, allow_draft=True)
        row.snapshot = {**row.snapshot, "source": source, "draft_plan": True,
                        "source_hash": bodies.source_hash(source, draft=True)}
        db.commit()
        revision = plan.revision
    current = read(client, body)
    endpoint = f"/api/v1/teacher/course-plans/{body['plan']}/review-course"
    payload = dict(revision=revision, body_revision=current["revision"], reason="test_mock teacher review",
                   acknowledge_warnings=True, acknowledge_duplicates=True, acknowledge_unassigned=True)
    assert client.post(endpoint, headers=body["teacher"], json=payload).status_code == 422
    with factory() as db:
        assert db.get(CoursePlan, body["plan"]).status == "draft"
    assert queue(client, body).status_code == 201
    drain(factory)
    payload["body_revision"] = read(client, body)["revision"]
    response = client.post(endpoint, headers=body["teacher"], json=payload)
    assert response.status_code == 200, response.text
    assert response.json()["data"]["plan"]["status"] == "confirmed"
    assert response.json()["data"]["body"]["status"] == "reviewed"
    with factory() as db:
        row = db.get(CourseBody, body["id"])
        bodies.verify(db, row)


def test_outline_changes_fork_preserve_unchanged_body_and_carry_budget(client, factory, body):  # noqa: F811
    assert queue(client, body).status_code == 201
    drain(factory)
    first = detail(client, body)
    from tests.test_course_bodies import adopt
    first = adopt(client, body, first)
    with factory() as db:
        plan = db.get(CoursePlan, body["plan"])
        old_outline, revision = deepcopy(plan.outline), plan.revision
        cost = bodies.charge(db, db.get(CourseBody, body["id"]))
    edited = deepcopy(old_outline)
    edited["chapters"][0]["sections"][1]["title"] = "test_mock 新教学安排"
    response = client.put(f"/api/v1/teacher/course-plans/{body['plan']}/whole-course-outline", headers=body["teacher"],
                          json=dict(revision=revision, outline=edited))
    assert response.status_code == 200, response.text
    next_plan = response.json()["data"]
    assert next_plan["id"] != body["plan"] and next_plan["status"] == "draft"
    retry = client.put(f"/api/v1/teacher/course-plans/{body['plan']}/whole-course-outline", headers=body["teacher"],
                       json=dict(revision=revision, outline=edited))
    assert retry.status_code == 200 and retry.json()["data"]["id"] == next_plan["id"]
    with factory() as db:
        old = db.get(CoursePlan, body["plan"])
        assert old.outline == old_outline
        new = db.scalar(select(CourseBody).where(CourseBody.plan_id == next_plan["id"]))
        values = bodies.sections(db, new)
        assert values[0].content == first["content"]
        assert values[1].content is None and not bodies.generations(db, new)
        assert bodies.charge(db, new) == cost and cost > 0
        assert db.get(CourseBody, body["id"]).status == "draft"


def test_outline_fork_is_blocked_while_paid_calls_are_pending(client, factory, body):  # noqa: F811
    assert queue(client, body).status_code == 201
    with factory() as db:
        plan = db.get(CoursePlan, body["plan"])
        payload = dict(revision=plan.revision, outline=plan.outline)
    response = client.put(f"/api/v1/teacher/course-plans/{body['plan']}/whole-course-outline", headers=body["teacher"], json=payload)
    assert response.status_code == 409


def test_unchanged_proposals_are_reused_without_new_calls_and_parent_cost_stays_live(client, factory, body):  # noqa: F811
    assert queue(client, body).status_code == 201
    drain(factory)
    calls = len(body["calls"])
    with factory() as db:
        plan = db.get(CoursePlan, body["plan"])
        outline, revision = deepcopy(plan.outline), plan.revision
    outline["title"] = "test_mock 改课程名称，保留小节"
    response = client.put(f"/api/v1/teacher/course-plans/{body['plan']}/whole-course-outline", headers=body["teacher"],
                          json=dict(revision=revision, outline=outline))
    assert response.status_code == 200, response.text
    with factory() as db:
        new = db.scalar(select(CourseBody).where(CourseBody.plan_id == response.json()["data"]["id"]))
        reused = bodies.generations(db, new)
        assert len(reused) == 2 and all(g.usage_status == "reused" for g in reused)
        assert bodies.public(db, new)["usage"]["call_count"] == 0
        assert all(bodies.examples_pass(g.candidate["content"], g.candidate["example_tests"], g.candidate["code_checks"]) for g in reused)
        old = db.get(CourseBody, body["id"])
        original = bodies.generations(db, old)[0]
        original.estimated_cny += .1
        db.commit()
        assert bodies.charge(db, new) == bodies.charge(db, old)
        # test_mock unknown reservation on one branch must consume the shared root cap.
        ledger_job = BodyJob(id=uid(), body_id=new.id, created_by=new.created_by,
            request_id="test_mock-branch-reservation", request_hash="test_mock", status="completed",
            selection={"scope": "course", "targets": [], "skipped": [], "regenerate": False})
        db.add(ledger_job)
        db.flush()
        db.add(BodyGeneration(job_id=ledger_job.id, section_row_id=bodies.sections(db, new)[0].id,
            base_revision=0, status="uncertain", reserved_cny=3.1, usage_status="unknown"))
        db.commit()
        assert bodies.charge(db, old) == bodies.charge(db, new) and bodies.charge(db, old) > 3
    assert len(body["calls"]) == calls
