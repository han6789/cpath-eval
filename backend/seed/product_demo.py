"""Original teacher-authored demonstration content. No AI history or student results."""

import hashlib

from sqlalchemy import select

from app.course_contract import DraftInput, ReviewInput, Transition
from app.lesson_contract import SaveLessonRequest
from app.models import (
    Classroom, Course, CourseDocument, CourseEdition, CoursePublication, DocumentChunk,
    Enrollment, Problem, ProblemKnowledge, TestCase, User,
)
from app.security import hash_password
from app.services import curriculum, lesson_content
from app.services.document_parser import parse_document

COURSE_ID = "demo-c-foundations"
SOURCE_NOTE = "教师自编演示样例，2026-10-30；非正式教材抽取，代码示例未声称通过评测。"

TOPICS = [
    ("变量、输入与表达式", ["变量与赋值", "整数类型", "格式化输入输出", "算术表达式"],
     "变量用于保存计算中的值。先声明类型，再赋值使用。scanf 读取整数时需要传入变量地址，printf 的 %d 输出整数。整数除法会截去小数部分。",
     'int a = 3, b = 5;\nprintf("%d\\n", a + b);',
     "把赋值符号 = 和相等比较 == 混淆。", "给变量赋值使用 =，判断两个数相等使用 ==。",
     "如果 a=7、b=2，a/b 与 a%b 分别是什么？为什么？"),
    ("条件判断与边界分类", ["关系比较", "逻辑运算", "条件分支", "边界分类"],
     "if 根据条件的真假选择执行路径。关系表达式与逻辑运算可组合条件；&& 和 || 有短路求值。分类时应先列出边界值，再检查各分支是否互斥且覆盖全部输入。",
     'if (x > 0) printf("positive\\n");\nelse if (x < 0) printf("negative\\n");\nelse printf("zero\\n");',
     "只考虑正数和负数，遗漏零。", "先列出正、负、零三个互斥类别，再分别处理。",
     "判断闰年时，为什么不能只判断年份是否被 4 整除？"),
    ("循环与累计计算", ["while 循环", "for 循环", "累加器", "循环不变式"],
     "while 在每轮执行前判断条件，条件为零时结束。循环必须使状态逐渐接近终止条件。累加器先初始化，再逐项更新。计算 1 到 n 的和时，第 i 轮结束后 sum 等于前 i 个数的和，这个性质帮助检查边界。",
     'int sum = 0;\nfor (int i = 1; i <= n; i++) {\n    sum += i;\n}\nprintf("%d\\n", sum);',
     "累加器未初始化，或循环条件漏掉最后一个数。", "明确 sum 的初值与 i 的起止范围，用 n=0、n=1 和一般值检查。",
     "把 i<=n 改为 i<n 会漏掉什么？n=0 时循环会执行几次？"),
    ("数组与顺序遍历", ["数组下标", "顺序遍历", "序列聚合", "数组边界"],
     "长度为 n 的数组有效下标为 0 到 n-1。顺序遍历常用 i<n。求最大值时可以用第一个元素初始化，不能固定用零，否则全负数输入会失败。读取数据前应检查长度在声明容量内。",
     'int best = a[0];\nfor (int i = 1; i < n; i++) {\n    if (a[i] > best) best = a[i];\n}',
     "访问 a[n]，或把最大值初始设为零。", "使用严格的小于长度的上界；从实际数据初始化极值。",
     "数组为 {-5,-2,-9} 时，把 best 初始化为 0 会发生什么？"),
    ("函数与问题分解", ["函数参数", "返回值", "辗转相除", "分解调试"],
     "函数通过参数接收输入，通过返回值给出结果。将重复的计算抽成函数可以独立检查。辗转相除法不断用 (b,a%b) 替换 (a,b)，直到 b=0，此时 a 为最大公约数。求最小公倍数应先除后乘，并处理零。",
     'int gcd(int a, int b) {\n    while (b != 0) {\n        int r = a % b;\n        a = b; b = r;\n    }\n    return a;\n}',
     "写了计算过程，却没有返回结果；或交换 a、b 时丢失原值。", "使用临时变量并检查 return，分别验证基础函数与主程序。",
     "用辗转相除计算 gcd(18,12) 时，a 和 b 如何依次变化？"),
    ("字符串与指针遍历", ["字符数组", "字符串终止符", "指针遍历", "字符串边界"],
     "C 字符串存放在字符数组中，以空字符 \\0 结束。容量要包括末尾空字符。读取单词时为 scanf 指定最大宽度，避免超过数组边界；遍历时遇到终止符停止，不把终止符计入长度。",
     'char text[101];\nscanf("%100s", text);\nint len = 0;\nwhile (text[len] != \'\\0\') len++;',
     "容量只按可见字符数申请，没有给终止符留空间。", "可见字符最多100个时使用至少101字节，并限制输入宽度。",
     "字符串 \"cat\" 在数组中至少需要几个字节？末尾那个字节有什么作用？"),
]


