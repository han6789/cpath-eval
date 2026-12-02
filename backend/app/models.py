from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from .db import Base


def uid() -> str:
    return uuid4().hex


def now() -> datetime:
    return datetime.now(timezone.utc)


class Record:
    id: Mapped[str] = mapped_column(String(80), primary_key=True, default=uid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class User(Record, Base):
    __tablename__ = "users"
    username: Mapped[str] = mapped_column(String(100), unique=True)
    display_name: Mapped[str] = mapped_column(String(100))
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(String(20))
    __table_args__ = (CheckConstraint("role in ('student','teacher','admin')"),)


class AuthSession(Record, Base):
    __tablename__ = "auth_sessions"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Course(Record, Base):
    __tablename__ = "courses"
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)


class CourseEdition(Record, Base):
    """Editable candidates and immutable reviewed/published curriculum snapshots."""

    __tablename__ = "course_editions"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    author_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    base_id: Mapped[str | None] = mapped_column(ForeignKey("course_editions.id"), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="draft")
    origin: Mapped[str] = mapped_column(String(30), default="teacher")
    payload: Mapped[dict] = mapped_column(JSON)
    reviewed_fingerprint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    source_body_id: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    __table_args__ = (
        UniqueConstraint("course_id", "number"),
        CheckConstraint("status in ('draft','in_review','approved','rejected','published')"),
    )


class LessonWorkingDraft(Record, Base):
    """Author-private unfinished text, independent from course/publication revisions."""

    __tablename__ = "lesson_working_drafts"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    edition_id: Mapped[str] = mapped_column(ForeignKey("course_editions.id"), index=True)
    section_id: Mapped[str] = mapped_column(String(80))
    author_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    base_edition_revision: Mapped[int] = mapped_column(Integer, default=0)
    base_content_revision: Mapped[int] = mapped_column(Integer, default=0)
    editor_state: Mapped[dict] = mapped_column(JSON, default=dict)
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    last_write_id: Mapped[str] = mapped_column(String(80))
    last_write_hash: Mapped[str] = mapped_column(String(64))
    __table_args__ = (
        UniqueConstraint("course_id", "edition_id", "section_id", "author_id"),
        CheckConstraint("revision >= 1"),
        CheckConstraint("base_edition_revision >= 0 and base_content_revision >= 0"),
    )


class CoursePublication(Base):
    __tablename__ = "course_publications"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), primary_key=True)
    edition_id: Mapped[str] = mapped_column(ForeignKey("course_editions.id"))


class CourseReview(Record, Base):
    __tablename__ = "course_reviews"
    edition_id: Mapped[str] = mapped_column(ForeignKey("course_editions.id"), index=True)
    revision: Mapped[int] = mapped_column(Integer)
    reviewer_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    approved: Mapped[bool] = mapped_column(Boolean)
    reason: Mapped[str] = mapped_column(Text)
    __table_args__ = (UniqueConstraint("edition_id", "revision"),)


class CourseDocument(Record, Base):
    __tablename__ = "course_documents"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    filename: Mapped[str] = mapped_column(String(255))
    content_hash: Mapped[str] = mapped_column(String(64))
    original: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    status: Mapped[str] = mapped_column(String(20), default="parsed")
    published: Mapped[bool] = mapped_column(Boolean, default=False)
    knowledge_ids: Mapped[list] = mapped_column(JSON, default=list)
    embedding_space: Mapped[str] = mapped_column(String(500), default="")
    error: Mapped[str] = mapped_column(Text, default="")
    warnings: Mapped[list] = mapped_column(JSON, default=list)
    parse_method: Mapped[str] = mapped_column(String(20), default="local", server_default="local")
    __table_args__ = (UniqueConstraint("course_id", "content_hash"),)


