from collections import Counter, defaultdict, deque
from .catalog import CHAPTERS, PROBLEMS, PROJECTS

COURSE_ID = "course-c"
NODE_KINDS = {
    "Course",
    "Chapter",
    "KnowledgePoint",
    "Skill",
    "Problem",
    "PracticeProject",
    "LearningResource",
    "ErrorPattern",
}
EDGE_TYPES = {
    "PART_OF": ({"Chapter", "KnowledgePoint"}, {"Course", "Chapter"}),
    "PREREQUISITE_OF": ({"KnowledgePoint"}, {"KnowledgePoint"}),
    "TESTS": ({"Problem"}, {"KnowledgePoint", "Skill"}),
    "COVERS": ({"PracticeProject"}, {"KnowledgePoint", "Skill"}),
    "INDICATES_GAP_IN": ({"ErrorPattern"}, {"KnowledgePoint"}),
    "EXPLAINS": ({"LearningResource"}, {"KnowledgePoint"}),
    "SIMILAR_TO": ({"KnowledgePoint"}, {"KnowledgePoint"}),
}
GUIDES = [
    "C 的整型有范围限制。整数除法向零截断，负数取模的余数与被除数同号；浮点相等比较需考虑精度。验证零、负数、最大范围与混合类型。",
    "分支条件应覆盖互斥与穷尽情况。循环先写不变量、初值和终止条件，区分 < 与 <=；检查零次、一次和多次迭代。",
    "数组有效下标从 0 到 n-1。二维数组逐行存放，遍历时分别限制行列；作为参数时应同时传递实际长度。",
    "C 字符串以空字符结束，容量必须包含终止符。fgets 会保留换行且最多读取容量减一字节；处理空行、空格与截断。",
    "函数默认按值传参。原型与定义必须一致，局部变量不能越过其生命周期使用；返回值和错误路径也是接口契约。",
    "递归需要明确基例并保证每一步朝基例缩小问题。栈深度消耗内存；重复子问题可记忆化，回溯时需撤销本层修改。",
    "解引用前应保证指针指向有效存活对象。指针算术仅限同一数组及尾后位置，尾后指针不得解引用；sizeof 指针不等于数组长度。",
    "通过指针输出结果需要调用者提供有效存储，并约定长度、是否只读和所有权。指针本身也按值传递，修改调用者指针需要二级指针。",
    "结构体把相关数据聚合为记录，点号访问对象成员，箭头访问指针指向对象的成员。含动态指针的结构体赋值只复制地址。",
    "动态分配先验证元素数乘以 sizeof 是否溢出，检查返回值。realloc 用临时指针接收，失败时原内存仍有效；每块内存恰好释放一次。",
    "链表操作先保存后继再修改链接。删除节点需要维护前驱及头尾；空表和单节点特别容易出错，销毁时逐节点保存 next 后 free。",
    "二分查找要求有序性，明确闭区间或半开区间并保持不变量。排序比较器应满足一致性，避免用相减比较导致有符号溢出。",
    "文件打开和每次读写均可能失败。应以读取函数返回值驱动循环，不能使用 while(!feof(fp)) 预测下一次读取；所有路径正确关闭文件。",
    "复杂度描述操作数量随输入规模的增长，不等于一次测得的运行时间。区分最坏、平均情况以及额外空间，设计边界输入检验推断。",
]


def kid(chapter: int, index: int) -> str:
    return f"kp-{chapter + 1:02}-{index + 1:02}"


