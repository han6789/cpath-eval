"""Keep answers readable while distinguishing verified quotations from model claims."""


def _fold_whitespace(text):
    folded, spans = [], []
    for index, char in enumerate(text):
        if char.isspace():
            if folded and folded[-1] == " ":
                spans[-1] = (spans[-1][0], index + 1)
                continue
            char = " "
        folded.append(char)
        spans.append((index, index + 1))
    return "".join(folded), spans


def literal_quote(quote, excerpt):
    """Only tolerate whitespace differences; return actual, contiguous source text."""
    if not 8 <= len(quote) <= 400:
        return None, "quote_length"
    if quote in excerpt:
        return quote, "exact"
    needle = _fold_whitespace(quote)[0].strip()
    haystack, spans = _fold_whitespace(excerpt)
    position = haystack.find(needle) if needle else -1
    if position >= 0:
        original = excerpt[spans[position][0]:spans[position + len(needle) - 1][1]]
        if 8 <= len(original) <= 400:
            return original, "normalized"
    return None, "text_mismatch"


def reconcile_citations(output, sources):
    """Remove unverifiable quotes, never attach invented text to a source card.

    Caller must still validate every non-citation policy, including original
    quotation text. The audit describes attribution, not answer correctness.
    """
    audit = dict(version="citation-verification.v1", status="not_requested",
                 exact_count=0, normalized_count=0, unverified_count=0, missing_count=0,
                 reasons=[])
    verified = []
    for citation in output.course_citations:
        source = sources.get(citation.chunk_id)
        quote, kind = literal_quote(citation.quote, source.excerpt) if source else (None, "unknown_source")
        if quote is None:
            audit["unverified_count"] += 1
            if kind not in audit["reasons"]:
                audit["reasons"].append(kind)
        else:
            audit[f"{kind}_count"] += 1
            verified.append(citation.model_copy(update={"quote": quote}))
    if output.course_answer_status == "used" and not output.course_citations:
        audit["missing_count"] = 1
        audit["reasons"].append("missing_citation")
    output.course_citations = verified
    if audit["unverified_count"] or audit["missing_count"]:
        audit["status"] = "partial" if verified else "unverified"
        if output.course_answer_status == "used" and not verified:
            output.course_answer_status = "insufficient"
    elif verified:
        audit["status"] = "verified"
    return audit
