"""Model-selected pedagogy; validated references; no executable model commands."""

from typing import Literal
from pydantic import Field, model_validator
from .tutor_contract import Contract, CourseCitation, ContractViolation


class DecisionRequest(Contract):
    version: Literal["teaching-request.v1"] = "teaching-request.v1"
    problem_id: str = Field(min_length=1, max_length=80)
    current_code: str | None = Field(default=None, max_length=30000)
    submission_id: str | None = Field(default=None, max_length=80)
    expected_path_id: str | None = Field(default=None, max_length=80)
    intent: Literal["adaptive", "debugging", "concept", "prerequisite_review"] = "adaptive"
    question: str = Field(default="请根据我的实际学习状态建议下一步。", min_length=1, max_length=1000)


class Difficulty(Contract):
    statement: str = Field(min_length=1, max_length=400)
    certainty: Literal["hypothesis"]
    confidence: float = Field(ge=0, lt=1, allow_inf_nan=False)


class Help(Contract):
    needed: bool
    method: Literal["none", "debugging_question", "concept_explanation", "prerequisite_review", "diagnostic_prompt"]
    hint_level: int = Field(ge=0, le=3)
    reason: str = Field(min_length=1, max_length=400)

    @model_validator(mode="after")
    def consistent(self):
        if self.needed != (self.method != "none") or self.needed != (self.hint_level > 0):
            raise ValueError("帮助方式与提示等级不一致")
        return self


class NextAction(Contract):
    intent: Literal["continue", "review", "diagnose", "advance", "ask_teacher"]
    candidate_id: str | None
    reason: str = Field(min_length=1, max_length=500)


class PathAdvice(Contract):
    recommended: bool
    reason: str = Field(min_length=1, max_length=400)


class DecisionOutput(Contract):
    version: Literal["teaching-decision.v1"]
    status: Literal["supported", "insufficient_evidence"]
    difficulty: Difficulty | None
    evidence_ids: list[str] = Field(max_length=8, description="Only recent_assessments[].public_results[].id")
    knowledge_ids: list[str] = Field(min_length=1, max_length=8)
    help: Help
    next_action: NextAction
    path_adjustment: PathAdvice
    rationale: str = Field(min_length=1, max_length=800)
    course_citations: list[CourseCitation] = Field(max_length=3)


def validate_decision(raw, context):
    output = DecisionOutput.model_validate_json(raw, strict=True)
    kids = {k["id"] for k in context["learner"]["knowledge"]}
    evidence = {r["id"] for a in context["recent_assessments"] for r in a["public_results"]}
    if not set(output.knowledge_ids) <= kids or not set(output.evidence_ids) <= evidence:
        raise ContractViolation("invalid_evidence_reference")
    if output.status == "supported" and not output.evidence_ids:
        raise ContractViolation("insufficient_assessment_evidence")
    if output.difficulty and (not output.evidence_ids or output.status != "supported"):
        raise ContractViolation("unsupported_diagnosis")
    choices = {c["id"]: c for c in context["candidates"]}
    action = output.next_action
    candidate = choices.get(action.candidate_id)
    if action.intent == "ask_teacher":
        if action.candidate_id is not None:
            raise ContractViolation("invalid_teacher_action")
    elif not candidate or action.intent not in candidate["allowed_intents"]:
        raise ContractViolation("illegal_candidate")
    if candidate and not set(candidate["knowledge_ids"]) & set(output.knowledge_ids):
        raise ContractViolation("unrelated_candidate")
    sources = {s["chunk_id"]: s for s in context["course_materials"]["sources"]}
    for cite in output.course_citations:
        if cite.chunk_id not in sources or cite.quote not in sources[cite.chunk_id]["excerpt"]:
            raise ContractViolation("invalid_course_citation")
    if (
        candidate
        and candidate["kind"] == "material"
        and candidate["target_id"] not in {c.chunk_id for c in output.course_citations}
    ):
        raise ContractViolation("material_requires_citation")
    return output
