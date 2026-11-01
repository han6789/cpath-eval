"""Teacher-authored demo inputs, reused without changing the original seed files.

These are manual materials and exercises, never labelled as model output.
Reference programs are executed only by the application's real Judge0 adapter.
"""

from tools.stage2_demo_inputs import EXERCISES, TOPICS

COURSE = "stage2-c-foundations"
ORIGIN = "教师自编演示资料，2026-10-30；AI 仅依据这些资料生成候选和正文，不代表正式教材。"

DEFINITIONS = [
    ["变量与赋值：声明变量后用 = 保存值，读取变量前必须赋值。",
     "整数类型：int 表示范围有限的整数；本课输入约束保证中间结果不溢出。",
     "格式化输入输出：scanf 用 %d 与 int 变量地址读入，printf 用 %d 输出 int。",
     "算术表达式：整数的 +、-、*、/、% 分别计算和、差、积、商和余数。"],
    ["关系比较：<、<=、>、>=、==、!= 比较两个值，结果表达真假。",
     "逻辑运算：&& 表示同时成立，|| 表示至少一个成立，! 表示取反。",
     "条件分支：if/else 依据表达式的真假选择执行语句。",
     "边界分类：把允许的输入分成互斥且覆盖全部输入的类别，并检查边界值。"],
    ["while 循环：每轮先判断条件，再执行循环体；更新状态保证最终终止。",
     "for 循环：把初始化、条件判断、迭代更新集中表达，适合已知次数的重复。",
     "累加器：在循环前初始化，在每轮把当前项合并到已有总量。",
     "循环不变式：在循环各轮的同一位置都成立的性质，用于推理累计结果。"],
    ["数组下标：长度为 n 的数组只允许访问 0 到 n-1 的位置。",
     "顺序遍历：按合法下标依次访问数组元素，不访问 a[n]。",
     "序列聚合：遍历各元素并更新和、最大值或计数；极值从实际元素初始化。",
     "数组边界：读写前确认下标非负且严格小于长度，并确认长度未超过容量。"],
    ["函数参数：形参接收调用者传入的值，值传递不会自动改变调用者的局部变量。",
     "返回值：用 return 把计算结果交还调用者，并保证所有需要的路径都有返回。",
     "辗转相除：反复把 (a,b) 更新为 (b,a%b)，b 为零时返回 a。",
     "分解调试：把可独立验证的计算拆为函数，先验证函数，再检查调用和组合。"],
    ["字符数组：用 char 数组存储一组字符，数组容量限制可写入的字符数。",
     "字符串终止符：C 字符串用空字符 '\\0' 标记结束，容量必须包含这个字节。",
     "指针遍历：指针依次指向字符，遇到字符串终止符就停止，并始终留在数组内。",
     "字符串边界：输入宽度最多为容量减一，为终止符留出空间，不能越界读写。"],
]

# Explicit instructional claims support real extraction. They are manual source text.
RELATIONS = [
    "在本节的整数算术表达式练习中，理解整数类型是正确解释整数运算结果的必要先修。",
    "在本节的复合 if 条件分支练习中，理解逻辑运算是正确组合条件的必要先修。",
    "在本节的累加器循环中，正确维护累加器是建立求和循环不变式的必要先修。",
    "理解数组下标是实现安全顺序遍历的必要先修；理解顺序遍历是实现序列聚合的必要先修。",
    "在本节的函数分解调试中，理解函数参数和返回值是独立验证函数接口的必要先修。",
    "理解字符串终止符是正确实现指针遍历的必要先修；理解字符数组是检查字符串边界的必要先修。",
]


def normalize_code(code):
    """Correct the legacy seed's double-escaped C newline in our new copy only."""
    return code.replace(r"\\n", r"\n")


def materials():
    lectures = []
    for i, topic in enumerate(TOPICS):
        lectures.append(
            f"## 第{i + 1}章 {topic[0]}\n\n{ORIGIN}\n\n"
            + "\n".join(DEFINITIONS[i])
            + f"\n\n{RELATIONS[i]}\n\n{topic[2]}\n\n"
            + f"示例片段（未执行，不声称通过评测）：\n```c\n{normalize_code(topic[3])}\n```\n\n"
            + f"易错点：{topic[4]}\n纠正：{topic[5]}\n理解检查：{topic[6]}\n"
        )
    return {
        "01-教师自编课程大纲.md": f"# C 语言入门到实践\n\n{ORIGIN}\n\n" + "\n".join(
            f"## 第{i + 1}章 {topic[0]}\n学习目标：" + "、".join(topic[1]) + "。\n"
            for i, topic in enumerate(TOPICS)
        ),
        "02-教师自编变量与分支.md": "\n".join(lectures[:2]),
        "03-教师自编循环与数组.md": "\n".join(lectures[2:4]),
        "04-教师自编函数与字符串.md": "\n".join(lectures[4:]),
    }


def problem_content(index, knowledge_ids):
    _, title, statement, inputs, outputs, code, cases = EXERCISES[index]
    return dict(
        title=title, description=statement + "\n\n来源：教师自编演示练习；非 AI 生成。",
        input_description=inputs, output_description=outputs,
        constraints_text=inputs, starter_code="#include <stdio.h>\nint main(void) {\n    return 0;\n}\n",
        reference_code=normalize_code(code), difficulty=1 if index < 9 else 2,
        time_limit=2.0, memory_limit=128000, weights={"correctness": 1.0},
        knowledge_ids=knowledge_ids,
        tests=[dict(id=f"s2-case-{index + 1}-{j + 1}", stdin=stdin, expected_output=expected,
                    hidden=j > 0, weight=1.0, knowledge_ids=knowledge_ids,
                    explanation="教师自编用例；仅公开样例允许学生查看。")
               for j, (stdin, expected) in enumerate(cases)],
    )
