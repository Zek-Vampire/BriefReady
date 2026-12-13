export interface Ref {
  source: string;
  quote: string;
  start: number;
  end: number;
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
}
export interface Entry {
  id: string;
  kind: string;
  title: string;
  state: string;
  related?: string;
  reference?: Ref;
  second?: Ref;
  [key: string]: string | Ref | undefined;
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
    assistant: { reply: string; recommendations: Proposal[] };
  }[];
}
export type Mutate = (
  action: string,
  key?: string,
  value?: string,
  fields?: Record<string, string>,
) => Promise<boolean>;
export const states = [
  "Unreviewed",
  "Awaiting client",
  "Proposed",
  "Confirmed",
  "Deferred",
  "Not applicable",
  "Rejected",
];
export const phases = [
  "Initial release",
  "Future phase",
  "Deferred",
  "Unscheduled",
];
export function questionnaire(p: Project) {
  const groups = new Map<string, string[]>();
  for (const id of p.queue) {
    const r = p.rows.find((x) => x.id === id)!;
    groups.set(r.category, [...(groups.get(r.category) || []), r.question]);
  }
  const extra = p.records.filter(
    (e) => ["Follow-up", "Conflict"].includes(e.kind) && e.state === "Proposed",
  );
  if (extra.length)
    groups.set(
      "Follow-up",
      extra.map((e) => e.title),
    );
  return (
    [...groups]
      .map(([k, v]) => k + "\n" + v.map((x) => "• " + x).join("\n"))
      .join("\n\n") || "All applicable questions have been reviewed."
  );
}
export function excluded(r: Row) {
  return (
    r.intent === "Excluded" ||
    (r.id === "accounts" && r.answer === r.choices[1])
  );
}
export const current = (r: Row) =>
  r.lifecycle === "Confirmed" &&
  !excluded(r) &&
  !["Future phase", "Deferred"].includes(r.phase);
export function checks(p: Project) {
  const approved = p.rows.filter(current),
    agreed = (kind: string) =>
      p.records.filter((e) => e.kind === kind && e.state === "Confirmed");
  const criteria = agreed("Criterion");
  return [
    [
      "Deliverables",
      agreed("Deliverable").length > 0 &&
        !p.records.some(
          (e) => e.kind === "Deliverable" && e.state === "Proposed",
        ),
      "Which deliverables are approved for handoff?",
    ],
    [
      "Requirement clarity",
      !p.queue.length &&
        !p.records.some(
          (e) =>
            ["Conflict", "Response", "Follow-up"].includes(e.kind) &&
            e.state === "Proposed",
        ),
      "Which open decisions and client responses still need review?",
    ],
    [
      "Acceptance",
      approved.length > 0 &&
        approved
          .filter((r) => r.category === "Functional")
          .every((r) => criteria.some((c) => c.related === r.id)) &&
        criteria.length > 0,
      "How will each functional deliverable be tested?",
    ],
    [
      "Design",
      p.rows.some(
        (r) =>
          r.id === "design" &&
          ["Confirmed", "Not applicable"].includes(r.lifecycle),
      ),
      "Which design reference is approved, or is design outside scope?",
    ],
    [
      "Content",
      p.rows.some(
        (r) =>
          r.id === "content" &&
          ((r.lifecycle === "Confirmed" && !!r.owner) ||
            r.lifecycle === "Not applicable"),
      ),
      "Who supplies the content?",
    ],
    [
      "Integrations",
      !p.records.some(
        (e) =>
          e.kind === "Integration" &&
          (e.state === "Proposed" ||
            (e.state === "Confirmed" && e.access !== "Ready")),
      ),
      "Who will confirm the integration and provide access?",
    ],
    [
      "Delivery",
      agreed("Milestone").some((e) => e.date),
      "What is the agreed delivery milestone and date?",
    ],
    [
      "Approval",
      agreed("Responsibility").some((e) => e.approve),
      "Who gives final approval?",
    ],
  ] as [string, boolean, string][];
}
export function compile(p: Project) {
  const lines = (values: string[]) => values.join("\n") || "TBC";
  const rowLine = (r: Row) =>
    "[" +
    r.category +
    "] " +
    r.title +
    " — " +
    r.answer +
    " (owner: " +
    (r.owner || "TBC") +
    ")";
  const entries = (kind: string) =>
    lines(
      p.records
        .filter((e) => e.kind === kind && e.state !== "Rejected")
        .map((e) => {
          const metadata = [
            "related",
            "parent",
            "deliverable",
            "owner",
            "date",
            "implement",
            "supply",
            "review",
            "approve",
            "access",
            "format",
            "purpose",
            "notes",
            "resolution",
          ].flatMap((k) => {
            let v = e[k];
            if (!v || typeof v !== "string") return [];
            if (k === "related")
              v = p.allRows.find((r) => r.id === v)?.title || v;
            if (k === "parent" || k === "deliverable")
              v = p.records.find((r) => r.id === v)?.title || v;
            return [k + " — " + v];
          });
          return (
            "[" +
            e.state +
            "] " +
            e.title +
            (metadata.length ? " (" + metadata.join(", ") + ")" : "")
          );
        }),
    );
  return [
    "PROJECT BRIEF — " + p.name,
    "Original request",
    p.source,
    "Approved scope",
    lines(p.rows.filter(current).map(rowLine)),
    "Explicit exclusions",
    lines([
      ...p.rows
        .filter((r) => r.lifecycle === "Confirmed" && excluded(r))
        .map((r) => r.answer),
      ...p.records
        .filter((e) => e.kind === "Exclusion" && e.state === "Confirmed")
        .map((e) => e.title),
    ]),
    "Future and deferred",
    lines(
      p.rows
        .filter(
          (r) =>
            ["Future phase", "Deferred"].includes(r.phase) ||
            r.lifecycle === "Deferred",
        )
        .map(
          (r) =>
            r.title +
            " — " +
            (r.answer || r.evidence) +
            " [" +
            r.lifecycle +
            "]",
        ),
    ),
    ...[
      "Deliverable",
      "Constraint",
      "Assumption",
      "Exclusion",
      "Responsibility",
      "Milestone",
      "Integration",
      "Asset",
      "Criterion",
      "Conflict",
    ].flatMap((k) => [k + " register", entries(k)]),
    "Acceptance checklist",
    lines(
      p.records
        .filter((e) => e.kind === "Criterion" && e.state === "Confirmed")
        .map((e) => "[ ] " + e.title),
    ),
    "Open completion checks",
    lines(
      checks(p)
        .filter((c) => !c[1])
        .map((c) => c[2]),
    ),
    "Prioritised client questions",
    questionnaire(p),
  ].join("\n\n");
}
/* ---------------------------------------------------------------- intelligence (v1) types */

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
export type Finding = FindingBase &
  (
    | { kind: "contradiction"; data: ContradictionData }
    | { kind: "duplicate"; data: DuplicateData }
    | { kind: "quality"; data: QualityData }
    | { kind: "ambiguity"; data: AmbiguityData }
    | { kind: "scope_change"; data: ScopeChangeData }
    | { kind: "risk"; data: RiskData }
  );
