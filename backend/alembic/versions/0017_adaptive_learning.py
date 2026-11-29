"""Version-isolated adaptive preferences, without inferred or seeded grades."""

from alembic import op
import sqlalchemy as sa

revision = "0017"
down_revision = "0016"


def upgrade():
    op.create_table(
        "adaptive_learning_plans",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("edition_id", sa.String(80), sa.ForeignKey("course_editions.id"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(20), nullable=False),
        sa.Column("round", sa.Integer(), nullable=False),
        sa.Column("preferred_level", sa.String(20), nullable=False),
        sa.UniqueConstraint("user_id", "course_id", "edition_id"),
        sa.CheckConstraint("revision >= 0"),
        sa.CheckConstraint("mode in ('checkpoint','spiral')"),
        sa.CheckConstraint("round between 1 and 3"),
        sa.CheckConstraint("preferred_level in ('auto','support')"),
    )
    for field in ("user_id", "course_id", "edition_id"):
        op.create_index("ix_adaptive_learning_plans_" + field, "adaptive_learning_plans", [field])


def downgrade():
    op.drop_table("adaptive_learning_plans")
