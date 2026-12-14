import React, { useEffect, useState } from "react";
import {
  apiV1,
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
  initialRequirement,
}: {
  p: Project;
  act: Mutate;
  onReview: (id: string) => void;
  initialRequirement: string;
}) {
  const [term, search] = useState(""),
    [category, filter] = useState("All categories"),
    [sort, order] = useState("Category"),
    [id, select] = useState(initialRequirement),
    [reference, setReference] = useState({ row: "", index: 0 }),
    [showDetail, setShowDetail] = useState(Boolean(initialRequirement)),
    [status, setStatus] = useState("All states");
  const rows = p.allRows
    .filter(
      (r) =>
        (category === "All categories" || r.category === category) &&
        (status === "All states" || r.lifecycle === status) &&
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
  const ref = allRefs[reference.row === r?.id ? reference.index : 0] || allRefs[0];
  const response = p.records.find((entry) => entry.id === ref?.source && entry.kind === "Client response");
  const source = ref?.source === "original" ? p.source : response?.title;
  const missingSelection = initialRequirement && !p.allRows.some((row) => row.id === initialRequirement);
  return (
    <>
      <div className={"evidence-grid br-evidence" + (showDetail && r ? " is-detail" : "")}>
        <div className="recordlist list-panel requirement-list">
      <div className="filter-area">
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
        <Pick label="Review state" options={["All states", ...states]} value={status} onChange={setStatus} />
        <Pick
          label="Sort by"
          options={["Category", "Title"]}
          value={sort}
          onChange={order}
        />
      </div>
      <p role="status">{rows.length} matching {rows.length === 1 ? "requirement" : "requirements"}</p>
      {missingSelection && <p className="alert">The linked requirement is unavailable. Choose a requirement below.</p>}

          {rows.map((x, i) => (
            <React.Fragment key={x.id}>
              {sort === "Category" && x.category !== rows[i - 1]?.category && (
                <h3>{x.category}</h3>
              )}
              <button
                className={"requirement-row" + (r?.id === x.id ? " selected chosen" : "")}
                aria-current={r?.id === x.id ? "true" : undefined}
                onClick={() => {
                  select(x.id);
                  setReference({ row: x.id, index: 0 });
                  setShowDetail(true);
                  requestAnimationFrame(() => document.getElementById("evidence-heading")?.focus());
                }}
              >
                <div><b>{x.title}</b>
                <small>
                  {x.lifecycle} · {x.mergedInto ? "Grouped" : x.status}
                </small></div>
              </button>
            </React.Fragment>
          ))}
        </div>
        {r ? (
          <section key={r.id} className="br-evidence-detail detail-panel" data-rl-detail={r.id}>
            <button className="br-evidence-back" onClick={() => {
              setShowDetail(false);
              requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".recordlist .chosen")?.focus());
            }}>Back to requirements</button>
            <h3 id="evidence-heading" tabIndex={-1}>{r.title}</h3>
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
                    onChange={(e) => setReference({ row: r.id, index: Number(e.target.value) })}
                  >
                    {allRefs.map((x, i) => (
                      <option value={i} key={i}>
                        {x.source === "original"
                          ? "Original request"
                          : x.version ? `Document version ${x.version}`
                            : p.records.some((entry) => entry.kind === "Client response" && entry.id === x.source)
                              ? "Client response" : "Unresolved source"}{" "}
                        · characters {x.start + 1}–{x.end}
                      </option>
                    ))}
                  </select>
                </Field>
                <Highlighted key={JSON.stringify(ref)} token={p.token} source={source} reference={ref} />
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
function Highlighted({ token, source, reference: ref }: {
  token: string;
  source?: string;
  reference: Ref;
}) {
  const [documentText, setDocumentText] = useState<string>();
  const [loading, setLoading] = useState(Boolean(ref.version && ref.extraction));
  useEffect(() => {
    if (!ref.version || !ref.extraction) return;
    const controller = new AbortController();
    const [sourceId, version, extraction] = [ref.source, ref.version, ref.extraction].map(encodeURIComponent);
    const path = `/projects/${encodeURIComponent(token)}/sources/${sourceId}/versions/${version}/extractions/${extraction}/text`;
    apiV1(path, "GET", undefined, controller.signal)
      .then((data) => {
        if (["ok", "warning"].includes(data.status) && typeof data.text === "string") setDocumentText(data.text);
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [ref.source, ref.version, ref.extraction, token]);
  if (loading) return <p role="status">Loading cited document version…</p>;
  const text = ref.version ? documentText : source;
  if (!text || !ref.quote || !Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end)
    || ref.start < 0 || ref.end <= ref.start || text.slice(ref.start, ref.end) !== ref.quote) {
    return <p className="alert">This citation could not be resolved to matching text.</p>;
  }
  const start = Math.max(0, ref.start - 140);
  const end = Math.min(text.length, ref.end + 140);
  return <>
    <blockquote className="source-text quote">
      {start > 0 ? "…" : ""}{text.slice(start, ref.start)}
      <mark>{ref.quote}</mark>
      {text.slice(ref.end, end)}{end < text.length ? "…" : ""}
    </blockquote>
    {ref.version && <p className="sub">
      Version {ref.version}{ref.segment ? ` · Segment ${ref.segment}` : ""}{" "}
      <a href={`#${token}/sources?${new URLSearchParams({
        source: ref.source, version: ref.version, extraction: ref.extraction ?? "",
      })}`}>Open cited version</a>
    </p>}
    {(start > 0 || end < text.length) && <details>
      <summary>Show full source context</summary>
      <blockquote className="source-text quote">{text.slice(0, ref.start)}<mark>{ref.quote}</mark>{text.slice(ref.end)}</blockquote>
    </details>}
  </>;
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
