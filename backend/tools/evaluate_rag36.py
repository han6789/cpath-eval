"""Shared historical evaluation ledger/metrics/validation. Old ablation CLI is retired."""

from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import re
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))



def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def save(path, value):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    tmp.replace(path)


class BudgetExceeded(RuntimeError):
    pass


@contextmanager
def ledger_guard(path):
    """Short OS lock shared by all evaluation output directories/processes."""
    guard = path.with_suffix(path.suffix + ".guard")
    with guard.open("a+b") as handle:
        handle.seek(0, 2)
        if handle.tell() == 0:
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == "nt":
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


class Ledger:
    def __init__(self, path, dataset_hash, namespace=""):
        self.path = path
        self.namespace = namespace
        self.dataset_hash = dataset_hash
        with ledger_guard(path):
            if not path.exists():
                save(path, dict(budget_cny=3.0, dataset_hash=dataset_hash, historical_probe_allowance_cny=0.10, calls=[]))
            self.reload()

    def reload(self):
        self.data = json.loads(self.path.read_text(encoding="utf-8"))
        if self.data["dataset_hash"] != self.dataset_hash:
            raise ValueError("Dataset changed; preserve this ledger and audit its scope before evaluation")

    def used(self):
        return self.data["historical_probe_allowance_cny"] + sum(
            r.get("charge_cny", r["reserved_cny"]) for r in self.data["calls"]
        )

    def reserve(self, kind, key, cost):
        if not math.isfinite(cost) or cost < 0:
            raise ValueError("Invalid reservation")
        with ledger_guard(self.path):
            self.reload()
            return self._reserve(kind, f"{self.namespace}:{key}" if self.namespace else key, cost)

    def _reserve(self, kind, key, cost):
        if self.data.get("paid_calls_paused"):
            raise BudgetExceeded("Paid acceptance paused by user; no external call was made")
        if any(r["key"] == key for r in self.data["calls"]):
            raise RuntimeError(
                "Call already attempted; preserve receipt/checkpoint or explicitly audit before retry: " + key
            )
        if self.used() + cost > self.data["budget_cny"]:
            raise BudgetExceeded(f"Projected cumulative cost exceeds CNY{self.data['budget_cny']}; ask before another external call")
        row = dict(
            kind=kind,
            key=key,
            status="in_flight",
            reserved_cny=round(cost, 8),
            at=datetime.now(timezone.utc).isoformat(),
        )
        self.data["calls"].append(row)
        save(self.path, self.data)
        return row

    def settle(self, row, usage, cost):
        if not math.isfinite(cost) or cost < 0:
            raise ValueError("Invalid settlement")
        with ledger_guard(self.path):
            self.reload()
            current = next(r for r in self.data["calls"] if r["key"] == row["key"])
            current.update(status="reported" if usage is not None else "unknown_usage", usage=usage,
                           charge_cny=round(cost, 8) if usage is not None else current["reserved_cny"])
            row.update(current)
            save(self.path, self.data)


def metrics(ranked, relevance):
    grades = {r["chunk_id"]: r["grade"] for r in relevance if r["grade"] > 0}
    top = list(dict.fromkeys(ranked))
    recall = len(set(top[:5]) & grades.keys()) / len(grades) if grades else 0.0
    reciprocal = next((1 / (i + 1) for i, id in enumerate(top[:10]) if id in grades), 0.0)

    def dcg(values):
        return sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(values))

    ideal = dcg(sorted(grades.values(), reverse=True)[:10])
    return dict(
        recall_at_5=recall,
        mrr_at_10=reciprocal,
        ndcg_at_10=dcg([grades.get(id, 0) for id in top[:10]]) / ideal if ideal else 0.0,
    )


def validate_answer(raw, sources, relevance):
    data = json.loads(raw)
    if (
        set(data) != {"answer", "citations"}
        or not isinstance(data["answer"], str)
        or not isinstance(data["citations"], list)
    ):
        raise ValueError("invalid answer schema")
    excerpts = {s.chunk_id: s.excerpt for s in sources}
    relevant = {r["chunk_id"] for r in relevance if r["grade"] > 0}
    valid = []
    related = []
    for citation in data["citations"]:
        ok = (
            isinstance(citation, dict) and set(citation) == {"chunk_id", "quote"} and isinstance(citation["quote"], str)
        )
        ok = ok and 8 <= len(citation["quote"]) <= 400 and citation["quote"] in excerpts.get(citation["chunk_id"], "")
        valid.append(bool(ok))
        related.append(bool(ok and citation["chunk_id"] in relevant))
    return dict(
        answer=data["answer"],
        citations=data["citations"],
        citation_count=len(valid),
        valid_citations=sum(valid),
        relevant_citations=sum(related),
        citation_validity=sum(valid) / len(valid) if valid else None,
        citation_relevance=sum(related) / len(valid) if valid else None,
    )


def query_vector(settings, question, output, ledger, embed_fn=None):
    """One actual query vector per question, shared unchanged by all four schemes."""
    from app.adapters.embedding import embed, space
    from app.services.materials import embedding_query

    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", question["id"]):
        raise ValueError("Unsafe question identifier")
    folder = output / "vectors"
    folder.mkdir(exist_ok=True)
    path = folder / (question["id"] + ".json")
    text = embedding_query(question["question"])
    identity = dict(query_hash=digest(text), embedding_space=space(settings),
                    provider_hash=digest(settings.embedding_base_url.rstrip("/")))
    if path.exists():
        cached = json.loads(path.read_text(encoding="utf-8"))
        if any(cached.get(k) != v for k, v in identity.items()) or cached["vector_hash"] != digest(cached["vector"]):
            raise ValueError("Cached query vector identity changed; preserve experiment")
        return cached["vector"], cached["elapsed_ms"]
    call = ledger.reserve("embedding", question["id"] + "-embedding", (len(text.encode()) + 512) / 1_000_000)
    usage = []
    started = perf_counter()
    try:
        vector = (embed_fn or embed)(settings, [text], on_response=usage.append)[0]
    except Exception:
        ledger.settle(call, None, 0)
        raise
    elapsed = (perf_counter() - started) * 1000
    count = (usage[-1].get("usage") or {}).get("total_tokens") if usage else None
    ledger.settle(call, dict(total_tokens=count) if type(count) is int else None, (count or 0) / 1_000_000)
    save(path, dict(**identity, vector=vector, vector_hash=digest(vector), elapsed_ms=elapsed))
    return vector, elapsed


def main():
    raise SystemExit("旧 dense/hybrid 消融入口已退休。历史结果保留；正式知识引擎验收见 docs/KNOWLEDGE_ENGINE.md。")


if __name__ == "__main__":
    main()
