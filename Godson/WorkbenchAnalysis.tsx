import React, { useState } from "react";
import type { Project } from "../Anushree/compiler";
import { request } from "./Account";
import { Field } from "./Controls";
import type { Board, Run } from "./Workbench";

type Interpretation = {
  title: string;
  audience: string;
  description: string;
  question: string;
  assumption: string;
  method: string;
};
export function Discovery({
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

export function Coverage({ base, run }: { base: string; run: Run }) {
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

export function Readiness({ base, run }: { base: string; run: Run }) {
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

export function Precedence({ base, run }: { base: string; run: Run }) {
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

export function Refine({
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

export function ScenarioCompare({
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

export function Traceability({ base, run }: { base: string; run: Run }) {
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

export function Impact({ p, base, run }: { p: Project; base: string; run: Run }) {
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
