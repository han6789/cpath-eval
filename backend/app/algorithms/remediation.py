"""Read-only prerequisite visits from published graph and existing learner facts.

These are curriculum candidates, not inferred causes or additional evidence.
The caller supplies the same retained successes as the learner model and the
final route statuses, so this projection cannot create a second learning gate.
"""

from collections import defaultdict, deque

VERSION = "prerequisite-remediation.v1"
MAX_DEPTH = 2
MAX_CANDIDATES = 8
MAX_PATTERNS = 4
PENDING_STATES = {"needs_correction", "awaiting_independent_check"}
ACCESSIBLE_STATUSES = {"current", "available", "completed"}


def _evidence_state(unit, recent_success_ids):
    state = unit["follow_up"]["state"]
    if state in PENDING_STATES:
        return state, ("该先修知识点仍有待订正的检查，可回访相关内容核对。" if state == "needs_correction" else
                       "该先修知识点已订正，仍待订正后的独立检查。")
    if unit["execution_support"]:
        return "execution_support", "该先修知识点关联的最近提交有编译困难，先处理运行问题；这不是知识薄弱结论。"
    if unit["id"] in recent_success_ids:
        return "recent_success", "该先修知识点近期保留的独立检查有成功记录，可按需回访；这不代表掌握。"
    if unit["ability"]["independent_observations"]:
        return "observed", "该先修知识点有近期独立检查记录，仅作为回访上下文。"
    if unit["ability"].get("evidence_window") == "historical_only":
        return "historical_only", "该先修知识点只有历史检查活动，近期证据不足，不能判断当前能力。"
    return "unobserved", "该先修知识点尚无当前修订的独立检查记录，不能据此判断薄弱。"


def _candidate(unit, path, reasons, recent_success_ids):
    accessible = unit["status"] in ACCESSIBLE_STATUSES
    task = next((task for task in unit["tasks"] if task["recommended"] and task.get("href")), None)
    state, reason = _evidence_state(unit, recent_success_ids)
    return dict(knowledge_id=unit["id"], title=unit["title"], depth=len(path) - 1, path=path,
                relation_reasons=reasons, evidence_state=state, reason=reason,
                href=unit["href"] if accessible else None,
                check=dict(title=task["title"], href=task["href"]) if accessible and task else None,
                status=unit["status"])


def project(data, units, recent_success_ids):
    """Project bounded, stable shortest-path visits without mutating inputs.

    BFS uses the existing route order and stable IDs to break ties. A shared
    ancestor appears once and cycles never reintroduce the target. Truncation
    reports any omitted ancestor (depth or count) or common-pattern count cap.
    Only node names and relation reasons cross into the public projection;
    provenance, descriptions and private assessment feedback are not read.
    """
    by_id = {unit["id"]: unit for unit in units}
    projections = dict.fromkeys(by_id)
    active_units = [unit for unit in units if unit["follow_up"]["state"] in PENDING_STATES and
                    unit["follow_up"]["trigger"]]
    if not active_units:
        return projections
    nodes = {node.id: node for node in data.nodes}
    knowledge = {kid for kid in by_id if nodes.get(kid) and nodes[kid].kind == "KnowledgePoint"}
    order = {unit["id"]: index for index, unit in enumerate(units)}
    incoming, patterns = defaultdict(dict), defaultdict(dict)
    for relation in data.relations:
        if (relation.kind == "PREREQUISITE_OF" and relation.source in knowledge and
                relation.target in knowledge):
            reason = relation.reason or "课程声明的先修关联。"
            values = incoming[relation.target]
            values[relation.source] = min(values[relation.source], reason) if relation.source in values else reason
        elif (relation.kind == "INDICATES_GAP_IN" and relation.target in knowledge and
                relation.source in nodes and nodes[relation.source].kind == "ErrorPattern"):
            reason = relation.reason or "课程声明的常见错误候选关联。"
            values = patterns[relation.target]
            values[relation.source] = min(values[relation.source], reason) if relation.source in values else reason
    parents = {kid: sorted(values.items(), key=lambda item: (order[item[0]], item[0]))
               for kid, values in incoming.items()}
    for unit in active_units:
        follow_up = unit["follow_up"]
        if unit["id"] not in knowledge:
            continue
        queue = deque([(unit["id"], [unit["id"]], [])])
        visited, candidates, boundary = {unit["id"]}, [], []
        count_limited = False
        while queue:
            current, path, reasons = queue.popleft()
            if len(path) - 1 == MAX_DEPTH:
                boundary.append(current)
                continue
            for parent, reason in parents.get(current, []):
                if parent in visited:
                    continue
                if len(candidates) == MAX_CANDIDATES:
                    count_limited = True
                    queue.clear()
                    break
                visited.add(parent)
                next_path, next_reasons = [*path, parent], [*reasons, reason]
                candidates.append(_candidate(by_id[parent], next_path, next_reasons, recent_success_ids))
                queue.append((parent, next_path, next_reasons))
        common_patterns = [dict(id=pid, title=nodes[pid].name, reason=reason, observed=False)
                           for pid, reason in sorted(patterns.get(unit["id"], {}).items(),
                               key=lambda item: (nodes[item[0]].position, item[0]))]
        depth_limited = not count_limited and any(
            parent not in visited for kid in boundary for parent, _ in parents.get(kid, []))
        projections[unit["id"]] = dict(version=VERSION, trigger=follow_up["trigger"],
            reason="当前知识点仍待订正或独立复评，可按已发布的先修关系选择回访；候选关联不表示已定位个人错因。",
            candidates=candidates[:MAX_CANDIDATES], common_patterns=common_patterns[:MAX_PATTERNS],
            truncated=bool(depth_limited or count_limited or len(common_patterns) > MAX_PATTERNS),
            limits=dict(max_depth=MAX_DEPTH, max_candidates=MAX_CANDIDATES))
    return projections
