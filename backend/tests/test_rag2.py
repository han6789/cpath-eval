"""test_mock external adapters, isolated SQL: hybrid/graph security and real chat integration."""

from copy import deepcopy
import json

import httpx
import pytest
from sqlalchemy import select

from app.adapters.embedding import EmbeddingUnavailable
from app.adapters.graph import GraphUnavailable
from app.adapters.reranker import RerankReceipt, RerankerUnavailable, rerank
from app.config import Settings, get_settings
from app.models import Course, CourseDocument, CourseEdition, CoursePublication, DocumentChunk, User
from app.services import materials, rag2
from app.services.rag_lexical import bm25, lexical_query, route, rrf, tokens
from .test_course_rag import factory as isolated_factory, rag, publish  # noqa: F401 -- reuse isolated fixtures
from .test_tutor_contract import business_snapshot

factory = isolated_factory


@pytest.fixture
def corpus(client, factory, rag, monkeypatch):  # noqa: F811
    teacher, student = rag
    doc = publish(client, teacher, "数组元素连续存储。array[i] 相当于 *(array+i)。" * 8)
    with factory() as db:
        original = db.scalar(select(DocumentChunk).where(DocumentChunk.document_id == doc["id"]))
        original.vector = [1.0, 0.0]
        original.id = "rag-array"
        db.add_all(
            [
                DocumentChunk(
                    id="rag-pointer",
                    document_id=doc["id"],
                    position=1,
                    page=2,
                    chapter="",
                    locator="第2页",
                    content="指针变量保存地址。pointer可以重新赋值；数组不是指针变量。" * 8,
                    vector=[0.8, 0.6],
                ),
                DocumentChunk(
                    id="rag-heap",
                    document_id=doc["id"],
                    position=2,
                    page=3,
                    chapter="",
                    locator="第3页",
                    content="malloc申请堆内存并检查空指针。free释放分配块。" * 8,
                    vector=[0.0, 1.0],
                ),
            ]
        )
        db.flush()
        sources = {}
        for id in ["rag-array", "rag-pointer"]:
            text = db.get(DocumentChunk, id).content
            sources[id] = dict(
                kind="document",
                reference_id=doc["id"],
                revision=db.get(CourseDocument, doc["id"]).content_hash,
                locator=id,
                quote=text[:20],
                chunk_id=id,
                char_start=0,
                char_end=20,
            )
        nodes = [
            dict(
                id=id,
                kind="KnowledgePoint",
                name=name,
                description="test_mock reviewed knowledge",
                source=sources[chunk],
            )
            for id, name, chunk in [("a", "数组", "rag-array"), ("b", "指针", "rag-pointer")]
        ]
        edge = dict(
            source="a",
            target="b",
            kind="SIMILAR_TO",
            reason="test_mock 普通关联，不是先修",
            provenance=sources["rag-array"],
        )
        edition = CourseEdition(
            id="rag-pub",
            course_id="course-c",
            number=1,
            author_id="teacher",
            status="published",
            payload=dict(
                nodes=nodes,
                relations=[edge],
                resources=[dict(kind="document", target_id=doc["id"], visibility="student")],
            ),
        )
        db.add(edition)
        db.flush()
        db.add(CoursePublication(course_id="course-c", edition_id=edition.id))
        db.commit()
    monkeypatch.setenv("RAG_MODE", "rag2")
    monkeypatch.setenv("RAG_RERANKER_ENABLED", "true")
    monkeypatch.setenv("RAG_GRAPH_ENABLED", "true")
    get_settings.cache_clear()
    calls = []
    monkeypatch.setattr(rag2, "embed", lambda *a: [[1.0, 0.0]])

    def rank(settings, query, documents):
        calls.append(documents)
        return RerankReceipt([0.95 if "指针变量" in d else 0.5 for d in documents], 100, 0.0001)

    monkeypatch.setattr(rag2, "rerank", rank)

    class Graph:
        def __init__(self, settings):
            pass

        def close(self):
            pass

        def expand(self, seeds, allowed_ids, depth=1):
            assert set(seeds) <= set(allowed_ids) and depth <= 2
            return dict(
                found_seeds=seeds,
                paths=[dict(nodes=["a", "b"], edges=[dict(source="a", target="b", kind="SIMILAR_TO")])],
            )

    monkeypatch.setattr(rag2, "Neo4jGraph", Graph)
    return dict(teacher=teacher, student=student, document_id=doc["id"], calls=calls, sources=sources)


def fetch(factory, **kwargs):
    with factory() as db:
        user = db.get(User, "student")
        return materials.retrieve(db, user, query="数组与指针有什么区别？", course_scope=["course-c"], **kwargs)


