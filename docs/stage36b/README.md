# 3.6-B 复核材料入口

目前尚未获得独立教师确认，正式质量结论为NOT_RUN，整体交付仍BLOCKED。

1. 先阅读 [审计和方案](../STAGE36B_QUALITY_AUDIT.md)。
2. 教师先逐题确认 [32题标准复核包](teacher_review/README.md)，填写 `teacher_review/teacher_review.json`。参考答案为助手草稿，原32题判据保持原样，异议另立版本。
3. 确认标准后，逐题阅读 `blind_answers/ec36-01.md` 至 `ec36-32.md`，填写 [64条回答评分表](answer_review.json)。检索、引文字面、结论支持性、正确性和可读性分开填写，不能合成总质量分。
4. 为避免看到版本标签，评审前请勿先打开带before/after标签的 [完整原始结果](deepseek-paired.json)。材料仅隐藏标签，不保证评审者未提前接触其他材料；独立性须由实际评审流程确认。
5. [最终报告](../STAGE36B_ACCEPTANCE.md) 包含目前发现的残留问题、真实浏览器证据、费用和测试。助手观察不能替代教师签字。

所有空白/null和NOT_RUN都表示尚未复核，不是通过。原始失败样本不删除；其中ec36-08修复前只返回answer字段，缺citations，属于输出合同失败，原始说明仍保留，不能混同为C知识答案必然错误。
