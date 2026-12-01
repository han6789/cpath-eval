"""Small-data learner model and item selection, independent of storage/providers.

This is an explicit policy model, not a fitted IRT instrument. Teacher difficulty
is a nominal ordinal prior; guessing/slip and the 21-day evidence half-life are
inspectable defaults which require calibration on consented longitudinal data.
The grid posterior retains uncertainty instead of presenting a point as mastery.
"""

import math
from datetime import timedelta, timezone

MODEL_VERSION = "nominal-bayes-grid.v1"
POLICY_NOTE = "基于题型、教师标注难度与间隔证据的估计；参数尚未用本课程数据校准，不作为成绩或掌握结论。"
HALF_LIFE_DAYS = 21
GRID = tuple(-4 + i / 10 for i in range(81))
DIFFICULTY = {1: -1.25, 2: -0.5, 3: 0.25, 4: 1.0, 5: 1.75}


def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def guessing(task):
    kind = task.get("question_kind")
    options = max(2, task.get("option_count", 2))
    if kind == "true_false":
        return 0.5
    if kind == "single_choice":
        return 1 / options
    if kind == "multiple_choice":
        return 1 / (2 ** options - 1)
    return 0.02 if task["kind"] == "objective" else 0.01


def probability(theta, task):
    g = guessing(task)
    sigmoid = 1 / (1 + math.exp(-(theta - DIFFICULTY[task["difficulty"]])))
    return g + (0.95 - g) * sigmoid


def _quantile(distribution, q):
    total = 0.0
    for theta, mass in zip(GRID, distribution, strict=True):
        total += mass
        if total >= q:
            return theta
    return GRID[-1]


def estimate(tasks, events, at):
    """Infer one concept from bounded, first-response-per-day facts.

    SQL supplies first daily responses and unique code hashes. Repeated items
    after a spacing interval carry 1/4 weight because answers have been exposed.
    Within-day repetition never enters this function. Multi-concept evidence
    shares its weight across its concept tags, rather than cloning full credit.
    """
    at = utc(at)
    by_key = {task["key"]: task for task in tasks}
    ordered = sorted((event for event in events if event["key"] in by_key),
                     key=lambda event: (utc(event["at"]), event["event_id"]))
    log_weights = [-theta * theta / (2 * 1.5 ** 2) for theta in GRID]
    seen, last_independent, retained = set(), {}, []
    effective = 0.0
    for event in ordered:
        task, key = by_key[event["key"]], event["key"]
        stamp = utc(event["at"])
        if stamp > at:
            continue
        # A second daily observation must be at least 24h apart (UTC dates alone
        # permit midnight bursts). The SQL reduction is still useful for bounds.
        if key in last_independent and stamp - last_independent[key] < timedelta(days=1):
            continue
        age_days = (at - stamp).total_seconds() / 86400
        independent = 1 if key not in seen and event.get("first_attempt", True) else 0.25
        weight = independent * 2 ** (-age_days / HALF_LIFE_DAYS) / max(1, len(task["knowledge_ids"]))
        effective += weight
        seen.add(key)
        last_independent[key] = stamp
        retained.append(event)
        for i, theta in enumerate(GRID):
            p = probability(theta, task)
            log_weights[i] += weight * math.log(p if event["passed"] else 1 - p)
    largest = max(log_weights)
    distribution = [math.exp(value - largest) for value in log_weights]
    total = sum(distribution)
    distribution = [value / total for value in distribution]
    mean = sum(theta * mass for theta, mass in zip(GRID, distribution, strict=True))
    # Reference performance uses a free-response difficulty-2 item so a binary
    # guessing floor is never labelled a concept's ability.
    reference = dict(kind="programming", difficulty=2)
    success = sum(probability(theta, reference) * mass for theta, mass in zip(GRID, distribution, strict=True))
    interval = [probability(_quantile(distribution, q), reference) for q in (0.05, 0.95)]
    last = retained[-1] if retained else None
    successes = len({event["key"] for event in retained if event["passed"]})
    last_at = utc(last["at"]) if last else None
    delay = 0 if last and not last["passed"] else (2, 7, 14, 30)[min(3, max(0, successes - 1))]
    due_at = last_at + timedelta(days=delay) if last_at else None
    due = bool(due_at and due_at <= at)
    state = ("unobserved" if not retained else "review_due" if due else
             "consolidating" if len(seen) >= 3 and interval[0] >= 0.55 else "developing")
    return {
        "model": MODEL_VERSION, "state": state, "estimate": round(success, 4) if retained else None,
        "interval": [round(value, 4) for value in interval] if retained else None,
        "confidence": "limited" if len(seen) < 3 or effective < 2.5 else "moderate",
        "effective_evidence": round(effective, 3), "independent_observations": len(retained),
        "distinct_items": len(seen), "formats": sorted({by_key[event["key"]].get("question_kind", "programming")
                                                        for event in retained}),
        "max_difficulty": max((by_key[event["key"]]["difficulty"] for event in retained), default=None),
        "last_evidence_at": last_at.isoformat() if last_at else None,
        "review_due_at": due_at.isoformat() if due_at else None, "review_due": due,
        "note": POLICY_NOTE,
        # Kept server-side for item selection; caller removes before serializing.
        "_distribution": distribution, "_mean": mean,
        # Follow-up decisions must use the same 24h-filtered observations as the
        # posterior, never the daily SQL candidates which may still be too close.
        "_retained_events": retained,
    }


def rank_tasks(tasks, ability, target, *, require_fresh=False):
    """Balance a target success rate with posterior information and fresh checks.

    Information is posterior predictive variance, not raw nominal difficulty.
    A known failed item is useful for review but unattempted items provide better
    diagnostic coverage. Ties use stable task IDs for reproducible projections.
    """
    ranked = []
    distribution = ability["_distribution"]
    for task in tasks:
        probabilities = [probability(theta, task) for theta in GRID]
        predicted = sum(p * mass for p, mass in zip(probabilities, distribution, strict=True))
        information = sum((p - predicted) ** 2 * mass for p, mass in zip(probabilities, distribution, strict=True))
        novelty = 0.08 if task["latest_status"] == "unattempted" else 0
        retry = 0.06 if task["latest_status"] == "retry" else 0
        complete_penalty = 0.2 if task.get("round_passed", task["status"] == "passed") else 0
        # Every round needs a new response, but an old pass still predicts ability.
        if require_fresh and not task.get("round_passed"):
            complete_penalty = 0
        utility = -abs(predicted - target) + 2 * information + novelty + retry - complete_penalty
        reason = ("复习最近遇到困难的检查" if task["latest_status"] == "retry" else
                  "补充未作答题目的独立证据" if task["latest_status"] == "unattempted" else "间隔复习已做检查")
        ranked.append((utility, task["id"], {**task, "predicted_success": round(predicted, 4),
            "selection_reason": reason, "information": round(information, 4)}))
    return [task for _, _, task in sorted(ranked, key=lambda value: (-value[0], value[1]))]


def public_estimate(ability):
    return {key: value for key, value in ability.items() if not key.startswith("_")}