class DocumentChunk(Record, Base):
    __tablename__ = "document_chunks"
    document_id: Mapped[str] = mapped_column(ForeignKey("course_documents.id"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    chapter: Mapped[str] = mapped_column(String(200), default="")
    locator: Mapped[str] = mapped_column(String(120))
    content: Mapped[str] = mapped_column(Text)
    vector: Mapped[list | None] = mapped_column(JSON, nullable=True)
    __table_args__ = (UniqueConstraint("document_id", "position"),)


class EngineBudget(Base):
    __tablename__ = "engine_budgets"
    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    limit_micro: Mapped[int] = mapped_column(Integer)
    reserved_micro: Mapped[int] = mapped_column(Integer, default=0)
    charged_micro: Mapped[int] = mapped_column(Integer, default=0)


class EngineCall(Record, Base):
    __tablename__ = "engine_calls"
    budget_id: Mapped[str] = mapped_column(ForeignKey("engine_budgets.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    model: Mapped[str] = mapped_column(String(150))
    status: Mapped[str] = mapped_column(String(20), default="reserved")
    reserved_micro: Mapped[int] = mapped_column(Integer)
    charged_micro: Mapped[int] = mapped_column(Integer, default=0)
    usage: Mapped[dict] = mapped_column(JSON, default=dict)


class EngineGraphJob(Record, Base):
    __tablename__ = "engine_graph_jobs"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    scope: Mapped[str] = mapped_column(String(20))
    scope_key: Mapped[str] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(20), default="queued")
    error: Mapped[str] = mapped_column(String(300), default="")


class BookAnalysis(Record, Base):
    """Durable teacher workspace. Candidates never mutate the published graph."""

    __tablename__ = "book_analyses"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    snapshot: Mapped[dict] = mapped_column(JSON)
    model: Mapped[str] = mapped_column(String(150))
    provider: Mapped[str] = mapped_column(String(500))
    pricing: Mapped[dict] = mapped_column(JSON)
    budget_cny: Mapped[float] = mapped_column(Float)
    pause_reason: Mapped[str] = mapped_column(String(200), default="")
    review_note: Mapped[str] = mapped_column(Text, default="")
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__ = (
        UniqueConstraint("created_by", "request_id"),
        CheckConstraint("status in ('queued','running','paused','needs_retry','awaiting_review','reviewed')"),
        CheckConstraint("revision >= 0 and budget_cny > 0"),
    )


class BookBatch(Record, Base):
    __tablename__ = "book_batches"
    analysis_id: Mapped[str] = mapped_column(ForeignKey("book_analyses.id"), index=True)
    document_id: Mapped[str] = mapped_column(String(80))
    position: Mapped[int] = mapped_column(Integer)
    chunk_ids: Mapped[list] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    claim_token: Mapped[str | None] = mapped_column(String(80), nullable=True)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error_code: Mapped[str] = mapped_column(String(80), default="")
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    __table_args__ = (
        UniqueConstraint("analysis_id", "position"),
        CheckConstraint("status in ('queued','running','succeeded','failed','uncertain')"),
    )


class BookNode(Record, Base):
    __tablename__ = "book_nodes"
    analysis_id: Mapped[str] = mapped_column(ForeignKey("book_analyses.id"), index=True)
    canonical_key: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(30))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    parent_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    placements: Mapped[list] = mapped_column(JSON, default=list)
    sources: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    merge_target_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    base_matches: Mapped[list] = mapped_column(JSON, default=list)
    teacher_note: Mapped[str] = mapped_column(Text, default="")
    __table_args__ = (
        UniqueConstraint("analysis_id", "canonical_key"),
        CheckConstraint("kind in ('Chapter','Section','KnowledgePoint')"),
        CheckConstraint("status in ('pending','approved','rejected','merged')"),
    )


class BookRelation(Record, Base):
    __tablename__ = "book_relations"
    analysis_id: Mapped[str] = mapped_column(ForeignKey("book_analyses.id"), index=True)
    canonical_key: Mapped[str] = mapped_column(String(64))
    source_id: Mapped[str] = mapped_column(ForeignKey("book_nodes.id"))
    target_id: Mapped[str] = mapped_column(ForeignKey("book_nodes.id"))
    kind: Mapped[str] = mapped_column(String(30))
    reason: Mapped[str] = mapped_column(Text)
    sources: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    __table_args__ = (
        UniqueConstraint("analysis_id", "canonical_key"),
        CheckConstraint("kind in ('PREREQUISITE_OF','SIMILAR_TO')"),
        CheckConstraint("status in ('pending','approved','rejected','merged')"),
    )


class BookCall(Record, Base):
    """Pre-call budget reservation, provider usage and recoverable response checkpoint."""

    __tablename__ = "book_calls"
    batch_id: Mapped[str] = mapped_column(ForeignKey("book_batches.id"), index=True)
    attempt: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(30))
    request_hash: Mapped[str] = mapped_column(String(64))
    model: Mapped[str] = mapped_column(String(150))
    provider_request_id: Mapped[str] = mapped_column(String(200), default="")
    input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    usage_status: Mapped[str] = mapped_column(String(20), default="unknown")
    reserved_cny: Mapped[float] = mapped_column(Float)
    estimated_cny: Mapped[float | None] = mapped_column(Float, nullable=True)
    response: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_code: Mapped[str] = mapped_column(String(80), default="")
    __table_args__ = (UniqueConstraint("batch_id", "attempt"),)


class CoursePlan(Record, Base):
    __tablename__ = "course_plans"
    analysis_id: Mapped[str] = mapped_column(ForeignKey("book_analyses.id"), index=True)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    parent_plan_id: Mapped[str | None] = mapped_column(ForeignKey("course_plans.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    snapshot: Mapped[dict] = mapped_column(JSON)
    outline: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    model: Mapped[str] = mapped_column(String(150))
    provider: Mapped[str] = mapped_column(String(500))
    pricing: Mapped[dict] = mapped_column(JSON)
    claim_token: Mapped[str | None] = mapped_column(String(80), nullable=True)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error_code: Mapped[str] = mapped_column(String(100), default="")
    teacher_edits: Mapped[int] = mapped_column(Integer, default=0)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    confirmation_note: Mapped[str] = mapped_column(Text, default="")
    __table_args__ = (
        UniqueConstraint("created_by", "request_id"),
        CheckConstraint("status in ('queued','running','draft','failed','uncertain','confirmed')"),
    )


class CoursePlanCall(Record, Base):
    __tablename__ = "course_plan_calls"
    plan_id: Mapped[str] = mapped_column(ForeignKey("course_plans.id"), unique=True)
    status: Mapped[str] = mapped_column(String(30))
    request_hash: Mapped[str] = mapped_column(String(64))
    model: Mapped[str] = mapped_column(String(150))
    input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    usage_status: Mapped[str] = mapped_column(String(20), default="unknown")
    reserved_cny: Mapped[float] = mapped_column(Float)
    estimated_cny: Mapped[float | None] = mapped_column(Float, nullable=True)
    response: Mapped[str | None] = mapped_column(Text, nullable=True)
    provider_request_id: Mapped[str] = mapped_column(String(200), default="")
    error_code: Mapped[str] = mapped_column(String(100), default="")


class CourseBody(Record, Base):
    __tablename__ = "course_bodies"
    plan_id: Mapped[str] = mapped_column(ForeignKey("course_plans.id"), unique=True)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(30), default="draft")
    revision: Mapped[int] = mapped_column(Integer, default=0)
    snapshot: Mapped[dict] = mapped_column(JSON)
    model: Mapped[str] = mapped_column(String(150))
    provider: Mapped[str] = mapped_column(String(500))
    pricing: Mapped[dict] = mapped_column(JSON)
    review_note: Mapped[str] = mapped_column(Text, default="")
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BodySection(Record, Base):
    __tablename__ = "body_sections"
    body_id: Mapped[str] = mapped_column(ForeignKey("course_bodies.id"), index=True)
    section_id: Mapped[str] = mapped_column(String(80))
    position: Mapped[int] = mapped_column(Integer)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    content: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    coverage: Mapped[dict] = mapped_column(JSON, default=dict)
    example_tests: Mapped[list] = mapped_column(JSON, default=list)
    code_checks: Mapped[list] = mapped_column(JSON, default=list)
    active_generation_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    teacher_edits: Mapped[int] = mapped_column(Integer, default=0)
    last_edit: Mapped[dict] = mapped_column(JSON, default=dict)
    __table_args__ = (UniqueConstraint("body_id", "section_id"),)


class BodyJob(Record, Base):
    __tablename__ = "body_jobs"
    body_id: Mapped[str] = mapped_column(ForeignKey("course_bodies.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    selection: Mapped[dict] = mapped_column(JSON)
    __table_args__ = (UniqueConstraint("created_by", "request_id"),)


class BodyGeneration(Record, Base):
    __tablename__ = "body_generations"
    job_id: Mapped[str] = mapped_column(ForeignKey("body_jobs.id"), index=True)
    section_row_id: Mapped[str] = mapped_column(ForeignKey("body_sections.id"), index=True)
    base_revision: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    claim_token: Mapped[str | None] = mapped_column(String(80), nullable=True)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    request_hash: Mapped[str] = mapped_column(String(64), default="")
    response: Mapped[str | None] = mapped_column(Text, nullable=True)
    candidate: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    provider_request_id: Mapped[str] = mapped_column(String(200), default="")
    usage_status: Mapped[str] = mapped_column(String(20), default="unknown")
    reserved_cny: Mapped[float] = mapped_column(Float, default=0)
    estimated_cny: Mapped[float | None] = mapped_column(Float, nullable=True)
    error_code: Mapped[str] = mapped_column(String(100), default="")


class Classroom(Record, Base):
    __tablename__ = "classes"
    title: Mapped[str] = mapped_column(String(200))
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"))


class Enrollment(Record, Base):
    __tablename__ = "course_enrollments"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id"))
    __table_args__ = (UniqueConstraint("user_id", "class_id"),)


class GraphNode(Record, Base):
    __tablename__ = "graph_nodes"
    kind: Mapped[str] = mapped_column(String(40), index=True)
    name: Mapped[str] = mapped_column(String(200), index=True)
    chapter: Mapped[str] = mapped_column(String(80), default="", index=True)
    knowledge_type: Mapped[str] = mapped_column(String(30), default="概念")
    description: Mapped[str] = mapped_column(Text)
    source_type: Mapped[str] = mapped_column(String(60), default="general_c_demo")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=True)


class GraphEdge(Record, Base):
    __tablename__ = "graph_edges"
    source: Mapped[str] = mapped_column(ForeignKey("graph_nodes.id"), index=True)
    target: Mapped[str] = mapped_column(ForeignKey("graph_nodes.id"), index=True)
    kind: Mapped[str] = mapped_column(String(40), index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    __table_args__ = (UniqueConstraint("source", "target", "kind"), CheckConstraint("source != target"))


class Problem(Record, Base):
    __tablename__ = "problems"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    input_description: Mapped[str] = mapped_column(Text)
    output_description: Mapped[str] = mapped_column(Text)
    starter_code: Mapped[str] = mapped_column(Text)
    difficulty: Mapped[int] = mapped_column(Integer)
    time_limit: Mapped[float] = mapped_column(Float, default=2)
    memory_limit: Mapped[int] = mapped_column(Integer, default=128000)
    weights: Mapped[dict] = mapped_column(JSON, default=lambda: {"correctness": 1.0})
    source_type: Mapped[str] = mapped_column(String(60), default="general_c_demo")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=True)
    __table_args__ = (
        CheckConstraint("difficulty between 1 and 5"),
        CheckConstraint("time_limit > 0 and time_limit <= 10"),
        CheckConstraint("memory_limit >= 16000 and memory_limit <= 256000"),
    )


class ProblemDraft(Record, Base):
    """Private teacher authoring state; never exposed through student Problem DTOs."""

    __tablename__ = "problem_drafts"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    revision: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="draft")
    content: Mapped[dict] = mapped_column(JSON)
    base_problem_id: Mapped[str | None] = mapped_column(ForeignKey("problems.id"), nullable=True)
    published_problem_id: Mapped[str | None] = mapped_column(
        ForeignKey("problems.id"), unique=True, nullable=True
    )
    published_case_map: Mapped[list] = mapped_column(JSON, default=list)
    last_validation_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    create_request_id: Mapped[str] = mapped_column(String(80))
    create_hash: Mapped[str] = mapped_column(String(64))
    __table_args__ = (
        UniqueConstraint("created_by", "create_request_id"),
        CheckConstraint("status in ('draft','validating','validated','validation_failed','published')"),
        CheckConstraint("revision >= 0"),
    )


class ObjectiveQuestion(Record, Base):
    """Private objective content; published rows are immutable and student DTOs are projections."""

    __tablename__ = "objective_questions"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    question_type: Mapped[str] = mapped_column(String(20), index=True)
    status: Mapped[str] = mapped_column(String(20), default="draft")
    revision: Mapped[int] = mapped_column(Integer, default=0)
    content: Mapped[dict] = mapped_column(JSON)
    source_type: Mapped[str] = mapped_column(String(40), default="teacher_authored")
    create_request_id: Mapped[str] = mapped_column(String(120))
    create_hash: Mapped[str] = mapped_column(String(64))
    __table_args__ = (
        UniqueConstraint("created_by", "create_request_id"),
        CheckConstraint("question_type in ('single_choice','multiple_choice','true_false','fill_blank')"),
        CheckConstraint("status in ('draft','published')"),
        CheckConstraint("revision >= 0"),
    )


class ObjectiveAttempt(Record, Base):
    """Deterministic practice grade, independent of OJ submissions/mastery evidence."""

    __tablename__ = "objective_attempts"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("objective_questions.id"), index=True)
    question_revision: Mapped[int] = mapped_column(Integer)
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSON)
    __table_args__ = (
        UniqueConstraint("user_id", "request_id"),
        CheckConstraint("question_revision >= 0"),
    )