def test_bm25_rrf_and_rule_routes_are_rank_based_not_score_mixing():
    assert "printf" in tokens('printf("%d", x)') and "数组" in tokens("数组指针")
    ranked, _ = bm25("malloc", {"a": "array pointer", "b": "malloc allocates memory", "c": "unrelated"})
    assert ranked == ["b"]
    fused, scores = rrf([["a", "a", "b"], ["b", "c"]], [1.0, 1.0])
    assert fused[0] == "b" and scores["a"] == 1 / 61
    assert route("什么是变量") == "concept" and route("printf 如何使用") == "lexical"
    assert route("数组与指针的区别") == "relational" and route("问题", True) == "lesson"


def test_real_pipeline_shape_rerank_graph_sources_and_budget(factory, corpus):
    result = fetch(factory)
    assert result.sources[0].chunk_id == "rag-pointer"
    assert result.diagnostics.reranker_status == "applied"
    assert result.diagnostics.context_chars <= get_settings().rag_context_chars
    assert result.graph_context.backend == "neo4j" and result.graph_context.status == "available"
    assert result.graph_context.relations[0].kind == "SIMILAR_TO"
    with factory() as db:
        assert materials.sources_current(db, db.get(User, "student"), result)
        before = deepcopy(result)
        result.graph_context.relations[0].kind = "PREREQUISITE_OF"
        assert not materials.sources_current(db, db.get(User, "student"), result)
        assert materials.sources_current(db, db.get(User, "student"), before)


@pytest.mark.parametrize("failure", ["reranker", "embedding", "graph", "stale"])
def test_explicit_stage_degradation_without_fake_success(factory, corpus, monkeypatch, failure):
    def fail(*a, **kw):
        raise {"reranker": RerankerUnavailable, "embedding": EmbeddingUnavailable, "graph": GraphUnavailable}[failure](
            "test_mock unavailable"
        )

    if failure == "reranker":
        monkeypatch.setattr(rag2, "rerank", fail)
    elif failure == "embedding":
        monkeypatch.setattr(rag2, "embed", fail)
    elif failure == "graph":
        monkeypatch.setattr(rag2, "expand_graph", fail)
    else:
        monkeypatch.setattr(rag2, "expand_graph", lambda *a: rag2.GraphEvidence(status="stale"))
    result = fetch(factory)
    assert result.sources and result.diagnostics.warnings
    if failure == "reranker":
        assert result.diagnostics.reranker_status == "unavailable"
    if failure == "embedding":
        assert result.diagnostics.dense_status == "unavailable"
    if failure in ["graph", "stale"]:
        assert not result.graph_context.relations


def test_unpublished_foreign_and_lesson_document_scope_never_reach_services(factory, corpus):
    with factory() as db:
        db.add(Course(id="secret-course", title="SECRET", description="test_mock"))
        db.flush()
        original = db.get(CourseDocument, corpus["document_id"])
        for id, course, published in [("secret", "secret-course", True), ("withdrawn", "course-c", False)]:
            db.add(
                CourseDocument(
                    id=id,
                    course_id=course,
                    owner_id="teacher",
                    filename="SECRET",
                    content_hash=id,
                    original=b"test_mock",
                    status="indexed",
                    published=published,
                    embedding_space=original.embedding_space,
                )
            )
            db.flush()
            db.add(
                DocumentChunk(
                    id=id,
                    document_id=id,
                    position=0,
                    page=1,
                    chapter="",
                    locator="secret",
                    content="SECRET 数组与指针",
                    vector=[1.0, 0.0],
                )
            )
        db.commit()
    result = fetch(factory)
    assert all(s.document_id == corpus["document_id"] for s in result.sources)
    assert all("SECRET" not in text for batch in corpus["calls"] for text in batch)
    corpus["calls"].clear()
    assert not fetch(factory, document_scope=[]).sources and not corpus["calls"]


def test_unreviewed_projection_path_rejected_in_its_entirety(factory, corpus, monkeypatch):
    class Graph:
        def __init__(self, settings):
            pass

        def close(self):
            pass

        def expand(self, seeds, allowed_ids, depth=1):
            return dict(
                found_seeds=seeds,
                paths=[dict(nodes=["a", "b"], edges=[dict(source="a", target="b", kind="PREREQUISITE_OF")])],
            )

    monkeypatch.setattr(rag2, "Neo4jGraph", Graph)
    result = fetch(factory)
    assert result.graph_context.status == "no_matches" and not result.graph_context.relations