def program(body, helpers=""):
    return f"#include <stdio.h>\n#include <string.h>\n{helpers}\nint main(void) {{\n{body}\n    return 0;\n}}\n"


# Each tuple contains a section, statement, input/output specification, reference,
# and original sample cases. References remain teacher-side; results are never seeded.
EXERCISES = [
    (0, "两数之和", "读取两个整数，输出它们的和。", "两个整数 a、b，绝对值不超过10000。", "输出 a+b。", program('int a,b; scanf("%d%d",&a,&b); printf("%d\\n",a+b);'), [("3 5\n", "8\n"), ("-7 7\n", "0\n"), ("0 0\n", "0\n")]),
    (0, "整数乘积", "计算两个整数的乘积。", "两个整数，绝对值不超过1000。", "输出乘积。", program('int a,b; scanf("%d%d",&a,&b); printf("%d\\n",a*b);'), [("3 4\n", "12\n"), ("-2 5\n", "-10\n"), ("0 8\n", "0\n")]),
    (0, "交换输出", "按相反顺序输出输入的两个整数。", "两个整数 a、b。", "用一个空格分隔输出 b 和 a。", program('int a,b; scanf("%d%d",&a,&b); printf("%d %d\\n",b,a);'), [("2 9\n", "9 2\n"), ("-1 0\n", "0 -1\n"), ("7 7\n", "7 7\n")]),
    (1, "较大的数", "比较两个整数，输出较大的那个。", "两个整数，绝对值不超过10000。", "输出最大值。", program('int a,b; scanf("%d%d",&a,&b); printf("%d\\n",a>b?a:b);'), [("2 9\n", "9\n"), ("-8 -3\n", "-3\n"), ("4 4\n", "4\n")]),
    (1, "整数符号", "将输入分类为正数、负数或零。", "一个整数。", "正数输出1，负数输出-1，零输出0。", program('int x; scanf("%d",&x); printf("%d\\n",(x>0)-(x<0));'), [("9\n", "1\n"), ("-1\n", "-1\n"), ("0\n", "0\n")]),
    (1, "闰年判断", "按公历规则判断给定年份是否为闰年。", "整数年份 y，范围1到9999。", "闰年输出YES，否则输出NO。", program('int y; scanf("%d",&y); puts((y%400==0 || (y%4==0 && y%100!=0))?"YES":"NO");'), [("2024\n", "YES\n"), ("1900\n", "NO\n"), ("2000\n", "YES\n")]),
    (2, "累加到 N", "计算从1到n的所有整数之和，n=0时结果为0。", "整数 n，范围0到10000。", "输出和。", program('int n,sum=0; scanf("%d",&n); for(int i=1;i<=n;i++) sum+=i; printf("%d\\n",sum);'), [("5\n", "15\n"), ("0\n", "0\n"), ("100\n", "5050\n")]),
    (2, "阶乘计算", "计算 n 的阶乘，规定0!=1。", "整数 n，范围0到12。", "输出 n!。", program('int n; long long f=1; scanf("%d",&n); for(int i=1;i<=n;i++) f*=i; printf("%lld\\n",f);'), [("5\n", "120\n"), ("0\n", "1\n"), ("12\n", "479001600\n")]),
    (2, "各位数字之和", "计算非负整数各位数字的和。", "整数 n，范围0到1000000000。", "输出各位数字之和。", program('int n,s=0; scanf("%d",&n); while(n){s+=n%10; n/=10;} printf("%d\\n",s);'), [("1234\n", "10\n"), ("0\n", "0\n"), ("90008\n", "17\n")]),
    (3, "数组求和", "对给定整数序列求和。", "第一行n（1到100），接着n个绝对值不超过1000的整数。", "输出序列和。", program('int n,a[100],s=0; scanf("%d",&n); for(int i=0;i<n;i++){scanf("%d",&a[i]); s+=a[i];} printf("%d\\n",s);'), [("3\n1 2 3\n", "6\n"), ("1\n-7\n", "-7\n"), ("4\n-2 2 -5 5\n", "0\n")]),
    (3, "数组最大值", "找出序列中的最大元素。", "第一行n（1到100），接着n个绝对值不超过10000的整数。", "输出最大值。", program('int n,x,b; scanf("%d%d",&n,&b); for(int i=1;i<n;i++){scanf("%d",&x); if(x>b)b=x;} printf("%d\\n",b);'), [("4\n1 9 2 3\n", "9\n"), ("3\n-5 -2 -9\n", "-2\n"), ("1\n0\n", "0\n")]),
    (3, "统计偶数", "统计序列中偶数的数量，零也属于偶数。", "n（1到100），随后n个整数。", "输出偶数数量。", program('int n,x,c=0; scanf("%d",&n); for(int i=0;i<n;i++){scanf("%d",&x); if(x%2==0)c++;} printf("%d\\n",c);'), [("5\n1 2 3 4 5\n", "2\n"), ("3\n0 -2 8\n", "3\n"), ("1\n7\n", "0\n")]),
    (4, "最大公约数", "求两个非负整数的最大公约数，二者不同时为零。", "a、b，范围0到10000。", "输出最大公约数。", program('int a,b; scanf("%d%d",&a,&b); printf("%d\\n",gcd(a,b));', 'int gcd(int a,int b){while(b){int r=a%b; a=b; b=r;} return a;}'), [("18 12\n", "6\n"), ("0 7\n", "7\n"), ("17 13\n", "1\n")]),
    (4, "最小公倍数", "求两个非负整数的最小公倍数；任意数与0的最小公倍数为0。", "a、b，范围0到10000。", "输出最小公倍数。", program('int a,b; scanf("%d%d",&a,&b); printf("%d\\n",a==0||b==0?0:(a/gcd(a,b))*b);', 'int gcd(int a,int b){while(b){int r=a%b; a=b; b=r;} return a;}'), [("6 8\n", "24\n"), ("0 0\n", "0\n"), ("7 7\n", "7\n")]),
    (4, "素数判断", "判断一个整数是否为素数，n<2时不是素数。", "整数 n，范围0到1000000。", "是素数输出YES，否则输出NO。", program('int n; scanf("%d",&n); int p=n>=2; for(int i=2;i<=n/i;i++) if(n%i==0){p=0;break;} puts(p?"YES":"NO");'), [("17\n", "YES\n"), ("1\n", "NO\n"), ("49\n", "NO\n")]),
    (5, "单词长度", "计算一个非空英文单词的字符数。", "一个仅含英文字母的单词，长度1到100。", "输出长度，不含字符串终止符。", program('char s[101]; scanf("%100s",s); int n=0; while(s[n])n++; printf("%d\\n",n);'), [("hello\n", "5\n"), ("a\n", "1\n"), ("CProgram\n", "8\n")]),
    (5, "统计小写字母", "统计单词中小写英文字母的数量。", "一个英文字母组成的非空单词，长度不超过100。", "输出小写字母数量。", program('char s[101]; scanf("%100s",s); int c=0; for(char *p=s;*p;p++)if(*p>=\'a\'&&*p<=\'z\')c++; printf("%d\\n",c);'), [("HelloC\n", "4\n"), ("ABC\n", "0\n"), ("abc\n", "3\n")]),
    (5, "反转单词", "将输入单词的字符顺序反转输出。", "一个英文字母组成的非空单词，长度不超过100。", "输出反转后的单词。", program('char s[101]; scanf("%100s",s); int n=(int)strlen(s); for(int i=n-1;i>=0;i--)putchar(s[i]); putchar(\'\\n\');'), [("hello\n", "olleh\n"), ("a\n", "a\n"), ("abcXYZ\n", "ZYXcba\n")]),
]


