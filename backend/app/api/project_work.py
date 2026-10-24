import hashlib
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.algorithms.assessment import update_mastery
from app.db import get_db
from app.models import KnowledgeState, LearningPath, PathItem, Project, ProjectWork, User
from app.repositories.catalog import knowledge_ids
from app.schemas import ProjectWorkInput, ReviewInput
from app.security import current_user, teacher
from app.services.learning import generate_path
from app.services.course_scope import require_resource
from app.services.materials import course_ids
from app.services.route_catalog import require_project_admission
from .routes import ok
from .teacher import allowed_students

router = APIRouter(prefix="/api/v1")


def public(w):
    return {
        k: getattr(w, k)
        for k in (
            "id",
            "user_id",
            "project_id",
            "artifact",
            "rubric_snapshot",
            "status",
            "score",
            "review",
            "reviewer_id",
            "created_at",
        )
    }


@router.get("/project-works")
def my_work(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(
        [
            public(w)
            for w in db.scalars(
                select(ProjectWork).where(ProjectWork.user_id == user.id).order_by(ProjectWork.created_at.desc())
            )
        ]
    )


@router.post("/projects/{id}/works", status_code=201)
def submit_work(id: str, payload: ProjectWorkInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = require_resource(db, user, "project", id)
    require_project_admission(db, user, p)
    digest = hashlib.sha256(payload.artifact.encode()).hexdigest()
    existing = db.scalar(
        select(ProjectWork).where(
            ProjectWork.user_id == user.id, ProjectWork.project_id == id, ProjectWork.artifact_hash == digest
        )
    )
    if existing:
        return ok(public(existing))
    work = ProjectWork(
        user_id=user.id, project_id=id, artifact=payload.artifact, artifact_hash=digest, rubric_snapshot=p.rubric
    )
    db.add(work)
    db.commit()
    return ok(public(work))


@router.get("/teacher/project-works")
def review_queue(user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(
        [
            public(w)
            for w in db.scalars(
                select(ProjectWork)
                .join(Project, Project.id == ProjectWork.project_id)
                .where(
                    ProjectWork.user_id.in_(allowed_students(db, user)),
                    Project.course_id.in_(course_ids(db, user)),
                )
                .order_by(ProjectWork.created_at.desc())
            )
        ]
    )


@router.post("/teacher/project-works/{id}/review")
def review_work(id: str, payload: ReviewInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    w = db.scalar(select(ProjectWork).where(ProjectWork.id == id).with_for_update())
    p = db.get(Project, w.project_id) if w else None
    if not w or w.user_id not in allowed_students(db, user) or not p or p.course_id not in course_ids(db, user):
        raise HTTPException(404, "项目作品不存在")
    if w.status != "pending_review":
        raise HTTPException(409, "已审核作品不可重复计分")
    require_resource(db, db.get(User, w.user_id), "project", w.project_id)
    # A pending work from before this admission rule cannot mint new evidence
    # after course access or a necessary prerequisite is lost.
    require_project_admission(db, db.get(User, w.user_id), p, check_path=False)
    if set(payload.scores) != set(w.rubric_snapshot) or any(
        v < 0 or v > w.rubric_snapshot[k] for k, v in payload.scores.items()
    ):
        raise HTTPException(422, "分项得分必须对应提交时的评分标准并处于各项范围内")
    db.scalar(select(User).where(User.id == w.user_id).with_for_update())
    w.score = sum(payload.scores.values())
    w.review = payload.review
    w.reviewer_id = user.id
    w.status = "reviewed"
    previous = len(
        list(
            db.scalars(
                select(ProjectWork.id).where(
                    ProjectWork.user_id == w.user_id,
                    ProjectWork.project_id == w.project_id,
                    ProjectWork.status == "reviewed",
                    ProjectWork.id != w.id,
                )
            )
        )
    )
    for k in knowledge_ids(db, "project", w.project_id):
        s = db.scalar(
            select(KnowledgeState).where(KnowledgeState.user_id == w.user_id, KnowledgeState.knowledge_id == k)
        )
        if not s:
            s = KnowledgeState(user_id=w.user_id, knowledge_id=k, alpha=1, beta=1, observations=0)
            db.add(s)
        s.alpha, s.beta, changed = update_mastery(s.alpha, s.beta, w.score / 100, previous)
        s.observations += int(changed)
    if w.score >= 60:
        ids = list(
            db.scalars(select(LearningPath.id).where(LearningPath.user_id == w.user_id, LearningPath.active.is_(True)))
        )
        for i in db.scalars(
            select(PathItem).where(
                PathItem.path_id.in_(ids),
                PathItem.task_type == "project",
                PathItem.target_id == w.project_id,
                PathItem.completed.is_(False),
            )
        ):
            i.completed = True
    db.flush()
    generate_path(
        db,
        w.user_id,
        trigger={"kind": "project_review", "work_id": w.id, "reason": "项目审核完成，依据审核证据检查路径变化"},
    )
    db.commit()
    return ok(public(w))
