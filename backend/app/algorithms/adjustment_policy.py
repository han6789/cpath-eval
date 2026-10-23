"""Execution risk limits, not pedagogical mastery thresholds."""

from pydantic import BaseModel, Field


class AdjustmentPolicy(BaseModel):
    # One local addition/replacement, one adjacent move, or one proven redundant
    # task removal can run unattended. Larger changes require student consent.
    auto_max_operations: int = Field(default=2, ge=0, le=4)
    auto_max_insertions: int = Field(default=1, ge=0, le=2)
    auto_max_removals: int = Field(default=1, ge=0, le=2)
    auto_max_move_distance: int = Field(default=1, ge=0, le=3)
    auto_allow_projects: bool = False