def build_seed() -> dict:
    nodes, edges, resources, problems, projects = [], [], [], [], []

    def node(id, kind, name, description, chapter="", knowledge_type="概念"):
        nodes.append(
            dict(
                id=id,
                kind=kind,
                name=name,
                description=description,
                chapter=chapter,
                knowledge_type=knowledge_type,
                source_type="general_c_demo",
                is_demo=True,
            )
        )

    def edge(source, target, kind, description):
        edges.append(dict(id=f"edge-{len(edges):05}", source=source, target=target, kind=kind, description=description))

    node(COURSE_ID, "Course", "C 语言程序设计", "通用 C 课程演示资源，不代表任何指定教材。")
    for c, (title, labels) in enumerate(CHAPTERS):
        chapter_id = f"chapter-{c + 1:02}"
        node(chapter_id, "Chapter", title, GUIDES[c], title)
        edge(chapter_id, COURSE_ID, "PART_OF", "章节属于 C 语言课程")
        node(f"skill-{c:02}", "Skill", f"{title}实践", f"应用{title}解决边界明确的编程问题", title)
        for i, label in enumerate(labels.split("|")):
            id = kid(c, i)
            description = f"学习主题：{label}。{GUIDES[c]} 对本主题应能解释语义、编写最小例子并辨别错误用法。"
            node(
                id,
                "KnowledgePoint",
                label,
                description,
                title,
                "操作" if any(s in label for s in ("遍历", "读取", "插入", "删除", "交换", "分配", "释放")) else "概念",
            )
            edge(id, chapter_id, "PART_OF", "知识点归属于该课程章节")
            # Every topic assumes its chapter's fundamental concept. No arbitrary random edges.
            if i:
                edge(kid(c, 0), id, "PREREQUISITE_OF", f"理解{labels.split('|')[0]}后学习{label}")
            rid = f"resource-{c:02}-{i:02}"
            node(rid, "LearningResource", f"{label}复习卡", description, title)
            resources.append(
                dict(
                    id=rid,
                    knowledge_id=id,
                    title=f"{label}复习卡",
                    content=description,
                    source_type="general_c_demo",
                    is_demo=True,
                )
            )
            edge(rid, id, "EXPLAINS", "人工编排的通用知识复习卡解释本知识点")
        node(f"error-{c:02}", "ErrorPattern", f"{title}相关错误候选", "错误模式只提供候选关联，不能证明唯一原因", title)
        edge(f"error-{c:02}", kid(c, 0), "INDICATES_GAP_IN", "该错误模式可能提示章节基础概念存在薄弱")
    # Curated cross-chapter prerequisites: recursion->functions, dynamic allocation->pointers, etc.
    for sc, si, tc in [
        (0, 0, 1),
        (0, 0, 2),
        (2, 0, 3),
        (0, 0, 4),
        (4, 1, 5),
        (2, 0, 6),
        (6, 1, 7),
        (4, 0, 8),
        (6, 1, 9),
        (8, 14, 10),
        (9, 0, 10),
        (2, 5, 11),
        (6, 1, 12),
        (1, 5, 13),
    ]:
        edge(kid(sc, si), kid(tc, 0), "PREREQUISITE_OF", "课程模块之间的必要基础依赖")
    for n, (title, spec, inp, out, c, indices, cases) in enumerate(PROBLEMS, 1):
        id = f"problem-{n:03}"
        knowledge_ids = [kid(c, i) for i in indices]
        node(id, "Problem", title, spec, CHAPTERS[c][0])
        for knowledge_id in knowledge_ids:
            edge(id, knowledge_id, "TESTS", "本练习提供该知识点的功能性评测证据")
        edge(id, f"skill-{c:02}", "TESTS", "练习测查章节实践技能")
        problems.append(
            dict(
                id=id,
                course_id=COURSE_ID,
                title=title,
                description=spec,
                input_description=inp,
                output_description=out,
                difficulty=1 if c < 2 else 2 if c < 7 else 3,
                time_limit=2.0,
                memory_limit=128000,
                starter_code="#include <stdio.h>\n\nint main(void) {\n    /* 在这里实现 */\n    return 0;\n}\n",
                weights={"correctness": 1.0},
                knowledge_ids=knowledge_ids,
                tests=[
                    dict(
                        id=f"test-{n:03}-{j}",
                        stdin=a,
                        expected_output=b,
                        hidden=j > 0,
                        knowledge_ids=knowledge_ids,
                        weight=1.0,
                    )
                    for j, (a, b) in enumerate(cases)
                ],
                source_type="general_c_demo",
                is_demo=True,
            )
        )
    for n, (c, title, spec) in enumerate(PROJECTS, 1):
        id = f"project-{n:03}"
        # Cover chapter foundations plus topic-specific concepts selected by curated title semantics.
        names = CHAPTERS[c][1].split("|")
        indices = {0}
        for i, name in enumerate(names):
            if any(word in title + spec for word in (name[:2], name[-2:])):
                indices.add(i)
        knowledge_ids = [kid(c, i) for i in sorted(indices)]
        related = [p["id"] for p in problems if set(p["knowledge_ids"]) & set(knowledge_ids)]
        difficulty = 1 if c < 2 else 2 if c < 5 else 3 if c < 9 else 4 if c < 13 else 5
        node(id, "PracticeProject", title, spec, CHAPTERS[c][0])
        for k in knowledge_ids:
            edge(id, k, "COVERS", f"项目要求应用{next(x['name'] for x in nodes if x['id'] == k)}")
        edge(id, f"skill-{c:02}", "COVERS", "项目培养章节实践技能")
        projects.append(
            dict(
                id=id,
                course_id=COURSE_ID,
                title=title,
                description=spec,
                difficulty=difficulty,
                cognitive_load=min(9, difficulty + 2),
                skills=[f"{CHAPTERS[c][0]}实践", "边界测试", "接口设计"],
                recommendation_conditions={
                    "min_readiness": 0.6,
                    "max_difficulty": difficulty,
                    "assessment": "linked_exercises_and_teacher_rubric",
                },
                rubric={"功能正确性": 60, "边界情况": 20, "结构与资源管理": 20},
                knowledge_ids=knowledge_ids,
                problem_ids=related,
                source_type="general_c_demo",
                is_demo=True,
            )
        )
    return dict(nodes=nodes, edges=edges, resources=resources, problems=problems, projects=projects)


