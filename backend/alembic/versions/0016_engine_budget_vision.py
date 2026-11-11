"""Durable provider budget reservations and explicit visual-source provenance."""
from alembic import op
import sqlalchemy as sa

revision = "0016"
down_revision = "0015"


def upgrade():
    op.add_column("course_documents", sa.Column("parse_method", sa.String(20), nullable=False, server_default="local"))
    op.create_table("engine_budgets", sa.Column("id", sa.String(80), primary_key=True),
                    sa.Column("limit_micro", sa.Integer(), nullable=False),
                    sa.Column("reserved_micro", sa.Integer(), nullable=False),
                    sa.Column("charged_micro", sa.Integer(), nullable=False))
    op.create_table("engine_calls", sa.Column("id", sa.String(80), primary_key=True),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
                    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
                    sa.Column("budget_id", sa.String(80), sa.ForeignKey("engine_budgets.id"), nullable=False),
                    sa.Column("kind", sa.String(20), nullable=False), sa.Column("model", sa.String(150), nullable=False),
                    sa.Column("status", sa.String(20), nullable=False),
                    sa.Column("reserved_micro", sa.Integer(), nullable=False),
                    sa.Column("charged_micro", sa.Integer(), nullable=False), sa.Column("usage", sa.JSON(), nullable=False))
    op.create_index("ix_engine_calls_budget_id", "engine_calls", ["budget_id"])
    op.create_table("engine_graph_jobs", sa.Column("id", sa.String(80), primary_key=True),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
                    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
                    sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
                    sa.Column("created_by", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
                    sa.Column("scope", sa.String(20), nullable=False),
                    sa.Column("scope_key", sa.String(64), nullable=False),
                    sa.Column("status", sa.String(20), nullable=False), sa.Column("error", sa.String(300), nullable=False))
    op.create_index("ix_engine_graph_jobs_course_id", "engine_graph_jobs", ["course_id"])
    op.create_index("ix_engine_graph_jobs_scope_key", "engine_graph_jobs", ["scope_key"])


def downgrade():
    op.drop_table("engine_graph_jobs")
    op.drop_table("engine_calls")
    op.drop_table("engine_budgets")
    op.drop_column("course_documents", "parse_method")
