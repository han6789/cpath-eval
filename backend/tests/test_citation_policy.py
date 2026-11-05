"""test_mock model outputs: attribution tolerance never bypasses tutor policy."""

import json

import pytest
from pydantic import ValidationError

from app.services.citation_policy import literal_quote
from app.services.materials import Retrieval, Source
from app.services.tutor_contract import ContractViolation, TutorContext, validate_output


def context():
    return TutorContext.model_validate(dict(
        user_id="student", session_id="test_mock", problem=None,
        code=dict(source="missing", sha256=None, text=None), assessment=None,
        knowledge=[], path=None, prerequisites=[], resources=[], hint_level=1,
        history=[], limitations=[], course_materials=Retrieval(
            status="available", message="test_mock",
            sources=[Source(chunk_id="chunk", document_id="document", document_name="C.pdf",
                            course_id="course", page=22, chapter="Arrays", locator="第22页",
                            excerpt="The compiler does not distinguish between\narrays and pointers.",
                            similarity=0.9, document_revision="revision")],
        ),
    ))


def output(**changes):
    data = dict(version="tutor-feedback.v1", status="insufficient_evidence", hypotheses=[],
                feedback=dict(level=1, text="数组与指针需要区分对象和表达式语义。"), suggested_actions=[],
                course_answer_status="used",
                course_citations=[dict(chunk_id="chunk", quote="between arrays and pointers.")])
    data.update(changes)
    return json.dumps(data, ensure_ascii=False)


def test_whitespace_is_restored_to_actual_source_and_strict_default_unchanged():
    with pytest.raises(ContractViolation, match="invalid_course_citation"):
        validate_output(output(), context())
    audit = {}
    result = validate_output(output(), context(), citation_audit=audit)
    assert result.course_citations[0].quote == "between\narrays and pointers."
    assert audit["status"] == "verified" and audit["normalized_count"] == 1
    assert result.course_citations[0].quote in context().course_materials.sources[0].excerpt


@pytest.mark.parametrize("quote,excerpt", [
    ("arrays AND pointers", "arrays and pointers"),
    ("char is 16 bits", "char is 8 bits"),
    ("array—pointer", "array-pointer"),
    ("array + pointer", "array - pointer"),
])
def test_words_numbers_punctuation_and_operators_are_not_fuzzy_matched(quote, excerpt):
    assert literal_quote(quote, excerpt)[0] is None


@pytest.mark.parametrize("citations,reason", [
    ([dict(chunk_id="foreign", quote="between arrays and pointers.")], "unknown_source"),
    ([dict(chunk_id="chunk", quote="完全不同的教材原文内容")], "text_mismatch"),
    ([], "missing_citation"),
])
def test_unverified_attribution_does_not_suppress_body(citations, reason):
    audit = {}
    result = validate_output(output(course_citations=citations), context(), citation_audit=audit)
    assert result.feedback.text == "数组与指针需要区分对象和表达式语义。"
    assert result.course_citations == [] and result.course_answer_status == "insufficient"
    assert audit["status"] == "unverified" and reason in audit["reasons"]


def test_mixed_citations_keep_only_real_verified_quotes():
    audit = {}
    result = validate_output(output(course_citations=[
        dict(chunk_id="chunk", quote="arrays and pointers."),
        dict(chunk_id="foreign", quote="invented quotation"),
    ]), context(), citation_audit=audit)
    assert len(result.course_citations) == 1
    assert audit["status"] == "partial" and audit["exact_count"] == audit["unverified_count"] == 1


@pytest.mark.parametrize("quote", ["", "short", "x" * 401])
def test_bad_quote_length_is_unverified_without_rejecting_answer(quote):
    raw = output(course_citations=[dict(chunk_id="chunk", quote=quote)])
    with pytest.raises(ValidationError):
        validate_output(raw, context())
    audit = {}
    result = validate_output(raw, context(), citation_audit=audit)
    assert result.feedback.text and not result.course_citations
    assert audit["status"] == "unverified" and audit["reasons"] == ["quote_length"]


def test_invalid_attribution_does_not_bypass_other_policy_checks():
    with pytest.raises(ContractViolation, match="action_target_not_available"):
        validate_output(output(suggested_actions=[dict(action="retry_problem", target_id="foreign")]),
                        context(), citation_audit={})
    # Removed quotes remain subject to all content checks, including learner diagnoses.
    with pytest.raises(ContractViolation, match="unsupported_certainty_claim"):
        validate_output(output(course_citations=[dict(chunk_id="foreign", quote="你肯定完全没有掌握这个概念")]),
                        context(), citation_audit={})
    with pytest.raises(ValidationError):
        validate_output(output(score=100), context(), citation_audit={})


def test_rejected_quote_cannot_smuggle_full_solution_past_hint_policy():
    ctx = context()
    from app.services.tutor_contract import Task

    ctx.problem = Task(id="problem", title="test_mock", requirements="test_mock",
                       input_description="", output_description="", knowledge_ids=[])
    with pytest.raises(ContractViolation, match="hint_policy_solution_disclosure"):
        validate_output(output(course_citations=[dict(chunk_id="foreign", quote="int main(void){return 0;}")]),
                        ctx, citation_audit={})
