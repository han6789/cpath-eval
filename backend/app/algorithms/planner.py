"""先修约束下的确定性、可解释加权规划器。无需 API 或数据库。"""

from collections import defaultdict


def plan(
    knowledge: dict,
    prerequisites: list[tuple[str, str]],
    mastery: dict[str, float],
    candidates: list[dict],
    goals: list[str],
    max_load: int,
    completed_learning: set[str] | None = None,
) -> list[dict]:
    parents = defaultdict(list)
    for a, b in prerequisites:
        parents[b].append(a)
    completed_learning = completed_learning or set()
    needed, order, visiting = set(), [], set()

    def visit(k):
        if k in visiting:
            raise ValueError("先修知识图有环")
        if k in needed:
            return
        visiting.add(k)
        for p in sorted(parents[k]):
            visit(p)
        visiting.remove(k)
        needed.add(k)
        order.append(k)

    for g in goals:
        if g not in knowledge:
            raise ValueError("目标知识点不存在")
        visit(g)
    tasks = []
    for k in order:
        if mastery.get(k, 0.5) < 0.6 and k not in completed_learning:
            tasks.append(
                {
                    "task_type": "knowledge",
                    "target_id": k,
                    "title": knowledge[k],
                    "knowledge_ids": [k],
                    "prerequisites": parents[k],
                    "difficulty": 1,
                    "reason": "目标知识点或其必要先修尚无充分掌握证据，先阅读复习卡并完成后续专项练习。",
                    "evidence": {"mastery": mastery.get(k, 0.5), "threshold": 0.6, "goals": goals},
                }
            )
    eligible = []
    for c in candidates:
        tags = set(c["knowledge_ids"])
        if c["cognitive_load"] > max_load or not tags & needed:
            continue
        required = set()

        def collect(k):
            for p in parents[k]:
                if p not in required:
                    required.add(p)
                    collect(p)

        for k in tags:
            collect(k)
        # A target's own concept does not block the practice that provides its first evidence.
        external = required - tags
        if any(mastery.get(k, 0.5) < 0.6 for k in external):
            continue
        weak = sum(1 - mastery.get(k, 0.5) for k in tags) / len(tags)
        ready = sum(mastery.get(k, 0.5) for k in external) / len(external) if external else 1
        goal_fit = len(tags & needed) / len(tags)
        average = sum(mastery.get(k, 0.5) for k in tags) / len(tags)
        difficulty_fit = 1 - abs(c["difficulty"] - (1 + 4 * average)) / 4
        parts = {
            "weak_coverage": round(0.35 * weak, 4),
            "readiness": round(0.25 * ready, 4),
            "goal_match": round(0.20 * goal_fit, 4),
            "difficulty_fit": round(0.15 * difficulty_fit, 4),
        }
        eligible.append(
            {
                **c,
                "prerequisites": sorted(external),
                "evidence": {"score_parts": parts, "mastery": {k: mastery.get(k, 0.5) for k in tags}},
                "base_score": sum(parts.values()),
            }
        )
    selected_types = set()
    while eligible and len(tasks) < 18:
        chosen = max(
            eligible,
            key=lambda c: (c["base_score"] + (0.05 if c["task_type"] not in selected_types else 0), c["target_id"]),
        )
        eligible.remove(chosen)
        diversity = 0.05 if chosen["task_type"] not in selected_types else 0
        chosen["evidence"]["score_parts"]["diversity"] = diversity
        chosen["evidence"]["recommendation_score"] = round(chosen.pop("base_score") + diversity, 4)
        chosen["reason"] = "覆盖目标薄弱知识；先修证据达到要求，认知负荷在限制内。权重分解可展开查看。"
        selected_types.add(chosen["task_type"])
        tasks.append({k: v for k, v in chosen.items() if k != "cognitive_load"})
    return tasks
