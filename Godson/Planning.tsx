import React, { useState } from "react";
import { Project, Mutate, checks, current } from "../Anushree/compiler";
import { Registers, type RecordDraft } from "./Registers";
import { Badge, Empty, Field } from "./Controls";
import { useFindingSummary } from "./useProject";
export function Planning({
  p,
  act,
  acceptance,
  retainedDrafts,
}: {
  p: Project;
  act: Mutate;
  acceptance: boolean;
  retainedDrafts?: Record<string, RecordDraft>;
}) {
  const [query, search] = useState("");
  const confirmed = p.rows.filter(current);
  const rows = confirmed.filter((row) => (row.title + " " + row.category).toLowerCase().includes(query.trim().toLowerCase())),
    [id, pick] = useState(""),
    selected = rows.find((r) => r.id === id) || rows[0],
    findings = useFindingSummary(p.token, p.revision);
  return (
    <>
      {acceptance && (
        <>
          <h3>Definition of done</h3>
          {checks(p).map(([label, done, q]) => (
            <div key={label} className="check">
              <Badge>{done ? "Reviewed" : "Open"}</Badge>
              <div>
                <b>{label}</b>
                <p>{done ? "Supporting decision recorded." : q}</p>
              </div>
            </div>
          ))}
          {findings && (
            <p className="sub">
              Intelligence (read-only):{" "}
              {findings.qualityAverage === null
                ? "quality not yet scored"
                : `quality ${findings.qualityAverage}/100`}{" "}
              · {findings.open} open finding{findings.open === 1 ? "" : "s"}
              {findings.critical + findings.high > 0
                ? ` · ${findings.critical + findings.high} high-severity open`
                : ""}
              . Decisions are still made here.
            </p>
          )}
        </>
      )}
      <h3>
        {acceptance ? "Propose acceptance checks" : "Break down agreed work"}
      </h3>
      {confirmed.length > 0 && <Field label="Filter confirmed requirements">
        <input type="search" value={query} onChange={(event) => search(event.target.value)} />
      </Field>}
      {selected ? (
        <>
          <Field label="Confirmed requirement">
            <select value={selected.id} onChange={(e) => pick(e.target.value)}>
              {rows.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.title} · {r.category}
                </option>
              ))}
            </select>
          </Field>
          <blockquote className="source-text">{selected.answer}</blockquote>
          <button
            onClick={() =>
              act(acceptance ? "criteria" : "breakdown", selected.id)
            }
          >
            {acceptance
              ? "Suggest criteria"
              : p.use_groq
                ? "Suggest breakdown with Groq"
                : "Suggest components"}
          </button>
        </>
      ) : (
        <Empty>
          {confirmed.length ? "No confirmed requirements match your search." : "Approve a current-release requirement to generate suggestions."}
        </Empty>
      )}
      <h3>{acceptance ? "Acceptance register" : "Delivery registers"}</h3>
      <Registers
        key={String(acceptance)}
        p={p}
        act={act}
        retainedDrafts={retainedDrafts}
        kinds={
          acceptance
            ? ["Criterion"]
            : [
                "Deliverable",
                "Responsibility",
                "Milestone",
                "Asset",
                "Integration",
              ]
        }
      />
    </>
  );
}
