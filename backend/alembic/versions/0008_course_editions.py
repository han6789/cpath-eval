"""Add reviewed curriculum snapshots. Existing catalogs and learner rows are untouched."""

from alembic import op
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"


def record_columns():
    return [
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade():
    op.create_table(
        "course_editions",
        *record_columns(),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("author_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("base_id", sa.String(80), sa.ForeignKey("course_editions.id")),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("origin", sa.String(30), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("reviewed_fingerprint", sa.String(64)),
        sa.Column("published_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("course_id", "number"),
        sa.CheckConstraint("status in ('draft','in_review','approved','rejected','published')"),
    )
    op.create_index("ix_course_editions_course_id", "course_editions", ["course_id"])
    op.create_table(
        "course_publications",
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), primary_key=True),
        sa.Column("edition_id", sa.String(80), sa.ForeignKey("course_editions.id"), nullable=False),
    )
    op.create_table(
        "course_reviews",
        *record_columns(),
        sa.Column("edition_id", sa.String(80), sa.ForeignKey("course_editions.id"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("reviewer_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("approved", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.UniqueConstraint("edition_id", "revision"),
    )
    op.create_index("ix_course_reviews_edition_id", "course_reviews", ["edition_id"])


def downgrade():
    op.drop_table("course_reviews")
    op.drop_table("course_publications")
    op.drop_table("course_editions")
