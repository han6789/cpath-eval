"""Durable full-document teacher workspaces; published curriculum is unchanged."""

from alembic import op
import sqlalchemy as sa

revision = "0012"
down_revision = "0011"


def record():
    return [
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade():
    op.create_table(
        "book_analyses",
        *record(),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("created_by", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("request_id", sa.String(80), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=False),
        sa.Column("model", sa.String(150), nullable=False),
        sa.Column("provider", sa.String(500), nullable=False),
        sa.Column("pricing", sa.JSON(), nullable=False),
        sa.Column("budget_cny", sa.Float(), nullable=False),
        sa.Column("pause_reason", sa.String(200), nullable=False),
        sa.Column("review_note", sa.Text(), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("created_by", "request_id"),
        sa.CheckConstraint("status in ('queued','running','paused','needs_retry','awaiting_review','reviewed')"),
        sa.CheckConstraint("revision >= 0 and budget_cny > 0"),
    )
    op.create_index("ix_book_analyses_course_id", "book_analyses", ["course_id"])
    op.create_index("ix_book_analyses_status", "book_analyses", ["status"])
    op.create_table(
        "book_batches",
        *record(),
        sa.Column("analysis_id", sa.String(80), sa.ForeignKey("book_analyses.id"), nullable=False),
        sa.Column("document_id", sa.String(80), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("chunk_ids", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("claim_token", sa.String(80), nullable=True),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error_code", sa.String(80), nullable=False),
        sa.Column("result", sa.JSON(), nullable=True),
        sa.UniqueConstraint("analysis_id", "position"),
        sa.CheckConstraint("status in ('queued','running','succeeded','failed','uncertain')"),
    )
    op.create_index("ix_book_batches_analysis_id", "book_batches", ["analysis_id"])
    op.create_index("ix_book_batches_status", "book_batches", ["status"])
    op.create_table(
        "book_nodes",
        *record(),
        sa.Column("analysis_id", sa.String(80), sa.ForeignKey("book_analyses.id"), nullable=False),
        sa.Column("canonical_key", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("parent_id", sa.String(80), nullable=True),
        sa.Column("placements", sa.JSON(), nullable=False),
        sa.Column("sources", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("merge_target_id", sa.String(80), nullable=True),
        sa.Column("base_matches", sa.JSON(), nullable=False),
        sa.Column("teacher_note", sa.Text(), nullable=False),
        sa.UniqueConstraint("analysis_id", "canonical_key"),
        sa.CheckConstraint("kind in ('Chapter','Section','KnowledgePoint')"),
        sa.CheckConstraint("status in ('pending','approved','rejected','merged')"),
    )
    op.create_index("ix_book_nodes_analysis_id", "book_nodes", ["analysis_id"])
    op.create_table(
        "book_relations",
        *record(),
        sa.Column("analysis_id", sa.String(80), sa.ForeignKey("book_analyses.id"), nullable=False),
        sa.Column("canonical_key", sa.String(64), nullable=False),
        sa.Column("source_id", sa.String(80), sa.ForeignKey("book_nodes.id"), nullable=False),
        sa.Column("target_id", sa.String(80), sa.ForeignKey("book_nodes.id"), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("sources", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.UniqueConstraint("analysis_id", "canonical_key"),
        sa.CheckConstraint("kind in ('PREREQUISITE_OF','SIMILAR_TO')"),
        sa.CheckConstraint("status in ('pending','approved','rejected','merged')"),
    )
    op.create_index("ix_book_relations_analysis_id", "book_relations", ["analysis_id"])
    op.create_table(
        "book_calls",
        *record(),
        sa.Column("batch_id", sa.String(80), sa.ForeignKey("book_batches.id"), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("model", sa.String(150), nullable=False),
        sa.Column("provider_request_id", sa.String(200), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=True),
        sa.Column("output_tokens", sa.Integer(), nullable=True),
        sa.Column("usage_status", sa.String(20), nullable=False),
        sa.Column("reserved_cny", sa.Float(), nullable=False),
        sa.Column("estimated_cny", sa.Float(), nullable=True),
        sa.Column("response", sa.Text(), nullable=True),
        sa.Column("error_code", sa.String(80), nullable=False),
        sa.UniqueConstraint("batch_id", "attempt"),
    )
    op.create_index("ix_book_calls_batch_id", "book_calls", ["batch_id"])


def downgrade():
    for name in ["book_calls", "book_relations", "book_nodes", "book_batches", "book_analyses"]:
        op.drop_table(name)
