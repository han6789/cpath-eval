"""Explicit test_mock graph and scalar projections; no assessment adapter."""

from copy import deepcopy
from types import SimpleNamespace

import pytest

from app.algorithms.remediation import project


def node(identifier, kind="KnowledgePoint", position=0):
    return SimpleNamespace(id=identifier, kind=kind, name="公开名称" + identifier, position=position,
                           description="PRIVATE_NODE_DESCRIPTION", source="PRIVATE_NODE_SOURCE")


def edge(source, target, kind="PREREQUISITE_OF", reason=None):
    return SimpleNamespace(source=source, target=target, kind=kind,
                           reason=reason if reason is not None else source + "先于" + target,
                           provenance="PRIVATE_PROVENANCE_EXCERPT")


def unit(identifier, *, state="none", status="available", execution=False, observations=0, window="none"):
    return dict(id=identifier, title="公开名称" + identifier, href="/content/" + identifier, status=status,
        follow_up=dict(state=state, trigger=dict(kind="objective", id="event-" + identifier,
            task_id="question-" + identifier, at="2026-12-03T00:00:00+00:00") if state != "none" else None),
        execution_support=execution, ability=dict(independent_observations=observations, evidence_window=window),
        tasks=[dict(title="推荐检查" + identifier, href="/practice/" + identifier, recommended=True),
               dict(title="未推荐", href="/practice/not-recommended", recommended=False)])


def data(nodes, relations):
    return SimpleNamespace(nodes=nodes, relations=relations)


@pytest.mark.parametrize("state,trigger,active", [
    ("none", None, False), ("independently_checked", {"id": "real-event"}, False),
    ("needs_correction", None, False), ("awaiting_independent_check", None, False),
    ("needs_correction", {"id": "real-event"}, True),
    ("awaiting_independent_check", {"id": "real-event"}, True),
])
def test_projection_activation_uses_only_original_pending_episode(state, trigger, active):
    units = [unit("a"), unit("target", state=state, status="completed")]
    units[1]["follow_up"]["trigger"] = trigger
    graph = data([node("a"), node("target")], [edge("a", "target")])
    before = deepcopy(units)
    result = project(graph, units, {"target"})
    assert units == before
    assert result["a"] is None
    if not active:
        assert result["target"] is None
    else:
        value = result["target"]
        assert value["trigger"] == trigger
        assert value["version"] == "prerequisite-remediation.v1"
        assert value["limits"] == dict(max_depth=2, max_candidates=8)
        assert [c["knowledge_id"] for c in value["candidates"]] == ["a"]
        assert not value["truncated"]


def test_bfs_uses_stable_shortest_unique_paths_ignores_other_edges_and_contains_cycles():
    units = [unit(kid, state="needs_correction" if kid == "target" else "none")
             for kid in ("a", "b", "shared", "deep", "similar", "target")]
    relations = [edge("a", "target"), edge("b", "target"), edge("shared", "a"), edge("shared", "b"),
                 edge("deep", "shared"), edge("target", "a"), edge("shared", "shared"),
                 edge("similar", "target", "SIMILAR_TO"), edge("missing", "target"), edge("skill", "target")]
    graph = data([node(u["id"]) for u in units] + [node("skill", "Skill")], relations)
    value = project(graph, units, set())["target"]
    assert value == project(data(list(reversed(graph.nodes)), list(reversed(relations))), units, set())["target"]
    assert [(c["knowledge_id"], c["depth"], c["path"], c["relation_reasons"]) for c in value["candidates"]] == [
        ("a", 1, ["target", "a"], ["a先于target"]),
        ("b", 1, ["target", "b"], ["b先于target"]),
        ("shared", 2, ["target", "a", "shared"], ["a先于target", "shared先于a"]),
    ]
    assert value["truncated"]
    graph.relations = [relation for relation in relations if relation.source != "deep"]
    assert not project(graph, units, set())["target"]["truncated"]


def test_candidate_limit_keeps_eight_unique_nearest_in_existing_unit_order():
    units = [unit(f"base-{index:02}") for index in range(12)] + [unit("target", state="needs_correction")]
    graph = data([node(u["id"]) for u in units], [edge(u["id"], "target") for u in reversed(units[:-1])])
    value = project(graph, units, set())["target"]
    assert [c["knowledge_id"] for c in value["candidates"]] == [f"base-{index:02}" for index in range(8)]
    assert all(c["depth"] == 1 for c in value["candidates"])
    assert value["truncated"]


