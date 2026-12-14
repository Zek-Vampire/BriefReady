// Shared TypeScript interfaces for BriefReady Worker.
// These mirror the Python domain models exactly so frontend contracts are preserved.

export interface Ref {
  source: string;
  quote: string;
  start: number;
  end: number;
  version?: string;
  extraction?: string;
  segment?: string | null;
}

export interface Row {
  id: string;
  title: string;
  evidence: string;
  status: string;
  parent: string;
  question: string;
  choices: string[];
  risk: string;
  answer: string;
  owner: string;
  refs: Ref[];
  category: string;
  lifecycle: string;
  phase: string;
  origin: string;
  intent: string;
  severity: string;
  priorityReason: string;
  mergedInto?: string;
  tradeoffs?: Record<string, string>;
  refinement?: string;
  refinement_revision?: string;
  duplicateCandidate?: boolean;
  [key: string]: unknown;
}

export interface Entry {
  id: string;
  kind: string;
  title: string;
  state: string;
  status?: string;
  related?: string;
  requirement?: string;
  body?: Record<string, any>;
  data?: Record<string, any>;
  stale?: boolean;
  reference?: Ref;
  second?: Ref;
  [key: string]: unknown;
}

export interface Proposal {
  topic: string;
  proposal: string;
  reason: string;
}

export interface Project {
  warning?: string;
  token: string;
  name: string;
  project_type: string;
  use_groq: boolean;
  revision: number;
  updated: string;
  source: string;
  rows: Row[];
  allRows: Row[];
  records: Entry[];
  queue: string[];
  readiness: number;
  draft: string | null;
  transcript: {
    user: string;
    assistant: {
      reply: string;
      recommendations: Proposal[];
      exploratory_categories?: string[];
      exploratory_stage?: string;
      conversation_intent?: {
        kind: 'replacement';
        state: 'awaiting_topic';
      };
    };
  }[];
}

// ---- Intelligence types (mirror compiler.ts) ----

export interface FindingEvidence {
  source: string;
  quote: string;
  start: number;
  end: number;
}

export interface Deduction {
  rule_id: string;
  points: number;
  kind: "credit" | "deduction";
  rationale: string;
  fix: string;
}

export interface ContradictionData {
  category: string;
  statements: FindingEvidence[];
  affected_requirements: string[];
  explanation: string;
  suggested_question: string;
  detected_by: "rule" | "semantic";
  rule_id: string | null;
}

export interface DuplicateData {
  classification: string;
  similarity: number;
  primary: string;
  duplicates: string[];
  recommended_action: string;
  explanation: string;
}

export interface QualityData {
  requirement: string;
  total: number;
  dimensions: Record<string, number>;
  deductions: Deduction[];
  suggestions: string[];
}

export interface AmbiguityData {
  requirement: string;
  checks: string[];
  explanation: string;
  suggested_question: string;
}

export interface ScopeChangeData {
  change_type: string;
  original: string | null;
  requested: string;
  affected_requirements: string[];
  affected_deliverables: string[];
  schedule_impact: string;
  cost_impact: string;
  approval_required: boolean;
  basis: string;
}

export interface RiskData {
  category: string;
  probability: number;
  impact: number;
  score: number;
  evidence: FindingEvidence[];
  affected_requirements: string[];
  mitigation: string;
  owner: string;
  status: string;
  basis: string;
}

export interface FindingBase {
  id: string;
  project: string;
  run_id: string;
  fingerprint: string;
  severity: "Low" | "Medium" | "High" | "Critical";
  score: number | null;
  status: "open" | "accepted" | "dismissed" | "resolved";
  requirement: string | null;
  evidence: FindingEvidence[];
  created: string;
  updated: string;
  review_note?: string;
  resolution?: string;
}

export type Finding = FindingBase & (
  | { kind: "contradiction"; data: ContradictionData }
  | { kind: "duplicate"; data: DuplicateData }
  | { kind: "quality"; data: QualityData }
  | { kind: "ambiguity"; data: AmbiguityData }
  | { kind: "scope_change"; data: ScopeChangeData }
  | { kind: "risk"; data: RiskData }
);

export interface AnalysisRun {
  id: string;
  project: string;
  revision: number;
  engine_version: string;
  prompt_version: string | null;
  status: string;
  mode: string;
  stats: Record<string, number | string | null>;
  error: string | null;
  started: string;
  finished: string | null;
}

export interface AnalysisCounts {
  by_kind: Record<string, number>;
  by_severity: Record<string, number>;
  by_status: Record<string, number>;
  quality_average: number | null;
  total: number;
}

export interface AnalysisLatest {
  run: AnalysisRun;
  findings: Finding[];
  counts: AnalysisCounts;
  stale: boolean;
  project_revision: number;
}

export interface Meta {
  states: string[];
  phases: string[];
  register_kinds: string[];
  finding_kinds: string[];
  finding_statuses: string[];
  severities: string[];
  analysis_modes: string[];
  prompts: string[];
  ai_available: boolean;
  finding_actions: string[];
}

export interface SourceExtraction {
  id: string;
  status: "ok" | "empty" | "warning" | "failed";
  extractor: string;
  extractor_version: string;
  char_count: number;
  warnings: string[];
  meta: Record<string, unknown>;
  created: string;
}

