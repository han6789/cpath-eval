import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api";
import { isUncertainWrite } from "../writeOutcome";

afterEach(() => vi.unstubAllGlobals());

it("retains business validation messages and the 409 status", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    data: null, error: { message: "草稿版本已变化", fields: "not-an-array" },
  }), { status: 409 })));
  await expect(api("/test_mock", { method: "POST" })).rejects.toMatchObject({ status: 409, message: "草稿版本已变化" });
});

it.each([200, 502, 504])("marks an unreadable HTTP %s write response as uncertain", async status => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("test_mock non-JSON gateway", { status })));
  try { await api("/test_mock", { method: "POST" }); throw new Error("expected failure"); }
  catch (error) { expect(isUncertainWrite(error)).toBe(true); }
});

it.each([
  { status: 500, body: { error: { message: "内部错误" } } },
  { status: 502, body: "test_mock malformed gateway envelope" },
])("preserves uncertainty for ambiguous server responses: $status", async ({ status, body }) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
  try { await api("/test_mock", { method: "POST" }); throw new Error("expected failure"); }
  catch (error) {
    expect(error).toMatchObject({ status });
    expect(isUncertainWrite(error)).toBe(true);
  }
});

it("does not turn a definitive model-contract 502 into a transport uncertainty", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    data: null, error: { message: "模型输出不符合合同，未创建候选" },
  }), { status: 502 })));
  try { await api("/test_mock"); throw new Error("expected failure"); }
  catch (error) {
    expect(error).toMatchObject({ status: 502, message: "模型输出不符合合同，未创建候选" });
    expect(isUncertainWrite(error)).toBe(false);
  }
});
