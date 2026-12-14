import React, { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Finding, FindingEvidence, QualityData } from "../Anushree/compiler";
import { Badge, Copy, Empty } from "./Controls";
import { ReviewAction } from "./useProject";

const LABELS: Record<Finding["kind"], string> = {
  contradiction: "Contradiction",
  duplicate: "Duplicate",
  quality: "Quality",
  ambiguity: "Ambiguity",
  scope_change: "Scope change",
  risk: "Risk",
};

const NOTE_REQUIRED: ReviewAction[] = ["dismiss", "resolve"];
const NEXT: Record<string, ReviewAction[]> = {
  open: ["accept", "dismiss", "resolve"],
  accepted: ["resolve", "dismiss"],
  dismissed: ["accept", "resolve"],
  resolved: ["dismiss"],
};

/** One quoted statement, with the same treatment the evidence explorer uses. */
export function Quotation({ evidence }: { evidence: FindingEvidence }) {
  return (
    <blockquote className="source-text">
      <mark>{evidence.quote}</mark>
      <small>
        {evidence.source === "original" ? "Original request" : evidence.version ? `Document version ${evidence.version}` : evidence.source.startsWith("requirement:") ? "Approved wording" : "Recorded statement"} ·
        characters {evidence.start + 1}–{evidence.end}
      </small>
    </blockquote>
  );
}

function Details({ finding }: { finding: Finding }) {
  if (finding.kind === "contradiction") {
    return (
      <>
        <div className="finding-quotes">
          {finding.data.statements.map((statement, index) => (
            <Quotation key={index} evidence={statement} />
          ))}
        </div>
        <p>{finding.data.explanation}</p>
      </>
    );
  }
  if (finding.kind === "risk") {
    return (
      <>
        <p>{finding.data.basis}</p>
        <p className="sub">Mitigation: {finding.data.mitigation}</p>
        <p className="sub">
          Indicative risk, not a forecast. Probability {finding.data.probability} ×
          impact {finding.data.impact}.
        </p>
      </>
    );
  }
  if (finding.kind === "duplicate") {
    return (
      <>
        <p>{finding.data.explanation}</p>
        <p className="sub">
          Similarity {Math.round(finding.data.similarity * 100)}% ·
          experimental similarity signal. Compare the evidence.
        </p>
      </>
    );
  }
  if (finding.kind === "quality") {
    return <QualitySummary data={finding.data} />;
  }
  if (finding.kind === "ambiguity") {
    return <p>{finding.data.explanation}</p>;
  }
  return (
    <>
      <p>{finding.data.requested}</p>
      {finding.data.original && (
        <p className="sub">Previously agreed: {finding.data.original}</p>
      )}
      <p className="sub">
        Schedule: {finding.data.schedule_impact} · cost:{" "}
        {finding.data.cost_impact} (indicative). {finding.data.basis}
      </p>
    </>
  );
}

