export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public outcomeUnknown = false,
  ) {
    super(message);
  }
}
export const token = () => sessionStorage.getItem("cpatheval-token");

const authHeaders = (): RequestInit["headers"] =>
  token() ? { Authorization: `Bearer ${token()}` } : {};

function handleAuthFailure(path: string, status: number) {
  if (status === 401 && path !== "/auth/login") {
    sessionStorage.removeItem("cpatheval-token");
    window.dispatchEvent(new Event("auth-expired"));
  }
}

export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const writing = !!options.method && !["GET", "HEAD"].includes(options.method.toUpperCase());
  let response: Response;
  try {
    response = await fetch("/api/v1" + path, {
      ...options,
      headers: {
        ...(options.body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        ...authHeaders(),
        ...options.headers,
      },
    });
  } catch {
    throw new ApiError("无法连接服务，请检查后端是否已启动。", 0, true);
  }
  let body: {
    data?: T;
    error?: { message?: string; fields?: { field: string; message: string }[] };
  } | null = null;
  try {
    body = await response.json();
  } catch {
    // 网关或代理返回非 JSON 响应（如 502 HTML 错误页）时给出可读错误。
  }
  if (!response.ok) {
    handleAuthFailure(path, response.status);
    const fields = (Array.isArray(body?.error?.fields) ? body.error.fields : [])
      .filter(f => f && typeof f.field === "string" && typeof f.message === "string")
      .map(
        (f: { field: string; message: string }) => `${f.field}：${f.message}`,
      )
      .join("；");
    throw new ApiError(
      fields ||
        (typeof body?.error?.message === "string" ? body.error.message : "") ||
        `请求失败（HTTP ${response.status}）`,
      response.status,
      response.status >= 500 && (response.status === 500 || typeof body?.error?.message !== "string"),
    );
  }
  if (!body || typeof body !== "object" || !("data" in body))
    throw new ApiError(writing ? "服务返回了无法解析的数据；写入结果待确认，请先核对服务器状态。" : "服务返回了无法解析的数据。", response.status, writing);
  return body.data as T;
}

export async function apiBlob(path: string, failMessage: string): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch("/api/v1" + path, { headers: authHeaders() });
  } catch {
    throw new ApiError("无法连接服务，请检查后端是否已启动。", 0);
  }
  if (!response.ok) {
    handleAuthFailure(path, response.status);
    throw new ApiError(failMessage, response.status);
  }
  return response.blob();
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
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