class ProblemValidation(Record, Base):
    """Judge0 verification report; never creates Submission or learner evidence."""

    __tablename__ = "problem_validations"
    draft_id: Mapped[str] = mapped_column(ForeignKey("problem_drafts.id"), index=True)
    requested_by: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    input_revision: Mapped[int] = mapped_column(Integer)
    input_fingerprint: Mapped[str] = mapped_column(String(64))
    runtime_fingerprint: Mapped[str] = mapped_column(String(64))
    judge_mode: Mapped[str] = mapped_column(String(20), default="judge0")
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    results: Mapped[list] = mapped_column(JSON, default=list)
    error_code: Mapped[str | None] = mapped_column(String(60), nullable=True)
    __table_args__ = (
        UniqueConstraint("draft_id", "request_id"),
        CheckConstraint("status in ('queued','running','passed','failed','service_error','stale')"),
        CheckConstraint("input_revision >= 0"),
    )


class CourseLearningProgress(Record, Base):
    """Per-learner reading cursor and confirmed read blocks for one published edition."""

    __tablename__ = "course_learning_progress"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    edition_id: Mapped[str] = mapped_column(ForeignKey("course_editions.id"), index=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    position: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    sections: Mapped[dict] = mapped_column(JSON, default=dict)
    last_write_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    last_write_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    __table_args__ = (
        UniqueConstraint("user_id", "course_id", "edition_id"),
        CheckConstraint("revision >= 0"),
    )


class TestCase(Record, Base):
    __tablename__ = "test_cases"
    problem_id: Mapped[str] = mapped_column(ForeignKey("problems.id"), index=True)
    stdin: Mapped[str] = mapped_column(Text)
    expected_output: Mapped[str] = mapped_column(Text)
    hidden: Mapped[bool] = mapped_column(Boolean, default=True)
    knowledge_ids: Mapped[list] = mapped_column(JSON, default=list)
    weight: Mapped[float] = mapped_column(Float, default=1)
    __table_args__ = (CheckConstraint("weight > 0"),)


class ProblemKnowledge(Record, Base):
    __tablename__ = "problem_knowledge_mappings"
    problem_id: Mapped[str] = mapped_column(ForeignKey("problems.id"), index=True)
    knowledge_id: Mapped[str] = mapped_column(ForeignKey("graph_nodes.id"))
    __table_args__ = (UniqueConstraint("problem_id", "knowledge_id"),)


class Project(Record, Base):
    __tablename__ = "projects"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    difficulty: Mapped[int] = mapped_column(Integer)
    cognitive_load: Mapped[int] = mapped_column(Integer)
    skills: Mapped[list] = mapped_column(JSON)
    recommendation_conditions: Mapped[dict] = mapped_column(JSON)
    rubric: Mapped[dict] = mapped_column(JSON)
    source_type: Mapped[str] = mapped_column(String(60), default="general_c_demo")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=True)
    __table_args__ = (CheckConstraint("difficulty between 1 and 5"), CheckConstraint("cognitive_load between 1 and 10"))


