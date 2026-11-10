"""Read-only labels for historical evidence; no planning or evidence updates."""

from dataclasses import dataclass


@dataclass(frozen=True)
class EvidenceDisplayPolicy:
    readiness_threshold: float = 0.6
    weak_min_observations: int = 2

    def __post_init__(self):
        if not 0 < self.readiness_threshold < 1 or self.weak_min_observations < 1:
            raise ValueError("历史证据显示阈值无效")


def knowledge_status(mastery: float, observations: int, policy: EvidenceDisplayPolicy) -> str:
    if observations == 0:
        return "unobserved"
    if mastery >= policy.readiness_threshold:
        return "proficient"
    if observations >= policy.weak_min_observations:
        return "weak"
    return "uncertain"
