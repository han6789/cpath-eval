"""Add course documents and persistent vector chunks; existing records are untouched."""

from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"


def record_columns():
    return [
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade():
    op.create_table(
        "course_documents",
        *record_columns(),
        sa.Column("course_id", sa.String(80), sa.ForeignKey("courses.id"), nullable=False),
        sa.Column("owner_id", sa.String(80), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("original", sa.LargeBinary, nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("published", sa.Boolean, nullable=False),
        sa.Column("knowledge_ids", sa.JSON, nullable=False),
        sa.Column("embedding_space", sa.String(500), nullable=False),
        sa.Column("error", sa.Text, nullable=False),
        sa.Column("warnings", sa.JSON, nullable=False),
        sa.UniqueConstraint("course_id", "content_hash"),
    )
    op.create_index("ix_course_documents_course_id", "course_documents", ["course_id"])
    op.create_table(
        "document_chunks",
        *record_columns(),
        sa.Column("document_id", sa.String(80), sa.ForeignKey("course_documents.id"), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column("page", sa.Integer, nullable=True),
        sa.Column("chapter", sa.String(200), nullable=False),
        sa.Column("locator", sa.String(120), nullable=False),
        sa.Column("content", sa.Text, nullable=False),
        sa.Column("vector", sa.JSON, nullable=True),
        sa.UniqueConstraint("document_id", "position"),
    )
    op.create_index("ix_document_chunks_document_id", "document_chunks", ["document_id"])


def downgrade():
    op.drop_table("document_chunks")
    op.drop_table("course_documents")
