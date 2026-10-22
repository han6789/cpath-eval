"""保守的词法信号；不声称等价于编译器分析，也不执行提交代码。"""

import re


def analyze(code: str, knowledge_ids: list[str]) -> list[dict]:
    # Strip comments so an educational example in a comment is not treated as a call.
    cleaned = re.sub(r"/\*.*?\*/|//[^\n]*", lambda m: "\n" * m.group().count("\n"), code, flags=re.S)
    findings = []
    rules = [
        (r"\bgets\s*\(", "unbounded_input", "gets 缺乏边界限制，应优先考虑有容量参数的输入函数。", "kp-04-15"),
        (
            r"\b(?:malloc|calloc|realloc)\s*\(",
            "allocation_review",
            "出现动态分配；请人工核对失败检查、所有权和所有释放路径。",
            "kp-10-14",
        ),
    ]
    for pattern, kind, message, knowledge_id in rules:
        match = re.search(pattern, cleaned)
        if match:
            findings.append(
                {
                    "source": "lexical_static_signal",
                    "pattern": kind,
                    "line": cleaned[: match.start()].count("\n") + 1,
                    "message": message,
                    "knowledge_id": knowledge_id if knowledge_id in knowledge_ids else None,
                    "confidence": 0.4,
                    "limitation": "词法提示可能有误报，需要结合代码人工确认",
                }
            )
    return findings
