"""Add private objective questions and deterministic attempts; preserve OJ tables."""

from alembic import op
import sqlalchemy as sa

revision = "0011"
down_revision = "0010"


def upgrade():
    op.create_table(
        "objective_questions",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("created_by", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("question_type", sa.String(20), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("source_type", sa.String(40), nullable=False),
        sa.Column("create_request_id", sa.String(120), nullable=False),
        sa.Column("create_hash", sa.String(64), nullable=False),
        sa.UniqueConstraint("created_by", "create_request_id"),
        sa.CheckConstraint("question_type in ('single_choice','multiple_choice','true_false','fill_blank')"),
        sa.CheckConstraint("status in ('draft','published')"),
        sa.CheckConstraint("revision >= 0"),
    )
    op.create_index("ix_objective_questions_course_id", "objective_questions", ["course_id"])
    op.create_index("ix_objective_questions_question_type", "objective_questions", ["question_type"])
    op.create_table(
        "objective_attempts",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("question_id", sa.String(80), sa.ForeignKey("objective_questions.id"), nullable=False),
        sa.Column("question_revision", sa.Integer(), nullable=False),
        sa.Column("request_id", sa.String(80), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.UniqueConstraint("user_id", "request_id"),
        sa.CheckConstraint("question_revision >= 0"),
    )
    op.create_index("ix_objective_attempts_user_id", "objective_attempts", ["user_id"])
    op.create_index("ix_objective_attempts_question_id", "objective_attempts", ["question_id"])


def downgrade():
    op.drop_table("objective_attempts")
    op.drop_table("objective_questions")
