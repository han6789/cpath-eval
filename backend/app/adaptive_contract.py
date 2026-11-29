"""Student-owned adaptive preferences; assessment facts remain server-owned."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.course_contract import StableId


class AdaptivePlanWrite(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    edition_id: StableId
    revision: int = Field(ge=0)
    mode: Literal["checkpoint", "spiral"]
    preferred_level: Literal["auto", "support"] = "auto"
    action: Literal["save", "advance"] = "save"
