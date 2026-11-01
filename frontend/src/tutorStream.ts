import { ApiError, token } from "./api";
import type { TutorReply, TutorRequest } from "./types";

// Real provider deltas report progress; content is released after source validation.
export async function streamTutorMessage(request: TutorRequest, options: {
  signal?: AbortSignal; onProgress?: (message: string) => void;
} = {}): Promise<TutorReply> {
  let received: TutorReply | undefined;
  try {
    const response = await fetch("/api/v1/chat/stream", {
      method: "POST", signal: options.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token() || ""}` },
      body: JSON.stringify(request),
    });
    if (response.status === 401) {
      sessionStorage.removeItem("cpatheval-token");
      window.dispatchEvent(new Event("auth-expired"));
    }
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => null);
      throw new ApiError(data?.error?.message || "无法连接问答服务", response.status, response.status >= 500);
    }
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = "", completed = false;
    const consume = (packet: string) => {
      const lines = packet.split("\n");
      const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
      const dataText = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
      if (!dataText) return;
      const data = JSON.parse(dataText);
      if (event === "error") throw new ApiError(data.message || "问答失败", data.status || 500);
      if (event === "status" || event === "progress") options.onProgress?.(data.message);
      if (event === "result") received = data as TutorReply;
      if (event === "done") completed = true;
    };
    try {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) >= 0) {
          consume(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
        }
        if (buffer.length > 2_000_000) throw new Error("stream too large");
        if (done) break;
      }
      if (buffer.trim()) consume(buffer);
      if (!received || !completed) throw new ApiError("连接中断，请核对对话历史后重试。", 0, true);
      return received;
    } finally { reader.releaseLock(); }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (options.signal?.aborted) throw new ApiError("已停止接收；如需继续，请先核对对话历史。", 0, true);
    throw new ApiError("问答连接中断，请核对对话历史后重试。", 0, true);
  }
}
