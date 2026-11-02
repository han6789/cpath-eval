from typing import Literal
from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.book_contract import (
    CreateAnalysis,
    EditBookNode,
    EditBookRelation,
    MergeBookNode,
    RetryBatch,
    ReviewBook,
    WorkspaceRevision,
)
from app.db import get_db
from app.models import BookAnalysis, User
from app.security import teacher
from app.services import book_analysis as service, curriculum
from .routes import ok

router = APIRouter(prefix="/api/v1/teacher")


@router.post("/courses/{course_id}/book-analyses", status_code=201)
def create(course_id: str, payload: CreateAnalysis, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.create(db, user, course_id, payload))


@router.get("/courses/{course_id}/book-analyses")
def listing(
    course_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    curriculum.access(db, user, course_id, manage=True)
    rows = db.scalars(
        select(BookAnalysis)
        .where(BookAnalysis.course_id == course_id)
        .order_by(BookAnalysis.created_at.desc(), BookAnalysis.id)
        .offset(offset)
        .limit(limit)
    )
    return ok([service.public(db, row) for row in rows])


@router.get("/book-analyses/{id}")
def read(id: str, response: Response, user: User = Depends(teacher), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return ok(service.public(db, service.own(db, user, id)))


@router.get("/book-analyses/{id}/items/{kind}")
def items(
    id: str,
    kind: Literal["nodes", "relations", "batches", "calls"],
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    q: str = Query("", max_length=200),
    node_kind: str = Query("", max_length=30),
    user: User = Depends(teacher),
    db: Session = Depends(get_db),
):
    return ok(service.page(db, service.own(db, user, id), kind, offset, limit, q, node_kind))


@router.post("/book-analyses/{id}/pause")
def pause(id: str, payload: WorkspaceRevision, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.control(db, user, id, "pause", payload.revision))


@router.post("/book-analyses/{id}/resume")
def resume(id: str, payload: WorkspaceRevision, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.control(db, user, id, "resume", payload.revision))


@router.post("/book-analyses/{id}/batches/{batch_id}/retry")
def retry(id: str, batch_id: str, payload: RetryBatch, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.retry(db, user, id, batch_id, payload))


@router.put("/book-analyses/{id}/nodes/{node_id}")
def edit_node(
    id: str, node_id: str, payload: EditBookNode, user: User = Depends(teacher), db: Session = Depends(get_db)
):
    return ok(service.edit_node(db, user, id, node_id, payload))


@router.post("/book-analyses/{id}/nodes/{node_id}/merge")
def merge_node(
    id: str, node_id: str, payload: MergeBookNode, user: User = Depends(teacher), db: Session = Depends(get_db)
):
    return ok(service.merge_node(db, user, id, node_id, payload))


@router.put("/book-analyses/{id}/relations/{relation_id}")
def edit_relation(
    id: str, relation_id: str, payload: EditBookRelation, user: User = Depends(teacher), db: Session = Depends(get_db)
):
    return ok(service.edit_relation(db, user, id, relation_id, payload))


@router.post("/book-analyses/{id}/review")
def review(id: str, payload: ReviewBook, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.review(db, user, id, payload))


@router.get("/book-analyses/{id}/planning-input")
def planning(id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.planning_input(db, user, id))


@router.get("/book-analyses/{id}/chunks/{chunk_id}")
def source(id: str, chunk_id: str, user: User = Depends(teacher), db: Session = Depends(get_db)):
    return ok(service.source_preview(db, user, id, chunk_id))
