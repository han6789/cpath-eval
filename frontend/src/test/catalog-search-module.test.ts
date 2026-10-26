import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCourseOutline, searchKnowledge, searchProblems } from "../catalogSearch";
import { api } from "../api";

vi.mock("../api", () => ({ api: vi.fn() }));

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    page_size: 20,
    scope: { course_id: null, edition_id: null, edition_revision: null },
  } as never);
});

describe("searchKnowledge 请求编码", () => {
  it("始终显式分页并规范化关键词（去空白、截断100）", async () => {
    await searchKnowledge({ page: 2, page_size: 20, q: "  循环  " });
    expect(vi.mocked(api)).toHaveBeenCalledWith(
      "/knowledge?page=2&page_size=20&q=%E5%BE%AA%E7%8E%AF",
      expect.anything(),
    );
    await searchKnowledge({ page: 1, q: "a".repeat(120) });
    const path = vi.mocked(api).mock.calls[1][0] as string;
    expect(path).toContain(`q=${"a".repeat(100)}`);
  });

  it("空关键词与空筛选不产生多余参数", async () => {
    await searchKnowledge({ page: 1 });
    expect(vi.mocked(api)).toHaveBeenCalledWith(
      "/knowledge?page=1",
      expect.anything(),
    );
  });

  it("重复 knowledge_ids 去重并最多30个（题目搜索）", async () => {
    const ids = Array.from({ length: 35 }, (_, i) => `k-${i % 32}`);
    await searchProblems({ page: 1, knowledge_ids: ids });
    const path = vi.mocked(api).mock.calls[0][0] as string;
    const query = path.split("?")[1].split("&").filter((p) => p.startsWith("knowledge_ids="));
    expect(query).toHaveLength(30);
    expect(new Set(query).size).toBe(30);
  });

  it("ids 最多保留100个并逐个编码", async () => {
    const ids = Array.from({ length: 105 }, (_, i) => `id-${i}`);
    await searchKnowledge({ page: 1, ids });
    const path = vi.mocked(api).mock.calls[0][0] as string;
    const query = path.split("?")[1].split("&").filter((p) => p.startsWith("ids="));
    expect(query).toHaveLength(100);
  });

  it("SQL 通配符按字面编码，不做正则处理", async () => {
    await searchKnowledge({ page: 1, q: "100%_匹配" });
    expect(vi.mocked(api)).toHaveBeenCalledWith(
      "/knowledge?page=1&q=100%25_%E5%8C%B9%E9%85%8D",
      expect.anything(),
    );
  });

  it("教师草稿范围必须同时提供 expected_revision", async () => {
    await expect(
      searchKnowledge({ page: 1, edition_id: "ed-1" }),
    ).rejects.toThrow("expected_revision");
    await expect(
      searchProblems({ page: 1, edition_id: "ed-1" }),
    ).rejects.toThrow("expected_revision");
    await searchProblems({ page: 1, edition_id: "ed-1", expected_revision: 3 });
    const path = vi.mocked(api).mock.calls[0][0] as string;
    expect(path).toContain("edition_id=ed-1");
    expect(path).toContain("expected_revision=3");
  });

  it("难度与章节/小节筛选按参数传递", async () => {
    await searchProblems({ page: 1, difficulty: 3, course_id: "c1", section_id: "s1" });
    const problemPath = vi.mocked(api).mock.calls[0][0] as string;
    expect(problemPath).toContain("difficulty=3");
    expect(problemPath).toContain("course_id=c1");
    expect(problemPath).toContain("section_id=s1");
    await searchKnowledge({
      page: 1,
      course_id: "c1",
      chapter_id: "ch1",
      section_id: "s1",
    });
    const knowledgePath = vi.mocked(api).mock.calls[1][0] as string;
    expect(knowledgePath).toContain("chapter_id=ch1");
    expect(knowledgePath).toContain("section_id=s1");
  });
});

describe("loadCourseOutline", () => {
  it("保留发布指针并在查询和回读时传回，拒绝孤立 revision", async () => {
    vi.mocked(api).mockResolvedValue({ edition_id: "published-7", nodes: [] } as never);
    expect((await loadCourseOutline("c1")).edition_id).toBe("published-7");
    await searchKnowledge({ page: 1, course_id: "c1", expected_edition_id: "published-7", ids: ["k1"] });
    await searchProblems({ page: 1, course_id: "c1", expected_edition_id: "published-7", ids: ["p1"] });
    for (const [path] of vi.mocked(api).mock.calls.slice(1)) {
      expect(path).toContain("expected_edition_id=published-7");
      expect(path).toContain("course_id=c1");
    }
    await expect(searchKnowledge({ page: 1, expected_revision: 0 })).rejects.toThrow("edition_id");
  });
  it("从课程结构中提取章节与小节并按位置排序", async () => {
    vi.mocked(api).mockResolvedValue({
      nodes: [
        { id: "ch2", kind: "Chapter", name: "第2章", parent_id: null, position: 1 },
        { id: "s2", kind: "Section", name: "2.1 数组", parent_id: "ch2", position: 0 },
        { id: "ch1", kind: "Chapter", name: "第1章", parent_id: null, position: 0 },
        { id: "s1", kind: "Section", name: "1.2 循环", parent_id: "ch1", position: 0 },
        { id: "k1", kind: "KnowledgePoint", name: "while", parent_id: "s1", position: 0 },
      ],
    } as never);
    const outline = await loadCourseOutline("c1");
    expect(outline.chapters).toEqual([
      { id: "ch1", name: "第1章" },
      { id: "ch2", name: "第2章" },
    ]);
    expect(outline.sections).toEqual([
      { id: "s1", name: "1.2 循环", chapter_id: "ch1" },
      { id: "s2", name: "2.1 数组", chapter_id: "ch2" },
    ]);
  });
});
