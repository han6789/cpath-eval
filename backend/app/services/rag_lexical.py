"""Small, deterministic BM25/RRF stages; no corpus, credentials or learned model cache."""

from collections import Counter
import math
import re

TOKEN = re.compile(r"[A-Za-z_][A-Za-z_0-9]*|\+\+|--|->|&&|\|\||==|!=|<=|>=|<<|>>|[+*/%&|^~=<>!?]|[\u3400-\u9fff]+")
RELATION = re.compile(
    r"区别|关系|关联|联系|比较|先修|前提|不同|等价|配合|依赖|difference|relationship|prerequisite", re.I
)

# General C terminology, independent of any evaluation question/chunk ID.
# English教材与中文提问之间的词法桥接，不改写Dense查询、不产生知识关系。
C_TERMS = [
    (r"整数|整型", "integer int"), (r"浮点", "floating float double"),
    (r"相除|除法|除以", "division divide"), (r"赋值", "assignment assign"),
    (r"相等|等于", "equality"), (r"条件|分支", "conditional if else"),
    (r"循环", "loop while for"), (r"短路", "short circuit"),
    (r"位运算|按位", "bitwise"), (r"数组", "array arrays"),
    (r"下标|索引|越界", "index bounds subscript"), (r"指针", "pointer pointers"),
    (r"地址|取址", "address"), (r"解引用", "dereference"),
    (r"结构体", "struct structure"), (r"字符串", "string"),
    (r"静态", "static"), (r"参数|形参", "parameter argument"),
    (r"内存|分配", "memory allocation"), (r"释放", "free"),
    (r"文件", "file fopen"), (r"随机|种子", "random seed srand"),
    (r"比较函数", "compare comparator"), (r"查找", "search"),
    (r"排序", "sort"), (r"自增", "increment"),
    (r"前置", "prefix pre"), (r"后置", "postfix post"),
]


def lexical_query(query):
    additions = []
    for pattern, words in C_TERMS:
        if re.search(pattern, query):
            additions.extend(words.split())
    return query + ("\n" + " ".join(dict.fromkeys(additions)) if additions else "")


def tokens(text):
    out = []
    for part in TOKEN.findall(text.lower()):
        if re.fullmatch(r"[\u3400-\u9fff]+", part):
            out.extend(part)
            out.extend(part[i : i + 2] for i in range(len(part) - 1))
        else:
            out.append(part)
    return out


def route(query, lesson=False):
    if lesson:
        return "lesson"
    if RELATION.search(query):
        return "relational"
    if re.search(r"[A-Za-z_]\w*|[+*/%&|=<>]|代码|函数|运算符|程序", query):
        return "lexical"
    return "concept"


def bm25(query, documents):
    """Positive Robertson IDF BM25, k1=1.5, b=.75; stable ties by source ID."""
    terms = set(tokens(query))
    counts = {id: Counter(tokens(text)) for id, text in documents.items()}
    lengths = {id: sum(c.values()) for id, c in counts.items()}
    avg = sum(lengths.values()) / max(1, len(lengths)) or 1
    df = Counter(t for c in counts.values() for t in terms if c[t])
    scores = {}
    for id, count in counts.items():
        score = 0
        for term in terms:
            tf = count[term]
            if tf:
                idf = math.log(1 + (len(counts) - df[term] + 0.5) / (df[term] + 0.5))
                score += idf * tf * 2.5 / (tf + 1.5 * (0.25 + 0.75 * lengths[id] / avg))
        if score > 0:
            scores[id] = score
    return sorted(scores, key=lambda id: (-scores[id], id)), scores


def rrf(rankings, weights):
    scores = Counter()
    for ranked, weight in zip(rankings, weights, strict=True):
        for rank, id in enumerate(dict.fromkeys(ranked), 1):
            scores[id] += weight / (60 + rank)
    return sorted(scores, key=lambda id: (-scores[id], id)), dict(scores)
