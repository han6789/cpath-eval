"""Evidence-aware planning. Reading is progress; only assessment establishes readiness."""

from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from copy import deepcopy

from .planning_policy import PlanningPolicy, knowledge_status


@dataclass
class PlanningResult:
    tasks: list[dict]
    warnings: list[dict]
    stats: dict
    policy: dict
    # Unranked legal choices, before quotas/scoring select the rule-based route.
    # Teaching decisions share these safety constraints without inheriting its strategy.
    eligible_tasks: list[dict] = field(default_factory=list)

    @property
    def status(self):
        if self.warnings:
            return "partial" if any(t["task_type"] != "knowledge" for t in self.tasks) else "resources_insufficient"
        return "ready" if self.tasks else "goals_ready"


def build_plan(
    knowledge: dict,
    prerequisites: list[tuple[str, str]],
    mastery: dict[str, float],
    candidates: list[dict],
    goals: list[str],
    max_load: int,
    completed_learning: set[str] | None = None,
    *,
    observations: dict[str, int] | None = None,
    policy: PlanningPolicy | None = None,
    admitted_knowledge_ids: set[str] | None = None,
) -> PlanningResult:
    policy = policy or PlanningPolicy()
    if not goals or any(g not in knowledge for g in goals):
        raise ValueError("目标知识点不存在或为空")
    if not 1 <= max_load <= 10:
        raise ValueError("认知负荷必须在1到10之间")
    # Legacy pure-function callers supplied only explicitly known mastery values.
    # Application callers always supply actual observation counts, including zero.
    observations = observations if observations is not None else {k: 1 for k in mastery}
    completed_learning = completed_learning or set()
    parents = defaultdict(set)
    for a, b in prerequisites:
        if a not in knowledge or b not in knowledge:
            raise ValueError("先修关系引用了不存在的知识点")
        parents[b].add(a)
    needed, visiting, order, ancestors = set(), set(), [], {}

    def visit(k):
        if k in visiting:
            raise ValueError("先修知识图有环")
        if k in ancestors:
            return ancestors[k]
        visiting.add(k)
        found = set()
        for p in sorted(parents[k]):
            found.update(visit(p))
            found.add(p)
        visiting.remove(k)
        ancestors[k] = found
        order.append(k)
        return found

    for goal in goals:
        needed.update(visit(goal) | {goal})

    def state(k):
        count = observations.get(k, 0)
        mean = mastery.get(k, 0.5)
        return {
            "status": knowledge_status(mean, count, policy),
            "observations": count,
            "mastery": mean if count else None,
            "read": k in completed_learning,
        }

    state_map = {k: state(k) for k in knowledge}
    unready = {k for k in needed if state_map[k]["status"] != "proficient"}
    frontier = {k for k in unready if all(state_map[p]["status"] == "proficient" for p in ancestors[k])}
    prerequisite_topics = set().union(*(ancestors[g] for g in goals))
    warnings, excluded, eligible = [], Counter(), []
    raw_counts = Counter(c["task_type"] for c in candidates)

    def goals_for(tags):
        return [g for g in goals if tags & (ancestors[g] | {g})]

    def states_text(ids):
        labels = {
            "unobserved": "还没有练习记录",
            "uncertain": "练习证据还不足",
            "weak": "已有薄弱证据",
            "proficient": "已达到当前准备阈值",
        }
        return "、".join(labels[state_map[k]["status"]] for k in sorted(ids))

    def label_states(ids):
        labels = {
            "unobserved": "未观测",
            "uncertain": "证据不足、尚不确定",
            "weak": "已有薄弱证据",
            "proficient": "达到当前准备阈值",
        }
        return (
            "、".join(
                f"{knowledge[k]}：{labels[state_map[k]['status']]}（{state_map[k]['observations']}次证据）"
                for k in sorted(ids)
            )
            or "无必要先修"
        )

    tasks = []
    for k in order:
        if k not in unready or k in completed_learning:
            continue
        if len(tasks) >= min(policy.knowledge_limit, policy.max_items):
            break
        related = goals_for({k})
        tasks.append(
            {
                "task_type": "knowledge",
                "target_id": k,
                "title": knowledge[k],
                "knowledge_ids": [k],
                "prerequisites": sorted(parents[k]),
                "difficulty": 1,
                "reason": f"这一步是后续内容的基础；{states_text({k})}。先阅读本节内容，再用练习题验证。",
                "evidence": {
                    "knowledge_states": {k: state_map[k]},
                    "related_goals": related,
                    "prerequisite_states": {p: state_map[p] for p in sorted(parents[k])},
                    "selection_reason": "必要先修或目标知识需要复习",
                    "threshold": policy.readiness_threshold,
                },
            }
        )

    for original in candidates:
        c = dict(original)
        tags = set(c["knowledge_ids"])
        if not tags or not tags <= knowledge.keys():
            excluded["invalid_tags"] += 1
            continue
        if not tags & needed:
            excluded["unrelated"] += 1
            continue
        if c["cognitive_load"] > max_load:
            excluded["load_limit"] += 1
            continue
        required = set()
        for k in tags:
            required.update(visit(k))
        # A foundational exercise may test a concept and its immediate applications
        # together. A project still requires every true ancestor, including an ancestor
        # that is also one of its assessed tags; its target needs no prior evidence.
        external = required if c["task_type"] == "project" else required - tags
        blocked = (
            external - admitted_knowledge_ids
            if c["task_type"] == "project" and admitted_knowledge_ids is not None
            else {k for k in external if state_map[k]["status"] != "proficient"}
        )
        if blocked:
            excluded["prerequisite_not_ready"] += 1
            continue
        coassessed = {k for k in required & tags if state_map[k]["status"] != "proficient"}
        if coassessed - frontier:
            excluded["unresolved_prerequisite_chain"] += 1
            continue
        diagnostic_for = sorted(
            tags & frontier & prerequisite_topics - {k for k in tags if state_map[k]["status"] == "weak"}
        )
        if c["task_type"] != "project" and diagnostic_for:
            if c["difficulty"] > policy.diagnostic_max_difficulty or c["cognitive_load"] > policy.diagnostic_max_load:
                excluded["diagnostic_risk_limit"] += 1
                continue
            c["task_type"] = "diagnostic"
        elif (
            c["task_type"] != "project"
            and any(state_map[k]["status"] != "proficient" for k in tags)
            and (coassessed or not required or any(state_map[k]["status"] == "weak" for k in tags))
        ):
            # Bootstrap root concepts and remediate demonstrated gaps cautiously.
            # Do NOT require mastery of the target itself: an unseen target with
            # demonstrated prerequisites can obtain its first evidence in practice.
            if c["difficulty"] > policy.diagnostic_max_difficulty or c["cognitive_load"] > policy.diagnostic_max_load:
                excluded["foundation_risk_limit"] += 1
                continue
        weak = sum(1 - mastery.get(k, 0.5) for k in tags) / len(tags)
        ready = sum(mastery.get(k, 0.5) for k in external) / len(external) if external else 1
        goal_fit = len(tags & needed) / len(tags)
        average = sum(mastery.get(k, 0.5) for k in tags) / len(tags)
        expected = 1 + 4 * average
        difficulty_fit = 1 - abs(c["difficulty"] - expected) / 4
        parts = {
            "weak_coverage": round(0.35 * weak, 4),
            "readiness": round(0.25 * ready, 4),
            "goal_match": round(0.20 * goal_fit, 4),
            "difficulty_fit": round(0.15 * difficulty_fit, 4),
        }
        eligible.append(
            {
                **c,
                "prerequisites": sorted(required),
                "base_score": sum(parts.values()),
                "evidence": {
                    "score_parts": parts,
                    "knowledge_states": {k: state_map[k] for k in sorted(tags)},
                    "related_goals": goals_for(tags),
                    "diagnostic_for": diagnostic_for,
                    "prerequisite_states": {k: state_map[k] for k in sorted(required)},
                    "strict_prerequisites": sorted(external),
                    "coassessed_prerequisites": sorted(coassessed),
                    "difficulty": {
                        "task": c["difficulty"],
                        "planning_reference": round(expected, 3),
                        "basis": "observed_mastery"
                        if all(observations.get(k, 0) for k in tags)
                        else "prior_for_ordering_only",
                    },
                    "cognitive_load": {"task": c["cognitive_load"], "limit": max_load},
                    "mastery": {k: mastery[k] if observations.get(k, 0) else None for k in sorted(tags)},
                },
            }
        )

    eligible_counts = Counter(c["task_type"] for c in eligible)
    basic_assessment_tags = {
        k for c in eligible if c["task_type"] in ("exercise", "diagnostic") for k in c["knowledge_ids"]
    }
    # Resource absence is distinct from low mastery and from a policy/load limit.
    for k in sorted(frontier):
        if any(k in c["knowledge_ids"] and c["task_type"] in ("exercise", "diagnostic", "project") for c in eligible):
            continue
        load_blocked = any(
            k in c["knowledge_ids"] and c["task_type"] in ("exercise", "project") and c["cognitive_load"] > max_load
            for c in candidates
        )
        warnings.append(
            {
                "code": "LOAD_LIMIT" if load_blocked else "RESOURCE_GAP",
                "knowledge_id": k,
                "message": f"{knowledge[k]}：当前负荷上限下没有可用的评测任务。"
                if load_blocked
                else f"{knowledge[k]}：缺少同时满足必要先修与负荷限制的评测任务。",
                "suggestion": "可调整负荷上限或请教师补充低负荷评测任务，不能绕过必要先修。"
                if load_blocked
                else "请教师补充覆盖该知识点的基础题或可审核项目；已有阅读进度不能替代评测证据。",
            }
        )

    eligible_tasks = deepcopy(eligible)
    selected_counts = Counter()
    # A configurable knowledge upper bound must not consume the last actionable
    # assessment slot. Reading alone cannot supply the missing evidence.
    if any(
        c["task_type"] == "exercise"
        or (c["task_type"] == "diagnostic" and policy.diagnostic_limit)
        or (c["task_type"] == "project" and policy.project_limit)
        for c in eligible
    ):
        tasks = tasks[: min(len(tasks), policy.max_items - 1)]

    def take(kind, why):
        limit = {"project": policy.project_limit, "diagnostic": policy.diagnostic_limit}.get(kind, policy.max_items)
        pool = [c for c in eligible if c["task_type"] == kind]
        if kind == "project":
            # Keep a short practice path when the same unseen target has a usable
            # assessment; a project can bootstrap targets with no such exercise.
            pool = [
                c
                for c in pool
                if not any(
                    state_map[k]["status"] != "proficient" and k in basic_assessment_tags for k in c["knowledge_ids"]
                )
            ]
        if not pool or selected_counts[kind] >= limit or len(tasks) >= policy.max_items:
            return False
        chosen = max(pool, key=lambda c: (c["base_score"], c["target_id"]))
        eligible.remove(chosen)
        diversity = 0.05 if selected_counts[kind] == 0 else 0
        evidence = chosen["evidence"]
        evidence["score_parts"]["diversity"] = diversity
        evidence["recommendation_score"] = round(chosen.pop("base_score") + diversity, 4)
        evidence["selection_reason"] = why
        names = "、".join(knowledge[g] for g in evidence["related_goals"])
        main = max(evidence["score_parts"], key=evidence["score_parts"].get)
        factor = {
            "weak_coverage": "薄弱覆盖",
            "readiness": "先修准备",
            "goal_match": "目标覆盖",
            "difficulty_fit": "难度适配",
            "diversity": "任务多样性",
        }[main]
        tags = set(chosen["knowledge_ids"])
        unknown = any(state_map[k]["status"] == "unobserved" for k in tags)
        chosen["reason"] = (
            f"关联目标：{names}。相关证据：{label_states(tags)}。"
            f"必要先修：{label_states(set(chosen['prerequisites']))}。"
            f"难度{chosen['difficulty']}/5、认知负荷{chosen['cognitive_load']}/{max_load}；"
            + (
                "能力尚未知，难度排序使用先验参考，不是已测得的能力。"
                if unknown
                else "难度排序参考已有评测均值，仍是启发式估计。"
            )
            + (
                "本基础题同时测查部分先修，只用于取得或补充其评测证据，不表示该先修已掌握。"
                if evidence["coassessed_prerequisites"]
                else ""
            )
            + f"选择原因：{why}；主要评分贡献为{factor}（{evidence['score_parts'][main]:.3f}）。"
        )
        tasks.append({k: v for k, v in chosen.items() if k != "cognitive_load"})
        selected_counts[kind] += 1
        return True

    take("diagnostic", "优先取得必要先修的首次或补充诊断证据")
    for _ in range(policy.exercise_reserve):
        take("exercise", "保留独立专项练习机会，避免项目池规模挤占练习")
    while len(tasks) < policy.max_items:
        changed = False
        for kind in ("diagnostic", "exercise", "project"):
            changed = take(kind, "在先修与负荷约束内按任务类型轮换，并在类型内按评分排序") or changed
        if not changed:
            break
    for k in sorted(frontier):
        if any(k in t["knowledge_ids"] and t["task_type"] in ("diagnostic", "exercise", "project") for t in tasks):
            continue
        if any(w["knowledge_id"] == k for w in warnings):
            continue
        if any(k in c["knowledge_ids"] and c["task_type"] in ("diagnostic", "exercise", "project") for c in eligible):
            warnings.append(
                {
                    "code": "TASK_BUDGET",
                    "knowledge_id": k,
                    "message": f"{knowledge[k]}有可用评测任务，但本轮任务容量或类型上限未选入。",
                    "suggestion": "完成当前评测任务后重新规划，或由管理员调整路径配额；此处不代表缺题或已掌握。",
                }
            )
    if warnings and not tasks:
        k = warnings[0]["knowledge_id"]
        tasks.append(
            {
                "task_type": "knowledge",
                "target_id": k,
                "title": knowledge[k],
                "knowledge_ids": [k],
                "prerequisites": sorted(parents[k]),
                "difficulty": 1,
                "reason": warnings[0]["message"] + warnings[0]["suggestion"],
                "evidence": {
                    "resource_gap": True,
                    "knowledge_states": {k: state_map[k]},
                    "related_goals": goals_for({k}),
                },
            }
        )
    stats = {
        "raw_candidates": dict(sorted(raw_counts.items())),
        "eligible_candidates": dict(sorted(eligible_counts.items())),
        "selected": dict(sorted(Counter(t["task_type"] for t in tasks).items())),
        "excluded": dict(sorted(excluded.items())),
    }
    return PlanningResult(tasks, warnings, stats, asdict(policy), eligible_tasks)


def plan(*args, **kwargs) -> list[dict]:
    """Preserve the existing pure-planner list API; services also consume warnings/stats."""
    return build_plan(*args, **kwargs).tasks