class ProjectKnowledge(Record, Base):
    __tablename__ = "project_knowledge_mappings"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    knowledge_id: Mapped[str] = mapped_column(ForeignKey("graph_nodes.id"))
    __table_args__ = (UniqueConstraint("project_id", "knowledge_id"),)


class ProjectProblem(Record, Base):
    __tablename__ = "project_problem_mappings"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    problem_id: Mapped[str] = mapped_column(ForeignKey("problems.id"))
    __table_args__ = (UniqueConstraint("project_id", "problem_id"),)


class Resource(Record, Base):
    __tablename__ = "learning_resources"
    knowledge_id: Mapped[str] = mapped_column(ForeignKey("graph_nodes.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    source_type: Mapped[str] = mapped_column(String(60), default="general_c_demo")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=True)


class Submission(Record, Base):
    __tablename__ = "submissions"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    problem_id: Mapped[str] = mapped_column(ForeignKey("problems.id"), index=True)
    code: Mapped[str] = mapped_column(Text)
    code_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    pass_ratio: Mapped[float | None] = mapped_column(Float, nullable=True)
    diagnostics: Mapped[list] = mapped_column(JSON, default=list)
    feedback: Mapped[dict] = mapped_column(JSON, default=dict)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    judge_mode: Mapped[str] = mapped_column(String(20), default="judge0")
    __table_args__ = (Index("ix_submission_user_code", "user_id", "problem_id", "code_hash"),)


class TestResult(Record, Base):
    __tablename__ = "submission_test_results"
    submission_id: Mapped[str] = mapped_column(ForeignKey("submissions.id"), index=True)
    test_case_id: Mapped[str] = mapped_column(ForeignKey("test_cases.id"))
    token: Mapped[str | None] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(80))
    passed: Mapped[bool] = mapped_column(Boolean)
    stdout: Mapped[str] = mapped_column(Text, default="")
    stderr: Mapped[str] = mapped_column(Text, default="")
    compile_output: Mapped[str] = mapped_column(Text, default="")
    time: Mapped[float | None] = mapped_column(Float, nullable=True)
    memory: Mapped[int | None] = mapped_column(Integer, nullable=True)
    __table_args__ = (UniqueConstraint("submission_id", "test_case_id"),)


class KnowledgeState(Record, Base):
    __tablename__ = "learner_knowledge_states"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    knowledge_id: Mapped[str] = mapped_column(ForeignKey("graph_nodes.id"))
    alpha: Mapped[float] = mapped_column(Float, default=1)
    beta: Mapped[float] = mapped_column(Float, default=1)
    observations: Mapped[int] = mapped_column(Integer, default=0)
    __table_args__ = (UniqueConstraint("user_id", "knowledge_id"), CheckConstraint("alpha >= 1 and beta >= 1"))


class MasteryEvidence(Record, Base):
    __tablename__ = "mastery_evidence"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    problem_id: Mapped[str] = mapped_column(ForeignKey("problems.id"))
    code_hash: Mapped[str] = mapped_column(String(64))
    submission_id: Mapped[str] = mapped_column(ForeignKey("submissions.id"))
    __table_args__ = (UniqueConstraint("user_id", "problem_id", "code_hash"),)


class TeachingDecision(Record, Base):
    __tablename__ = "teaching_decisions"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    problem_id: Mapped[str] = mapped_column(ForeignKey("problems.id"), index=True)
    event_key: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(20), default="queued")
    request: Mapped[dict] = mapped_column(JSON)
    context: Mapped[dict] = mapped_column(JSON)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(50), nullable=True)
    attempts: Mapped[list] = mapped_column(JSON, default=list)
    __table_args__ = (UniqueConstraint("user_id", "event_key"),)


