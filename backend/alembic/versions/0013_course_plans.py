"""Persist teacher course outlines and their provider receipts."""

from alembic import op
import sqlalchemy as sa

revision = "0013"
down_revision = "0012"


def record():
    return [
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade():
    op.create_table(
        "course_plans",
        *record(),
        sa.Column("analysis_id", sa.String(80), sa.ForeignKey("book_analyses.id"), nullable=False),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("created_by", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_id", sa.String(80), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("parent_plan_id", sa.String(80), sa.ForeignKey("course_plans.id"), nullable=True),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=False),
        sa.Column("outline", sa.JSON(), nullable=True),
        sa.Column("model", sa.String(150), nullable=False),
        sa.Column("provider", sa.String(500), nullable=False),
        sa.Column("pricing", sa.JSON(), nullable=False),
        sa.Column("claim_token", sa.String(80), nullable=True),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error_code", sa.String(100), nullable=False),
        sa.Column("teacher_edits", sa.Integer(), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("confirmation_note", sa.Text(), nullable=False),
        sa.UniqueConstraint("created_by", "request_id"),
        sa.CheckConstraint("status in ('queued','running','draft','failed','uncertain','confirmed')"),
    )
    for column in ["analysis_id", "course_id", "status"]:
        op.create_index(f"ix_course_plans_{column}", "course_plans", [column])
    op.create_table(
        "course_plan_calls",
        *record(),
        sa.Column("plan_id", sa.String(80), sa.ForeignKey("course_plans.id"), nullable=False, unique=True),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("model", sa.String(150), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=True),
        sa.Column("output_tokens", sa.Integer(), nullable=True),
        sa.Column("usage_status", sa.String(20), nullable=False),
        sa.Column("reserved_cny", sa.Float(), nullable=False),
        sa.Column("estimated_cny", sa.Float(), nullable=True),
        sa.Column("response", sa.Text(), nullable=True),
        sa.Column("provider_request_id", sa.String(200), nullable=False),
        sa.Column("error_code", sa.String(100), nullable=False),
    )


def downgrade():
    op.drop_table("course_plan_calls")
    op.drop_table("course_plans")
