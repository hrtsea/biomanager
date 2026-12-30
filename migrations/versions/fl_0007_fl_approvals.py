"""Approval chain and electronic signatures (modules/fl): fl_approval holds
one submission of a formulation, batch or test result for sign-off, with the
approver's decision, typed signature and timestamp. A record's current state
and its whole trail are read from its approval rows.
"""
from __future__ import annotations

from migrations.helpers import create_table

revision = "fl_0007_fl_approvals"
down_revision = "fl_0006_fl_test_results"
branch_labels = None
depends_on = None

def upgrade() -> None:
    create_table("fl_approval")

def downgrade() -> None:
    pass
