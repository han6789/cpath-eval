"""Add formative teaching activities; no change to learner evidence or existing rows."""

from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"


def upgrade():
    op.create_table(
        "teaching_activities",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("problem_id", sa.String(80), sa.ForeignKey("problems.id"), nullable=False),
        sa.Column("session_id", sa.String(80), sa.ForeignKey("chat_sessions.id"), nullable=False),
        sa.Column("event_key", sa.String(64), nullable=False),
        sa.Column("code_hash", sa.String(64), nullable=False),
        sa.Column("revision", sa.Integer, nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("state", sa.JSON, nullable=False),
        sa.Column("busy_until", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("user_id", "event_key"),
    )
    for field in ("user_id", "problem_id"):
        op.create_index("ix_teaching_activities_" + field, "teaching_activities", [field])
    op.create_table(
        "teaching_activity_steps",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("activity_id", sa.String(80), sa.ForeignKey("teaching_activities.id"), nullable=False),
        sa.Column("request_id", sa.String(80), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("revision", sa.Integer, nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("record", sa.JSON, nullable=False),
        sa.Column("reply", sa.JSON, nullable=True),
        sa.UniqueConstraint("user_id", "request_id"),
        sa.UniqueConstraint("activity_id", "revision"),
    )
    for field in ("user_id", "activity_id"):
        op.create_index("ix_teaching_activity_steps_" + field, "teaching_activity_steps", [field])


def downgrade():
    op.drop_table("teaching_activity_steps")
    op.drop_table("teaching_activities")
