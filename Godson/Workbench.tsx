import {Integrations} from "./Integrations";
import React, { useEffect, useState } from "react";
import { Project } from "../Anushree/compiler";
import { request } from "./Account";
import { Field, Pick, Badge, Empty } from "./Controls";

type Item = {
  id: string;
  kind: string;
  status: string;
  version: number;
  stale: boolean;
  body: Record<string, any>;
  author: string | null;
};
type Member = { id: string; handle: string; role: string };
type Board = {
  items: Item[];
  total: number;
  role: string;
  self: string;
  members: Member[];
  notices: { id: number; message: string; is_read: number; target: string }[];
  activity: { id: number; action: string; handle: string | null; at: string }[];
};
const modes = [
  "Discovery",
  "Delivery",
  "Documents",
  "Collaboration",
  "Activity",
];
const artifacts = [
  "Requirements specification",
  "Architecture proposal",
  "Architecture decision",
  "API design",
  "Data model",
  "Security and privacy",
  "Test specification",
  "Traceability matrix",
];
const categories: Record<string, string[]> = {
  Discovery: [
    "Objective",
    "Discovery option",
    "Comparison",
    "Citation",
    "Risk",
  ],
  Delivery: [
    "Estimate",
    "Scenario",
    "Epic",
    "Feature",
    "Work package",
    "Task",
    "Actual outcome",
    "Risk",
  ],
  Documents: ["Artifact"],
  Collaboration: [
    "Stakeholder",
    "Decision",
    "Meeting",
    "Comment",
    "Change request",
  ],
  Activity: [],
};
type Run = (fn: () => Promise<void>) => Promise<void>;
function Input({
  label,
  name,
  numeric = false,
  required = true,
}: {
  label: string;
  name: string;
  numeric?: boolean;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        required={required}
        type={numeric ? "number" : "text"}
        step={numeric ? "any" : undefined}
        maxLength={numeric ? undefined : 160}
      />
    </Field>
  );
}
export function Workbench({
  p,
  onChanged,
}: {
  p: Project;
  onChanged?: () => void;
}) {
  const base = "/api/v1/projects/" + encodeURIComponent(p.token) + "/studio";
  const [tab, setTab] = useState("Discovery"),
    [board, set] = useState<Board | null>(null),
    [offset, page] = useState(0),
    [busy, wait] = useState(false),
    [msg, note] = useState(""),
    [err, fail] = useState(""),
    [code, invite] = useState("");
  const refresh = () => request(base + "?offset=" + offset).then(set);
  useEffect(() => {
    let active = true;
    request(base + "?offset=" + offset)
      .then((x) => active && set(x))
      .catch((e) => active && fail(e.message));
    return () => {
      active = false;
    };
  }, [base, offset]);
  const run: Run = async (fn) => {
    wait(true);
    fail("");
    note("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      wait(false);
    }
  };
  if (!board) return <p role="status">{err || "Opening project workbench…"}</p>;
  const writable = ["Owner", "Editor"].includes(board.role);
  return (
    <>
      <div className="tabs">
        {modes.map((t) => (
          <button
            aria-pressed={tab === t}
            key={t}
            onClick={() => {
              setTab(t);
              note("");
              fail("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {err && <p role="alert">{err}</p>}
      <p role="status">{busy ? "Saving or analysing…" : msg}</p>
      <fieldset className="bench" disabled={busy}>
        <h2>{tab}</h2>
        {tab === "Delivery" && (
          <>
            <Integrations key={p.token} p={p} />
            <Impact p={p} base={base} run={run} />
            <ScenarioCompare base={base} board={board} run={run} />
          </>
        )}
        {tab === "Documents" && <Traceability base={base} run={run} />}
        {tab === "Discovery" && (
          <>
            <Discovery base={base} writable={writable} run={run} />
            <Coverage base={base} run={run} />
            <Readiness base={base} run={run} />
            <Precedence base={base} run={run} />
            {writable && <Refine p={p} base={base} run={run} onChanged={onChanged} />}
            <p>
              {p.queue.length} open clarification decisions.{" "}
              {
                p.rows.filter(
                  (r) =>
                    r.severity === "Critical" && r.lifecycle !== "Confirmed",
                ).length
              }{" "}
              critical decisions need review.
            </p>
            {writable && (
              <button
                onClick={() =>
                  run(async () => {
                    const x = await request(base + "/compare", "POST");
                    note(
                      x.created +
                        " new comparison findings." +
                        (x.capped ? " Comparison limit reached." : ""),
                    );
                  })
                }
              >
                Compare source documents
              </button>
            )}
          </>
        )}
        {tab === "Collaboration" && (
          <>
            <h3>Project members</h3>
            {board.members.map((m) => (
              <div className="line" key={m.id}>
                <span>
                  {m.handle} · {m.role}
                </span>
                {board.role === "Owner" && m.role !== "Owner" && (
                  <select
                    aria-label={"Role for " + m.handle}
                    value={m.role}
                    onChange={(e) => {
                      const role = e.target.value;
                      void run(async () => {
                        await request(base + "/team/members/" + m.id, "PUT", {
                          role,
                        });
                      });
                    }}
                  >
                    {["Viewer", "Reviewer", "Editor"].map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                )}
                {board.role === "Owner" && m.role !== "Owner" && (
                  <button
                    onClick={() => {
                      if (confirm("Revoke access for " + m.handle + "?"))
                        void run(async () => {
                          await request(
                            base + "/team/members/" + m.id,
                            "DELETE",
                          );
                        });
                    }}
                  >
                    Revoke access
                  </button>
                )}
              </div>
            ))}
            {board.role === "Owner" && board.self && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = Object.fromEntries(
                    new FormData(e.currentTarget),
                  );
                  void run(async () => {
                    const r = await request(
                      base + "/team/invite",
                      "POST",
                      data,
                    );
                    invite(r.invitation);
                  });
                }}
              >
                <Input label="Registered account to invite" name="handle" />
                <Field label="Membership role">
                  <select name="role">
                    {["Reviewer", "Editor", "Viewer"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <button>Create invitation</button>
              </form>
            )}
            {code && (
              <Field label="One-time invitation code">
                <input readOnly value={code} />
              </Field>
            )}
          </>
        )}
        {tab !== "Activity" && (
          <Composer
            key={tab}
            p={p}
            base={base}
            board={board}
            tab={tab}
            run={run}
          />
        )}
        {tab === "Activity" ? (
          <>
            <h3>Notifications</h3>
            {!board.notices.length && <Empty>No notifications yet.</Empty>}
            {board.notices.map((n) => (
              <p key={n.id}>
                {n.message}{" "}
                {n.is_read ? (
                  "Read"
                ) : (
                  <button
                    onClick={() =>
                      run(async () => {
                        await request(
                          base + "/notifications/" + n.id + "/read",
                          "POST",
                        );
                      })
                    }
                  >
                    Mark read
                  </button>
                )}
              </p>
            ))}
            <h3>Project activity</h3>
            {board.activity.map((a) => (
              <p key={a.id}>
                {a.action} · {a.handle || "Local workspace"} ·{" "}
                {new Date(a.at).toLocaleString()}
              </p>
            ))}
          </>
        ) : (
          <>
            <h3>Saved records</h3>
            {board.items
              .filter((i) => categories[tab].includes(i.kind))
              .map((i) => (
                <Record
                  key={i.id + ":" + i.version}
                  item={i}
                  role={board.role}
                  base={base}
                  run={run}
                  siblings={board.items.filter(
                    (x) => x.kind === i.kind && x.status === "approved",
                  )}
                />
              ))}
            {!board.items.some((i) => categories[tab].includes(i.kind)) && (
              <Empty>No matching records on this page.</Empty>
            )}
            {board.total > 80 && (
              <div className="choices">
                <button
                  disabled={!offset}
                  onClick={() => page(Math.max(0, offset - 80))}
                >
                  Previous records
                </button>
                <button
                  disabled={offset + 80 >= board.total}
                  onClick={() => page(offset + 80)}
                >
                  Next records
                </button>
              </div>
            )}
          </>
        )}
      </fieldset>
    </>
  );
}
function Composer({
  p,
  base,
  board,
  tab,
  run,
}: {
  p: Project;
  base: string;
  board: Board;
  tab: string;
  run: Run;
}) {
  const options = categories[tab].filter(
    (k) =>
      !["Comparison", "Citation"].includes(k) &&
      (board.role === "Reviewer"
        ? ["Comment", "Change request"].includes(k)
        : board.role !== "Viewer"),
  );
  const [kind, set] = useState(options[0] || "");
  if (!kind) return null;
  return (
    <details open>
      <summary>Create a project record</summary>
      <Pick label="Record type" options={options} value={kind} onChange={set} />
      <form
        key={kind}
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget,
            f = new FormData(form);
          const v = (k: string) => String(f.get(k) || "");
          const num = (k: string) => Number(v(k));
          let path = "/notes",
            body: Record<string, unknown> = {
              kind,
              title: v("title"),
              detail: v("detail"),
              requirement: v("requirement"),
              metric: v("metric"),
              owner: v("owner"),
              organization_role: v("organization_role"),
              authority: v("authority"),
              participants: v("participants"),
              meeting_date: v("meeting_date"),
              actions: v("actions"),
              target: v("target"),
              project_role: v("project_role"),
              contact: v("contact"),
              reviews: v("reviews"),
              alternatives: v("alternatives"),
              agenda: v("agenda"),
              decisions: v("decisions"),
              questions: v("questions"),
            };
          if (kind === "Estimate") {
            path = "/estimates";
            body = {
              title: v("title"),
              requirement: v("requirement"),
              low: num("low"),
              likely: num("likely"),
              high: num("high"),
              rate: num("rate"),
              currency: v("currency"),
              assumption: v("detail"),
              priority: v("priority"),
              assignee: v("owner"),
              reach: num("reach"),
              impact: num("impact"),
              confidence: num("confidence"),
            };
          }
          if (kind === "Scenario") {
            path = "/scenarios";
            body = {
              title: v("title"),
              estimates: f.getAll("estimates"),
              hours_per_day: num("hours_per_day"),
              start: v("start"),
              extra_cost: num("extra_cost"),
              contingency_pct: num("contingency_pct"),
              assumption: v("detail"),
            };
          }
          if (kind === "Artifact") {
            path = "/artifacts";
            body = {
              title: v("title"),
              kind: v("doc"),
              requirements: f.getAll("requirements"),
              notes: v("detail"),
            };
          }
          if (kind === "Comment") {
            path = "/comments";
            body = {
              title: v("title"),
              detail: v("detail"),
              target: v("target"),
              parent: v("parent"),
            };
          }
          if (kind === "Change request") {
            path = "/change-requests";
            body = {
              title: v("title"),
              detail: v("detail"),
              target: v("target"),
              requirements: f.getAll("requirements"),
              schedule_impact: v("schedule_impact"),
              cost_impact: v("cost_impact"),
              risks: v("risks"),
              approvals: v("approvals"),
            };
          }
          void run(async () => {
            await request(base + path, "POST", body);
            form.reset();
          });
        }}
      >
        <Input label="Record title" name="title" />
        {kind === "Artifact" && (
          <Field label="Document type">
            <select name="doc">
              {artifacts.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        )}
        {kind !== "Scenario" &&
          !["Comment", "Change request"].includes(kind) && (
            <Field
              label={
                kind === "Artifact"
                  ? "Input requirements"
                  : "Related requirement"
              }
            >
              <select
                name={kind === "Artifact" ? "requirements" : "requirement"}
                multiple={kind === "Artifact"}
                required={["Artifact", "Estimate"].includes(kind)}
              >
                {!["Artifact", "Estimate"].includes(kind) && (
                  <option value="">Unlinked</option>
                )}
                {p.allRows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title} · {r.lifecycle}
                  </option>
                ))}
              </select>
            </Field>
          )}
        {kind === "Estimate" && (
          <>
            <div className="fields">
              {[
                ["Optimistic hours", "low"],
                ["Most likely hours", "likely"],
                ["Pessimistic hours", "high"],
                ["Hourly rate", "rate"],
                ["Reach per period", "reach"],
                ["Impact (0–3)", "impact"],
                ["Confidence (0–1)", "confidence"],
              ].map(([l, n]) => (
                <Input key={n} label={l} name={n} numeric />
              ))}
            </div>
            <Input label="Currency code" name="currency" />
            <Field label="MoSCoW priority">
              <select name="priority">
                {["Must", "Should", "Could", "Later"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
          </>
        )}
        {kind === "Scenario" && (
          <>
            <Field label="Estimates in scenario">
              <select multiple required name="estimates">
                {board.items
                  .filter((i) => i.kind === "Estimate" && !i.stale)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.body.title}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Scenario start">
              <input required type="date" name="start" />
            </Field>
            <div className="fields">
              {[
                ["Hours per day per assignee", "hours_per_day"],
                ["Other costs", "extra_cost"],
                ["Contingency percent", "contingency_pct"],
              ].map(([l, n]) => (
                <Input key={n} label={l} name={n} numeric />
              ))}
            </div>
          </>
        )}
        {["Comment", "Change request"].includes(kind) && (
          <Field label="Associated record">
            <select required={kind === "Comment"} name="target">
              <option value="">Project scope</option>
              {board.items.map((i) => (
                <option value={i.id} key={i.id}>
                  {i.kind} · {i.body.title}
                </option>
              ))}
            </select>
          </Field>
        )}
        {kind === "Comment" && (
          <Field label="Reply within a thread (optional)">
            <select name="parent">
              <option value="">Start a new thread</option>
              {board.items
                .filter((i) => i.kind === "Comment" && i.status === "posted")
                .map((i) => (
                  <option value={i.id} key={i.id}>
                    {i.body.title}
                  </option>
                ))}
            </select>
          </Field>
        )}
        {kind === "Change request" && (
          <>
            <Field label="Affected requirements">
              <select multiple name="requirements">
                {p.allRows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title} · {r.lifecycle}
                  </option>
                ))}
              </select>
            </Field>
            <Input name="schedule_impact" label="Delivery impact" required={false} />
            <Input name="cost_impact" label="Cost impact" required={false} />
            <Input name="risks" label="Risks" required={false} />
            <Input name="approvals" label="Required approvals" required={false} />
          </>
        )}
        {["Epic", "Feature", "Work package", "Task"].includes(kind) && (
          <Field label="Parent work item">
            <select name="target">
              <option value="">Top level</option>
              {board.items
                .filter((i) =>
                  [
                    "Objective",
                    "Epic",
                    "Feature",
                    "Work package",
                    "Task",
                  ].includes(i.kind),
                )
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.body.title}
                  </option>
                ))}
            </select>
          </Field>
        )}
        {kind === "Stakeholder" && (
          <>
            <Input
              name="organization_role"
              label="Organizational role"
              required={false}
            />
            <Input
              name="project_role"
              label="Project role (decision maker, reviewer, informed)"
              required={false}
            />
            <Input
              name="authority"
              label="Decision authority"
              required={false}
            />
            <Input
              name="reviews"
              label="Review responsibilities"
              required={false}
            />
            <Input name="contact" label="Contact (optional)" required={false} />
          </>
        )}
        {kind === "Risk" && (
          <>
            <div className="fields">
              <Input label="Likelihood (1–5)" name="likelihood" numeric />
              <Input label="Impact (1–5)" name="impact_level" numeric />
            </div>
            <Input name="risk_status" label="Status (open, mitigating, accepted)" required={false} />
            <Input name="mitigation" label="Mitigation" required={false} />
          </>
        )}
        {kind === "Actual outcome" && (
          <>
            <Field label="Estimate measured">
              <select required name="estimate">
                <option value="">Select an estimate</option>
                {board.items
                  .filter((i) => i.kind === "Estimate")
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.body.title} · {i.body.hours} h
                    </option>
                  ))}
              </select>
            </Field>
            <Input label="Actual hours" name="actual_hours" numeric />
          </>
        )}
        {kind === "Meeting" && (
          <>
            <Field label="Meeting date">
              <input type="date" name="meeting_date" />
            </Field>
            <Input name="participants" label="Participants" required={false} />
            <Input name="agenda" label="Agenda" required={false} />
            <Field label="Decisions recorded">
              <textarea name="decisions" />
            </Field>
            <Field label="Open questions">
              <textarea name="questions" />
            </Field>
            <Field label="Action items">
              <textarea name="actions" />
            </Field>
          </>
        )}
        {kind === "Objective" && (
          <Input name="metric" label="Success measure" required={false} />
        )}
        {kind === "Decision" && (
          <Field label="Alternatives considered">
            <textarea name="alternatives" />
          </Field>
        )}
        {!["Scenario", "Artifact", "Comment", "Change request"].includes(
          kind,
        ) && (
          <Input
            label="Responsible person (optional)"
            name="owner"
            required={false}
          />
        )}
        <Field
          label={
            ["Estimate", "Scenario"].includes(kind)
              ? "Estimation assumptions"
              : "Context and rationale"
          }
        >
          <textarea required name="detail" />
        </Field>
        <button className="primary">
          {kind === "Artifact"
            ? "Generate draft"
            : "Save " + kind.toLowerCase()}
        </button>
      </form>
    </details>
  );
}
function Record({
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
    <article className="ledger">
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
        <details>
          <summary>Document preview</summary>
          <pre>{b.text}</pre>
        </details>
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

type Interpretation = {
  title: string;
  audience: string;
  description: string;
  question: string;
  assumption: string;
  method: string;
};
function Discovery({
  base,
  writable,
  run,
}: {
  base: string;
  writable: boolean;
  run: Run;
}) {
  const [options, setOptions] = useState<Interpretation[]>([]),
    [selected, select] = useState<string[]>([]),
    [rationale, explain] = useState("");
  return (
    <section>
      <button
        onClick={() =>
          run(async () => setOptions(await request(base + "/interpretations")))
        }
      >
        Explore possible interpretations
      </button>
      {options.length > 0 && (
        <>
          <p>
            Choose the interpretations that fit the request. You can combine
            them and describe what to change.
          </p>
          {options.map((o) => (
            <label className="ledger" key={o.title}>
              <input
                type="checkbox"
                checked={selected.includes(o.title)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...selected, o.title]
                      : selected.filter((x) => x !== o.title),
                  )
                }
              />
              <strong>{o.title}</strong>
              <p>
                {o.description} · {o.audience}
              </p>
              <p>
                {o.assumption} {o.question}
              </p>
              <small>{o.method}</small>
            </label>
          ))}
          {writable && (
            <>
              <Field label="Selection, refinements or reason to reject">
                <textarea
                  value={rationale}
                  onChange={(e) => explain(e.target.value)}
                />
              </Field>
              <button
                disabled={!rationale.trim()}
                onClick={() =>
                  run(async () => {
                    await request(base + "/notes", "POST", {
                      kind: "Decision",
                      title: selected.length
                        ? "Discovery direction"
                        : "Reject proposed interpretations",
                      detail: [selected.join(", "), rationale]
                        .filter(Boolean)
                        .join(" — "),
                    });
                    setOptions([]);
                    select([]);
                    explain("");
                  })
                }
              >
                Save discovery decision for review
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Coverage({ base, run }: { base: string; run: Run }) {
  const [report, set] = useState<any>(null);
  return (
    <details>
      <summary>Requirement completeness</summary>
      <button
        onClick={() =>
          run(async () => set(await request(base + "/completeness")))
        }
      >
        Assess coverage
      </button>
      {report && (
        <>
          <p>
            <strong>{Math.round(report.coverage * 100)}%</strong> of {report.total}{" "}
            categories discussed · {report.domain}
          </p>
          <h4>Gaps</h4>
          {report.gaps.length ? (
            report.gaps.map((g: any) => (
              <p key={g.category}>
                <strong>{g.category}</strong> — {g.question}{" "}
                <small>{g.why}</small>
              </p>
            ))
          ) : (
            <p>No gaps remain.</p>
          )}
          <details>
            <summary>Every category</summary>
            {report.categories.map((c: any) => (
              <p key={c.name}>
                {c.covered ? "Discussed" : "Not discussed"} · {c.name} · {c.basis}
              </p>
            ))}
          </details>
          <small>{report.note}</small>
        </>
      )}
    </details>
  );
}

function Readiness({ base, run }: { base: string; run: Run }) {
  const [report, set] = useState<any>(null);
  return (
    <details>
      <summary>Project readiness</summary>
      <button
        onClick={() => run(async () => set(await request(base + "/readiness")))
      }
      >
        Assess readiness
      </button>
      {report && (
        <>
          <p>
            <strong>{report.band}</strong> · {report.score}/100 ·{" "}
            {report.blockers.length} blocking factor(s)
          </p>
          {report.factors.map((f: any) => (
            <p key={f.id}>
              {f.status === "pass" ? "Pass" : "Open"} · {f.label} · {f.detail}{" "}
              <small>weight {f.weight}</small>
            </p>
          ))}
          {report.next_actions.length > 0 && (
            <>
              <h4>Next actions</h4>
              {report.next_actions.map((a: any) => (
                <p key={a.factor}>
                  {a.action} <small>({a.factor})</small>
                </p>
              ))}
            </>
          )}
          <small>{report.note}</small>
        </>
      )}
    </details>
  );
}

function Precedence({ base, run }: { base: string; run: Run }) {
  const [view, set] = useState<any>(null);
  const load = () =>
    run(async () => set(await request(base + "/precedence")));
  return (
    <details>
      <summary>Authoritative source order</summary>
      <button onClick={load}>Load source order</button>
      {view &&
        (view.sources.length ? (
          <>
            {view.sources.map((s: any) => (
              <p key={s.id}>
                {s.rank ? "Rank " + s.rank : "Unranked"} · {s.label}{" "}
                <button
                  onClick={() =>
                    run(async () => {
                      const rest = view.sources
                        .filter((x: any) => x.id !== s.id)
                        .sort(
                          (a: any, b: any) =>
                            (a.rank || 999) - (b.rank || 999),
                        )
                        .map((x: any) => x.id);
                      await request(base + "/precedence", "POST", {
                        sources: [s.id, ...rest],
                        note: "Set from the workbench",
                      });
                      set(await request(base + "/precedence"));
                    })
                  }
                >
                  Make most authoritative
                </button>
              </p>
            ))}
            <small>{view.note}</small>
          </>
        ) : (
          <p>Upload documents first.</p>
        ))}
    </details>
  );
}

function Refine({
  p,
  base,
  run,
  onChanged,
}: {
  p: Project;
  base: string;
  run: Run;
  onChanged?: () => void;
}) {
  const [key, choose] = useState("");
  const [proposal, setProposal] = useState<any>(null);
  const [applied, setApplied] = useState("");
  return (
    <details>
      <summary>Refine a requirement</summary>
      <Field label="Requirement">
        <select
          value={key}
          onChange={(e) => {
            choose(e.target.value);
            setProposal(null);
            setApplied("");
          }}
        >
          <option value="">Select a requirement</option>
          {p.rows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
            </option>
          ))}
        </select>
      </Field>
      <button
        disabled={!key}
        onClick={() =>
          run(async () =>
            setProposal(
              await request(base + "/refinements", "POST", {
                requirement: key,
              }),
            ),
          )
        }
      >
        Propose wording
      </button>
      {proposal && (
        <>
          <p>
            <strong>Original</strong>
            <br />
            {proposal.original}
          </p>
          <p>
            <strong>Proposed</strong>
            <br />
            {proposal.proposed}
          </p>
          {proposal.changes.map((c: any, index: number) => (
            <p key={index}>
              {c.before} → {c.after}
              <br />
              <small>{c.reason}</small>
            </p>
          ))}
          {proposal.acceptance_criterion && (
            <p>
              <strong>Suggested criterion</strong>
              <br />
              {proposal.acceptance_criterion}
            </p>
          )}
          <button
            disabled={!proposal.changed}
            onClick={() =>
              run(async () => {
                await request(
                  base + "/requirements/" + key + "/refinements/apply",
                  "POST",
                  {
                    text: proposal.proposed,
                    changes: proposal.changes,
                    revision: p.revision,
                  },
                );
                setApplied(
                  "Saved as an unapproved revision. It still needs review and approval.",
                );
                setProposal(null);
                onChanged?.();
              })
            }
          >
            Save as unapproved revision
          </button>
          <small>
            Saving creates an unapproved revision and keeps the previous approved wording.
          </small>
        </>
      )}
      {applied && <p role="status">{applied}</p>}
    </details>
  );
}

function ScenarioCompare({
  base,
  board,
  run,
}: {
  base: string;
  board: Board;
  run: Run;
}) {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [result, setResult] = useState<any>(null);
  const scenarios = board.items.filter((i) => i.kind === "Scenario");
  return (
    <details>
      <summary>Compare delivery scenarios</summary>
      <Field label="Baseline scenario">
        <select value={left} onChange={(e) => setLeft(e.target.value)}>
          <option value="">Select</option>
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.body.title}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Alternative scenario">
        <select value={right} onChange={(e) => setRight(e.target.value)}>
          <option value="">Select</option>
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.body.title}
            </option>
          ))}
        </select>
      </Field>
      <button
        disabled={!left || !right || left === right}
        onClick={() =>
          run(async () =>
            setResult(
              await request(base + "/scenarios/compare", "POST", { left, right }),
            ),
          )
        }
      >
        Compare scenarios
      </button>
      {result && (
        <>
          <p>
            {result.left.title} → {result.right.title}
          </p>
          <p>
            Duration {result.delta.duration_days} days · effort{" "}
            {result.delta.effort_hours} h · cost {result.currency}{" "}
            {result.delta.total}
          </p>
          <p>
            {result.added.length} added · {result.removed.length} removed ·{" "}
            {result.common.length} unchanged
          </p>
          {result.warnings.map((w: string) => (
            <p key={w}>{w}</p>
          ))}
          <small>{result.note}</small>
        </>
      )}
    </details>
  );
}

