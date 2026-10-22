"""Planner policy only: no changes to the Beta evidence update algorithm."""

from dataclasses import dataclass


@dataclass(frozen=True)
class PlanningPolicy:
    max_items: int = 18
    knowledge_limit: int = 8
    diagnostic_limit: int = 3
    project_limit: int = 2
    exercise_reserve: int = 2
    diagnostic_max_difficulty: int = 2
    diagnostic_max_load: int = 3
    readiness_threshold: float = 0.6
    weak_min_observations: int = 2

    def __post_init__(self):
        if self.max_items < 1 or self.knowledge_limit < 0 or self.knowledge_limit > self.max_items:
            raise ValueError("路径容量或知识学习上限无效")
        if any(v < 0 or v > self.max_items for v in (self.diagnostic_limit, self.project_limit, self.exercise_reserve)):
            raise ValueError("任务配额必须在0和总容量之间")
        if self.diagnostic_max_difficulty not in (1, 2, 3, 4, 5) or not 1 <= self.diagnostic_max_load <= 10:
            raise ValueError("诊断难度或负荷限制无效")
        if not 0 < self.readiness_threshold < 1 or self.weak_min_observations < 1:
            raise ValueError("先修状态阈值无效")


def knowledge_status(mastery: float, observations: int, policy: PlanningPolicy) -> str:
    if observations == 0:
        return "unobserved"
    if mastery >= policy.readiness_threshold:
        return "proficient"
    if observations >= policy.weak_min_observations:
        return "weak"
    return "uncertain"
