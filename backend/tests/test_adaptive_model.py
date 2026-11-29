"""Policy invariants and counterexamples, not claims of educational calibration."""

from datetime import datetime, timedelta, timezone

from app.algorithms import adaptive

AT = datetime(2026, 11, 28, 8, tzinfo=timezone.utc)


def task(key="one", **changes):
    return dict(key=key, id=key, kind="objective", question_kind="fill_blank", difficulty=3,
                knowledge_ids=["concept"], latest_status="unattempted", status="unattempted", **changes)


def event(key="one", passed=True, days=0, identifier="first", **changes):
    return dict(key=key, passed=passed, at=AT - timedelta(days=days), event_id=identifier, **changes)


def test_no_observation_is_unknown_and_never_a_half_credit_grade():
    ability = adaptive.estimate([task()], [], AT)
    assert ability["estimate"] is None and ability["interval"] is None
    assert ability["state"] == "unobserved" and ability["effective_evidence"] == 0
    assert not ability["review_due"] and ability["review_due_at"] is None
    assert all(not key.startswith("_") for key in adaptive.public_estimate(ability))


def test_same_day_answer_exposure_and_future_facts_cannot_raise_ability():
    first = event(passed=False)
    baseline = adaptive.estimate([task()], [first], AT)
    burst = [dict(first, event_id=str(i), passed=True, at=AT + timedelta(milliseconds=i)) for i in range(1, 100)]
    after = adaptive.estimate([task()], [first, *burst], AT + timedelta(seconds=1))
    assert abs(after["estimate"] - baseline["estimate"]) < 0.001
    assert after["independent_observations"] == 1 and after["distinct_items"] == 1
    assert after["review_due"]


def test_spaced_retrieval_is_downweighted_and_old_answer_exposure_is_preserved():
    one = adaptive.estimate([task()], [event()], AT)
    revisited = adaptive.estimate([task()], [event(first_attempt=False)], AT)
    assert revisited["effective_evidence"] == 0.25
    assert revisited["estimate"] < one["estimate"]
    spaced = adaptive.estimate([task()], [event(days=2), event(identifier="review")], AT)
    assert spaced["independent_observations"] == 2 and spaced["distinct_items"] == 1
    assert spaced["effective_evidence"] < 1.25


def test_evidence_ages_toward_prior_with_larger_uncertainty_and_due_review():
    tasks = [task(str(i)) for i in range(6)]
    observations = [event(str(i), identifier=str(i)) for i in range(6)]
    fresh = adaptive.estimate(tasks, observations, AT)
    old = adaptive.estimate(tasks, observations, AT + timedelta(days=100))
    assert old["estimate"] < fresh["estimate"]
    assert old["interval"][1] - old["interval"][0] > fresh["interval"][1] - fresh["interval"][0]
    assert old["review_due"] and not fresh["review_due"]
    assert old["effective_evidence"] < fresh["effective_evidence"]


def test_multi_concept_tags_share_evidence_and_guessing_affects_interpretation():
    one = task()
    concept_only = adaptive.estimate([one], [event()], AT)
    multi = adaptive.estimate([{**one, "knowledge_ids": ["one", "two", "three"]}], [event()], AT)
    guessed = adaptive.estimate([{**one, "question_kind": "true_false"}], [event()], AT)
    assert concept_only["estimate"] > multi["estimate"]
    assert concept_only["estimate"] > guessed["estimate"]
    assert multi["effective_evidence"] == 0.333


def test_selection_changes_with_target_and_beliefs_and_preserves_all_items():
    tasks = [dict(task(str(i)), difficulty=i, question_kind="programming", kind="programming") for i in range(1, 6)]
    prior = adaptive.estimate(tasks, [], AT)
    support = adaptive.rank_tasks(tasks, prior, 0.85)
    challenge = adaptive.rank_tasks(tasks, prior, 0.55)
    assert support[0]["difficulty"] < challenge[0]["difficulty"]
    assert {item["id"] for item in support} == {item["id"] for item in tasks}
    assert all(0 < item["predicted_success"] < 1 and item["selection_reason"] for item in support)
    observations = [event(str(i), identifier=str(i)) for i in range(1, 6)]
    stronger = adaptive.estimate(tasks, observations, AT)
    adapted = adaptive.rank_tasks(tasks, stronger, 0.75)
    assert adapted[0]["difficulty"] > adaptive.rank_tasks(tasks, prior, 0.75)[0]["difficulty"]
