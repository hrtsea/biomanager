"""The formulation's links into BioManager's projects and notebook
(modules/fl): two columns on fl_formulation, added after the module's first
release, so an existing database gains them here rather than by a re-run
create_all() that a live one never does.
"""
from __future__ import annotations

import sqlalchemy as sa

from migrations.helpers import add_column

revision = "fl_0002_fl_links"
down_revision = "fl_0001_fl_core"
branch_labels = None
depends_on = None


def upgrade() -> None:
    add_column("fl_formulation", sa.Column("linked_folder_id", sa.Integer(), nullable=True))
    add_column("fl_formulation", sa.Column("linked_page_id", sa.Integer(), nullable=True))


def downgrade() -> None:
    pass
