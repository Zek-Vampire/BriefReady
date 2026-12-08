import React, { useState } from "react";
import {
  Project,
  Row,
  Ref,
  Mutate,
  states,
  phases,
} from "../Anushree/compiler";
import { Badge, Empty, Field, Pick } from "./Controls";
export function Evidence({
  p,
  act,
  onReview,
}: {
  p: Project;
  act: Mutate;
  onReview: (id: string) => void;
}) {
  const [term, search] = useState(""),
    [category, filter] = useState("All categories"),
    [sort, order] = useState("Category"),
    [id, select] = useState(""),
    [idx, setIdx] = useState(0);
  const rows = p.allRows
    .filter(
      (r) =>
        (category === "All categories" || r.category === category) &&
        (r.title + " " + r.evidence + " " + r.lifecycle)
          .toLowerCase()
          .includes(term.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "Category"
        ? a.category.localeCompare(b.category)
        : a.title.localeCompare(b.title),
    );
  const r = rows.find((x) => x.id === id) || rows[0];
  const allRefs = r
    ? [
        ...r.refs,
        ...p.allRows
          .filter((x) => x.mergedInto === r.id)
          .flatMap((x) => x.refs),
      ]
    : [];
  const ref = allRefs[idx] || allRefs[0];
  const source =
    ref?.source === "original"
      ? p.source
      : p.records.find((e) => e.id === ref?.source)?.title || p.source;
  return (
    <>
      <div className="fields">
        <Field label="Search evidence">
          <input
            type="search"
            value={term}
            onChange={(e) => search(e.target.value)}
          />
        </Field>
        <Pick
          label="Category"
          options={[
            "All categories",
            ...new Set(p.allRows.map((r) => r.category)),
          ]}
          value={category}
          onChange={filter}
        />
        <Pick
          label="Sort by"
          options={["Category", "Title"]}
          value={sort}
          onChange={order}
        />
      </div>
      <div className="explorer">
        <div className="recordlist">
          {rows.map((x, i) => (
            <React.Fragment key={x.id}>
              {sort === "Category" && x.category !== rows[i - 1]?.category && (
                <h3>{x.category}</h3>
              )}
              <button
                className={r?.id === x.id ? "chosen" : ""}
                aria-current={r?.id === x.id ? "true" : undefined}
                onClick={() => {
                  select(x.id);
                  setIdx(0);
                }}
              >
                {x.title}
                <small>
                  {x.lifecycle} · {x.mergedInto ? "Grouped" : x.status}
                </small>
              </button>
            </React.Fragment>
          ))}
        </div>
        {r ? (
          <section key={r.id}>
            <h3>{r.title}</h3>
            <div className="chips">
              {[r.category, r.intent, r.origin, r.severity].map((x) => (
                <Badge key={x}>{x}</Badge>
              ))}
            </div>
            <p>{r.question}</p>
            <p>{r.priorityReason}</p>
            {ref ? (
              <>
                <Field label="Evidence reference">
                  <select
                    value={allRefs.indexOf(ref)}
                    onChange={(e) => setIdx(+e.target.value)}
                  >
                    {allRefs.map((x, i) => (
                      <option value={i} key={i}>
                        {x.source === "original"
                          ? "Original request"
                          : "Client response"}{" "}
                        · characters {x.start + 1}–{x.end}
                      </option>
                    ))}
                  </select>
                </Field>
                <Highlighted source={source} reference={ref} />
                {r.refs.length > 1 && r.refs.includes(ref) && (
                  <button
                    onClick={() =>
                      act("split", r.id, String(r.refs.indexOf(ref)))
                    }
                  >
                    Separate this evidence into a requirement
                  </button>
                )}
              </>
            ) : (
              <Empty>
                There is no source quotation. This is a question to verify.
              </Empty>
            )}
            {p.rows.some((x) => x.id === r.id) && (
              <button onClick={() => onReview(r.id)}>Review decision</button>
            )}
            <RequirementForm key={r.id + p.revision} row={r} p={p} act={act} />
          </section>
        ) : (
          <Empty>No matching requirements.</Empty>
        )}
      </div>
    </>
  );
}
function Highlighted({
  source,
  reference: r,
}: {
  source: string;
  reference: Ref;
}) {
  const chars = Array.from(source);
  return (
    <blockquote className="source-text">
      {chars.slice(0, r.start).join("")}
      <mark key={r.start}>{chars.slice(r.start, r.end).join("")}</mark>
      {chars.slice(r.end).join("")}
    </blockquote>
  );
}
export function RequirementForm({
  row,
  p,
  act,
}: {
  row: Row;
  p: Project;
  act: Mutate;
}) {
  const [state, setState] = useState(row.lifecycle),
    [phase, setPhase] = useState(row.phase),
    [question, setQ] = useState(row.question),
    [answer, setA] = useState(row.answer),
    [owner, setOwner] = useState(row.owner),
    [merge, setMerge] = useState(row.mergedInto || ""),
    [parent, setParent] = useState(row.parent);
  return (
    <details>
      <summary>Edit classification and decision</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act("requirement", row.id, "", {
            lifecycle: state,
            phase,
            owner,
            question,
            answer,
            mergedInto: merge,
            parent,
          });
        }}
      >
        <div className="fields">
          <Pick
            label="Review state"
            value={state}
            options={states}
            onChange={setState}
          />
          <Pick
            label="Release phase"
            value={phase}
            options={phases}
            onChange={setPhase}
          />
        </div>
        <Field label="Clarification question">
          <input
            required
            value={question}
            onChange={(e) => setQ(e.target.value)}
          />
        </Field>
        <Field label="Agreed wording">
          <input
            required={state === "Confirmed"}
            value={answer}
            onChange={(e) => setA(e.target.value)}
          />
        </Field>
        <Field label="Owner">
          <input value={owner} onChange={(e) => setOwner(e.target.value)} />
        </Field>
        {row.id !== "accounts" && (
          <Field label="Depends on an approved requirement">
            <select value={parent} onChange={(e) => setParent(e.target.value)}>
              <option value="">Independent decision</option>
              {p.allRows
                .filter((x) => x.id !== row.id && !x.mergedInto)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label="Group evidence under">
          <select value={merge} onChange={(e) => setMerge(e.target.value)}>
            <option value="">Separate requirement</option>
            {p.allRows
              .filter((x) => x.id !== row.id && !x.mergedInto)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title}
                </option>
              ))}
          </select>
        </Field>
        <button>Save decision details</button>
      </form>
    </details>
  );
}