def knowledge_ids(section):
    return [f"demo-k-{section * 4 + j + 1:02}" for j in range(4)]


def manual_source():
    return dict(kind="manual", locator=SOURCE_NOTE)


def attributed(text):
    return dict(text=text, origin="teacher", citation_ids=[], note="教师自编演示样例")


def demo_materials():
    lectures = [f"## {i + 1}. {t[0]}\n\n{t[2]}\n\n示例（未执行）：\n```c\n{t[3]}\n```\n\n易错点：{t[4]}\n更正：{t[5]}\n\n理解检查：{t[6]}\n"
                for i, t in enumerate(TOPICS)]
    return {
        "01-课程大纲-演示.md": "# C 语言入门课程大纲\n\n" + SOURCE_NOTE + "\n\n" + "\n".join(
            f"## 第{i + 1}章 {t[0]}\n学习目标：理解并练习" + "、".join(t[1]) + "。\n" for i, t in enumerate(TOPICS)),
        "02-变量与分支-演示.md": "# 变量与分支\n\n" + SOURCE_NOTE + "\n\n" + "\n".join(lectures[:2]),
        "03-循环与数组-演示.md": "# 循环与数组\n\n" + SOURCE_NOTE + "\n\n" + "\n".join(lectures[2:4]),
        "04-函数与字符串-演示.md": "# 函数与字符串\n\n" + SOURCE_NOTE + "\n\n" + "\n".join(lectures[4:]),
    }


