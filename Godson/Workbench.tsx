import { confirmAction } from "./questionDialog";
import { WorkbenchRecord } from "./WorkbenchRecord";
import { Coverage, Discovery, Impact, Precedence, Readiness, Refine, ScenarioCompare, Traceability } from "./WorkbenchAnalysis";
import React, { useEffect, useState } from "react";
import { Project } from "../Anushree/compiler";
import { request } from "./Account";
import { Field, Pick, Badge, Empty } from "./Controls";

export type Item = {
  id: string;
  kind: string;
  status: string;
  version: number;
  stale: boolean;
  body: Record<string, any>;
  author: string | null;
};
type Member = { id: string; handle: string; role: string };
export type Board = {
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
export type Run = (fn: () => Promise<void>) => Promise<void>;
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
      <div className="tabs segmented work-tabs">
        {modes.map((t) => (
          <button
            className="workbench-segment"
            aria-pressed={tab === t}
            key={t}
            onClick={() => {
              setTab(t);
              note("");
              fail("");
            }}
          >
            <span>{t}</span>
            {board.items.some((item) => categories[t].includes(item.kind)) && <small>
              {board.items.filter((item) => categories[t].includes(item.kind)).length}
            </small>}
          </button>
        ))}
      </div>
      {err && <p role="alert">{err}</p>}
      <p role="status">{busy ? "Saving or analysing…" : msg}</p>
      <fieldset className="bench" disabled={busy}>
        <h2 className="workbench-title">{tab}</h2>
        {tab === "Delivery" && (
          <>
            <section className="panel"><h3>External delivery</h3><p>Connect a provider and send approved requirements to your issue tracker.</p><a className="btn secondary" href={`#${p.token}/integrations`}>Open GitHub &amp; Jira</a></section>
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
            <section className="panel workbench-members">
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
                    onClick={async () => {
                      if (await confirmAction("Revoke project access?", `${m.handle} will lose access granted by this project membership.`, "Revoke access"))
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
            </section>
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
                <WorkbenchRecord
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
    <details className="panel workbench-composer">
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
        <button className="btn primary">
          {kind === "Artifact"
            ? "Generate draft"
            : "Save " + kind.toLowerCase()}
        </button>
      </form>
    </details>
  );
}
