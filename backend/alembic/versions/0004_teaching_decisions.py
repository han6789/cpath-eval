"""Add advisory teaching decisions. Existing learning records are untouched."""

from alembic import op
import sqlalchemy as sa

revision = "0004"
down_revision = "0003"


def upgrade():
    op.create_table(
        "teaching_decisions",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("problem_id", sa.String(80), sa.ForeignKey("problems.id"), nullable=False),
        sa.Column("event_key", sa.String(64), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("request", sa.JSON, nullable=False),
        sa.Column("context", sa.JSON, nullable=False),
        sa.Column("result", sa.JSON, nullable=True),
        sa.Column("error_code", sa.String(50), nullable=True),
        sa.Column("attempts", sa.JSON, nullable=False),
        sa.UniqueConstraint("user_id", "event_key"),
    )
    op.create_index("ix_teaching_decisions_user_id", "teaching_decisions", ["user_id"])
    op.create_index("ix_teaching_decisions_problem_id", "teaching_decisions", ["problem_id"])


def downgrade():
    op.drop_table("teaching_decisions")