class RouteProposal(Record, Base):
    __tablename__ = "route_proposals"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    event_key: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(20), default="queued")
    request: Mapped[dict] = mapped_column(JSON)
    context: Mapped[dict] = mapped_column(JSON)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(50), nullable=True)
    saved_path_id: Mapped[str | None] = mapped_column(ForeignKey("learning_paths.id"), nullable=True)
    failures: Mapped[list] = mapped_column(JSON, default=list)
    __table_args__ = (UniqueConstraint("user_id", "event_key"),)


class RouteAdjustment(Record, Base):
    __tablename__ = "route_adjustments"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    evidence_id: Mapped[str] = mapped_column(ForeignKey("mastery_evidence.id"), unique=True)
    base_path_id: Mapped[str] = mapped_column(ForeignKey("learning_paths.id"))
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    context: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(60), nullable=True)
    saved_path_id: Mapped[str | None] = mapped_column(ForeignKey("learning_paths.id"), nullable=True)
    attempts: Mapped[list] = mapped_column(JSON, default=list)


class LearningPath(Record, Base):
    __tablename__ = "learning_paths"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    goals: Mapped[list] = mapped_column(JSON)
    max_load: Mapped[int] = mapped_column(Integer, default=6)
    active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    planning: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class PathItem(Record, Base):
    __tablename__ = "learning_path_items"
    path_id: Mapped[str] = mapped_column(ForeignKey("learning_paths.id"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    task_type: Mapped[str] = mapped_column(String(30))
    target_id: Mapped[str] = mapped_column(String(80))
    title: Mapped[str] = mapped_column(String(200))
    reason: Mapped[str] = mapped_column(Text)
    knowledge_ids: Mapped[list] = mapped_column(JSON)
    prerequisites: Mapped[list] = mapped_column(JSON)
    evidence: Mapped[dict] = mapped_column(JSON)
    difficulty: Mapped[int] = mapped_column(Integer)
    completed: Mapped[bool] = mapped_column(Boolean, default=False)
    submission_id: Mapped[str | None] = mapped_column(ForeignKey("submissions.id"), nullable=True)
    __table_args__ = (UniqueConstraint("path_id", "position"),)


class ChatSession(Record, Base):
    __tablename__ = "chat_sessions"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    problem_id: Mapped[str | None] = mapped_column(ForeignKey("problems.id"), nullable=True)


class ChatMessage(Record, Base):
    __tablename__ = "chat_messages"
    session_id: Mapped[str] = mapped_column(ForeignKey("chat_sessions.id"), index=True)
    role: Mapped[str] = mapped_column(String(20))
    content: Mapped[str] = mapped_column(Text)
    mode: Mapped[str] = mapped_column(String(30))
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)


class TeachingActivity(Record, Base):
    """Formative tutoring state, deliberately separate from MasteryEvidence."""

    __tablename__ = "teaching_activities"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    problem_id: Mapped[str] = mapped_column(ForeignKey("problems.id"), index=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("chat_sessions.id"))
    event_key: Mapped[str] = mapped_column(String(64))
    code_hash: Mapped[str] = mapped_column(String(64))
    revision: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="active")
    state: Mapped[dict] = mapped_column(JSON, default=dict)
    busy_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__ = (UniqueConstraint("user_id", "event_key"),)


