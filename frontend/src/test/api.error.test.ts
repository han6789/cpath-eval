import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../api";

function respond(status: number, body: string, contentType = "text/html") {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api non-JSON fallback", () => {
  it("maps a gateway HTML error page to a readable ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respond(502, "<html>Bad Gateway</html>")),
    );
    const error = await api("/health").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(502);
    expect((error as ApiError).message).toBe("请求失败（HTTP 502）");
  });

  it("still surfaces the backend error envelope when JSON is valid", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respond(
          404,
          JSON.stringify({ data: null, meta: {}, error: { message: "资源不存在" } }),
          "application/json",
        ),
      ),
    );
    const error = await api("/learning/path").catch((e: unknown) => e);
    expect((error as ApiError).message).toBe("资源不存在");
  });

  it("reports unreadable payloads for ok responses without a data envelope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => respond(200, "<html>oops</html>")),
    );
    const error = await api("/health").catch((e: unknown) => e);
    expect((error as ApiError).message).toBe("服务返回了无法解析的数据。");
  });
});
