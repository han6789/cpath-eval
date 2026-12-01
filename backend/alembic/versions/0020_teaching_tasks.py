"""Durable teaching instructions and enrollment-bound recipient snapshots."""

from alembic import op
import sqlalchemy as sa

revision = "0020"
down_revision = "0019"


def upgrade():
    op.create_table(
        "teaching_tasks",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("edition_id", sa.String(80), sa.ForeignKey("course_editions.id"), nullable=False),
        sa.Column("class_id", sa.String(80), sa.ForeignKey("classes.id"), nullable=False),
        sa.Column("created_by", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("instruction", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("knowledge", sa.JSON(), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("request_id", sa.String(80), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.UniqueConstraint("created_by", "request_id"),
        sa.CheckConstraint("kind = 'knowledge_practice'"),
        sa.CheckConstraint("revision >= 0"),
    )
    for field in ("course_id", "edition_id", "class_id", "created_by"):
        op.create_index("ix_teaching_tasks_" + field, "teaching_tasks", [field])
    op.create_table(
        "teaching_task_recipients",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("task_id", sa.String(80), sa.ForeignKey("teaching_tasks.id"), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("enrollment_id", sa.String(80), nullable=False),
        sa.UniqueConstraint("task_id", "user_id"),
    )
    for field in ("task_id", "user_id"):
        op.create_index("ix_teaching_task_recipients_" + field, "teaching_task_recipients", [field])


def downgrade():
    op.drop_table("teaching_task_recipients")
    op.drop_table("teaching_tasks")
