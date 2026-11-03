"""Trace a course edition back to the reviewed course body it was imported from."""

from alembic import op
import sqlalchemy as sa

revision = "0015"
down_revision = "0014"


def upgrade():
    op.add_column("course_editions", sa.Column("source_body_id", sa.String(80), nullable=True))
    op.create_index("ix_course_editions_source_body_id", "course_editions", ["source_body_id"])


def downgrade():
    op.drop_index("ix_course_editions_source_body_id", table_name="course_editions")
    op.drop_column("course_editions", "source_body_id")
