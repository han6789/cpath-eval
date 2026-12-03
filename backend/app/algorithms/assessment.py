"""客观评分、规则反馈及历史 Beta 记录的只读展示。"""

import math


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
    return round(100 * ratio, 2), ratio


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
    if ratio == 1 and status != "compile_error":
        return "所有功能测试通过。建议解释算法与边界处理；功能通过并不证明所有知识点已完全掌握。"
    if status == "compile_error" or any(d.get("error_pattern") == "compile" for d in diagnostics):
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