export function QualitySummary({ data }: { data: QualityData }) {
  const deductions = data.deductions.filter((d) => d.kind === "deduction");
  return (
    <div className="quality">
      <div className="dimensions">
        {Object.entries(data.dimensions).map(([name, value]) => (
          <span key={name}>
            {name} {value}
          </span>
        ))}
      </div>
      <strong>{data.total}/100</strong> <span>Requirement quality</span>
      {deductions.length > 0 && (
        <ul className="deductions">
          {deductions.map((entry) => (
            <li key={entry.rule_id}>
              <b>
                {entry.points > 0 ? "+" : ""}
                {entry.points}
              </b>{" "}
              {entry.rationale}
              {entry.fix ? <em> Fix: {entry.fix}</em> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FindingCard({
  finding,
  requirementTitle,
  busy,
  onReview,
  onOpenEvidence,
}: {
  finding: Finding;
  requirementTitle: (id: string | null) => string;
  busy: boolean;
  onReview: (action: ReviewAction, note: string) => Promise<boolean>;
  onOpenEvidence: (id: string) => void;
}) {
  const [note, setNote] = useState("");
  const [reviewError, setReviewError] = useState("");
  async function submitReview(action: ReviewAction) {
    setReviewError("");
    if (await onReview(action, note.trim())) setNote("");
    else setReviewError("This review could not be saved. Your note is still here.");
  }
  const allowed = NEXT[finding.status] || [];
  // Only the payloads that define a question are allowed to render one; the others must
  // not have wording invented for them in the client.
  const question =
    finding.kind === "contradiction" || finding.kind === "ambiguity"
      ? finding.data.suggested_question
      : "";
  const affected =
    "affected_requirements" in finding.data
      ? finding.data.affected_requirements
      : finding.requirement
        ? [finding.requirement]
        : [];

  return (
    <article className="finding record-card" data-rl-detail={finding.id}>
      <header>
        <Badge>{LABELS[finding.kind]}</Badge>
        <Badge>{finding.severity}</Badge>
        {finding.kind === "contradiction" && (
          <small className="origin">
            {finding.data.detected_by === "rule"
              ? `Detected by rule ${finding.data.rule_id}`
              : "AI review (semantic pass)"}
          </small>
        )}
        <small className="origin">
          {finding.status === "open" ? "Awaiting review" : finding.status}
        </small>
      </header>

      <h4>{requirementTitle(finding.requirement)}</h4>
      <Details finding={finding} />

      {affected.length > 0 && (
        <p className="chips">
          <span className="sub">Affects:</span>
          {affected.map((id) => (
            <span key={id} className="chip">
              {requirementTitle(id)}
            </span>
          ))}
        </p>
      )}

      {question && (
        <p className="question">
          <strong>Ask the client:</strong> {question} <Copy text={question} />
        </p>
      )}

      {finding.review_note && (
        <p className="sub">Review note: {finding.review_note}</p>
      )}
      {finding.resolution && (
        <p className="sub">Resolution: {finding.resolution}</p>
      )}

      {allowed.length > 0 && (
        <div className="finding-actions">
          <label className="field">
            <span>Review note {allowed.some((a) => NOTE_REQUIRED.includes(a)) ? "(required to dismiss or resolve)" : "(optional)"}</span>
            <input
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What did the client decide?"
            />
          </label>
          <div className="row">
            {allowed.includes("accept") && (
              <button
                disabled={busy}
                onClick={() => void submitReview("accept")}
              >
                Acknowledge
              </button>
            )}
            {allowed.includes("resolve") && (
              <button
                disabled={busy || !note.trim()}
                onClick={() => void submitReview("resolve")}
              >
                Resolve
              </button>
            )}
            {allowed.includes("dismiss") && (
              <button
                disabled={busy || !note.trim()}
                onClick={() => void submitReview("dismiss")}
              >
                Dismiss
              </button>
            )}

          </div>
        </div>
      )}
      {reviewError && <p role="alert">{reviewError}</p>}
      {affected.length > 0 && <button onClick={() => onOpenEvidence(affected[0])}>
        <ExternalLink size={14} /> Open in Evidence explorer
      </button>}
    </article>
  );
}

export function FindingList({
  findings,
  requirementTitle,
  busy,
  onReview,
  onOpenEvidence,
}: {
  findings: Finding[];
  requirementTitle: (id: string | null) => string;
  busy: boolean;
  onReview: (id: string, action: ReviewAction, note: string) => Promise<boolean>;
  onOpenEvidence: (id: string) => void;
}) {
  const [selected, setSelected] = useState("");
  const finding = findings.find((item) => item.id === selected) ?? findings[0];
  if (!finding) {
    return (
      <Empty>
        No findings match these filters. Run the analysis after changing the brief,
        or clear the filters.
      </Empty>
    );
  }
  return (
    <div className="split findings">
      <nav className="list-panel requirement-list" aria-label="Analysis findings">
        {findings.map((item) => <button type="button" key={item.id}
          className={"requirement-row" + (item.id === finding.id ? " selected chosen" : "")}
          aria-current={item.id === finding.id ? "true" : undefined}
          onClick={() => setSelected(item.id)}>
          <div><b>{LABELS[item.kind]} · {requirementTitle(item.requirement)}</b>
          <small>{item.severity} · {item.status}</small></div>
        </button>)}
      </nav>
      <div className="detail-panel" data-rl-detail={finding.id}>
        {findings.map((item) => <div key={item.id} hidden={item.id !== finding.id}>
          <FindingCard
            finding={item}
            requirementTitle={requirementTitle}
            busy={busy}
            onReview={(action, note) => onReview(item.id, action, note)}
            onOpenEvidence={onOpenEvidence}
          />
        </div>)}
      </div>
    </div>
  );
}
