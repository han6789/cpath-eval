from seed.build import build_seed
from seed.import_data import import_seed


def problem_payload():
    original = build_seed()["problems"][0]
    return {k: v for k, v in original.items() if k not in {"id", "is_demo", "source_type"}} | {
        "tests": [{k: v for k, v in t.items() if k != "id"} for t in original["tests"]]
    }


def test_seed_repeatable_and_does_not_reset_password(factory):
    from app.models import User

    with factory() as db:
        before = db.get(User, "student").password_hash
        report = import_seed(db, demo=True, password="Another-Password!")
        assert report["knowledge_points"] == 224
        assert db.get(User, "student").password_hash == before


def test_legacy_problem_writes_are_blocked_and_private_reads_remain(client, headers):
    teacher = headers("teacher")
    payload = problem_payload()
    assert client.post("/api/v1/teacher/problems", headers=teacher, json=payload).status_code == 409
    assert client.put("/api/v1/teacher/problems/problem-001", headers=teacher, json=payload).status_code == 409
    detail = client.get("/api/v1/teacher/problems/problem-001", headers=teacher).json()["data"]
    assert len(detail["tests"]) == len(payload["tests"])
    assert client.get("/api/v1/teacher/problems/problem-001", headers=headers()).status_code == 403
    payload["knowledge_ids"] = ["invalid"]
    assert client.post("/api/v1/teacher/problems", headers=teacher, json=payload).status_code == 409


def test_problem_evidence_immutable(client, headers):
    client.post(
        "/api/v1/submissions",
        headers=headers(),
        json={"problem_id": "problem-001", "code": "int main(void){return 0;}"},
    )
    r = client.put("/api/v1/teacher/problems/problem-001", headers=headers("teacher"), json=problem_payload())
    assert r.status_code == 409


# test_mock: legacy authoring and project contracts are archival compatibility only.
