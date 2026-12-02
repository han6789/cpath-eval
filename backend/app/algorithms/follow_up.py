"""One error episode, evaluated against the learner model's retained events."""

from datetime import timedelta


def position(event):
    return event["at"], event["event_id"]


def reference(event):
    if event is None:
        return None
    kind, task_id = event["key"].split(":", 1)
    return dict(kind=kind, id=event["event_id"], task_id=task_id, at=event["at"].isoformat())


def evaluate_episode(trigger, correction, retained_events):
    """Keep the first correction anchor; repeated exposure requires full 24h.

    Callers supply only the exact events retained by the Bayesian estimator.
    This function neither creates evidence nor changes progress or ability.
    """
    resolved = None
    if correction is not None:
        resolved = next((event for event in retained_events if event["passed"] and
            position(event) > position(correction) and (event["key"] != trigger["key"] or
                event["at"] - correction["at"] >= timedelta(days=1))), None)
    state = ("needs_correction" if correction is None else
             "awaiting_independent_check" if resolved is None else "independently_checked")
    return state, resolved
