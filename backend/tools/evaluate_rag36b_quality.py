"""Paid, paired generation-only comparison on frozen real V4 retrieval inputs.

No reference answers/criteria are sent to the model. Human ratings remain NOT_RUN.
"""

import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.adapters.llm import LLMUnavailable, complete_with_usage  # noqa: E402
from app.adapters.llm_pricing import estimate_cny  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.services import answer_quality  # noqa: E402
from app.services.citation_policy import literal_quote  # noqa: E402
from app.services.materials import Source  # noqa: E402
from tools.evaluate_rag36 import Ledger, validate_answer  # noqa: E402
from tools.quality_budget import QualityLedger  # noqa: E402


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, value):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    temporary.replace(path)


def paired_messages(row, variant):
    messages = [dict(m) for m in row["generation_input"]["messages"]]
    if variant == "after":
        messages[0]["content"] += "\n" + answer_quality.PROMPT
    elif variant != "before":
        raise ValueError("unknown variant")
    return messages


def run(args):
    settings = get_settings()
    data_file = ROOT / "docs/stage36/evaluation-v4.json"
    dataset = ROOT / "backend/evaluation/rag36_questions.v1.json"
    baseline = read(data_file)
    dataset_hash = hashlib.sha256(dataset.read_bytes()).hexdigest()
    expected_model = args.model or baseline["model"]
    if baseline["dataset_hash"] != dataset_hash or settings.llm_model != expected_model:
        raise ValueError("Frozen dataset/model differs")
    if baseline["context_chars"] != 4500 or baseline["output_tokens"] != 1200:
        raise ValueError("Unexpected baseline budget")
    if not args.ledger.is_file():
        raise ValueError("Existing cumulative ledger is required; do not create/reset the budget")
    ledger_class = QualityLedger if settings.llm_model.startswith("deepseek") else Ledger
    ledger = ledger_class(args.ledger, dataset_hash, namespace=args.run_id)
    rows = [r for r in baseline["results"] if r["scheme"] == "hybrid_rerank_graph"]
    if len(rows) != 32:
        raise ValueError("Expected full frozen 32-question group")
    questions = {q["id"]: q for q in read(dataset)["questions"]}
    freeze = dict(dataset_sha256=dataset_hash, baseline_sha256=hashlib.sha256(data_file.read_bytes()).hexdigest(),
                  policy_sha256=hashlib.sha256(answer_quality.PROMPT.encode()).hexdigest(),
                  model=settings.llm_model, source_generation_model=baseline["model"],
                  provider=settings.llm_base_url, temperature=0.3,
                  max_output_tokens=1200, context_chars=4500, run_id=args.run_id,
                  independent_review_status="NOT_RUN", fresh_retrieval_calls=0)
    args.output.mkdir(parents=True, exist_ok=True)
    freeze_file = args.output / "conditions.json"
    if freeze_file.exists() and read(freeze_file) != freeze:
        raise ValueError("Conditions changed; preserve previous run and choose a new directory/run-id")
    save(freeze_file, freeze)
    results, failures = [], 0
    for row in rows[:args.limit]:
        qid = row["question_id"]
        variants = ["before", "after"]
        if int(hashlib.sha256(qid.encode()).hexdigest()[-1], 16) % 2:
            variants.reverse()
        for variant in variants:
            path = args.output / f"{qid}-{variant}.json"
            if path.exists():
                results.append(read(path))
                continue
            if not args.external:
                raise ValueError("New real calls require --external")
            messages = paired_messages(row, variant)
            payload = json.loads(messages[1]["content"])
            source_rows = payload["context"]["sources"]
            sources = [Source(chunk_id=s["chunk_id"], document_id="frozen", document_name="Essential_C.pdf",
                              course_id="frozen", page=None, chapter="", locator="frozen", excerpt=s["excerpt"],
                              similarity=0.0, document_revision="frozen") for s in source_rows]
            ceiling = estimate_cny(settings, len(json.dumps(messages, ensure_ascii=False).encode()), 1200)
            call = ledger.reserve("llm_quality", f"{qid}-{variant}", ceiling)
            record = dict(question_id=qid, variant=variant, generation_input=messages,
                          shared_context_sha256=hashlib.sha256(messages[1]["content"].encode()).hexdigest(),
                          retrieval_metrics=row["metrics"], teacher_review="NOT_RUN")
            try:
                receipt = complete_with_usage(settings, messages, json_output=True,
                                              max_output_tokens=1200, timeout_seconds=45)
                usage = receipt.usage
                charge = (estimate_cny(settings, usage["prompt_tokens"], usage["completion_tokens"])
                          if "prompt_tokens" in usage and "completion_tokens" in usage else None)
                ledger.settle(call, usage or None, charge or 0.0)
                record["usage"] = usage
                record["raw_response"] = receipt.text
                record["answer"] = validate_answer(receipt.text, sources, questions[qid]["relevance"])
                record["answer"]["whitespace_aligned_citations"] = sum(
                    any(s.chunk_id == c.get("chunk_id") and isinstance(c.get("quote"), str)
                        and literal_quote(c["quote"], s.excerpt)[0] is not None for s in sources)
                    for c in record["answer"]["citations"])
                failures = 0
            except LLMUnavailable as exc:
                usage = getattr(getattr(exc, "receipt", None), "usage", {})
                charge = (estimate_cny(settings, usage["prompt_tokens"], usage["completion_tokens"])
                          if "prompt_tokens" in usage and "completion_tokens" in usage else None)
                ledger.settle(call, usage or None, charge or 0.0)
                record.update(error=exc.code, usage=usage)
                failures += 1
            except (ValueError, TypeError, KeyError):
                # Transport has already been settled, including a rejected schema.
                record["error"] = "invalid_answer_schema"
                failures += 1
            save(path, record)
            results.append(record)
            print(qid, variant, "ERROR " + record["error"] if "error" in record else "returned", flush=True)
            if failures >= 2:
                raise RuntimeError("Two consecutive failures; stop without automatic paid retries")
    save(args.output / "results.json", dict(conditions=freeze, results=results,
                                           evaluation_status=dict(retrieval="REUSED_FROZEN",
                                                                  citation_support="NOT_RUN",
                                                                  teacher_correctness="NOT_RUN",
                                                                  teacher_readability="NOT_RUN")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--ledger", type=Path, required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--external", action="store_true")
    parser.add_argument("--model", help="Explicit paired model override; both fresh arms must use it")
    parser.add_argument("--limit", type=int, default=32, choices=range(1, 33))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    lock = args.output / ".running.lock"
    handle = lock.open("x", encoding="utf-8")
    try:
        run(args)
    finally:
        handle.close()
        lock.unlink()
