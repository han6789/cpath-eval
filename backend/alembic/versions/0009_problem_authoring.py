"""Add private problem drafts and Judge0 verification reports; formal problems stay untouched."""

from alembic import op
import sqlalchemy as sa

revision = "0009"
down_revision = "0008"


def record_columns():
    return [
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade():
    op.create_table(
        "problem_drafts",
        *record_columns(),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("created_by", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("base_problem_id", sa.String(80), sa.ForeignKey("problems.id"), nullable=True),
        sa.Column("published_problem_id", sa.String(80), sa.ForeignKey("problems.id"), unique=True, nullable=True),
        sa.Column("published_case_map", sa.JSON(), nullable=False),
        sa.Column("last_validation_id", sa.String(80), nullable=True),
        sa.Column("create_request_id", sa.String(80), nullable=False),
        sa.Column("create_hash", sa.String(64), nullable=False),
        sa.UniqueConstraint("created_by", "create_request_id"),
        sa.CheckConstraint("status in ('draft','validating','validated','validation_failed','published')"),
        sa.CheckConstraint("revision >= 0"),
    )
    op.create_index("ix_problem_drafts_course_id", "problem_drafts", ["course_id"])
    op.create_table(
        "problem_validations",
        *record_columns(),
        sa.Column("draft_id", sa.String(80), sa.ForeignKey("problem_drafts.id"), nullable=False),
        sa.Column("requested_by", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_id", sa.String(80), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("input_revision", sa.Integer(), nullable=False),
        sa.Column("input_fingerprint", sa.String(64), nullable=False),
        sa.Column("runtime_fingerprint", sa.String(64), nullable=False),
        sa.Column("judge_mode", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("results", sa.JSON(), nullable=False),
        sa.Column("error_code", sa.String(60), nullable=True),
        sa.UniqueConstraint("draft_id", "request_id"),
        sa.CheckConstraint("status in ('queued','running','passed','failed','service_error','stale')"),
        sa.CheckConstraint("input_revision >= 0"),
    )
    for field in ("draft_id", "requested_by", "status"):
        op.create_index("ix_problem_validations_" + field, "problem_validations", [field])


def downgrade():
    op.drop_table("problem_validations")
    op.drop_table("problem_drafts")