@pytest.mark.parametrize("change", ["withdraw", "publication", "quote", "page", "deleted"])
def test_evidence_revalidated_after_changes(factory, corpus, change):
    result = fetch(factory)
    with factory() as db:
        if change == "withdraw":
            db.get(CourseDocument, corpus["document_id"]).published = False
        if change == "publication":
            db.delete(db.get(CoursePublication, "course-c"))
        if change == "quote":
            db.get(DocumentChunk, result.sources[0].chunk_id).content = "changed"
        if change == "page":
            result.sources[0].page = 999
        if change == "deleted":
            db.delete(db.get(DocumentChunk, result.sources[0].chunk_id))
        db.commit()
        assert not materials.sources_current(db, db.get(User, "student"), result)


def test_fragment_must_be_literal_and_graph_uses_same_text_budget(factory, corpus):
    result = fetch(factory)
    packed, graph, used = rag2.pack_context(result.sources, result.graph_context, 1000)
    assert used <= 1000 and all(s.excerpt for s in packed)
    with factory() as db:
        value = result.model_copy(update={"sources": packed, "graph_context": graph})
        assert materials.sources_current(db, db.get(User, "student"), value)
        packed[0].excerpt = "forged quote"
        assert not materials.sources_current(db, db.get(User, "student"), value)


def test_general_c_terms_bridge_chinese_questions_and_english_passages():
    query = lexical_query("两个整数相除和浮点相除有什么区别？")
    assert "division" in query and "floating" in query
    ranked, _ = bm25(query, {"division": "test_mock integer division and floating arithmetic",
                              "other": "test_mock pointer allocation"})
    assert ranked[0] == "division"
    assert lexical_query("周末如何安排学习？") == "周末如何安排学习？"


def test_context_preserves_definitions_at_end_of_high_ranked_chunk():
    from .test_citation_policy import context
    source = context().course_materials.sources[0]
    source.excerpt = "Background sentence. " * 30 + "Important definition appears at the end."
    sources = [source.model_copy(update=dict(chunk_id=str(i))) for i in range(5)]
    packed, graph, used = rag2.pack_context(sources, None, 1500)
    assert used <= 1500 and graph is None
    assert packed[0].excerpt == source.excerpt
    assert "Important definition appears at the end." in packed[0].excerpt
    assert all(s.excerpt in source.excerpt for s in packed)


def test_model_graph_projection_keeps_verified_facts_without_transport_metadata(factory, corpus):
    result = fetch(factory)
    projected = rag2.graph_prompt(result.graph_context)
    assert projected["backend"] == "neo4j" and projected["relations"]
    assert projected["relations"][0]["kind"] == "SIMILAR_TO"
    assert "revision" not in json.dumps(projected) and "char_start" not in json.dumps(projected)
    assert result.graph_context.relations[0].provenance.revision


def test_dense_rollback_retains_original_ranking(factory, corpus, monkeypatch):
    monkeypatch.setenv("RAG_MODE", "dense")
    get_settings.cache_clear()
    monkeypatch.setattr(materials, "embed", lambda *a: [[1.0, 0.0]])
    result = fetch(factory)
    assert result.sources[0].chunk_id == "rag-array" and result.diagnostics is None
    assert not corpus["calls"]


def test_lesson_priority_is_bounded_to_permitted_source_ids(factory, corpus):
    value = fetch(factory, lesson_sources=["rag-array", "foreign-secret"], question="这是什么意思？")
    assert value.diagnostics.route == "lesson"
    assert all(s.chunk_id != "foreign-secret" for s in value.sources)


def test_frozen_metrics_count_missing_evidence_and_graded_gain():
    from tools.evaluate_rag36 import metrics

    relevance = [dict(chunk_id="a", grade=2), dict(chunk_id="b", grade=1)]
    value = metrics(["x", "a", "b"], relevance)
    assert value["recall_at_5"] == 1 and value["mrr_at_10"] == 0.5
    assert 0 < value["ndcg_at_10"] < 1
    assert metrics([], relevance) == dict(recall_at_5=0.0, mrr_at_10=0.0, ndcg_at_10=0.0)
    assert metrics(["a", "b"], relevance)["ndcg_at_10"] == 1.0


def test_graph_seeds_do_not_expand_other_functions_on_same_hit_page():
    nodes = {
        id: dict(id=id, name=name, source=dict(chunk_id=chunk))
        for id, name, chunk in [
            ("malloc", "malloc", "page20"),
            ("free", "free", "page20"),
            ("sort", "qsort与比较函数", "page29"),
        ]
    }
    assert set(rag2.graph_seeds("malloc和free是什么关系？它们是先修还是普通关联？", nodes, ["page20", "page29"])) == {
        "malloc",
        "free",
    }


def test_graph_seeds_without_a_clear_entity_use_only_the_closest_hit():
    nodes = {
        id: dict(id=id, name=name, source=dict(chunk_id=chunk))
        for id, name, chunk in [("a", "first", "hit1"), ("b", "second", "hit2"), ("c", "third", "hit3")]
    }
    assert rag2.graph_seeds("这是什么意思？", nodes, ["hit1", "hit2", "hit3"]) == ["a"]


