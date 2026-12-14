import { Tabs } from "./ui";
import { questionDialog } from "./questionDialog";
import React, { useCallback, useEffect, useState } from "react";
import { Play, ShieldAlert } from "lucide-react";
import {
  api,
  apiV1,
  Finding,
  Project,
  QualityData,
  ScopeChangeData,
} from "../Anushree/compiler";
import { Badge, Copy, Empty, Field, Pick } from "./Controls";
import { FindingList, QualitySummary } from "./Finding";
import { useIntelligence } from "./useProject";
import "./intelligence.css";

interface Snapshot {
  id: number;
  label: string;
  at: string;
}

const KINDS: Finding["kind"][] = [
  "contradiction",
  "duplicate",
  "quality",
  "ambiguity",
  "scope_change",
  "risk",
];
const SEVERITIES = ["Critical", "High", "Medium", "Low"];
const STATUSES = ["open", "accepted", "dismissed", "resolved"];

function ScopePanel({ token }: { token: string }) {
  const [snapshots, setSnapshots] = useState<Snapshot[] | null>(null);
  const [baseline, setBaseline] = useState("latest");
  const [changes, setChanges] = useState<ScopeChangeData[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api(`/${encodeURIComponent(token)}/work/history`)
      .then((value: { snapshots: Snapshot[] }) => {
        if (alive) setSnapshots(value.snapshots || []);
      })
      .catch(() => {
        if (alive) setSnapshots([]);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  const compare = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const result = (await apiV1(
        `/projects/${encodeURIComponent(token)}/scope/diff?baseline=${encodeURIComponent(baseline)}`,
      )) as { changes: ScopeChangeData[]; baseline: Snapshot };
      setChanges(result.changes);
    } catch (e) {
      setChanges(null);
      setError(e instanceof Error ? e.message : "Could not compare scope.");
    } finally {
      setBusy(false);
    }
  }, [token, baseline]);

  if (snapshots === null) return <p role="status">Loading snapshots…</p>;
  if (!snapshots.length) {
    return (
      <Empty>
        Save a snapshot in Project history to compare the approved scope against
        the current brief.
      </Empty>
    );
  }
  return (
    <div className="intel-scope">
      <div className="intel-row">
        <Field label="Compare against">
          <select value={baseline} onChange={(e) => setBaseline(e.target.value)}>
            <option value="latest">Most recent snapshot</option>
            {snapshots.map((snapshot) => (
              <option key={snapshot.id} value={String(snapshot.id)}>
                {snapshot.label} · {new Date(snapshot.at).toLocaleString()}
              </option>
            ))}
          </select>
        </Field>
        <button disabled={busy} onClick={() => void compare()}>
          {busy ? "Comparing…" : "Compare scope"}
        </button>
      </div>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {changes === null ? (
        <Empty>Choose a baseline and compare to see additions, removals and changes.</Empty>
      ) : changes.length === 0 ? (
        <Empty>No scope change since this baseline.</Empty>
      ) : (
        <div className="tablewrap">
          <table>
            <caption>Scope changes since the selected baseline (impact is indicative)</caption>
            <thead>
              <tr>
                <th scope="col">Change</th>
                <th scope="col">Requested</th>
                <th scope="col">Schedule</th>
                <th scope="col">Cost</th>
                <th scope="col">Approval</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((change) => (
                <tr key={change.change_type + change.requested}>
                  <td>{change.change_type}</td>
                  <td>{change.requested}</td>
                  <td>{change.schedule_impact}</td>
                  <td>{change.cost_impact}</td>
                  <td>{change.approval_required ? "Required" : "Not required"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Intelligence({
  p,
  openEvidence,
}: {
  p: Project;
  openEvidence: (id: string) => void;
}) {
  const { latest, meta, loading, busy, error, notice, runAnalysis, continueAnalysis, cancelAnalysis, reviewComparison, review } =
    useIntelligence(p.token, p.revision);
  const [includeAI, setIncludeAI] = useState(false);
  const [kind, setKind] = useState("All kinds");
  const [severity, setSeverity] = useState("All severities");
  const [status, setStatus] = useState("All statuses");
  const [term, setTerm] = useState("");

  const requirementTitle = useCallback(
    (id: string | null) => {
      if (!id) return "Project-wide";
      const row = p.allRows.find((r) => r.id === id);
      if (row) return row.title;
      const entry = p.records.find((e) => e.id === id);
      return entry ? entry.title : id;
    },
    [p.allRows, p.records],
  );

  const findings = latest?.findings || [];
  const visible = findings.filter((finding) => {
    if (kind !== "All kinds" && finding.kind !== kind) return false;
    if (severity !== "All severities" && finding.severity !== severity) return false;
    if (status !== "All statuses" && finding.status !== status) return false;
    if (term.trim()) {
      const haystack = (
        JSON.stringify(finding.data) + " " + requirementTitle(finding.requirement)
      ).toLowerCase();
      if (!haystack.includes(term.trim().toLowerCase())) return false;
    }
    return true;
  });

  const quality = findings.filter(
    (f): f is Finding & { kind: "quality" } => f.kind === "quality",
  );
  const risks = findings.filter(
    (f): f is Finding & { kind: "risk" } => f.kind === "risk",
  );
  const counts = latest?.counts;
  const aiEnabled = Boolean(p.use_groq && meta?.ai_available);
  const analysisRunning = latest?.run.status === "running";
  const openCount = findings.filter((finding) => finding.status === "open").length;

  return (
    <div className="intel">
      <section className="panel intel-runbar insight-banner">
        <div className="intel-headline">
          <ShieldAlert size={20} />
          <div>
            <h3>Run analysis</h3>
            <p className="sub">
              Evidence-grounded findings. The analysis recommends; you decide.
            </p>
          </div>
        </div>

        <div className="intel-runmeta">
          {latest ? (
            <>
              <Badge>{latest.run.status}</Badge>
              <span>revision {latest.run.revision}</span>
              <span>{latest.run.mode === "semantic" ? "AI comparison" : "Rule-based review"}</span>
              <span>{openCount} findings awaiting review</span>
              <span>
                {latest.run.finished
                  ? new Date(latest.run.finished).toLocaleString()
                  : "not finished"}
              </span>
            </>
          ) : (
            <span>{loading ? "Checking for the latest analysis…" : "No analysis has been run for this revision."}</span>
          )}
        </div>

        <div className="intel-row">
          <button
            className="btn primary"
            disabled={busy || loading || analysisRunning}
            onClick={() =>
              void runAnalysis(includeAI && aiEnabled ? "semantic" : "deterministic")
            }
          >
            <Play size={15} /> {busy ? "Analysing…" : "Run analysis"}
          </button>
              {latest?.run.mode === "semantic" && latest.run.status === "running" && (
                <>
                  <button disabled={busy || loading} onClick={() => void continueAnalysis()}>Continue analysis</button>
                  <button disabled={loading} onClick={() => void cancelAnalysis()}>Cancel analysis</button>
                </>
              )}
          <label className="toggle">
            <input
              type="checkbox"
              checked={includeAI && aiEnabled}
              disabled={!aiEnabled || busy}
              onChange={(e) => setIncludeAI(e.target.checked)}
            />
            Include AI review
          </label>
        </div>
        {!aiEnabled && (
          <p className="sub">
            AI comparisons are unavailable for this project. Rule-based review is available.
          </p>
        )}

        {latest?.stale && (
          <p className="alert" role="status">
            This project changed since this analysis. Run it again to bring the
            findings up to date.
          </p>
        )}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <p className="intel-notice" role="status">
          {busy ? "Working…" : notice}
        </p>
      </section>

      {loading ? (
        <p role="status">Loading findings…</p>
      ) : !latest ? (
        <Empty>
          No findings yet. Run the analysis to look for contradictions, duplicates,
          ambiguity, quality gaps, scope changes and risks.
        </Empty>
      ) : (
        <>
          <Tabs className="intel-tabs" label="Analysis results" items={[
            { id: "findings", label: `Findings (${openCount} open)`, content: <>
          <section className="panel">
            <h3>Findings</h3>
            <div className="fields">
              <Pick
                label="Kind"
                value={kind}
                options={["All kinds", ...KINDS]}
                onChange={setKind}
              />
              <Pick
                label="Severity"
                value={severity}
                options={["All severities", ...SEVERITIES]}
                onChange={setSeverity}
              />
              <Pick
                label="Status"
                value={status}
                options={["All statuses", ...STATUSES]}
                onChange={setStatus}
              />
              <Field label="Search findings">
                <input
                  type="search"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  placeholder="Search explanations and quotations"
                />
              </Field>
            </div>
            <p className="sub">
              Showing {visible.length} of {findings.length} findings at revision{" "}
              {latest.run.revision}.
            </p>
            <FindingList
              findings={visible}
              requirementTitle={requirementTitle}
              busy={busy}
              onReview={review}
              onOpenEvidence={openEvidence}
            />
          </section>

          <section className="panel">
            <h3>Summary</h3>
            <div className="intel-summary">
              {KINDS.map((name) => (
                <span key={name}>
                  <strong>{counts?.by_kind[name] || 0}</strong>{" "}
                  {name.replace("_", " ")}
                </span>
              ))}
              <span>
                <strong>
                  {counts?.quality_average === null ||
                  counts?.quality_average === undefined
                    ? "—"
                    : counts.quality_average}
                </strong>{" "}
                quality average
              </span>
              {SEVERITIES.map((name) => (
                <span key={name}>
                  <strong>{counts?.by_severity[name] || 0}</strong> {name.toLowerCase()}
                </span>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="intel-row">
              <Copy text={JSON.stringify(latest.findings, null, 2)} label="Copy findings as JSON" />
              <span className="sub">
                Analysis run {latest.run.id.slice(0, 8)} ·{" "}
                {latest.counts.total} findings ·{" "}
                {/* Counted from the findings currently loaded, not from the run summary:
                    the summary is a snapshot of the run and does not move when a reviewer
                    resolves something. Phase 1.5 fix. */}
                {findings.filter((finding) => finding.status === "open").length} open
              </span>
            </div>
          </section>
            </> },
            ...(latest.semantic ? [{ id: "pairs", label: "Text comparisons", content:
<section className="panel" aria-live="polite">
              <h3>Semantic comparisons</h3>
              <p className="sub">
                Stage: <Badge>{latest.semantic.stage}</Badge> · {latest.semantic.coverage.classified} of {latest.semantic.coverage.candidates} candidate pairs classified · {latest.semantic.coverage.pending} pending · {latest.semantic.coverage.omitted} statements omitted.
              </p>
              {latest.semantic.coverage.warnings.map((warning, index) => (
                <p className="alert" role="status" key={`${index}-${warning}`}>{warning}</p>
              ))}
              {latest.semantic.error && <p className="alert" role="alert">{latest.semantic.error}</p>}
              {!latest.semantic.comparisons.length ? (
                <Empty>No candidate comparisons have been classified yet.</Empty>
              ) : (
                <div className="intel-comparisons">
                  {latest.semantic.comparisons.map((comparison) => (
                    <article className="proposal" key={comparison.id}>
                      <div className="intel-row">
                        <Badge>{comparison.relation || "Awaiting classification"}</Badge>
                        <Badge>{comparison.status}</Badge>
                        {comparison.similarity !== null && <span>Similarity {comparison.similarity.toFixed(3)} (not a probability)</span>}
                      </div>
                      <div className="intel-comparison-pair">
                        {[comparison.left, comparison.right].map((statement, index) => statement && (
                          <blockquote key={statement.id}>
                            <strong>{index === 0 ? "Statement A" : "Statement B"}{statement.requirement ? ` · ${requirementTitle(statement.requirement)}` : ""}</strong>
                            <p>“{statement.ref.quote}”</p>
                            {statement.requirement && <button onClick={() => openEvidence(statement.requirement!)}>Open requirement</button>}
                            <small>{statement.ref.source}{statement.ref.version ? ` · version ${statement.ref.version}` : ""}{statement.ref.extraction ? ` · extraction ${statement.ref.extraction}` : ""}{statement.ref.segment ? ` · segment ${statement.ref.segment}` : ""} · offsets {statement.ref.start}–{statement.ref.end}</small>
                          </blockquote>
                        ))}
                      </div>
                      <p>{comparison.explanation || "This candidate pair has not been classified."}</p>
                      <small>{comparison.method || "pending"}{comparison.model ? ` · ${comparison.model}` : ""}{comparison.prompt_version ? ` · ${comparison.prompt_version}` : ""}{comparison.reasons.length ? ` · retrieved by ${comparison.reasons.join(", ")}` : ""}</small>
                      {comparison.relation && ["classified", "accepted", "dismissed", "resolved"].includes(comparison.status) && (
                        <div className="intel-row">
                          <button disabled={busy || comparison.status === "accepted"} onClick={() => void reviewComparison(latest.run.id, comparison.id, "accept", "")}>Acknowledge</button>
                          <button disabled={busy || comparison.status === "dismissed"} onClick={async () => {
                            const note = await questionDialog({ title: "Dismiss comparison", action: "Dismiss", input: { label: "Why are you dismissing this comparison?", type: "textarea" } });
                            if (note?.trim()) void reviewComparison(latest.run.id, comparison.id, "dismiss", note);
                          }}>Dismiss</button>
                          <button disabled={busy || comparison.status === "resolved"} onClick={async () => {
                            const note = await questionDialog({ title: "Resolve comparison", action: "Resolve", input: { label: "How was this comparison resolved?", type: "textarea" } });
                            if (note?.trim()) void reviewComparison(latest.run.id, comparison.id, "resolve", note);
                          }}>Resolve</button>
                          {comparison.review_note && <span className="sub">Review note: {comparison.review_note}</span>}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
            }] : []),
            { id: "quality", label: "Quality", content:
          <section className="panel">
            <h3>Requirement quality</h3>
            <p className="sub">
              The score measures how specific and testable each requirement is. Review the deductions to see where wording can improve.
            </p>
            {quality.length === 0 ? (
              <Empty>No requirements were scored in this run.</Empty>
            ) : (
              <div className="intel-quality">
                {[...quality]
                  .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
                  .map((finding) => (
                    <div key={finding.id} className="intel-qualityrow">
                      <h4>
                        {requirementTitle(finding.requirement)}{" "}
                        <Badge>{finding.severity}</Badge>
                      </h4>
                      <QualitySummary data={finding.data as QualityData} />
                    </div>
                  ))}
              </div>
            )}
          </section>

            },
            { id: "scope", label: "Scope and risks", content: <>
          <section className="panel">
            <h3>Scope</h3>
            <p className="sub">
              Compare the current brief against a saved snapshot of the approved scope.
            </p>
            <ScopePanel token={p.token} />
          </section>

          <section className="panel">
            <h3>Risk register</h3>
            <p className="sub">
              Indicative risk, not a forecast. Each row states the signal that produced
              it; owners are assigned by a human.
            </p>
            {risks.length === 0 ? (
              <Empty>No risk signals were detected in this run.</Empty>
            ) : (
              <div className="tablewrap">
                <table>
                  <caption>Risk signals from the current revision</caption>
                  <thead>
                    <tr>
                      <th scope="col">Category</th>
                      <th scope="col">Probability</th>
                      <th scope="col">Impact</th>
                      <th scope="col">Score</th>
                      <th scope="col">Basis</th>
                      <th scope="col">Mitigation</th>
                      <th scope="col">Owner</th>
                    </tr>
                  </thead>
                  <tbody>
                    {risks.map((risk) => (
                      <tr key={risk.id}>
                        <td>{risk.data.category}</td>
                        <td>{risk.data.probability}</td>
                        <td>{risk.data.impact}</td>
                        <td>{risk.data.score}</td>
                        <td>{risk.data.basis}</td>
                        <td>{risk.data.mitigation}</td>
                        <td>{risk.data.owner ? risk.data.owner : "Unassigned"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

            </> },
          ]} />
        </>
      )}
    </div>
  );
}