class TeachingStep(Record, Base):
    __tablename__ = "teaching_activity_steps"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    activity_id: Mapped[str] = mapped_column(ForeignKey("teaching_activities.id"), index=True)
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    revision: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="processing")
    record: Mapped[dict] = mapped_column(JSON)
    reply: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    __table_args__ = (
        UniqueConstraint("user_id", "request_id"),
        UniqueConstraint("activity_id", "revision"),
    )


class ProjectWork(Record, Base):
    __tablename__ = "project_works"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    artifact: Mapped[str] = mapped_column(Text)
    artifact_hash: Mapped[str] = mapped_column(String(64))
    rubric_snapshot: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default="pending_review")
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    review: Mapped[str] = mapped_column(Text, default="")
    reviewer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    __table_args__ = (
        UniqueConstraint("user_id", "project_id", "artifact_hash"),
        CheckConstraint("score is null or (score >= 0 and score <= 100)"),
    )


class AdaptiveLearningPlan(Record, Base):
    """Preferences and round only: no client-supplied completion or mastery."""

    __tablename__ = "adaptive_learning_plans"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    edition_id: Mapped[str] = mapped_column(ForeignKey("course_editions.id"), index=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    mode: Mapped[str] = mapped_column(String(20), default="checkpoint")
    round: Mapped[int] = mapped_column(Integer, default=1)
    preferred_level: Mapped[str] = mapped_column(String(20), default="auto")
    round_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__ = (
        UniqueConstraint("user_id", "course_id", "edition_id"),
        CheckConstraint("revision >= 0"),
        CheckConstraint("mode in ('checkpoint','spiral')"),
        CheckConstraint("round between 1 and 3"),
        CheckConstraint("preferred_level in ('auto','support')"),
    )


class TeachingTask(Record, Base):
    """Immutable teaching instructions; assessment facts remain in their source tables."""

    __tablename__ = "teaching_tasks"
    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id"), index=True)
    edition_id: Mapped[str] = mapped_column(ForeignKey("course_editions.id"), index=True)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    instruction: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String(30), default="knowledge_practice")
    knowledge: Mapped[list] = mapped_column(JSON)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    request_id: Mapped[str] = mapped_column(String(80))
    request_hash: Mapped[str] = mapped_column(String(64))
    __table_args__ = (
        UniqueConstraint("created_by", "request_id"),
        CheckConstraint("kind = 'knowledge_practice'"),
        CheckConstraint("revision >= 0"),
    )


