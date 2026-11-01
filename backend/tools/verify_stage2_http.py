"""Read-only real HTTP acceptance against the marked demo API, without paid calls."""

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

import httpx

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:18092")
    parser.add_argument("--directory", type=Path, default=ROOT / "outputs" / "stage2-c-demo-20261030")
    args = parser.parse_args()
    if urlsplit(args.base_url).hostname not in {"127.0.0.1", "localhost"}:
        raise ValueError("演示凭据只允许发送到本机 API")
    directory = args.directory.resolve()
    if not directory.is_relative_to(ROOT / "outputs") or directory == ROOT / "outputs":
        raise ValueError("请选择 outputs 下已标记的演示环境")
    state = json.loads((directory / "stage2-demo.private.json").read_text(encoding="utf-8"))
    if state["kind"] != "cpatheval-stage2.v1":
        raise ValueError("隔离标记不匹配")
    records = []
    with httpx.Client(base_url=args.base_url.rstrip("/") + "/api/v1/", timeout=30, trust_env=False) as client:
        def get(path):
            response = client.get(path)
            records.append(dict(method="GET", path=path, status=response.status_code))
            response.raise_for_status()
            return response.json()["data"]

        assert get("health")["schema"]["current"] == ["0010"]
        for account in state["accounts"]:
            response = client.post("auth/login", json={k: account[k] for k in ("username", "password")})
            records.append(dict(method="POST", path="auth/login", account=account["username"], status=response.status_code))
            response.raise_for_status()
            client.headers["Authorization"] = "Bearer " + response.json()["data"]["token"]
            assert get("auth/me")["username"] == account["username"]
            course = state["course_id"]
            if account["role"] == "teacher":
                assert len(get("teacher/course-management")) == 1
                assert len(get(f"teacher/materials?course_id={course}")) == 4
                assert get("teacher/overview")["submission_count"] == 3
                assert get(f"teacher/course-editions/{state['published_edition']}")["status"] == "published"
            else:
                assert len(get("materials/courses")) == 1
                structure = get(f"courses/{course}/structure")
                assert structure["edition_id"] == state["published_edition"]
                assert get(f"courses/{course}/learning")["totals"]["read_sections"] == 6
                for i in range(6):
                    assert get(f"courses/{course}/sections/s2-sec-{i+1}/lesson")["availability"] == "available"
                assert len(get("graph")["nodes"]) == 24
                assert len(get("problems")) == 18
                report = get("learning/report")
                assert report["trend"] and any(s["observations"] for s in report["states"])
                assert get("learning/path")["id"] == state["paths"][account["username"]]["confirmed"]
                assert get("submissions")
                sessions = get("chat/sessions")
                assert sessions
                # Verify exact source bytes as this authenticated student.
                for doc in state["documents"]:
                    response = client.get(f"materials/{doc['id']}/source")
                    records.append(dict(method="GET", path=f"materials/{doc['id']}/source", status=response.status_code))
                    assert response.status_code == 200
                    assert hashlib.sha256(response.content).hexdigest() == doc["content_revision"]
            response = client.post("auth/logout")
            assert response.status_code == 200
            client.headers.pop("Authorization", None)
    result = dict(transport="actual TCP HTTP against Uvicorn", base_url=args.base_url, checks=len(records),
                  all_passed=True, calls=records, paid_calls=0)
    (directory / "http-acceptance.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n",
                                                    encoding="utf-8", newline="\n")
    print(json.dumps(dict(checks=len(records), all_passed=True, paid_calls=0)))


if __name__ == "__main__":
    main()
