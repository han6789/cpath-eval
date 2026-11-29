export type User = {
  id: string;
  username: string;
  display_name: string;
  role: "student" | "teacher" | "admin";
};
export const TUTOR_CONTEXT_VERSION = "tutor-context.v1" as const;
export type LessonTutorContext = {
  course_id: string; edition_id: string; section_id: string; content_revision: number; block_id: string;
};
// Backend ChatInput / TutorContext reject unknown contract versions.
export type TutorRequest = {
  context_version: typeof TUTOR_CONTEXT_VERSION;
  session_id: string | null;
  problem_id: string | null;
  course_id?: string | null;
  lesson_context?: LessonTutorContext;
  message: string;
  hint_level: number;
  current_code?: string;
  expected_path_id?: string | null;
  expected_submission_id?: string | null;
  focus?: "draft" | "submission" | "self_test";
  analysis_submission_id?: string;
  self_test_receipt?: string;
  selection?: { start: number; end: number };
  guided?: boolean;
  activity_id?: string;
  activity_revision?: number;
  request_id?: string;
  teaching_action?: "start" | "answer" | "hint" | "explain";
};
export type TutorFeedback = {
  version: "tutor-feedback.v1";
  status: "hypotheses" | "insufficient_evidence";
  hypotheses: {
    statement: string;
    certainty: "hypothesis";
    confidence: number;
    evidence_ids: string[];
    knowledge_ids: string[];
  }[];
  feedback: { level: number; text: string };
  suggested_actions: {
    action: "review_resource" | "retry_problem" | "request_replan";
    target_id: string;
  }[];
  course_answer_status?: "used" | "insufficient" | "not_requested";
  course_citations?: { chunk_id: string; quote: string }[];
  code_edit?: {
    base_code_hash: string;
    proposed_code: string;
    explanation: string;
  } | null;
  guidance?: GuidedStep | null;
};
export type GuidedStep = {
  strategy:
    | "direct_explanation"
    | "guided_question"
    | "graded_hint"
    | "targeted_review"
    | "understanding_check";
  strategy_reason: string;
  understanding: "not_checked" | "uncertain" | "partial" | "understood";
  check_reason: string;
  question: string | null;
  next_action: string;
  resource_ids: string[];
};
export type TeachingActivity = {
  version: "guided-activity.v1";
  id: string;
  session_id: string;
  problem_id: string;
  code_hash: string;
  revision: number;
  status: "active" | "resolved";
  state: {
    understanding: GuidedStep["understanding"];
    question: string | null;
    strategy?: GuidedStep["strategy"];
    check_reason?: string;
    max_hint_level: number;
    assessment_followups: {
      submission_id: string;
      code_hash?: string;
      status: string;
      assisted: boolean;
      role: string;
    }[];
    independent_transfer: { status: string; problem_id?: string };
  };
  transfer_options: {
    problem_id: string;
    title: string;
    ready: boolean;
    message: string;
  }[];
  resource_gaps: string[];
  steps: {
    revision: number;
    status: string;
    message: string;
    content: string | null;
    guidance: GuidedStep | null;
  }[];
  note: string;
};
export type TutorReply = {
  session_id: string;
  content: string;
  mode: "llm" | "rules";
  evidence: {
    context_version: typeof TUTOR_CONTEXT_VERSION;
    context_revision: string;
    problem_id: string | null;
    submission_id: string | null;
    assessment_applicability:
      "current" | "stale_code" | "pending" | "unavailable" | "missing";
    path_id: string | null;
    path_version: string | null;
    code_hash: string | null;
    hint_level: number;
    limitations: string[];
    validated_output: TutorFeedback | null;
    model_error: { code: string; issue_types?: string[] } | null;
    warning: string | null;
    course_materials?: CourseRetrieval;
    course_citations?: CourseSource[];
    citation_verification?: CitationVerification | null;
    focus?: "draft" | "submission" | "self_test";
    self_test_run_id?: string | null;
    self_test_status?: string | null;
    learning_suggestions?: {
      action: string;
      target_id: string;
      title: string;
      knowledge_id: string | null;
    }[];
    activity?: TeachingActivity;
    guidance_resources?: {
      id: string;
      title: string;
      knowledge_id: string;
      excerpt: string;
      is_demo?: boolean;
    }[];
  };
  warning: string | null;
};
export type CitationVerification = {
  version: "citation-verification.v1";
  status: "verified" | "partial" | "unverified" | "not_requested";
  exact_count: number;
  normalized_count: number;
  unverified_count: number;
  missing_count: number;
  reasons: string[];
};
export type CourseSource = {
  parse_method?: string;
  chunk_id: string;
  document_id: string;
  document_name: string;
  course_id: string;
  page: number | null;
  chapter: string;
  locator: string;
  excerpt: string;
  similarity: number;
  document_revision: string;
  quote?: string;
  excerpt_start?: number;
};
export type CourseRetrieval = {
  engine_trace?: { version: string; indexes: { course_id: string; key: string; mode: string; scope?: string; entities: string[]; relations: { source: string; target: string }[] }[]; source_chunk_ids: string[] } | null;
  version: "course-retrieval.v1";
  status: "available" | "insufficient" | "unavailable";
  message: string;
  sources: CourseSource[];
  resource_gaps: { knowledge_id: string; kind: string; message: string }[];
  diagnostics?: {
    version: "rag2.v1";
    scheme: "hybrid" | "hybrid_rerank" | "hybrid_rerank_graph";
    route: "concept" | "lexical" | "relational" | "lesson";
    reranker_status: "disabled" | "applied" | "unavailable";
    dense_status: "available" | "unavailable";
    candidate_count: number;
    graph_expanded_nodes: number;
    graph_added_chunks: number;
    context_chars: number;
    elapsed_ms: number;
    warnings: string[];
  } | null;
  graph_context?: {
    status: "available" | "no_matches" | "unavailable" | "stale";
    backend: "neo4j";
    seed_ids: string[];
    nodes: { id: string; name: string; description: string; source: CourseGraphSource }[];
    relations: { source: string; target: string; kind: "PREREQUISITE_OF" | "SIMILAR_TO"; reason: string; provenance: CourseGraphSource }[];
  } | null;
};
export type CourseGraphSource = {
  reference_id?: string | null;
  chunk_id?: string | null;
  locator: string;
  quote: string;
};
export type CourseDocument = {
  id: string;
  course_id: string;
  filename: string;
  status: string;
  published: boolean;
  knowledge_ids: string[];
  chunk_count: number;
  error: string;
  warnings: string[];
  embedding_space: string;
  processing?: {
    upload: string; parse: string; chunk: string; embedding: string; index: string; vector_count: number; error: string;
  };
};
export type Knowledge = {
  id: string;
  name: string;
  description: string;
  chapter: string;
  knowledge_type: string;
  kind: string;
  mastery?: number | null;
  source_type: string;
  is_demo: boolean;
};
export type Problem = {
  id: string;
  title: string;
  description: string;
  difficulty: number;
  knowledge_ids: string[];
  time_limit: number;
  memory_limit: number;
  starter_code: string;
  input_description: string;
  output_description: string;
  samples: { stdin: string; expected_output: string }[];
  is_demo: boolean;
};
export type State = {
  knowledge_id: string;
  name: string;
  chapter: string;
  mastery: number;
  observations: number;
  confidence_interval: number[];
  evidence_weight: number;
  data_source: string;
};
export type Diagnostic = {
  knowledge_id: string;
  confidence: number;
  error_pattern: string;
  evidence: { test_id: string; status: string; source: string }[];
  review: string;
};
export type Submission = {
  id: string;
  problem_id: string;
  course_id?: string | null;
  code: string;
  status: string;
  score: number | null;
  pass_ratio: number | null;
  judge_mode: string;
  created_at: string;
  progress?: { completed: number; total: number };
  diagnostics: Diagnostic[];
  feedback: {
    message: string;
    mode: string;
    mastery_updated: boolean;
    runtime?: JudgeRuntime | null;
    static_signals?: {
      source: string;
      pattern: string;
      line: number;
      message: string;
      confidence: number;
      limitation: string;
    }[];
  };
  error?: string;
  tests: {
    test_case_id: string;
    status: string;
    passed: boolean;
    hidden: boolean;
    time: number | null;
    memory: number | null;
    compile_output: string;
    stdout?: string;
    stderr?: string;
    stdin?: string;
    expected_output?: string;
  }[];
};
export type JudgeRuntime = {
  status?: "ready" | "mismatch" | "unavailable";
  language: "c";
  language_id?: number;
  compiler?: string;
  message?: string;
};
export type SelfTest = {
  analysis_receipt?: string;
  purpose: "self_test";
  problem_id: string;
  status: string;
  stdout: string;
  stderr: string;
  compile_output: string;
  time: number | null;
  memory: number | null;
  token: string;
  judge_mode: "judge0" | "test_mock";
  output_truncated: boolean;
  elapsed_seconds: number;
  message: string;
  runtime: JudgeRuntime;
};
export type Health = {
  status: string;
  database: string;
  graph_backend: string;
  judge_configured: boolean;
  feedback_mode: string;
  demo_accounts_enabled: boolean;
};
