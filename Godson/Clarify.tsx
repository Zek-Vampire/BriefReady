import React, { useRef, useState } from "react";
import { api, Project, Mutate, questionnaire, Row } from "../Anushree/compiler";
import { Badge, Copy, Empty, Field } from "./Controls";
import { confirmAction } from "./questionDialog";
import { RequirementForm } from "./Evidence";
export function Clarify({
  p,
  act,
  id,
  select,
  approve,
  finish,
  openSources,
}: {
  p: Project;
  act: Mutate;
  id: string;
  select: (s: string) => void;
  approve: (r: Row, a: string, o: string) => Promise<boolean>;
  finish: () => void;
  openSources: () => void;
}) {
  const [response, setResponse] = useState("");
  const drafts = useRef<Record<string, { answer: string; owner: string }>>({});
  const queue = [...new Set(p.queue)].filter((key) => p.rows.some((r) => r.id === key));
  const row =
    p.rows.find((r) => r.id === id) ||
    p.rows.find((r) => r.id === queue[0]) ||
    p.rows[0];
  if (!row) return <Empty>
    <h2>No active decisions</h2>
    <p>Add source material or open the brief to review the current scope.</p>
    <div className="choices">
      <button onClick={openSources}>Open source library</button>
      <button onClick={finish}>Open brief</button>
    </div>
  </Empty>;
  return (
    <>
      <div className="br-clarify-grid">
        <nav className="br-decision-queue" aria-label="Clarification queue">
          <p className="sub">{queue.length ? `${queue.length} decisions awaiting review` : "All active decisions reviewed."}</p>
          <div className="br-decision-select">
            <Field label="Decision to review">
              <select id="decision" value={row.id} onChange={(event) => select(event.target.value)}>
                {[...queue, ...p.rows.filter((item) => !queue.includes(item.id)).map((item) => item.id)].map((key) => (
                  <option value={key} key={key}>{p.rows.find((item) => item.id === key)?.title}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="br-decision-links">
            {queue.map((key) => <button type="button" key={key} aria-current={row.id === key ? "true" : undefined}
              onClick={() => {
                select(key);
                requestAnimationFrame(() => document.getElementById("decision-question")?.focus());
              }}>
              {p.rows.find((item) => item.id === key)?.title}
            </button>)}
            {p.rows.some((item) => !queue.includes(item.id)) && <details open={Boolean(!queue.includes(row.id))}>
              <summary>Other decisions</summary>
              {p.rows.filter((item) => !queue.includes(item.id)).map((item) => (
                <button type="button" key={item.id} aria-current={row.id === item.id ? "true" : undefined}
                  onClick={() => {
                    select(item.id);
                    requestAnimationFrame(() => document.getElementById("decision-question")?.focus());
                  }}>{item.title}</button>
              ))}
            </details>}
          </div>
        </nav>
        <section className="br-decision-review" aria-labelledby="decision-question">
          <Decision
            key={row.id}
            draft={drafts.current[row.id]}
            onDraft={(draft) => {
              if (draft) drafts.current[row.id] = draft;
              else delete drafts.current[row.id];
            }}
            row={row}
            p={p}
            act={act}
            approve={approve}
            finish={finish}
          />
        </section>
      </div>
      <details>
        <summary>
          Client questionnaire · {queue.length} open decisions
        </summary>
        <pre className="source-text">{questionnaire(p)}</pre>
        <Copy label="Copy questionnaire" text={questionnaire(p)} />
        <button onClick={() => window.print()}>Print questionnaire</button>
        {queue.map((id) => {
          const r = p.rows.find((x) => x.id === id)!;
          return (
            <p key={id}>
              {r.question} <Copy label="Copy question" text={r.question} />
            </p>
          );
        })}
      </details>
      <h3>Review a client response</h3>
      <pre className="print-only">{questionnaire(p)}</pre>
      <Field label="Paste the client’s reply">
        <textarea
          value={response}
          maxLength={8000}
          onChange={(e) => setResponse(e.target.value)}
        />
      </Field>
      <button
        disabled={!response.trim()}
        onClick={async () => {
          if (await act("interpret", "", response)) setResponse("");
        }}
      >
        Interpret response
      </button>
      {p.records
        .filter((r) => r.kind === "Response")
        .map((e) => {
          const target = p.allRows.find((r) => r.id === e.related),
            affected = p.records.filter(
              (r) =>
                r.related === target?.id &&
                ["Deliverable", "Criterion"].includes(r.kind),
            );
          return (
            <article className="ledger" key={e.id}>
              <Badge>{e.state}</Badge>
              <h3>{target?.title || "New requirement"}</h3>
              {e.state === "Proposed" && (
                <Field label="Match response to">
                  <select
                    value={e.related || ""}
                    onChange={(event) =>
                      act("review", e.id, "", { related: event.target.value })
                    }
                  >
                    <option value="">New requirement</option>
                    {p.allRows.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.title}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {e.previous && <p>Previously agreed · {String(e.previous)}</p>}
              <blockquote>{e.title}</blockquote>
              <p>
                Potential impact ·{" "}
                {p.allRows
                  .filter((r) => r.parent === target?.id)
                  .map((r) => r.title)
                  .concat(affected.map((r) => r.title))
                  .join(", ") || "Review scope and acceptance wording."}
              </p>
              {e.previous && target && (
                <details>
                  <summary>Questions to revisit</summary>
                  <p>{target.question}</p>
                  {p.allRows
                    .filter((r) => r.parent === target.id)
                    .map((r) => (
                      <p key={r.id}>{r.question}</p>
                    ))}
                  {affected.length > 0 && (
                    <p>
                      Related approved deliverables and checks will return to
                      review.
                    </p>
                  )}
                </details>
              )}
              {e.state === "Proposed" && (
                <div className="choices">
                  <button
                    onClick={() =>
                      act("review", e.id, "", { state: "Confirmed" })
                    }
                  >
                    Approve update
                  </button>
                  <button
                    onClick={() =>
                      act("review", e.id, "", { state: "Rejected" })
                    }
                  >
                    Reject update
                  </button>
                </div>
              )}
            </article>
          );
        })}
      {p.records
        .filter((r) => r.kind === "Follow-up")
        .map((r) => (
          <div className="ledger" key={r.id}>
            <Badge>{r.state}</Badge>
            <p>{r.title}</p>
            {r.state === "Proposed" && (
              <button
                onClick={() => act("review", r.id, "", { state: "Deferred" })}
              >
                Defer follow-up
              </button>
            )}
          </div>
        ))}
    </>
  );
}
function Decision({
  row,
  p,
  act,
  approve,
  finish,
  draft,
  onDraft,
}: {
  row: Row;
  p: Project;
  act: Mutate;
  approve: (r: Row, a: string, o: string) => Promise<boolean>;
  finish: () => void;
  draft?: { answer: string; owner: string };
  onDraft: (draft?: { answer: string; owner: string }) => void;
}) {
  const [answer, set] = useState(draft?.answer ?? row.answer),
    [owner, setOwner] = useState(draft?.owner ?? row.owner),
    [question, ask] = useState(""),
    [reply, respond] = useState(""),
    [loading, wait] = useState(false);
  function changeAnswer(value: string) {
    set(value);
    onDraft({ answer: value, owner });
  }
  function changeOwner(value: string) {
    setOwner(value);
    onDraft({ answer, owner: value });
  }
  const children = p.allRows.filter((r) => r.parent === row.id);
  return (
    <>
      <div className="chips">
        <Badge>{row.lifecycle}</Badge>
        <Badge>{row.severity}</Badge>
      </div>
      <h2 id="decision-question" tabIndex={-1}>{row.question}</h2>
      <p>{row.priorityReason}</p>
      {row.evidence && <blockquote>{row.evidence}</blockquote>}
      {children.length > 0 && (
        <details>
          <summary>Dependent questions ({children.length})</summary>
          <ul>
            {children.map((r) => (
              <li key={r.id}>
                {r.title} ·{" "}
                {p.rows.some((x) => x.id === r.id) ? "Active" : "Conditional"}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="choices">
        {row.choices.map((c) => (
          <button key={c} aria-pressed={answer === c} onClick={() => changeAnswer(c)}>
            {c}
          </button>
        ))}
      </div>
      {answer && row.tradeoffs?.[answer] && (
        <p className="note">{row.tradeoffs[answer]}</p>
      )}
      {!answer && row.id === "accounts" && (
        <p className="risk">
          Accounts introduce identity, recovery and profile decisions. Guest
          checkout can still be considered separately.
        </p>
      )}
      <Field label="Agreed wording">
        <textarea rows={3}
          value={answer}
          readOnly={row.id === "accounts"}
          maxLength={1000}
          onChange={(e) => changeAnswer(e.target.value)}
        />
      </Field>
      <Field label="Decision owner (optional)">
        <input
          value={owner}
          maxLength={100}
          onChange={(e) => changeOwner(e.target.value)}
        />
      </Field>
      <div className="choices">
        <button
          className="btn primary"
          disabled={!answer.trim()}
          onClick={async () => {
            if (row.lifecycle === "Confirmed" && row.answer !== answer &&
              !await confirmAction("Update approved wording?", `Current wording\n${row.answer}\n\nNew wording\n${answer}`, "Approve updated wording")) return;
            if (await approve(row, answer, owner)) onDraft();
          }}
        >
          Approve decision
        </button>
        <button onClick={finish}>Keep open and compile</button>
      </div>
      <RequirementForm row={row} p={p} act={act} />
      <details>
        <summary>Discuss this decision</summary>
        <Field label="Your question">
          <input
            value={question}
            maxLength={500}
            onChange={(e) => ask(e.target.value)}
          />
        </Field>
        <button
          disabled={loading || !question.trim()}
          onClick={async () => {
            wait(true);
            try {
              respond(
                (
                  await api("/" + p.token + "/" + row.id + "/chat", "POST", {
                    message: question,
                  })
                ).reply,
              );
            } catch (e) {
              respond(String(e));
            } finally {
              wait(false);
            }
          }}
        >
          Ask assistant
        </button>
        <p role="status">{loading ? "Preparing reply…" : reply}</p>
      </details>
    </>
  );
}
