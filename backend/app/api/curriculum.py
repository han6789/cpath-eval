from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.course_contract import Curriculum, DraftInput, EditDraft, PreparePublication, ReviewInput, Transition
from app.db import get_db
from app.lesson_contract import (
    CurriculumV2,
    GenerateLessonRequest,
    GenerationOutput,
    Lesson,
    ResolveLessonRequest,
    SaveLessonRequest,
)
from app.models import Course, CourseEdition, User
from app.markdown_import_contract import ApplyMarkdownImport, PreviewMarkdownImport
from app.repositories.catalog import knowledge_ids
from app.security import current_user, teacher
from app.services import curriculum, markdown_import, publication_diff
from app.services import course_scope
from .routes import ok

router = APIRouter(prefix="/api/v1")


@router.get("/teacher/curriculum/schema")
def ontology(user: User = Depends(teacher)):
    return ok(
        dict(
            version="course-ontology.v1",
            supported_versions=["course-ontology.v1", "course-ontology.v2"],
            curriculum=Curriculum.model_json_schema(),
            curriculum_v2=CurriculumV2.model_json_schema(),
            lesson_content=Lesson.model_json_schema(),
            lesson_generation=GenerationOutput.model_json_schema(),
            lesson_requests=dict(
                generate=GenerateLessonRequest.model_json_schema(),
                resolve=ResolveLessonRequest.model_json_schema(),
                save=SaveLessonRequest.model_json_schema(),
            ),
            candidate=DraftInput.model_json_schema(),
            workflow=["draft", "in_review", "approved", "published"],
            note="候选不能写入正式图；必须审核后显式发布。来源定位不代表关系已成立。"
            "v2 小节正文必须经生成提案、教师采纳并随课程一起审核发布。",
        )
    )


@router.get("/teacher/curriculum/courses")
def courses(user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(
        [
            dict(id=c.id, title=c.title, published_id=e.id if (e := course_scope.published(db, c.id)) else None)
            for c in db.scalars(select(Course).where(Course.id.in_(course_scope.course_ids(db, user))))
        ]
    )


@router.get("/teacher/courses/{course_id}/editions")
def editions(course_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    curriculum.access(db, user, course_id, manage=True)
    return ok(
        [
            dict(id=r.id, number=r.number, status=r.status, revision=r.revision, origin=r.origin,
                 source_body_id=r.source_body_id)
            for r in db.scalars(
                select(CourseEdition)
                .where(CourseEdition.course_id == course_id)
                .order_by(CourseEdition.number.desc())
                .limit(100)
            )
        ]
    )


@router.post("/teacher/courses/{course_id}/editions", status_code=201)
def create(course_id: str, payload: DraftInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(curriculum.create(db, user, course_id, payload))


@router.get("/teacher/courses/{course_id}/resource-catalog")
def resources(course_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    curriculum.access(db, user, course_id, manage=True)
    result = []
    kids = course_scope.knowledge_ids(db, user, [course_id])
    for kind, model in course_scope.RESOURCE_MODELS.items():
        query = (
            select(model).where(model.knowledge_id.in_(kids))
            if kind == "card"
            else select(model).where(model.course_id == course_id)
        )
        for obj in db.scalars(query.order_by(model.id).limit(1000)):
            tags = (
                knowledge_ids(db, kind, obj.id)
                if kind in {"problem", "project"}
                else [obj.knowledge_id]
                if kind == "card"
                else obj.knowledge_ids
            )
            result.append(
                dict(
                    kind=kind,
                    id=obj.id,
                    title=obj.filename if kind == "document" else obj.title,
                    knowledge_ids=tags,
                    revision=obj.updated_at.isoformat(),
                )
            )
    return ok(result)


@router.get("/teacher/course-editions/{id}")
def read(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(curriculum.public(db, curriculum.own(db, user, id)))


@router.put("/teacher/course-editions/{id}")
def edit(id: str, payload: EditDraft, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(curriculum.change(db, user, curriculum.own(db, user, id), payload, "edit"))


@router.get("/teacher/course-editions/{id}/publication-diff")
def publication_difference(id: str, expected_revision: int = Query(..., ge=0),
                           user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(publication_diff.read(db, curriculum.own(db, user, id), expected_revision))


@router.post("/teacher/course-editions/{edition_id}/markdown-import/preview")
def preview_markdown_import(edition_id: str, payload: PreviewMarkdownImport, response: Response,
                            user: User = Depends(teacher), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return ok(markdown_import.preview(db, user, edition_id, payload))


@router.post("/teacher/course-editions/{edition_id}/markdown-import/apply")
def apply_markdown_import(edition_id: str, payload: ApplyMarkdownImport, response: Response,
                          user: User = Depends(teacher), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return ok(markdown_import.apply(db, user, edition_id, payload))


@router.post("/teacher/course-editions/{id}/submit")
def submit(id: str, payload: Transition, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(curriculum.change(db, user, curriculum.own(db, user, id), payload, "submit"))


@router.post("/teacher/course-editions/{id}/review")
def review(id: str, payload: ReviewInput, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(curriculum.change(db, user, curriculum.own(db, user, id), payload, "review"))


@router.post("/teacher/course-editions/{id}/publish")
def publish(id: str, payload: Transition, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(curriculum.change(db, user, curriculum.own(db, user, id), payload, "publish"))


@router.post("/teacher/course-editions/{id}/prepare-publication")
def prepare_publication(id: str, payload: PreparePublication,
                        user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(curriculum.prepare_publication(db, user, curriculum.own(db, user, id), payload))


@router.get("/courses/{course_id}/structure")
def structure(course_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ok(curriculum.student_structure(db, user, course_id))


@router.get("/courses/{course_id}/knowledge-map")
def knowledge_map(course_id: str, expected_edition_id: str | None = Query(default=None, min_length=1, max_length=80),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    from app.services.course_knowledge_map import read_map

    return ok(read_map(db, user, course_id, expected_edition_id))
