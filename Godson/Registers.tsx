import { confirmAction } from "./questionDialog";
import React, { useRef, useState } from "react";
import { Project, Entry, Mutate } from "../Anushree/compiler";
import { Badge, Empty, Field, Pick } from "./Controls";
const configs: Record<string, string[]> = {
  "AI suggestion": ["reason"],
  Assumption: ["reason", "owner", "evidence"],
  Exclusion: ["reason", "owner", "evidence"],
  Constraint: ["category", "owner", "evidence"],
  Deliverable: ["parent", "position", "owner", "description"],
  Responsibility: ["deliverable", "implement", "supply", "review", "approve"],
  Milestone: ["deliverable", "date", "owner", "notes"],
  Criterion: ["deliverable", "target", "review"],
  Asset: ["deliverable", "description", "owner", "access", "format", "notes"],
  Integration: ["deliverable", "purpose", "function", "owner", "access"],
  Conflict: ["resolution"],
};
const labels: Record<string, string> = {
  implement: "Implementation owner",
  supply: "Asset supplier",
  review: "Reviewer",
  approve: "Approver",
  owner: "Responsible party",
  parent: "Parent deliverable",
  deliverable: "Related deliverable",
  position: "Display order",
  function: "Required functionality",
  access: "Access / asset status",
  evidence: "Exact source quotation",
  date: "Agreed date",
  resolution: "Agreed resolution",
};
export type RecordDraft = { title: string; fields: Record<string, string>; revision: number };

