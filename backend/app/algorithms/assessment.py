"""纯函数：客观评分、候选诊断与可解释 Beta 掌握度。"""

import math
import re


def score_submission(results: list[dict], weights: dict, code: str, time_limit: float) -> tuple[float, float]:
    allowed = {"correctness", "efficiency", "quality", "style"}
    if (
        not weights
        or set(weights) - allowed
        or any(v < 0 for v in weights.values())
        or not math.isclose(sum(weights.values()), 1, abs_tol=1e-6)
    ):
        raise ValueError("评分权重必须非负、合计1且属于支持的维度")
    total = sum(r.get("weight", 1) for r in results)
    ratio = sum(r.get("weight", 1) for r in results if r["passed"]) / total if total else 0
    # Static indicators are deliberately limited proxies, not proof of semantic quality.
    dimensions = {
        "correctness": ratio,
        "efficiency": ratio * max(0, 1 - max((r.get("time") or 0 for r in results), default=0) / time_limit),
        "quality": ratio * (0.5 + 0.5 * bool(re.search(r"\breturn\b", code))),
        "style": ratio * (0.5 + 0.5 * ("\n" in code and len(max(code.splitlines(), key=len, default="")) <= 120)),
    }
    from app.config import get_settings

    if not get_settings().legacy_learning_enabled:
        return round(100 * ratio, 2), ratio
    return round(100 * sum(dimensions[k] * w for k, w in weights.items()), 2), ratio


def diagnose(results: list[dict], knowledge_ids: list[str]) -> list[dict]:
    failed = [r for r in results if not r["passed"]]
    if not failed:
        return []
    candidates = {}
    for r in failed:
        compilation = r["status"] == "Compilation Error"
        tags = r.get("knowledge_ids") or knowledge_ids
        for k in tags:
            item = candidates.setdefault(
                k,
                {
                    "knowledge_id": k,
                    "confidence": 0.45,
                    "error_pattern": "compile" if compilation else "boundary_or_logic",
                    "evidence": [],
                    "review": "请结合反例复习该知识点；该关联是候选推断，不能确定唯一原因。",
                },
            )
            item["evidence"].append(
                {"test_id": r["test_case_id"], "status": r["status"], "source": "judge0_test_result"}
            )
            item["confidence"] = min(0.85, item["confidence"] + 0.1)
    return list(candidates.values())


def update_mastery(
    alpha: float, beta: float, ratio: float, evidence_count: int, duplicate: bool = False
) -> tuple[float, float, bool]:
    if not 0 <= ratio <= 1:
        raise ValueError("通过率必须在0到1之间")
    # At most five different source versions per learner/problem contribute evidence.
    if duplicate or evidence_count >= 5:
        return alpha, beta, False
    return alpha + 2 * ratio, beta + 2 * (1 - ratio), True


def posterior(alpha: float, beta: float) -> dict:
    mean = alpha / (alpha + beta)
    variance = alpha * beta / ((alpha + beta) ** 2 * (alpha + beta + 1))
    delta = 1.96 * math.sqrt(variance)
    return {
        "mastery": round(mean, 4),
        "confidence_interval": [round(max(0, mean - delta), 4), round(min(1, mean + delta), 4)],
        "evidence_weight": round(alpha + beta - 2, 2),
        "confidence_method": "Beta后验正态近似，未做教学效度校准",
    }


def rule_feedback(status: str, ratio: float | None, diagnostics: list, level: int = 1) -> str:
    if status == "service_error":
        return "评测服务当前不可用，本次没有评分，也不会更新知识掌握度。请查看服务错误后重试。"
    if ratio == 1:
        return "所有功能测试通过。建议解释算法与边界处理；功能通过并不证明所有知识点已完全掌握。"
    if any(d.get("error_pattern") == "compile" for d in diagnostics):
        return [
            "编译未通过。先定位第一条编译错误附近的声明、分号与类型。",
            "尝试把报错行缩小成最小例子，核对变量作用域和函数原型。",
            "按编译器报告的首个行号检查：前一行是否缺分号、括号是否配对、参数类型是否一致。修复后重新编译，再处理后续错误。",
        ][level - 1]
    return [
        "部分测试未通过。先检查输入边界和输出格式，候选知识关联见下方证据。",
        "为零值、负数、重复值和最小输入手算结果，追踪循环首尾下标。哪一步首次偏离预期？",
        "逐步列出初始状态、循环不变量、终止条件和最终输出；特别检查整数范围、空输入及 <= 与 < 的区别。隐藏用例不会作为提示内容泄露。",
    ][level - 1]
