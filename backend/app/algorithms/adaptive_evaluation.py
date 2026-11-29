"""Offline, chronological prediction checks; never a teaching-effect estimate.

Input is a deliberately curated scalar export, not a business database. Each
scope fixes a course/edition and each task fixes one revision. Multi-concept
items contribute shared evidence but are not scored: production ranks an item
within a concept and has no joint multi-concept probability to evaluate.
"""

import json
import math
from collections import defaultdict
from datetime import timedelta
from itertools import groupby
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from app.algorithms import adaptive

SCHEMA_VERSION = "adaptive-evaluation.v1"
MAX_INPUT_BYTES = 32 * 1024 * 1024
OpaqueKey = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$")]
Fingerprint = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


class EvaluationInputError(ValueError):
    """A sanitized diagnostic which never includes an input value."""


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Task(StrictInput):
    key: OpaqueKey
    revision_key: OpaqueKey
    kind: Literal["objective", "programming"]
    question_kind: Literal["single_choice", "multiple_choice", "true_false", "fill_blank"] | None = None
    option_count: int = Field(default=2, ge=2, le=20)
    difficulty: int = Field(ge=1, le=5)
    knowledge_keys: list[OpaqueKey] = Field(min_length=1, max_length=100)

    def model_task(self):
        task = dict(key=self.key, kind=self.kind, option_count=self.option_count,
                    difficulty=self.difficulty, knowledge_ids=self.knowledge_keys)
        if self.question_kind is not None:
            task["question_kind"] = self.question_kind
        return task


class Observation(StrictInput):
    event_key: OpaqueKey
    learner_key: OpaqueKey
    task_key: OpaqueKey
    revision_key: OpaqueKey
    at: AwareDatetime
    passed: bool
    first_attempt: bool
    code_fingerprint: Fingerprint | None = None

    def model_event(self):
        return dict(key=self.task_key, event_id=self.event_key, at=adaptive.utc(self.at),
                    passed=self.passed, first_attempt=self.first_attempt)


class Scope(StrictInput):
    course_key: OpaqueKey
    edition_key: OpaqueKey
    tasks: list[Task] = Field(min_length=1, max_length=5000)
    events: list[Observation] = Field(max_length=50000)


class EvaluationInput(StrictInput):
    schema_version: Literal["adaptive-evaluation.v1"]
    data_source: Literal["test_mock", "authorized_anonymized"]
    evaluation_start: AwareDatetime
    scopes: list[Scope] = Field(min_length=1, max_length=100)