class TeachingTaskRecipient(Record, Base):
    """A recipient snapshot bound to one enrollment epoch, not a duplicate grade."""

    __tablename__ = "teaching_task_recipients"
    task_id: Mapped[str] = mapped_column(ForeignKey("teaching_tasks.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    enrollment_id: Mapped[str] = mapped_column(String(80))
    __table_args__ = (UniqueConstraint("task_id", "user_id"),)


class TeachingTaskFollowUp(Record, Base):
    """A fixed error episode and teacher closure, never a duplicate assessment."""

    __tablename__ = "teaching_task_follow_ups"
    recipient_id: Mapped[str] = mapped_column(ForeignKey("teaching_task_recipients.id"), index=True)
    knowledge_id: Mapped[str] = mapped_column(String(80))
    trigger_kind: Mapped[str] = mapped_column(String(20))
    trigger_event_id: Mapped[str] = mapped_column(String(80))
    trigger_target_id: Mapped[str] = mapped_column(String(80))
    trigger_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    trigger_revision: Mapped[str] = mapped_column(String(100))
    revision: Mapped[int] = mapped_column(Integer, default=0)
    reviewed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    feedback: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_snapshot: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    review_request_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    review_request_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    __table_args__ = (
        UniqueConstraint("recipient_id", "knowledge_id"),
        CheckConstraint("trigger_kind in ('objective','programming')"),
        CheckConstraint("revision >= 0"),
    )
