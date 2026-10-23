"""Persist goal-route previews and path metadata without changing learning evidence."""

from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"


def upgrade():
    op.add_column("learning_paths", sa.Column("planning", sa.JSON, nullable=True))
    op.create_table(
        "route_proposals",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("event_key", sa.String(64), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("request", sa.JSON, nullable=False),
        sa.Column("context", sa.JSON, nullable=False),
        sa.Column("result", sa.JSON, nullable=True),
        sa.Column("error_code", sa.String(50), nullable=True),
        sa.Column("saved_path_id", sa.String(80), sa.ForeignKey("learning_paths.id"), nullable=True),
        sa.Column("failures", sa.JSON, nullable=False),
        sa.UniqueConstraint("user_id", "event_key"),
    )
    op.create_index("ix_route_proposals_user_id", "route_proposals", ["user_id"])


def downgrade():
    op.drop_table("route_proposals")
    op.drop_column("learning_paths", "planning")