function Traceability({ base, run }: { base: string; run: Run }) {
  const [report, set] = useState<any>(null);
  return (
    <details>
      <summary>Traceability matrix</summary>
      <button
        onClick={() => run(async () => set(await request(base + "/traceability")))
      }
      >
        Build matrix
      </button>
      {report && (
        <>
          <p>
            {report.summary.traced_confirmed}/{report.summary.confirmed} confirmed
            requirements fully traced · {report.summary.gaps} gaps
          </p>
          <details>
            <summary>Requirements</summary>
            {report.requirements.map((r: any) => (
              <p key={r.id}>
                {r.traced ? "Traced" : "Incomplete"} · {r.title} · evidence{" "}
                {r.evidence ? "yes" : "no"} · decisions {r.decisions.length} ·
                estimates {r.estimates.length} · documents {r.artifacts.length} ·
                criteria {r.criteria.length}
              </p>
            ))}
          </details>
          <details>
            <summary>Gaps</summary>
            {report.gaps.length ? (
              report.gaps.map((g: any) => (
                <p key={g.kind + g.id}>
                  {g.severity} · {g.message}
                </p>
              ))
            ) : (
              <p>No gaps.</p>
            )}
          </details>
          <small>{report.note}</small>
        </>
      )}
    </details>
  );
}