def install_demo(db, password):
    """Idempotent namespace import. Existing demo/course/passwords are left intact."""
    existing = db.get(Course, COURSE_ID)
    head = db.get(CoursePublication, COURSE_ID)
    if head and len(db.get(CourseEdition, head.edition_id).payload.get("lessons", [])) == 6:
        return {"reused": True, "course_id": COURSE_ID, "sections": 6, "knowledge": 24, "problems": 18, "materials": 4}
    if len(password) < 12:
        raise ValueError("演示密码必须至少12位")
    for username, role, name in [("demo-teacher", "teacher", "演示教师"),
                                 ("demo-student", "student", "演示学生一"), ("demo-student2", "student", "演示学生二")]:
        account = db.scalar(select(User).where(User.username == username))
        if account and not (existing and account.id == username and account.role == role):
            raise ValueError("演示账号名称被占用，不覆盖已有用户")
        if not account:
            db.add(User(id=username, username=username, role=role, display_name=name, password_hash=hash_password(password)))
    if not existing:
        db.add(Course(id=COURSE_ID, title="C 语言程序设计 · 从入门到实践", description="教师自编演示课程：6章6节、24个知识点、18道练习和4份资料。阅读与真实评测分别记录；不预置学生成绩。"))
    db.flush()
    if not db.get(Classroom, "demo-c-class"):
        db.add(Classroom(id="demo-c-class", title="C 语言演示班", teacher_id="demo-teacher", course_id=COURSE_ID))
    db.flush()
    for username in ["demo-student", "demo-student2"]:
        if not db.scalar(select(Enrollment).where(Enrollment.user_id == username, Enrollment.class_id == "demo-c-class")):
            db.add(Enrollment(user_id=username, class_id="demo-c-class"))
    db.commit()
    nodes, relations = [], []
    for i, topic in enumerate(TOPICS):
        chapter, section = f"demo-ch-{i + 1}", f"demo-sec-{i + 1}"
        nodes.extend([dict(id=chapter, kind="Chapter", name=f"第{i + 1}章 {topic[0]}", parent_id=COURSE_ID, position=i,
                           source=manual_source(), is_demo=True),
                      dict(id=section, kind="Section", name=topic[0], parent_id=chapter, position=0,
                           source=manual_source(), is_demo=True)])
        for j, (kid, name) in enumerate(zip(knowledge_ids(i), topic[1])):
            nodes.append(dict(id=kid, kind="KnowledgePoint", name=name, parent_id=section, position=j,
                              description=topic[2], source=manual_source(), is_demo=True))
        for source, target in zip(knowledge_ids(i), knowledge_ids(i)[1:]):
            relations.append(dict(source=source, target=target, kind="PREREQUISITE_OF", reason="教师编排：先理解前项再学习后项。", provenance=manual_source()))
        if i:
            prerequisite_section = 2 if i in {3, 4} else i - 1
            relations.append(dict(source=knowledge_ids(prerequisite_section)[-1], target=knowledge_ids(i)[0],
                                  kind="PREREQUISITE_OF", reason="教师编排的跨章节必要基础。", provenance=manual_source()))
    # Knowledge must exist before attaching real exercises, so publish structure first.
    teacher = db.get(User, "demo-teacher")
    if not head:
        row = curriculum.create(db, teacher, COURSE_ID, DraftInput(expected_edition_id=None, curriculum=dict(nodes=nodes, relations=relations)))
        publish_demo(db, teacher, row["id"])
    bindings = []
    for i, (section, title, statement, inputs, outputs, _, cases) in enumerate(EXERCISES):
        pid, kids = f"demo-problem-{i + 1:02}", knowledge_ids(section)
        if not db.get(Problem, pid):
            db.add(Problem(id=pid, course_id=COURSE_ID, title=title, description=statement + "\n教师自编演示练习。",
                       input_description=inputs, output_description=outputs,
                       starter_code='#include <stdio.h>\n\nint main(void) {\n    // 在这里完成程序\n    return 0;\n}\n',
                       difficulty=min(4, section // 2 + 1), source_type="teacher_demo", is_demo=True))
            db.flush()
            db.add_all([ProblemKnowledge(problem_id=pid, knowledge_id=k) for k in kids])
            for j, (stdin, expected) in enumerate(cases):
                db.add(TestCase(id=f"demo-case-{i + 1:02}-{j}", problem_id=pid, stdin=stdin, expected_output=expected,
                                hidden=j > 0, weight=1.0, knowledge_ids=kids))
        bindings.append(dict(kind="problem", target_id=pid, knowledge_ids=kids, source=manual_source()))
    for i, (filename, text) in enumerate(demo_materials().items()):
        raw = text.encode("utf-8")
        did = f"demo-material-{i + 1}"
        chunks, warnings = parse_document(filename, raw)
        if not db.get(CourseDocument, did):
            doc = CourseDocument(id=did, course_id=COURSE_ID, owner_id=teacher.id, filename=filename,
                                 content_hash=hashlib.sha256(raw).hexdigest(), original=raw, warnings=warnings)
            db.add(doc)
            db.flush()
            db.add_all([DocumentChunk(id=f"{did}-chunk-{j}", document_id=did, position=j, **c) for j, c in enumerate(chunks)])
        bindings.append(dict(kind="document", target_id=did, knowledge_ids=sum([knowledge_ids(s) for s in range(6)], []),
                             visibility="teacher", source=manual_source()))
    db.commit()
    head = db.get(CoursePublication, COURSE_ID)
    pending = db.scalar(select(CourseEdition).where(CourseEdition.course_id == COURSE_ID, CourseEdition.status == "draft",
                                                   CourseEdition.base_id == head.edition_id).order_by(CourseEdition.number.desc()))
    row = curriculum.public(db, pending) if pending else curriculum.create(db, teacher, COURSE_ID,
        DraftInput(expected_edition_id=head.edition_id, curriculum=dict(nodes=nodes, relations=relations, resources=bindings)))
    for i, topic in enumerate(TOPICS):
        prefix = f"demo-sec-{i + 1}"
        if any(item["section_id"] == prefix for item in row["curriculum"].get("lessons", [])):
            continue
        blocks = [
            dict(id=f"{prefix}-objective", type="objective", body=attributed("理解并运用" + "、".join(topic[1]) + "，完成关联练习并检查边界输入。")),
            dict(id=f"{prefix}-explanation", type="explanation", body=attributed(topic[2])),
            dict(id=f"{prefix}-code", type="code", language="c", code=attributed(topic[3]), explanation=attributed("逐行跟踪变量变化，观察输入、处理和输出三个环节。示例仅展示，实际结果以编程练习运行与评测为准。")),
            dict(id=f"{prefix}-pitfall", type="pitfall", mistake=attributed(topic[4]), correction=attributed(topic[5]), counterexample=None),
            dict(id=f"{prefix}-check", type="check", activity_id=f"{prefix}-check-activity", mode="open_response", prompt=attributed(topic[6]), teacher_notes="请学生解释推理步骤；形成性回答不计分。"),
        ]
        row = lesson_content.create_teacher_lesson(db, teacher, row["id"], prefix, SaveLessonRequest(
            revision=row["revision"], content_revision=0, reason=SOURCE_NOTE,
            content=dict(title=topic[0], knowledge_ids=knowledge_ids(i), blocks=blocks, relation_refs=[], citations=[],
                         resource_links=[dict(kind="problem", target_id=f"demo-problem-{j + 1:02}")
                                         for j, exercise in enumerate(EXERCISES) if exercise[0] == i])))
    publish_demo(db, teacher, row["id"])
    return dict(reused=False, course_id=COURSE_ID, sections=6, knowledge=24, problems=18, materials=4)


def publish_demo(db, teacher, edition_id):
    """Explicitly review the original demonstration content; never an AI approval claim."""
    row = db.get(CourseEdition, edition_id)
    curriculum.change(db, teacher, row, Transition(revision=row.revision), "submit")
    curriculum.change(db, teacher, row, ReviewInput(revision=row.revision, approved=True, reason=SOURCE_NOTE), "review")
    return curriculum.change(db, teacher, row, Transition(revision=row.revision), "publish")
