"""Durable assessment-driven route adjustment outbox; learner evidence is unchanged."""

from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"


def upgrade():
    op.create_table(
        "route_adjustments",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("evidence_id", sa.String(80), sa.ForeignKey("mastery_evidence.id"), unique=True, nullable=False),
        sa.Column("base_path_id", sa.String(80), sa.ForeignKey("learning_paths.id"), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("context", sa.JSON, nullable=True),
        sa.Column("result", sa.JSON, nullable=True),
        sa.Column("error_code", sa.String(60), nullable=True),
        sa.Column("saved_path_id", sa.String(80), sa.ForeignKey("learning_paths.id"), nullable=True),
        sa.Column("attempts", sa.JSON, nullable=False),
    )
    op.create_index("ix_route_adjustments_user_id", "route_adjustments", ["user_id"])
    op.create_index("ix_route_adjustments_status", "route_adjustments", ["status"])


def downgrade():
    op.drop_table("route_adjustments")