def test_duplicate_empty_reasons_are_normalized_and_stable_under_relation_reordering():
    units = [unit("a"), unit("target", state="needs_correction")]
    nodes = [node("a"), node("target"), node("pattern", "ErrorPattern")]
    relations = [edge("a", "target", reason=""), edge("a", "target", reason="公开先修理由"),
                 edge("pattern", "target", "INDICATES_GAP_IN", ""),
                 edge("pattern", "target", "INDICATES_GAP_IN", "公开候选理由")]
    forward = project(data(nodes, relations), units, set())["target"]
    reverse = project(data(nodes, list(reversed(relations))), units, set())["target"]
    assert forward == reverse
    assert len(forward["candidates"]) == len(forward["common_patterns"]) == 1
    assert all(forward["candidates"][0]["relation_reasons"]) and forward["common_patterns"][0]["reason"]
    empty_only = project(data(nodes, [relations[0], relations[2]]), units, set())["target"]
    assert empty_only["candidates"][0]["relation_reasons"] == ["课程声明的先修关联。"]
    assert empty_only["common_patterns"][0]["reason"] == "课程声明的常见错误候选关联。"


def test_exactly_eight_candidates_are_not_truncated_by_cycles_or_shared_paths():
    bases = [unit(f"base-{index}") for index in range(8)]
    units = [*bases, unit("target", state="needs_correction")]
    relations = [edge(u["id"], "target") for u in bases]
    relations += [edge("target", "base-0"), edge("base-1", "base-0")]
    value = project(data([node(u["id"]) for u in units], relations), units, set())["target"]
    assert len(value["candidates"]) == 8 and not value["truncated"]


def test_common_patterns_are_target_only_public_candidates_and_never_individual_diagnoses():
    units = [unit("a"), unit("target", state="needs_correction")]
    nodes = [node("a"), node("target"), node("skill", "Skill")]
    nodes += [node(f"pattern-{index}", "ErrorPattern", position=5 - index) for index in range(6)]
    relations = [edge("a", "target"), edge("pattern-0", "a", "INDICATES_GAP_IN"),
                 edge("target", "pattern-1", "INDICATES_GAP_IN"), edge("skill", "target", "INDICATES_GAP_IN")]
    relations += [edge(f"pattern-{index}", "target", "INDICATES_GAP_IN", f"课程公开关联{index}")
                  for index in range(1, 6)]
    value = project(data(nodes, relations), units, set())["target"]
    assert value["common_patterns"] == [dict(id=f"pattern-{index}", title="公开名称pattern-" + str(index),
        reason=f"课程公开关联{index}", observed=False) for index in (5, 4, 3, 2)]
    assert value["truncated"]
    assert "PRIVATE_" not in str(value)
    assert "pattern-0" not in str(value) and "Skill" not in str(value)


def test_evidence_states_prioritize_pending_and_execution_without_calling_unknown_weak():
    bases = [unit("correction", state="needs_correction"), unit("recheck", state="awaiting_independent_check"),
             unit("compile", execution=True), unit("success", observations=1),
             unit("observed", observations=1), unit("history", window="historical_only"), unit("unknown")]
    units = [*bases, unit("target", state="needs_correction")]
    graph = data([node(u["id"]) for u in units], [edge(u["id"], "target") for u in bases])
    value = project(graph, units, {"correction", "recheck", "compile", "success"})["target"]
    assert [c["evidence_state"] for c in value["candidates"]] == [
        "needs_correction", "awaiting_independent_check", "execution_support", "recent_success", "observed",
        "historical_only", "unobserved",
    ]
    assert "不能据此判断薄弱" in value["candidates"][-1]["reason"]
    assert "不代表掌握" in value["candidates"][3]["reason"]


def test_candidate_links_preserve_original_final_status_and_original_recommendations():
    bases = [unit("locked", status="locked"), unit("missing", status="needs_content"),
             unit("no-check", status="completed"), unit("available", status="available")]
    bases[2]["tasks"] = []
    bases[3]["tasks"].reverse()
    units = [*bases, unit("target", state="awaiting_independent_check")]
    graph = data([node(u["id"]) for u in units], [edge(u["id"], "target") for u in bases])
    candidates = project(graph, units, set())["target"]["candidates"]
    assert [c["status"] for c in candidates] == [u["status"] for u in bases]
    assert all(c["href"] is None and c["check"] is None for c in candidates[:2])
    assert candidates[2]["href"] == bases[2]["href"] and candidates[2]["check"] is None
    assert candidates[3]["check"] == dict(title="推荐检查available", href="/practice/available")
