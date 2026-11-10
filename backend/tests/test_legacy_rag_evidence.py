"""test_mock SQL corpus for historical evidence and course-context safety."""

import pytest
from sqlalchemy import select
from app.models import CourseDocument, CourseEdition, CoursePublication, DocumentChunk, User
from app.services import materials
from app.rag_contract import GraphEvidence, GraphKnowledge, GraphRelation, RagTrace
from app.services import legacy_rag_evidence
from .test_course_rag import factory as isolated_factory, rag, publish  # noqa: F401

factory = isolated_factory


def stored_retrieval(db):
    edition = db.get(CourseEdition, "rag-pub")
    nodes = edition.payload["nodes"]
    graph = GraphEvidence(
        status="available", seed_ids=["a"],
        nodes=[GraphKnowledge(**{k: n[k] for k in ("id", "name", "description", "source")}) for n in nodes],
        relations=[GraphRelation(**r) for r in edition.payload["relations"]],
    )
    chunk = db.get(DocumentChunk, "rag-array")
    doc = db.get(CourseDocument, chunk.document_id)
    source = materials.Source(
        chunk_id=chunk.id, document_id=doc.id, document_name=doc.filename,
        course_id=doc.course_id, page=chunk.page, chapter=chunk.chapter,
        locator=chunk.locator, excerpt=chunk.content, similarity=1.0,
        document_revision=doc.updated_at.isoformat(),
    )
    return materials.Retrieval(
        status="available", message="test_mock stored rag2.v1", sources=[source], graph_context=graph,
        diagnostics=RagTrace(scheme="hybrid_rerank_graph", route="relational",
                             course_versions={"course-c": "rag-pub"}, candidate_count=3,
                             dense_status="available", reranker_status="applied",
                             context_chars=1000, elapsed_ms=1.0),
    )


@pytest.mark.parametrize("change", [None, "withdraw", "publication", "quote", "page", "deleted",
                                   "relation", "node", "no_diagnostics", "foreign"])
def test_stored_graph_sources_still_revalidate_without_retired_services(factory, corpus, change):
    with factory() as db:
        value = stored_retrieval(db)
        user = db.get(User, "student")
        assert materials.sources_current(db, user, value)
        if change == "withdraw":
            db.get(CourseDocument, corpus["document_id"]).published = False
        elif change == "publication":
            db.delete(db.get(CoursePublication, "course-c"))
        elif change == "quote":
            db.get(DocumentChunk, "rag-array").content = "test_mock changed"
        elif change == "page":
            value.sources[0].page = 999
        elif change == "deleted":
            db.delete(db.get(DocumentChunk, "rag-array"))
        elif change == "relation":
            value.graph_context.relations[0].kind = "PREREQUISITE_OF"
        elif change == "node":
            value.graph_context.nodes[0].name = "test_mock forged"
        elif change == "no_diagnostics":
            value.diagnostics = None
        elif change == "foreign":
            value.diagnostics.course_versions["secret-course"] = "secret"
        db.commit()
        assert materials.sources_current(db, user, value) is (change is None)


def test_legacy_projection_and_history_permission_rejection(factory, corpus):
    from fastapi import HTTPException
    from app.models import ChatMessage

    with factory() as db:
        value = stored_retrieval(db)
        projection = legacy_rag_evidence.graph_prompt(value.graph_context)
        assert projection["relations"][0]["kind"] == "SIMILAR_TO"
        assert "revision" not in str(projection)
        message = ChatMessage(role="assistant", content="test_mock", mode="llm",
                              evidence={"course_materials": value.model_dump()})
        materials.validate_history_sources(db, db.get(User, "student"), [message])
        value.graph_context.relations[0].reason = "test_mock forged"
        message.evidence = {"course_materials": value.model_dump()}
        with pytest.raises(HTTPException) as error:
            materials.validate_history_sources(db, db.get(User, "student"), [message])
        assert error.value.status_code == 409


def test_default_engine_and_explicit_disable_never_enable_retired_path(factory, monkeypatch):
    from app.config import Settings, get_settings
    from app.services import engine_retrieval

    assert Settings(_env_file=None).knowledge_engine_enabled is True
    monkeypatch.setenv("RAG_MODE", "dense")  # obsolete env variables cannot change the formal chain
    calls = []
    monkeypatch.setattr(engine_retrieval, "retrieve", lambda *a, **k: calls.append(k) or
                        materials.Retrieval(status="insufficient", message="test_mock"))
    with factory() as db:
        materials.retrieve(db, db.get(User, "student"), query="test_mock")
        assert len(calls) == 1
        monkeypatch.setenv("KNOWLEDGE_ENGINE_ENABLED", "false")
        get_settings.cache_clear()
        value = materials.retrieve(db, db.get(User, "student"), query="test_mock")
        assert value.status == "unavailable" and not value.sources and len(calls) == 1
    assert not hasattr(materials, "dense_retrieve")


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
    return dict(teacher=teacher, student=student, document_id=doc["id"], sources=sources)



def test_frozen_metrics_count_missing_evidence_and_graded_gain():
    from tools.evaluate_rag36 import metrics

    relevance = [dict(chunk_id="a", grade=2), dict(chunk_id="b", grade=1)]
    value = metrics(["x", "a", "b"], relevance)
    assert value["recall_at_5"] == 1 and value["mrr_at_10"] == 0.5
    assert 0 < value["ndcg_at_10"] < 1
    assert metrics([], relevance) == dict(recall_at_5=0.0, mrr_at_10=0.0, ndcg_at_10=0.0)
    assert metrics(["a", "b"], relevance)["ndcg_at_10"] == 1.0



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
