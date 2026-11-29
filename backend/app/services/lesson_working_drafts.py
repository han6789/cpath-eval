"""Author-private working drafts with independent SQL CAS and deletion tombstones.

No curriculum lock, curriculum mutation, resource resolution, external call, or
student projection is permitted here. Applying text uses the existing lesson API.
"""

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.lesson_working_draft_contract import DeleteWorkingDraft, PutWorkingDraft
from app.models import LessonWorkingDraft, now
from . import curriculum


def _existing(db, course_id, edition_id, section_id, author_id):
    return db.scalar(
        select(LessonWorkingDraft).where(
            LessonWorkingDraft.course_id == course_id,
            LessonWorkingDraft.edition_id == edition_id,
            LessonWorkingDraft.section_id == section_id,
            LessonWorkingDraft.author_id == author_id,
        ).execution_options(populate_existing=True)
    )


def _response(edition, section_id, author_id, row):
    # Saved curricula are authoritative; working state is never parsed as one.
    section_exists = any(n.get("id") == section_id and n.get("kind") == "Section"
                         for n in edition.payload.get("nodes", []))
    lesson = next((item for item in edition.payload.get("lessons", [])
                   if item.get("section_id") == section_id), None)
    content_revision = lesson.get("content_revision", 0) if lesson else 0
    draft = None
    stale = []
    if row is not None and not row.deleted:
        draft = dict(base_edition_revision=row.base_edition_revision,
                     base_content_revision=row.base_content_revision,
                     editor_state=row.editor_state, updated_at=row.updated_at)
        if row.base_edition_revision != edition.revision:
            stale.append("edition_changed")
        if row.base_content_revision != content_revision:
            stale.append("content_changed")
    if edition.status != "draft":
        stale.append("edition_not_draft")
    if not section_exists:
        stale.append("section_missing")
    return dict(
        scope=dict(course_id=edition.course_id, edition_id=edition.id, section_id=section_id, author_id=author_id),
        revision=row.revision if row is not None else 0,
        draft=draft,
        current=dict(edition_revision=edition.revision, content_revision=content_revision,
                     edition_status=edition.status, section_exists=section_exists),
        stale_reasons=stale,
    )


def read(db, user, edition_id, section_id):
    edition = curriculum.own(db, user, edition_id)
    row = _existing(db, edition.course_id, edition.id, section_id, user.id)
    return _response(edition, section_id, user.id, row)


def _conflict():
    raise HTTPException(409, "服务器工作稿已变化，请读取并比较两份内容；当前输入仍应保留")


def _replay(row, payload, digest):
    if row is not None and row.last_write_id == payload.write_id:
        if row.last_write_hash != digest:
            raise HTTPException(409, "同一工作稿写入ID已用于其他操作或内容")
        return True
    return False


def _write(db, user, edition_id, section_id, payload, *, deleting):
    edition = curriculum.own(db, user, edition_id)
    course_id = edition.course_id
    row = _existing(db, course_id, edition_id, section_id, user.id)
    digest = curriculum.fingerprint(dict(
        action="delete" if deleting else "put", course_id=course_id, edition_id=edition_id,
        section_id=section_id, author_id=user.id, request=payload.model_dump(),
    ))
    if _replay(row, payload, digest):
        return _response(edition, section_id, user.id, row)
    if payload.revision != (row.revision if row is not None else 0):
        _conflict()
    values = dict(
        revision=payload.revision + 1, deleted=deleting,
        base_edition_revision=0 if deleting else payload.base_edition_revision,
        base_content_revision=0 if deleting else payload.base_content_revision,
        editor_state={} if deleting else payload.editor_state.model_dump(),
        last_write_id=payload.write_id, last_write_hash=digest, updated_at=now(),
    )
    if row is not None:
        changed = db.execute(
            update(LessonWorkingDraft).where(
                LessonWorkingDraft.id == row.id,
                LessonWorkingDraft.course_id == course_id,
                LessonWorkingDraft.edition_id == edition_id,
                LessonWorkingDraft.section_id == section_id,
                LessonWorkingDraft.author_id == user.id,
                LessonWorkingDraft.revision == payload.revision,
            ).values(**values).execution_options(synchronize_session=False)
        )
        if not changed.rowcount:
            db.rollback()
            edition = curriculum.own(db, user, edition_id)
            row = _existing(db, course_id, edition_id, section_id, user.id)
            if _replay(row, payload, digest):
                return _response(edition, section_id, user.id, row)
            _conflict()
        db.commit()
    else:
        # A DELETE on an absent revision-0 slot also creates a tombstone. This
        # invalidates in-flight first saves instead of resurrecting discarded text.
        row = LessonWorkingDraft(course_id=course_id, edition_id=edition_id,
                                 section_id=section_id, author_id=user.id, **values)
        db.add(row)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            edition = curriculum.own(db, user, edition_id)
            row = _existing(db, course_id, edition_id, section_id, user.id)
            if _replay(row, payload, digest):
                return _response(edition, section_id, user.id, row)
            _conflict()
    db.refresh(edition)
    db.refresh(row)
    # Another device can commit after our commit but before these reads. Never
    # acknowledge its newer revision as the result of this request: clients
    # would otherwise be allowed to overwrite an unseen competing snapshot.
    if not _replay(row, payload, digest):
        _conflict()
    return _response(edition, section_id, user.id, row)


def put(db, user, edition_id, section_id, payload: PutWorkingDraft):
    return _write(db, user, edition_id, section_id, payload, deleting=False)


def delete(db, user, edition_id, section_id, payload: DeleteWorkingDraft):
    return _write(db, user, edition_id, section_id, payload, deleting=True)
