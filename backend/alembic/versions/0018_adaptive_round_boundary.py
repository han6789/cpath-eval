"""Persist round boundaries; preserve all prior assessment and progress facts."""

from alembic import op
import sqlalchemy as sa

revision = "0018"
down_revision = "0017"


def upgrade():
    op.add_column("adaptive_learning_plans", sa.Column("round_started_at", sa.DateTime(timezone=True), nullable=True))


def downgrade():
    op.drop_column("adaptive_learning_plans", "round_started_at")