def test_chat_uses_new_evidence_and_rejects_withdrawn_history(client, factory, corpus, monkeypatch):
    monkeypatch.setenv("LLM_BASE_URL", "https://llm.test/v1")
    monkeypatch.setenv("LLM_API_KEY", "test_mock")
    monkeypatch.setenv("LLM_MODEL", "test_mock")
    get_settings.cache_clear()
    seen = []

    def answer(settings, messages, **kw):
        kw["on_response"]({"usage": {"prompt_tokens": 100, "completion_tokens": 50}})
        context = json.loads(
            next(m["content"].split("：", 1)[1] for m in messages if m["content"].startswith("当前学习上下文 JSON"))
        )
        seen.append(context)
        source = context["course_materials"]["sources"][0]
        return json.dumps(
            dict(
                version="tutor-feedback.v1",
                status="insufficient_evidence",
                hypotheses=[],
                feedback=dict(level=1, text="test_mock 数组和指针不同。"),
                suggested_actions=[],
                course_answer_status="used",
                course_citations=[dict(chunk_id=source["chunk_id"], quote=source["excerpt"][:20])],
            )
        )

    monkeypatch.setattr("app.services.chat.complete", answer)
    before = business_snapshot(factory)
    request = dict(course_id="course-c", message="数组与指针的区别")
    first = client.post("/api/v1/chat", headers=corpus["student"], json=request)
    assert first.status_code == 200, first.text
    data = first.json()["data"]
    assert data["mode"] == "llm" and seen[-1]["course_materials"]["graph_context"]["backend"] == "neo4j"
    assert data["evidence"]["model_usage"]["status"] == "reported"
    assert data["evidence"]["model_usage"]["input_tokens"] == 100
    request["session_id"] = data["session_id"]
    assert client.post("/api/v1/chat", headers=corpus["student"], json=request).status_code == 200
    with factory() as db:
        db.get(CourseDocument, corpus["document_id"]).published = False
        db.commit()
    count = len(seen)
    assert client.post("/api/v1/chat", headers=corpus["student"], json=request).status_code == 409
    assert client.get("/api/v1/chat/sessions/" + data["session_id"], headers=corpus["student"]).status_code == 409
    assert len(seen) == count and business_snapshot(factory) == before


@pytest.mark.parametrize("stored_scope", [False, True])
def test_mock_course_context_does_not_borrow_other_path_knowledge(factory, corpus, stored_scope):
    from app.models import ChatMessage, ChatSession, LearningPath
    from app.schemas import ChatInput
    from app.services.tutor_contract import build_context

    with factory() as db:
        # c is a legitimate learner goal, but absent from this reviewed edition.
        path = LearningPath(id="other-path", user_id="student", goals=["c"])
        session = ChatSession(id="scoped-chat", user_id="student")
        db.add_all([path, session])
        db.flush()
        if stored_scope:
            db.add(ChatMessage(session_id=session.id, role="user", content="first", mode="rules",
                               evidence={"course_id": "course-c"}))
            db.flush()
        payload = ChatInput(message="解释数组", **({} if stored_scope else {"course_id": "course-c"}))
        context = build_context(db, db.get(User, "student"), session, payload)
        assert context.knowledge == [] and context.prerequisites == [] and context.resources == []
        assert context.path is None
        assert db.get(LearningPath, path.id).goals == ["c"]  # Projection only, not replanning.


@pytest.mark.parametrize("bad", ["duplicate", "missing", "nan", "foreign", "bool"])
def test_reranker_validates_receipts_and_never_leaks_embedding_key_to_new_host(monkeypatch, bad):
    settings = Settings(
        embedding_api_key="test_mock", rag_reranker_enabled=True, embedding_base_url="https://embed.test/v1"
    )
    rows = [dict(index=0, relevance_score=0.9), dict(index=1, relevance_score=0.4)]
    if bad == "duplicate":
        rows[1]["index"] = 0
    if bad == "missing":
        rows.pop()
    if bad == "nan":
        rows[0]["relevance_score"] = float("nan")
    if bad == "foreign":
        rows[0]["index"] = 9
    if bad == "bool":
        rows[0]["index"] = True
    calls = []

    def respond(url, **kwargs):
        calls.append(url)
        return httpx.Response(200, json=dict(results=rows), request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", respond)
    with pytest.raises(RerankerUnavailable):
        rerank(settings, "query", ["a", "b"])
    calls.clear()
    with pytest.raises(RerankerUnavailable):
        rerank(settings.model_copy(update={"rag_reranker_base_url": "https://foreign.test/v1"}), "query", ["a"])
    assert not calls