export interface SourceVersionView {
  id: string;
  version: number;
  filename: string;
  ext: string;
  mime: string;
  size: number;
  sha256: string;
  status: "uploaded" | "validated" | "extracting" | "extracted" | "failed" | "rejected";
  uploaded: string;
  error: { code: string; message: string } | null;
  extraction: SourceExtraction | null;
}

export interface SourceView {
  id: string;
  label: string;
  created: string;
  updated: string;
  current_version_id: string | null;
  version_count: number;
  current: SourceVersionView | null;
}

export interface SourceFormat {
  ext: string;
  family: string;
  extractor: string;
  version: string;
}

export interface SourceListing {
  sources: SourceView[];
  total: number;
  limit: number;
  offset: number;
  formats: SourceFormat[];
  limits: Record<string, number>;
}

export interface SourceEvent {
  id: number;
  label: string;
  detail: Record<string, unknown>;
  at: string;
}

export interface SourceDetail {
  source: SourceView;
  versions: SourceVersionView[];
  events: SourceEvent[];
}

export interface SourceSegment {
  id: string;
  extraction: string;
  ordinal: number;
  kind: string;
  text: string;
  start: number;
  end: number;
  locator: Record<string, unknown>;
}

export interface SegmentPage {
  extraction: string;
  kind: string | null;
  page: number | null;
  sheet: string | null;
  segments: SourceSegment[];
  total: number;
  all_total: number;
  limit: number;
  offset: number;
  kinds: string[];
}

export interface SourceText {
  extraction: string;
  status: string;
  text: string;
  char_count: number;
  warnings: string[];
  meta: Record<string, unknown>;
}

export interface SourceEvidence {
  source: string;
  version: string;
  extraction: string;
  segment: string | null;
  kind: string | null;
  quote: string;
  start: number;
  end: number;
  locator: Record<string, unknown>;
  occurrences: number;
  label: string;
  filename: string;
  version_number: number;
  excerpt: string;
}

// ---- Environment ----

import type { Hono } from 'hono';

export interface Env {
  DELIVERY_AUTOSYNC_ENABLED?:string;
  DELIVERY_KEY?: string;
  DELIVERY_KEY_ID?: string;
  DELIVERY_ORIGIN?: string;
  GH_CLIENT_ID?: string;
  GH_CLIENT_SECRET?: string;
  GH_PRIVATE_KEY?: string;
  GH_WEBHOOK_SECRET?: string;
  JIRA_CLIENT_ID?: string;
  JIRA_CLIENT_SECRET?: string;
  DB: D1Database;
  AI?: Ai;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  BRIEFREADY_MODE?: string;
  BRIEFREADY_HTTPS?: string;
  BRIEFREADY_CSRF_SECRET?: string;
}

export type AppVariables = {
  user: { id: string; handle: string } | null;
  role: string;
  mutationActor: { userId: string | null; sessionDigest: string | null; personal: boolean };
};

export type AppHono = Hono<{ Bindings: Env; Variables: AppVariables }>;

// ---- Constants ----

export const COOKIE = "br_session";
export const SESSION_TTL_SECONDS = 43200;
export const SIGNIN_WINDOW = 900;
export const SIGNIN_LIMIT = 5;

export const STATES = [
  "Unreviewed",
  "Awaiting client",
  "Proposed",
  "Confirmed",
  "Deferred",
  "Not applicable",
  "Rejected",
];

export const PHASES = ["Initial release", "Future phase", "Deferred", "Unscheduled"];

export const REGISTER_KINDS = [
  "Assumption",
  "Exclusion",
  "Constraint",
  "Deliverable",
  "Responsibility",
  "Milestone",
  "Criterion",
  "Asset",
  "Integration",
  "Conflict",
  "Response",
  "Client response",
  "Follow-up",
  "AI suggestion",
];

export const FINDING_KINDS = [
  "contradiction",
  "duplicate",
  "quality",
  "ambiguity",
  "scope_change",
  "risk",
];

export const FINDING_STATUSES = ["open", "accepted", "dismissed", "resolved"];
export const SEVERITIES = ["Low", "Medium", "High", "Critical"];
export const SEVERITY_RANK = { Critical: 4, High: 3, Medium: 2, Low: 1 };
export const FINDING_ACTIONS = ["accept", "dismiss", "resolve"];
export const ANALYSIS_MODES = ["deterministic", "semantic"];
export const PROMPTS = ["semantic_conflicts@2"];

export const TRANSITIONS: Record<string, string[]> = {
  open: ["accept", "dismiss", "resolve"],
  accepted: ["resolve", "dismiss"],
  dismissed: ["accept", "resolve"],
  resolved: ["dismiss"],
};
export const ACTION_STATUS: Record<string, string> = { accept: "accepted", dismiss: "dismissed", resolve: "resolved" };
export const NOTE_REQUIRED = ["dismiss", "resolve"];

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const PROJECT_QUOTA_BYTES = 100 * 1024 * 1024;

export const ENGINE_VERSION = "1.0.0-cf";
export const MAX_SEMANTIC_STATEMENTS = 80;