export function Registers({
  p,
  kinds,
  act,
  retainedDrafts,
}: {
  p: Project;
  kinds: string[];
  act: Mutate;
  retainedDrafts?: Record<string, RecordDraft>;
}) {
  const [kind, setKind] = useState(kinds[0]),
    [edit, setEdit] = useState(""),
    [query, setQuery] = useState(""),
    [shown, setShown] = useState(20);
  const localDrafts = useRef<Record<string, RecordDraft>>({});
  const drafts = retainedDrafts ?? localDrafts.current;
  function draftProps(key: string) {
    return {
      draft: drafts[key],
      saveDraft: (draft?: RecordDraft) => {
        if (draft) drafts[key] = draft;
        else delete drafts[key];
      },
    };
  }
  const list = p.records
    .filter((e) => e.kind === kind)
    .sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
  const visible = list.filter((entry) => `${entry.title} ${entry.state}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <div className="tabs segmented">
        {kinds.map((k) => (
          <button
            className={kind === k ? "selected" : undefined}
            aria-pressed={kind === k}
            key={k}
            onClick={() => {
              setKind(k);
              setEdit("");
              setQuery("");
              setShown(20);
            }}
          >
            {k} <small>{p.records.filter((r) => r.kind === k).length}</small>
          </button>
        ))}
      </div>
      {list.length > 8 && <Field label={`Search ${kind.toLowerCase()} records`}>
        <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setShown(20); }} />
      </Field>}
      {kind !== "Conflict" && (
        <button onClick={() => setEdit("new")}>Add {kind.toLowerCase()}</button>
      )}
      {edit === "new" && (
        <RecordForm
          key={kind}
          {...draftProps("new:" + kind)}
          kind={kind}
          p={p}
          act={act}
          close={() => setEdit("")}
        />
      )}
      {!list.length && <Empty>No {kind.toLowerCase()} records yet.</Empty>}
      {list.length > 0 && visible.length === 0 && <Empty>No records match this search.</Empty>}
      {kind === "Deliverable" && list.length > 0 && (
        <details open>
          <summary>Deliverable hierarchy</summary>
          <Tree items={list} parent="" />
        </details>
      )}
      {kind === "Responsibility" && list.length > 0 && (
        <div
          className="tablewrap"
          role="region"
          tabIndex={0}
          aria-label="Responsibility matrix"
        >
          <table>
            <caption>Responsibility matrix</caption>
            <thead>
              <tr>
                {[
                  "Decision or deliverable",
                  "Implementation",
                  "Asset supply",
                  "Review",
                  "Approval",
                ].map((col) => (
                  <th key={col} scope="col">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <button
                      onClick={() => {
                        const index = visible.findIndex((record) => record.id === entry.id);
                        if (index < 0) {
                          setQuery("");
                          setShown(Math.max(shown, list.indexOf(entry) + 1));
                        } else if (index >= shown) setShown(index + 1);
                        setEdit(entry.id);
                        requestAnimationFrame(() =>
                          document
                            .getElementById(entry.id)
                            ?.scrollIntoView({ block: "start" }),
                        );
                      }}
                    >
                      {entry.title}
                    </button>
                  </th>
                  {["implement", "supply", "review", "approve"].map((role) => (
                    <td key={role}>{String(entry[role] || "TBC")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visible.slice(0, shown).map((r) => (
        <article className="ledger record-card" key={r.id} id={r.id}>
          <div className="line">
            <Badge>{r.state}</Badge>
            <small>{p.allRows.find((x) => x.id === r.related)?.category}</small>
          </div>
          <h3>{r.title}</h3>
          {r.parent && (
            <p>Part of {p.records.find((x) => x.id === r.parent)?.title}</p>
          )}
          {r.evidence && <blockquote>{String(r.evidence)}</blockquote>}
          {r.other && <blockquote>{String(r.other)}</blockquote>}
          <p>{String(r.reason || r.notes || "")}</p>
          {[
            "resolution",
            "date",
            "access",
            "owner",
            "implement",
            "supply",
            "review",
            "approve",
            "target",
            "purpose",
            "format",
            "description",
          ]
            .filter((k) => r[k])
            .map((k) => (
              <small className="meta" key={k}>
                {labels[k] || k} · {String(r[k])}
              </small>
            ))}
          {r.created && (
            <small className="meta">
              Created {new Date(String(r.created)).toLocaleString()} · Updated{" "}
              {new Date(String(r.updated || r.created)).toLocaleString()}
            </small>
          )}
          <button onClick={() => setEdit(edit === r.id ? "" : r.id)}>
            {edit === r.id ? "Close editor" : "Review or edit"}
          </button>
          {edit === r.id && (
            <RecordForm
              key={r.id}
              {...draftProps(r.id)}
              kind={kind}
              entry={r}
              p={p}
              act={act}
              close={() => setEdit("")}
            />
          )}
        </article>
      ))}
      {visible.length > shown && <button onClick={() => setShown(shown + 20)}>Show more records ({visible.length - shown} remaining)</button>}
    </>
  );
}
function RecordForm({
  kind,
  entry,
  p,
  act,
  close,
  draft,
  saveDraft,
}: {
  kind: string;
  entry?: Entry;
  p: Project;
  act: Mutate;
  close: () => void;
  draft?: RecordDraft;
  saveDraft: (draft?: RecordDraft) => void;
}) {
  const [title, setTitle] = useState(draft?.title ?? entry?.title ?? ""),
    [f, set] = useState<Record<string, string>>(() =>
      draft?.fields ?? Object.fromEntries(
        ["related", "state", ...configs[kind]].map((k) => [
          k,
          String(entry?.[k] || (k === "state" ? "Proposed" : "")),
        ]),
      ),
    );
  const [startedAt] = useState(draft?.revision ?? p.revision);
  const [dirty, setDirty] = useState(Boolean(draft));
  function remember(value: string, fields: Record<string, string>) {
    setDirty(true);
    saveDraft({ title: value, fields, revision: startedAt });
  }
  function change(k: string, v: string) {
    const fields = { ...f, [k]: v };
    set(fields);
    remember(title, fields);
  }
  function complete() {
    saveDraft();
    close();
  }
  return (
    <form
      className="editor"
      onSubmit={async (e) => {
        e.preventDefault();
        if (dirty && p.revision !== startedAt && !await confirmAction("Review draft against the current project?", "This project changed while you were editing. Confirm that your edits should be saved against the current revision.", "Save draft")) return;
        if (await act("entry", entry?.id, title, entry ? f : { ...f, kind })) complete();
      }}
    >
      <Field label="Description (required)">
        <input
          required
          value={title}
          onChange={(e) => { setTitle(e.target.value); remember(e.target.value, f); }}
        />
      </Field>
      <Field label="Related requirement">
        <select
          value={f.related}
          onChange={(e) => change("related", e.target.value)}
        >
          <option value="">Unassigned</option>
          {p.allRows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
            </option>
          ))}
        </select>
      </Field>
      <div className="fields">
        {configs[kind].map((k) =>
          k === "parent" || k === "deliverable" ? (
            <Field key={k} label={labels[k]}>
              <select value={f[k]} onChange={(e) => change(k, e.target.value)}>
                <option value="">Unassigned</option>
                {p.records
                  .filter((x) => x.kind === "Deliverable" && x.id !== entry?.id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
              </select>
            </Field>
          ) : k === "access" ? (
            <Pick
              key={k}
              label={labels[k]}
              value={f[k]}
              onChange={(v) => change(k, v)}
              options={[
                "",
                ...(kind === "Asset"
                  ? [
                      "Not requested",
                      "Awaiting client",
                      "Received",
                      "Under review",
                      "Approved",
                      "Not required",
                    ]
                  : ["Unverified", "Awaiting access", "Ready", "Not required"]),
              ]}
            />
          ) : (
            <Field key={k} label={labels[k] || k}>
              <input
                type={
                  k === "date" ? "date" : k === "position" ? "number" : "text"
                }
                value={f[k]}
                onChange={(e) => change(k, e.target.value)}
              />
            </Field>
          ),
        )}
      </div>
      <Pick
        label="Review state"
        value={f.state}
        onChange={(v) => change("state", v)}
        options={["Proposed", "Confirmed", "Deferred", "Rejected"]}
      />
      <div className="choices">
        <button className="btn primary">Save record</button>
        <button type="button" onClick={async () => {
          if (!dirty || await confirmAction("Discard edits?", "This draft will be cleared.", "Discard edits")) complete();
        }}>
          Cancel
        </button>
        {entry && ["Deliverable", "Criterion"].includes(kind) && (
          <button
            type="button"
            onClick={async () => {
              if (
                await confirmAction("Remove record?", `Remove “${entry.title}” from the ${kind.toLowerCase()} register.`, "Remove record") &&
                (await act("remove", entry.id))
              )
                complete();
            }}
          >
            Remove record
          </button>
        )}
      </div>
    </form>
  );
}

function Tree({ items, parent }: { items: Entry[]; parent: string }) {
  const children = items.filter((item) => (item.parent || "") === parent);
  if (!children.length) return null;
  return (
    <ul className="tree">
      {children.map((child) => (
        <li key={child.id}>
          {child.title} <Badge>{child.state}</Badge>
          <Tree items={items} parent={child.id} />
        </li>
      ))}
    </ul>
  );
}
