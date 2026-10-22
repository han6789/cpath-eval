"""Initial schema, frozen metadata snapshot kept in this revision's sibling module."""

from alembic import op
from app.migration_schema_v1 import metadata

revision = "0001"
down_revision = None


def upgrade():
    metadata.create_all(op.get_bind())


def downgrade():
    metadata.drop_all(op.get_bind())
