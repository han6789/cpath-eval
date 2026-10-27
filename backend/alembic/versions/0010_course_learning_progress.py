"""Add per-learner course reading progress; formal content and evidence stay untouched."""

from alembic import op
import sqlalchemy as sa

revision = "0010"
down_revision = "0009"


def upgrade():
    op.create_table(
        "course_learning_progress",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("edition_id", sa.String(80), sa.ForeignKey("course_editions.id"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("position", sa.JSON(), nullable=True),
        sa.Column("sections", sa.JSON(), nullable=False),
        sa.Column("last_write_id", sa.String(80), nullable=True),
        sa.Column("last_write_hash", sa.String(64), nullable=True),
        sa.UniqueConstraint("user_id", "course_id", "edition_id"),
        sa.CheckConstraint("revision >= 0"),
    )
    for field in ("user_id", "course_id", "edition_id"):
        op.create_index("ix_course_learning_progress_" + field, "course_learning_progress", [field])


def downgrade():
    op.drop_table("course_learning_progress")
