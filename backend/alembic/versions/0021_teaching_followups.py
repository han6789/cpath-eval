"""Fixed error episodes and immutable teacher closure snapshots."""

from alembic import op
import sqlalchemy as sa

revision = "0021"
down_revision = "0020"


def upgrade():
    op.create_table(
        "teaching_task_follow_ups",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recipient_id", sa.String(80), sa.ForeignKey("teaching_task_recipients.id"), nullable=False),
        sa.Column("knowledge_id", sa.String(80), nullable=False),
        sa.Column("trigger_kind", sa.String(20), nullable=False),
        sa.Column("trigger_event_id", sa.String(80), nullable=False),
        sa.Column("trigger_target_id", sa.String(80), nullable=False),
        sa.Column("trigger_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("trigger_revision", sa.String(100), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("reviewed_by", sa.String(80), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("feedback", sa.Text(), nullable=True),
        sa.Column("review_snapshot", sa.JSON(), nullable=True),
        sa.Column("review_request_id", sa.String(80), nullable=True),
        sa.Column("review_request_hash", sa.String(64), nullable=True),
        sa.UniqueConstraint("recipient_id", "knowledge_id"),
        sa.CheckConstraint("trigger_kind in ('objective','programming')"),
        sa.CheckConstraint("revision >= 0"),
    )
    op.create_index("ix_teaching_task_follow_ups_recipient_id", "teaching_task_follow_ups", ["recipient_id"])


def downgrade():
    op.drop_table("teaching_task_follow_ups")