def load_input(raw: str) -> EvaluationInput:
    """Reject unknown fields, duplicate JSON keys and unsafe/ambiguous facts.

Identifiers are opaque pseudonyms, not a proof of anonymity or permission.
All errors omit supplied values, including unknown field names and JSON text.
"""
    if len(raw.encode("utf-8")) > MAX_INPUT_BYTES:
        raise EvaluationInputError("input exceeds 32 MiB")

    def unique_pairs(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise EvaluationInputError("duplicate JSON field")
            result[key] = value
        return result

    try:
        json.loads(raw, object_pairs_hook=unique_pairs)
    except EvaluationInputError:
        raise
    except (ValueError, RecursionError):
        # Integer conversion limits can raise plain ValueError during JSON decoding.
        raise EvaluationInputError("invalid JSON document") from None
    try:
        data = EvaluationInput.model_validate_json(raw)
    except RecursionError:
        raise EvaluationInputError("invalid JSON document") from None
    except ValidationError as error:
        allowed = set().union(*(model.model_fields for model in
                                (EvaluationInput, Scope, Task, Observation)))
        paths = [".".join(str(part) if isinstance(part, int) or part in allowed else "<field>"
                          for part in issue["loc"]) or "document"
                 for issue in error.errors(include_input=False, include_context=False)[:5]]
        raise EvaluationInputError("invalid fields: " + ", ".join(paths)) from None
    _validate_facts(data)
    return data


def _validate_facts(data):
    scopes = set()
    for scope_index, scope in enumerate(data.scopes):
        location = f"scopes.{scope_index}"
        scope_key = scope.course_key, scope.edition_key
        if scope_key in scopes:
            raise EvaluationInputError(location + ": duplicate course/edition scope")
        scopes.add(scope_key)
        tasks = {}
        for index, task in enumerate(scope.tasks):
            if task.key in tasks or len(set(task.knowledge_keys)) != len(task.knowledge_keys):
                raise EvaluationInputError(f"{location}.tasks.{index}: duplicate task or concept")
            if (task.kind == "objective") != (task.question_kind is not None):
                raise EvaluationInputError(f"{location}.tasks.{index}: question kind does not match task kind")
            if task.kind == "objective" and len(task.knowledge_keys) > 30:
                raise EvaluationInputError(f"{location}.tasks.{index}: objective items support at most 30 concepts")
            tasks[task.key] = task
        event_keys, previous, fingerprints = set(), {}, set()
        indexed = sorted(enumerate(scope.events), key=lambda pair: (pair[1].at, pair[1].event_key))
        for index, event in indexed:
            prefix = f"{location}.events.{index}: "
            task = tasks.get(event.task_key)
            if task is None or task.revision_key != event.revision_key:
                raise EvaluationInputError(prefix + "unknown task or mismatched fixed revision")
            if event.event_key in event_keys:
                raise EvaluationInputError(prefix + "duplicate event")
            event_keys.add(event.event_key)
            is_programming = task.kind == "programming"
            if is_programming != (event.code_fingerprint is not None):
                raise EvaluationInputError(prefix + "code fingerprint required only for programming")
            pair = event.learner_key, event.task_key
            stamp = adaptive.utc(event.at)
            last = previous.get(pair)
            if last and (event.first_attempt or stamp - last < timedelta(days=1) or stamp.date() == last.date()):
                raise EvaluationInputError(prefix + "facts must be first daily responses spaced at least 24h apart")
            previous[pair] = stamp
            fingerprint = (*pair, event.code_fingerprint)
            if is_programming and fingerprint in fingerprints:
                raise EvaluationInputError(prefix + "duplicate programming response fingerprint")
            fingerprints.add(fingerprint)


def _window(history, at):
    """Apply a 180-day/32-fact cap to the supplied, already spaced facts.

    This is a model-input diagnostic, not SQL replay: production caps daily
    candidates before estimate's 24h filter, while this input excludes bursts.
    """
    counts, retained = defaultdict(int), []
    for event in reversed(history):
        if event["at"] < at - timedelta(days=180):
            continue
        if counts[event["key"]] < 32:
            retained.append(event)
            counts[event["key"]] += 1
    return list(reversed(retained))


def _metrics(rows):
    if not rows:
        return {"count": 0, "brier": None, "log_loss": None, "ece": None,
                "learner_scope_macro": None, "calibration": []}
    bins = [[] for _ in range(10)]
    learners = defaultdict(list)
    for learner, predicted, passed in rows:
        bins[min(9, int(predicted * 10))].append((predicted, passed))
        p = min(1 - 1e-12, max(1e-12, predicted))
        learners[learner].append(((predicted - passed) ** 2,
                                 -math.log(p if passed else 1 - p)))
    calibration = [{"lower": index / 10, "upper": (index + 1) / 10, "count": len(bucket),
                    "mean_predicted": sum(p for p, _ in bucket) / len(bucket) if bucket else None,
                    "observed_success": sum(y for _, y in bucket) / len(bucket) if bucket else None}
                   for index, bucket in enumerate(bins)]
    n = len(rows)
    losses = [value for values in learners.values() for value in values]
    return dict(count=n, brier=sum(b for b, _ in losses) / n, log_loss=sum(ll for _, ll in losses) / n,
                ece=sum(bucket["count"] / n * abs(bucket["mean_predicted"] - bucket["observed_success"])
                        for bucket in calibration if bucket["count"]),
                learner_scope_macro={
                    "count": len(learners),
                    "brier": sum(sum(b for b, _ in values) / len(values) for values in learners.values()) / len(learners),
                    "log_loss": sum(sum(ll for _, ll in values) / len(values)
                                    for values in learners.values()) / len(learners)},
                calibration=calibration)


def evaluate(data: EvaluationInput):
    """Predict before observing each timestamp batch; return aggregates only.

    No parameters are fitted. Context before evaluation_start is not scored.
    Strictly earlier responses are the only evidence for any prediction.
    """
    _validate_facts(data)
    rows = {method: defaultdict(list) for method in ("adaptive", "item_prior", "concept_rate")}
    target_count = multi_count = context_count = 0
    for scope_index, scope in enumerate(data.scopes):
        tasks = {task.key: task for task in scope.tasks}
        concepts = defaultdict(list)
        for task in scope.tasks:
            for concept in task.knowledge_keys:
                concepts[concept].append(task.model_task())
        learners = defaultdict(list)
        for event in scope.events:
            learners[event.learner_key].append(event)
        for learner_index, events in enumerate(learners.values()):
            histories = defaultdict(list)
            events.sort(key=lambda event: (event.at, event.event_key))
            for at, batch in groupby(events, key=lambda event: adaptive.utc(event.at)):
                batch = list(batch)
                for event in batch:
                    if at < adaptive.utc(data.evaluation_start):
                        context_count += 1
                        continue
                    target_count += 1
                    task = tasks[event.task_key]
                    if len(task.knowledge_keys) != 1:
                        multi_count += 1
                        continue
                    concept = task.knowledge_keys[0]
                    history = _window(histories[concept], at)
                    ability = adaptive.estimate(concepts[concept], history, at)
                    prior = adaptive.estimate(concepts[concept], [], at)
                    likelihood = [adaptive.probability(theta, task.model_task()) for theta in adaptive.GRID]
                    probabilities = {
                        "adaptive": sum(p * w for p, w in zip(likelihood, ability["_distribution"], strict=True)),
                        "item_prior": sum(p * w for p, w in zip(likelihood, prior["_distribution"], strict=True)),
                        "concept_rate": (1 + sum(e["passed"] for e in history)) / (2 + len(history)),
                    }
                    strata = ["all", "first_seen" if event.first_attempt else "spaced_repeat"]
                    if not history:
                        strata.append("cold_start")
                    for method, predicted in probabilities.items():
                        for stratum in strata:
                            rows[method][stratum].append(((scope_index, learner_index), predicted, event.passed))
                # All outcomes at this timestamp become visible together, after prediction.
                for event in batch:
                    for concept in tasks[event.task_key].knowledge_keys:
                        histories[concept].append(event.model_event())
    return dict(
        schema_version=SCHEMA_VERSION, model=adaptive.MODEL_VERSION, data_source=data.data_source,
        protocol="prequential-strictly-earlier.v1", evaluation_start=data.evaluation_start.isoformat(),
        scope_count=len(data.scopes), context_observations=context_count, target_observations=target_count,
        excluded_multi_concept_targets=multi_count,
        metrics={method: {stratum: _metrics(values[stratum])
                          for stratum in ("all", "first_seen", "spaced_repeat", "cold_start")}
                 for method, values in rows.items()},
        limitations=[
            "Prediction diagnostics only; not evidence of retention, transfer, grades or causal learning benefit.",
            "Nominal parameters are unchanged and uncalibrated; no training or policy-effect estimate.",
            "Curator must supply current visible revisions, real formal Judge0 outcomes, daily first responses, "
            "all prior exposure flags and unique programming fingerprints; compile errors/self-tests are excluded.",
            "Single-concept targets only; multi-concept history uses production's shared evidence weights.",
            "Curated facts are already 24h-spaced before the 32-item cap; production SQL caps daily candidates "
            "before its 24h filter. This is not a full SQL reducer or recommendation-policy replay.",
            "Opaque keys and aggregate output do not by themselves guarantee consent or privacy in small cohorts.",
        ],
    )
