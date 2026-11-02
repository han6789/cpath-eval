export type BookSource = {
  citation_adjustment?: string;
  reference_id: string;
  revision: string;
  chunk_id: string;
  page: number | null;
  locator: string;
  quote: string;
  filename: string;
};
export type BookNode = {
  id: string;
  kind: string;
  name: string;
  description: string;
  parent_id: string | null;
  parent_name?: string;
  status: string;
  sources: BookSource[];
  base_matches: string[];
  merge_target_id: string | null;
  teacher_note: string;
};
export type BookRelation = {
  id: string;
  source_id: string;
  target_id: string;
  source_name?: string;
  target_name?: string;
  kind: string;
  reason: string;
  status: string;
  sources: BookSource[];
};
export type BookBatch = {
  id: string;
  position: number;
  document_id: string;
  chunk_ids: string[];
  status: string;
  attempts: number;
  error_code: string;
  result: null | {
    coverage: { chunk_id: string; status: string; reason: string }[];
    warnings: string[];
  };
};
export type BookCall = {
  id: string;
  batch_id: string;
  attempt: number;
  status: string;
  model: string;
  usage_status: string;
  input_tokens: number | null;
  output_tokens: number | null;
  estimated_cny: number | null;
  reserved_cny: number;
};
export type BookAnalysis = {
  id: string;
  course_id: string;
  status: string;
  revision: number;
  model: string;
  pause_reason: string;
  documents: {
    id: string;
    filename: string;
    warnings: string[];
    total_chunks: number;
    text_pages: number;
  }[];
  document_count: number;
  total_chunks: number;
  processed_chunks: number;
  remaining_chunks: number;
  coverage: number;
  evidence_chunks: number;
  evidence_coverage: number;
  batch_counts: Record<string, number>;
  total_batches: number;
  node_counts: Record<string, number>;
  relation_count: number;
  auto_merged_nodes: number;
  reused_known_nodes?: number;
  manual_merged_nodes: number;
  budget_cny: number;
  pricing: {
    input_per_million_cny: number;
    output_per_million_cny: number;
    note: string;
  };
  initial_estimate_cny: number;
  charged_estimate_cny: number;
  unknown_usage_calls: number;
  input_tokens: number;
  output_tokens: number;
  call_count: number;
  review_note: string;
};
export type BookPage<T> = {
  items: T[];
  total: number;
  offset: number;
  limit: number;
};
export const bookStatus = (value: string) =>
  ({
    queued: "等待后台处理",
    running: "正在分析",
    paused: "已暂停",
    needs_retry: "部分批次待重试",
    awaiting_review: "全文分析完成 · 待教师审核",
    reviewed: "知识体系已审核",
    succeeded: "已完成",
    failed: "失败",
    uncertain: "结果未知",
    pending: "待审核",
    approved: "已保留",
    rejected: "已舍弃",
    merged: "已合并",
    response_saved: "结果已保存待汇总",
  })[value] || value;

export const bookError = (value: string) => {
  if (value.startsWith("provider_http_"))
    return `模型服务返回 HTTP ${value.slice(14)}，请核对模型、权限或额度`;
  return (
    {
      name_without_quote: "候选名称不在所引原文中，未保存本批候选",
      invalid_source_quote: "引文未逐字匹配本批资料，未保存候选",
      coverage_incomplete: "模型未逐一说明全部分块，未认定本批完成",
      coverage_evidence_mismatch: "分块覆盖说明与引用不一致",
      invalid_parent: "候选章节归属不合法",
      invalid_relation_endpoint: "关系引用了不合法的知识端点",
      invalid_schema: "模型输出不符合分析合同",
      worker_interrupted_outcome_unknown:
        "后台服务中断，原调用结果未知；已完成批次保留",
      provider_unavailable: "模型连接失败或输出不完整",
      source_or_permission_changed: "教材、课程基线或权限发生变化",
      relation_collapsed_to_self: "重复合并后关系指向自身，请重试或调整材料",
    }[value] || value
  );
};
