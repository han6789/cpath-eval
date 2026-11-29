"""Private incomplete lesson working drafts; no changes to curriculum snapshots."""

from alembic import op
import sqlalchemy as sa

revision = "0019"
down_revision = "0018"


def upgrade():
    op.create_table(
        "lesson_working_drafts",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("edition_id", sa.String(80), sa.ForeignKey("course_editions.id"), nullable=False),
        sa.Column("section_id", sa.String(80), nullable=False),
        sa.Column("author_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("base_edition_revision", sa.Integer(), nullable=False),
        sa.Column("base_content_revision", sa.Integer(), nullable=False),
        sa.Column("editor_state", sa.JSON(), nullable=False),
        sa.Column("deleted", sa.Boolean(), nullable=False),
        sa.Column("last_write_id", sa.String(80), nullable=False),
        sa.Column("last_write_hash", sa.String(64), nullable=False),
        sa.UniqueConstraint("course_id", "edition_id", "section_id", "author_id"),
        sa.CheckConstraint("revision >= 1"),
        sa.CheckConstraint("base_edition_revision >= 0 and base_content_revision >= 0"),
    )
    for field in ("course_id", "edition_id", "author_id"):
        op.create_index("ix_lesson_working_drafts_" + field, "lesson_working_drafts", [field])


def downgrade():
    op.drop_table("lesson_working_drafts")
