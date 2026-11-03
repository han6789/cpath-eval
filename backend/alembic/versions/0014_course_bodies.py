"""Independent batch teaching bodies; existing editions remain unchanged."""

from alembic import op
import sqlalchemy as sa

revision = "0014"
down_revision = "0013"


def record():
    return [
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def col(name, typ, nullable=False, fk=None, unique=False):
    return sa.Column(name, typ, *([sa.ForeignKey(fk)] if fk else []), nullable=nullable, unique=unique)


def upgrade():
    op.create_table(
        "course_bodies",
        *record(),
        col("plan_id", sa.String(80), fk="course_plans.id", unique=True),
        col("course_id", sa.String(80), fk="courses.id"),
        col("created_by", sa.String(80), fk="users.id"),
        col("status", sa.String(30)),
        col("revision", sa.Integer()),
        col("snapshot", sa.JSON()),
        col("model", sa.String(150)),
        col("provider", sa.String(500)),
        col("pricing", sa.JSON()),
        col("review_note", sa.Text()),
        col("reviewed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_course_bodies_course_id", "course_bodies", ["course_id"])
    op.create_table(
        "body_sections",
        *record(),
        col("body_id", sa.String(80), fk="course_bodies.id"),
        col("section_id", sa.String(80)),
        col("position", sa.Integer()),
        col("revision", sa.Integer()),
        col("content", sa.JSON(), nullable=True),
        col("coverage", sa.JSON()),
        col("example_tests", sa.JSON()),
        col("code_checks", sa.JSON()),
        col("active_generation_id", sa.String(80), nullable=True),
        col("teacher_edits", sa.Integer()),
        col("last_edit", sa.JSON()),
        sa.UniqueConstraint("body_id", "section_id"),
    )
    op.create_index("ix_body_sections_body_id", "body_sections", ["body_id"])
    op.create_table(
        "body_jobs",
        *record(),
        col("body_id", sa.String(80), fk="course_bodies.id"),
        col("created_by", sa.String(80), fk="users.id"),
        col("request_id", sa.String(80)),
        col("request_hash", sa.String(64)),
        col("status", sa.String(30)),
        col("selection", sa.JSON()),
        sa.UniqueConstraint("created_by", "request_id"),
    )
    for name in ["body_id", "status"]:
        op.create_index(f"ix_body_jobs_{name}", "body_jobs", [name])
    op.create_table(
        "body_generations",
        *record(),
        col("job_id", sa.String(80), fk="body_jobs.id"),
        col("section_row_id", sa.String(80), fk="body_sections.id"),
        col("base_revision", sa.Integer()),
        col("status", sa.String(30)),
        col("claim_token", sa.String(80), nullable=True),
        col("lease_until", sa.DateTime(timezone=True), nullable=True),
        col("request_hash", sa.String(64)),
        col("response", sa.Text(), nullable=True),
        col("candidate", sa.JSON(), nullable=True),
        col("input_tokens", sa.Integer(), nullable=True),
        col("output_tokens", sa.Integer(), nullable=True),
        col("provider_request_id", sa.String(200)),
        col("usage_status", sa.String(20)),
        col("reserved_cny", sa.Float()),
        col("estimated_cny", sa.Float(), nullable=True),
        col("error_code", sa.String(100)),
    )
    for name in ["job_id", "section_row_id", "status"]:
        op.create_index(f"ix_body_generations_{name}", "body_generations", [name])


def downgrade():
    for name in ["body_generations", "body_jobs", "body_sections", "course_bodies"]:
        op.drop_table(name)
