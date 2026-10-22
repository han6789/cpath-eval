export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export const token = () => sessionStorage.getItem("cpatheval-token");

export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/v1" + path, {
      ...options,
      headers: {
        ...(options.body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        ...(token() ? { Authorization: `Bearer ${token()}` } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new ApiError("无法连接服务，请检查后端是否已启动。", 0);
  }
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== "/auth/login") {
      sessionStorage.removeItem("cpatheval-token");
      window.dispatchEvent(new Event("auth-expired"));
    }
    const fields = body.error?.fields
      ?.map(
        (f: { field: string; message: string }) => `${f.field}：${f.message}`,
      )
      .join("；");
    throw new ApiError(
      fields || body.error?.message || "请求失败",
      response.status,
    );
  }
  return body.data as T;
}
export const post = <T>(path: string, data: unknown = {}) =>
  api<T>(path, { method: "POST", body: JSON.stringify(data) });
export const put = <T>(path: string, data: unknown) =>
  api<T>(path, { method: "PUT", body: JSON.stringify(data) });
export const statusLabel: Record<string, string> = {
  queued: "排队中",
  judging: "评测中",
  accepted: "全部通过",
  wrong_answer: "答案未通过",
  compile_error: "编译错误",
  runtime_error: "运行异常",
  service_error: "服务异常",
};