def validate_seed(data: dict) -> dict:
    nodes = {n["id"]: n for n in data["nodes"]}
    assert len(nodes) == len(data["nodes"]), "节点 ID 重复"
    counts = Counter(n["kind"] for n in nodes.values())
    assert counts["KnowledgePoint"] >= 200 and len(data["edges"]) >= 500
    assert len(data["projects"]) >= 50 and len(data["problems"]) >= 20
    assert set(counts) <= NODE_KINDS
    seen, indegree, adjacency = set(), defaultdict(int), defaultdict(list)
    for e in data["edges"]:
        a, b, t = e["source"], e["target"], e["kind"]
        assert a in nodes and b in nodes and a != b
        assert (a, b, t) not in seen, "关系重复"
        seen.add((a, b, t))
        assert t in EDGE_TYPES and nodes[a]["kind"] in EDGE_TYPES[t][0] and nodes[b]["kind"] in EDGE_TYPES[t][1], (
            "关系类型不合法"
        )
        if t == "PREREQUISITE_OF":
            adjacency[a].append(b)
            indegree[b] += 1
    knowledge = {id for id, n in nodes.items() if n["kind"] == "KnowledgePoint"}
    queue = deque(k for k in knowledge if not indegree[k])
    visited = 0
    while queue:
        a = queue.popleft()
        visited += 1
        for b in adjacency[a]:
            indegree[b] -= 1
            if not indegree[b]:
                queue.append(b)
    assert visited == len(knowledge), "先修关系存在环"
    problem_ids = {p["id"] for p in data["problems"]}
    assert len(problem_ids) == len(data["problems"])
    assert len({p["id"] for p in data["projects"]}) == len(data["projects"])
    assert len({p["description"] for p in data["projects"]}) == len(data["projects"])
    for p in data["problems"]:
        assert p["id"] in nodes and nodes[p["id"]]["kind"] == "Problem"
        assert p["is_demo"] and p["source_type"] and 1 <= p["difficulty"] <= 5
        assert len(p["tests"]) >= 3 and p["knowledge_ids"] and set(p["knowledge_ids"]) <= knowledge
        assert any(not t["hidden"] for t in p["tests"]) and any(t["hidden"] for t in p["tests"])
        assert len({t["stdin"] for t in p["tests"]}) == len(p["tests"])
        assert all(t["weight"] > 0 and set(t["knowledge_ids"]) <= knowledge for t in p["tests"])
        assert all((p["id"], k, "TESTS") in seen for k in p["knowledge_ids"])
    for p in data["projects"]:
        assert p["id"] in nodes and nodes[p["id"]]["kind"] == "PracticeProject"
        assert p["is_demo"] and p["source_type"] and 1 <= p["difficulty"] <= 5 and 1 <= p["cognitive_load"] <= 10
        assert p["knowledge_ids"] and set(p["knowledge_ids"]) <= knowledge
        assert (
            set(p["problem_ids"]) <= problem_ids
            and p["skills"]
            and p["recommendation_conditions"]
            and sum(p["rubric"].values()) == 100
        )
        assert all((p["id"], k, "COVERS") in seen for k in p["knowledge_ids"])
    assert len({r["id"] for r in data["resources"]}) == len(data["resources"])
    assert all(
        r["knowledge_id"] in knowledge
        and r["id"] in nodes
        and (r["id"], r["knowledge_id"], "EXPLAINS") in seen
        and r["content"]
        and r["source_type"]
        for r in data["resources"]
    )
    assert all(n["is_demo"] and n["source_type"] for n in nodes.values())
    return {
        "knowledge_points": counts["KnowledgePoint"],
        "relations": len(seen),
        "projects": len(data["projects"]),
        "problems": len(data["problems"]),
        "tests": sum(len(p["tests"]) for p in data["problems"]),
        "prerequisite_dag": True,
    }


if __name__ == "__main__":
    import json

    print(json.dumps(validate_seed(build_seed()), ensure_ascii=False, indent=2))