export type FindingKind = Finding["kind"];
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
  semantic?: SemanticRunView | null;
  stale: boolean;
  project_revision: number;
}
export interface SemanticRunView {
  stage: string;
  coverage: {
    statements: number;
    embedded: number;
    candidate_cursor: number;
    omitted: number;
    candidates: number;
    classified: number;
    pending: number;
    warnings: string[];
  };
  error: string | null;
  updated: string;
  comparisons: SemanticComparison[];
}
export interface SemanticComparison {
  id: string;
  left: { id: string; requirement: string | null; text: string; ref: FindingEvidence & { version?: string; extraction?: string; segment?: string | null } } | null;
  right: { id: string; requirement: string | null; text: string; ref: FindingEvidence & { version?: string; extraction?: string; segment?: string | null } } | null;
  reasons: string[];
  similarity: number | null;
  relation: "equivalent" | "contradiction" | "related_distinct" | "unrelated" | "uncertain" | null;
  confidence: number | null;
  explanation: string | null;
  method: "rule" | "semantic" | null;
  model: string | null;
  prompt_version: string | null;
  status: string;
  review_note: string | null;
}
export interface Meta {
  states: string[];
  phases: string[];
  register_kinds: string[];
  finding_kinds: FindingKind[];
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
  meta: Record<string, any>;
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
  detail: Record<string, any>;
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
  locator: Record<string, any>;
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
  meta: Record<string, any>;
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
  locator: Record<string, any>;
  occurrences: number;
  label: string;
  filename: string;
  version_number: number;
  excerpt: string;
}

/** Upload one document as a raw binary body, reporting progress from the browser. */
export function apiUpload(
  path: string,
  file: File,
  params: Record<string, string> = {},
  onProgress?: (percent: number) => void,
) {
  const query = new URLSearchParams({ filename: file.name, ...params });
  return new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/v1${path}?${query.toString()}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      let body: any = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      reject(
        Error(
          typeof body.message === "string"
            ? body.message
            : typeof body.detail === "string"
              ? body.detail
              : `Upload failed (${xhr.status}).`,
        ),
      );
    };
    xhr.onerror = () =>
      reject(Error("Upload failed. Check that the server is running and retry."));
    xhr.send(file);
  });
}

export async function apiV1(path: string, method = "GET", data?: unknown) {
  const res = await fetch("/api/v1" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw Error(
      typeof e.message === "string"
        ? e.message
        : typeof e.detail === "string"
          ? e.detail
          : "Could not load intelligence. Check your input and retry.",
    );
  }
  return res.json();
}

export async function api(path: string, method = "GET", data?: unknown) {
  const res = await fetch("/api/projects" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw Error(
      typeof e.detail === "string"
        ? e.detail
        : "Could not save. Check your input and retry.",
    );
  }
  return res.json();
}
