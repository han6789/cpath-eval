export type User = {
  id: string;
  username: string;
  display_name: string;
  role: "student" | "teacher" | "admin";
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
  code: string;
  status: string;
  score: number | null;
  pass_ratio: number | null;
  judge_mode: string;
  created_at: string;
  diagnostics: Diagnostic[];
  feedback: {
    message: string;
    mode: string;
    mastery_updated: boolean;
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
export type PathItem = {
  id: string;
  target_id: string;
  title: string;
  task_type: "knowledge" | "exercise" | "project";
  reason: string;
  knowledge_ids: string[];
  prerequisites: string[];
  evidence: Record<string, unknown>;
  difficulty: number;
  completed: boolean;
  assessment?: { score: number; status: string };
};
export type LearningPath = {
  id: string;
  goals: string[];
  max_load: number;
  created_at: string;
  items: PathItem[];
};
export type Project = {
  id: string;
  title: string;
  description: string;
  difficulty: number;
  cognitive_load: number;
  skills: string[];
  knowledge_ids: string[];
  problem_ids: string[];
  rubric: Record<string, number>;
  recommendation_conditions: Record<string, unknown>;
  is_demo: boolean;
};
export type Health = {
  status: string;
  database: string;
  graph_backend: string;
  judge_configured: boolean;
  feedback_mode: string;
  demo_accounts_enabled: boolean;
};
