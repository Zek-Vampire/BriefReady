import React, { useState } from "react";
import { request } from "./Account";
import { Badge, Field } from "./Controls";
import { DocumentText } from "./DocumentText";
import type { Item, Run } from "./Workbench";

export function WorkbenchRecord({
  item: i,
  base,
  role,
  run,
  siblings,
}: {
  item: Item;
  base: string;
  role: string;
  run: Run;
  siblings: Item[];
}) {
  const b = i.body,
    [reason, setReason] = useState(""),
    [replaces, setReplaces] = useState(""),
    [text, edit] = useState(String(b.text || b.detail || "")),
    [history, setHistory] = useState<Item[]>([]),
    [diff, setDiff] = useState<{ lines: string[] } | null>(null),
    [proof, showProof] = useState("");
  const editable = ["Owner", "Editor"].includes(role),
    reviewer = ["Owner", "Reviewer"].includes(role);
  const actions =
    i.kind === "Comment"
      ? i.status === "posted"
        ? ["resolved"]
        : []
      : i.kind === "Comparison"
        ? ["under_review", "dismissed", "resolved", "escalated"]
        : ["draft", "changes_requested"].includes(i.status)
          ? ["submitted"]
          : ["submitted", "under_review"].includes(i.status) && reviewer
            ? ["approved", "changes_requested", "rejected"]
            : i.status === "approved" && reviewer
              ? ["superseded"]
              : [];
  return (
    <article className="ledger record-card">
      <div className="line">
        <Badge>{i.status}</Badge>
        <small>
          Version {i.version}
          {i.author ? " · " + i.author : ""}
          {i.stale ? " · Inputs changed" : ""}
        </small>
      </div>
      <h3>{b.title}</h3>
      {b.detail && <p>{b.detail}</p>}
      {b.reason && <p>{b.reason}</p>}
      {b.alternatives && <p>Alternatives considered: {b.alternatives}</p>}
      {i.kind === "Estimate" && (
        <p>
          {b.hours} expected hours · {b.currency} {b.labor_cost} labor · RICE{" "}
          {b.rice} · {b.priority}
        </p>
      )}
      {i.kind === "Scenario" && (
        <>
          <p>
            {b.duration_days} calendar days · {b.effort_hours} hours ·{" "}
            {b.currency} {b.total} including contingency
            {b.other_costs ? " (other costs " + b.currency + " " + b.other_costs + ")" : ""}
          </p>
          {(b.critical_path?.length || 0) > 0 && (
            <p>
              Critical chain:{" "}
              {b.critical_path
                .map((key: string) => b.schedule[key]?.title || key)
                .join(" → ")}
            </p>
          )}
          {Object.values(
            b.schedule as Record<
              string,
              {
                title: string;
                resource: string;
                start_day: number;
                end_day: number;
              }
            >,
          ).map((s) => (
            <p key={s.title}>
              {s.title} · {s.resource} · days {s.start_day}–{s.end_day}
            </p>
          ))}
        </>
      )}
      {i.kind === "Change request" && (
        <>
          {b.schedule_impact && <p>Delivery impact: {b.schedule_impact}</p>}
          {b.cost_impact && <p>Cost impact: {b.cost_impact}</p>}
          {b.risks && <p>Risks: {b.risks}</p>}
          {b.approvals && <p>Required approvals: {b.approvals}</p>}
          {(b.impact?.requirements?.length || 0) > 0 && (
            <details>
              <summary>Affected requirements and records</summary>
              <ul>
                {b.impact.requirements.map(
                  (r: { id: string; title: string }) => (
                    <li key={r.id}>{r.title}</li>
                  ),
                )}
                {b.impact.records.map(
                  (r: { id: string; kind: string; title: string }) => (
                    <li key={r.id}>
                      {r.kind} · {r.title}
                    </li>
                  ),
                )}
              </ul>
            </details>
          )}
        </>
      )}
      {b.evidence &&
        b.evidence.map(
          (e: {
            source: string;
            version: string;
            segment: string;
            quote: string;
            start: number;
            end: number;
          }) => (
            <blockquote key={e.segment + e.start}>
              {e.quote}
              <small>
                Version {e.version} · characters {e.start}–{e.end}
              </small>
              <button
                onClick={() =>
                  run(async () => {
                    await request(
                      base.replace(/\/studio$/, "") +
                        "/sources/" +
                        e.source +
                        "/evidence",
                      "POST",
                      {
                        version_id: e.version,
                        segment_id: e.segment,
                        quote: e.quote,
                        start: e.start,
                        end: e.end,
                      },
                    );
                    showProof("Verified against source version " + e.version);
                  })
                }
              >
                Verify quotation
              </button>
            </blockquote>
          ),
        )}
      {proof && <p role="status">{proof}</p>}
      {b.text && (
        <section className="artifact-preview" aria-label="Document preview">
          <DocumentText text={b.text} />
        </section>
      )}
      {i.kind === "Artifact" && (
        <div className="choices">
          {[
            "md",
            "json",
            "pdf",
            "docx",
            "csv",
            ...(b.type === "API design" ? ["openapi"] : []),
          ].map((fmt) => (
            <a key={fmt} href={base + "/items/" + i.id + "/export/" + fmt}>
              Export {fmt.toUpperCase()}
            </a>
          ))}
        </div>
      )}
      <details>
        <summary>Record details and versions</summary>
        <pre>{JSON.stringify(b, null, 2)}</pre>
        <button
          onClick={() =>
            run(async () => {
              setHistory(await request(base + "/items/" + i.id + "/versions"));
            })
          }
        >
          View revisions
        </button>
        {history.map((v) => (
          <details key={v.version}>
            <summary>
              Version {v.version} · {v.status}
            </summary>
            <pre>
              {v.body.text || v.body.detail || JSON.stringify(v.body, null, 2)}
            </pre>
          </details>
        ))}
        {history.length > 1 &&
          history
            .slice()
            .sort((a, b) => a.version - b.version)
            .slice(1)
            .map((v) => (
              <button
                key={"d" + v.version}
                onClick={() =>
                  run(async () => {
                    setDiff(
                      await request(
                        base +
                          "/items/" +
                          i.id +
                          "/diff/" +
                          (v.version - 1) +
                          "/" +
                          v.version,
                      ),
                    );
                  })
                }
              >
                Compare v{v.version - 1} with v{v.version}
              </button>
            ))}
        {diff && (
          <pre>
            {diff.lines.length
              ? diff.lines.join("\n")
              : "No textual change between these versions."}
          </pre>
        )}
      </details>
      {editable && i.kind === "Artifact" && (
        <details>
          <summary>Regenerate from current inputs</summary>
          <Field label="Reason for regeneration">
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <button
            disabled={!reason.trim()}
            onClick={() =>
              run(async () => {
                await request(base + "/items/" + i.id + "/regenerate", "POST", {
                  version: i.version,
                  rationale: reason,
                });
              })
            }
          >
            Generate new draft version
          </button>
        </details>
      )}
      {editable &&
        [
          "Artifact",
          "Decision",
          "Objective",
          "Meeting",
          "Risk",
          "Change request",
        ].includes(i.kind) && (
          <details>
            <summary>Revise wording</summary>
            <Field label="Revised text">
              <textarea value={text} onChange={(e) => edit(e.target.value)} />
            </Field>
            <button
              disabled={!text.trim()}
              onClick={() =>
                run(async () => {
                  await request(base + "/items/" + i.id, "PUT", {
                    version: i.version,
                    text,
                  });
                })
              }
            >
              Save draft revision
            </button>
          </details>
        )}
      {role !== "Viewer" && actions.length > 0 && (
        <>
          {reviewer && ["submitted", "under_review"].includes(i.status) && (
            <Field label="Supersedes an approved record (optional)">
              <select
                value={replaces}
                onChange={(e) => setReplaces(e.target.value)}
              >
                <option value="">No — this is a new record</option>
                {siblings.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.body.title}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field
            label={
              i.kind === "Comment" ? "Reason for resolving" : "Review rationale"
            }
          >
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="choices">
            {actions.map((s) => (
              <button
                key={s}
                disabled={!reason.trim() || (s === "approved" && i.stale)}
                onClick={() =>
                  run(async () => {
                    await request(base + "/items/" + i.id + "/review", "POST", {
                      version: i.version,
                      state: s,
                      rationale: reason,
                      replaces: s === "approved" ? replaces : "",
                    });
                  })
                }
              >
                {(
                  {
                    submitted: "Submit for review",
                    approved: "Approve version",
                    changes_requested: "Request changes",
                    rejected: "Reject version",
                    resolved: "Resolve thread",
                    superseded: "Mark superseded",
                  } as Record<string, string>
                )[s] || s}
              </button>
            ))}
          </div>
        </>
      )}
    </article>
  );
}

