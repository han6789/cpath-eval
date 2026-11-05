"""Offline teacher packet builder. Read-only SQLite; never overwrite completed reviews."""

import argparse
import hashlib
import json
from pathlib import Path
import sqlite3


ROOT = Path(__file__).resolve().parents[2]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(database, output):
    dataset = ROOT / "backend/evaluation/rag36_questions.v1.json"
    draft_file = ROOT / "backend/evaluation/rag36b_reference_drafts.v1.json"
    questions = json.loads(dataset.read_text(encoding="utf-8"))["questions"]
    drafts = json.loads(draft_file.read_text(encoding="utf-8"))["answers"]
    if len(questions) != 32 or len(drafts) != len(questions):
        raise ValueError("Expected all 32 frozen questions and separate draft answers")
    output.mkdir(parents=True, exist_ok=False)
    manifest = dict(dataset_sha256=digest(dataset), draft_sha256=digest(draft_file),
                    independent_review_status="NOT_RUN", source_chunks={})
    worksheet = []
    with sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True) as db:
        for q, draft in zip(questions, drafts, strict=True):
            text = [f"# {q['id']} 教师独立复核", "", "状态：NOT_RUN。拟议答案未经教师确认，不进入模型输入。", "",
                    q["question"], "", f"课程小节：{q['section_title']}", "", "## 冻结原判据（保持原样）", ""]
            text += ["- " + criterion for criterion in q["answer_criteria"]]
            text += ["", "## 拟议参考答案（助手草稿）", "", draft, "", "## 原教材证据（不是标准补充）", ""]
            for ref in q["relevance"]:
                row = db.execute("SELECT content,page,locator FROM document_chunks WHERE id=?", (ref["chunk_id"],)).fetchone()
                if not row or row[1] != ref["page"]:
                    raise ValueError("Source missing or changed: " + ref["chunk_id"])
                manifest["source_chunks"][ref["chunk_id"]] = hashlib.sha256(row[0].encode()).hexdigest()
                text += [f"### {row[2]} · {ref['chunk_id']} · 原标注相关等级{ref['grade']}", "", "```text", row[0], "```", ""]
            text += ["## 独立判断（请教师填写）", "", "- 原判据是否合理、哪些是必要前提、哪些只是补充？", "- 拟议答案有哪些事实或版本错误？请写出修正及依据。", "- 标注块是否覆盖核心问题？是否需要新增相关块（请另立版本，不修改冻结集）？", "- 拟议答案及判据：确认 / 需修改 / 无法判断；评审人、日期、版本：", "", "## 通用标准核验入口", "", "- [WG14 N1570 C11委员会草案](https://www.open-std.org/jtc1/sc22/wg14/www/docs/n1570.pdf)", "- [WG14 N3096 C23工作草案](https://www.open-std.org/jtc1/sc22/wg14/www/docs/n3096.pdf)", "", "请按对象类型、表达式转换、指针边界及库函数所在条款核对。草案不冒称课程教材或已确认教师答案。", ""]
            (output / (q["id"] + ".md")).write_text("\n".join(text), encoding="utf-8", newline="\n")
            worksheet.append(dict(question_id=q["id"], reviewer=None, review_date=None, status="NOT_RUN",
                                  confirmed_reference_answer=None, confirmed_criteria=None, criterion_disputes=[],
                                  retrieval=dict(relevance_confirmed=None, notes=None),
                                  citation=dict(literal_accuracy=None, claim_support=None, notes=None),
                                  correctness=dict(score_0_to_2=None, core_errors=[], missing_conditions=[]),
                                  readability=dict(score_1_to_5=None, notes=None)))
    for name, data in [("manifest.json", manifest), ("teacher_review.json", worksheet)]:
        (output / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    (output / "README.md").write_text(
        "# 32题独立教师复核包\n\n所有确认状态默认NOT_RUN；空白不是通过。先逐题确认答案与冻结判据，再盲评前后回答。\n\n"
        "每题md包含原题、原判据、助手拟议答案、隔离库原文和页码。teacher_review.json供填写，不能把助手草稿自动设为确认。\n\n"
        "检索相关性、引文字面及结论支持性、回答正确性、教学可读性分别记录，不合成总分。判据异议单列版本，原32题和旧分数不覆盖。\n",
        encoding="utf-8", newline="\n")
    return len(worksheet)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print("Created teacher packet, questions:", build(args.database, args.output))
