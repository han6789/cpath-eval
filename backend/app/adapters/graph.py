from neo4j import GraphDatabase, Query
from sqlalchemy import select
from app.models import GraphNode, GraphEdge
from app.course_contract import EDGE_TYPES, NODE_KINDS


class GraphUnavailable(RuntimeError):
    pass


class Neo4jGraph:
    def __init__(self, settings):
        self.session_options = {"database": settings.neo4j_database} if settings.neo4j_database else {}
        self.driver = GraphDatabase.driver(
            settings.neo4j_uri, auth=(settings.neo4j_user, settings.neo4j_password), connection_timeout=5
        )

    def sync(self, db):
        # Labels/types are selected from a fixed allowlist; values always use parameters.
        try:
            with self.driver.session(**self.session_options) as session:
                session.run("CREATE CONSTRAINT stable_id IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE").consume()
                for kind in NODE_KINDS:
                    rows = [
                        {
                            "id": n.id,
                            "name": n.name,
                            "chapter": n.chapter,
                            "knowledge_type": n.knowledge_type,
                            "description": n.description,
                            "kind": n.kind,
                            "source_type": n.source_type,
                            "is_demo": n.is_demo,
                        }
                        for n in db.scalars(select(GraphNode).where(GraphNode.kind == kind))
                    ]
                    session.run(
                        f"UNWIND $rows AS row MERGE (n:Entity:{kind} {{id:row.id}}) SET n += row", rows=rows
                    ).consume()
                # Exact mirror: remove obsolete relationships within this managed projection.
                session.run("MATCH (a:Entity)-[r]->(b:Entity) WHERE r.managed = 'cpatheval' DELETE r").consume()
                for kind in EDGE_TYPES:
                    rows = [
                        {"source": e.source, "target": e.target, "id": e.id, "description": e.description}
                        for e in db.scalars(select(GraphEdge).where(GraphEdge.kind == kind))
                    ]
                    session.run(
                        f"UNWIND $rows AS row MATCH (a:Entity {{id:row.source}}),(b:Entity {{id:row.target}}) MERGE (a)-[r:{kind}]->(b) SET r.id=row.id,r.description=row.description,r.managed='cpatheval'",
                        rows=rows,
                    ).consume()
        except Exception as exc:
            raise GraphUnavailable("Neo4j 同步失败，请检查配置；未切换到其他后端") from exc

    def query(self, ids: list[str]):
        try:
            with self.driver.session(default_access_mode="READ", **self.session_options) as session:
                nodes = [dict(r["n"]) for r in session.run("MATCH (n:Entity) WHERE n.id IN $ids RETURN n", ids=ids)]
                edges = [
                    {"id": r["r"].get("id"), "source": r["a"], "target": r["b"], "kind": r["t"]}
                    for r in session.run(
                        "MATCH (a:Entity)-[r]->(b:Entity) WHERE a.id IN $ids AND b.id IN $ids RETURN r,a.id AS a,b.id AS b,type(r) AS t",
                        ids=ids,
                    )
                ]
                if len(nodes) != len(ids):
                    raise GraphUnavailable("Neo4j 投影未同步，请运行图谱同步命令")
                return nodes, edges
        except GraphUnavailable:
            raise
        except Exception as exc:
            raise GraphUnavailable("Neo4j 查询不可用，未自动回退 SQL") from exc

    def expand(self, seeds, allowed_ids, *, depth=1):
        """Read-only, bounded discovery. SQL publication must validate every returned edge."""
        if depth not in {1, 2} or len(seeds) > 3 or not set(seeds) <= set(allowed_ids):
            raise ValueError("invalid graph expansion scope")
        if not seeds:
            return {"found_seeds": [], "paths": []}
        query = Query(
            "MATCH p=(s:Entity)-[:PREREQUISITE_OF|SIMILAR_TO*1.." + str(depth) + "]-(n:Entity) "
            "WHERE s.id IN $seeds AND all(v IN nodes(p) WHERE v.id IN $allowed) "
            "AND all(r IN relationships(p) WHERE r.managed = 'cpatheval') "
            "RETURN [v IN nodes(p) | v.id] AS nodes, "
            "[r IN relationships(p) | {source:startNode(r).id,target:endNode(r).id,kind:type(r)}] AS edges, "
            "length(p) AS depth,n.id AS target ORDER BY depth,target LIMIT 32",
            timeout=3,
        )
        try:
            with self.driver.session(default_access_mode="READ", **self.session_options) as session:
                found = [
                    r["id"]
                    for r in session.run(
                        Query("MATCH (n:Entity) WHERE n.id IN $ids RETURN n.id AS id", timeout=3), ids=seeds
                    )
                ]
                paths = [dict(r) for r in session.run(query, seeds=seeds, allowed=list(allowed_ids))]
                return {"found_seeds": found, "paths": paths}
        except Exception as exc:
            raise GraphUnavailable("Neo4j 邻居查询失败，未将SQL结果冒充图查询") from exc

    def close(self):
        self.driver.close()


if __name__ == "__main__":
    from app.config import get_settings
    from app.db import SessionLocal

    graph = Neo4jGraph(get_settings())
    try:
        with SessionLocal() as db:
            graph.sync(db)
        print("Neo4j 同步完成")
    finally:
        graph.close()
