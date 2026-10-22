"""Teacher rubric review for distinct integrated projects."""

from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"


def upgrade():
    op.create_table(
        "project_works",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("project_id", sa.String(80), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("artifact", sa.Text, nullable=False),
        sa.Column("artifact_hash", sa.String(64), nullable=False),
        sa.Column("rubric_snapshot", sa.JSON, nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("score", sa.Float, nullable=True),
        sa.Column("review", sa.Text, nullable=False),
        sa.Column("reviewer_id", sa.String(80), sa.ForeignKey("users.id"), nullable=True),
        sa.UniqueConstraint("user_id", "project_id", "artifact_hash"),
        sa.CheckConstraint("score is null or (score >= 0 and score <= 100)"),
    )
    op.create_index("ix_project_works_user_id", "project_works", ["user_id"])
    op.create_index("ix_project_works_project_id", "project_works", ["project_id"])


def downgrade():
    op.drop_table("project_works")