function Impact({ p, base, run }: { p: Project; base: string; run: Run }) {
  const [key, choose] = useState(""),
    [affected, set] = useState<{
      requirements: { id: string; title: string }[];
      records: { id: string; kind: string; title: string }[];
    } | null>(null);
  return (
    <details>
      <summary>Explore the impact of a requirement change</summary>
      <Field label="Requirement to assess">
        <select
          value={key}
          onChange={(e) => {
            choose(e.target.value);
            set(null);
          }}
        >
          <option value="">Select a requirement</option>
          {p.allRows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
            </option>
          ))}
        </select>
      </Field>
      <button
        disabled={!key}
        onClick={() =>
          run(async () =>
            set(await request(base + "/impact/" + encodeURIComponent(key))),
          )
        }
      >
        Show affected work
      </button>
      {affected && (
        <>
          <h3>Requirement and dependants</h3>
          <ul>
            {affected.requirements.map((r) => (
              <li key={r.id}>{r.title}</li>
            ))}
          </ul>
          <h3>Linked records</h3>
          {affected.records.length ? (
            <ul>
              {affected.records.map((r) => (
                <li key={r.id}>
                  {r.kind} · {r.title}
                </li>
              ))}
            </ul>
          ) : (
            <p>No linked records.</p>
          )}
        </>
      )}
    </details>
  );
}
