import React, { useEffect, useMemo, useState } from "react";
import { apiRequest } from "./api";
import { compile, Project, Mutate } from "../Anushree/compiler";
import { Empty, Field } from "./Controls";
import { confirmAction } from "./questionDialog";

interface Event {
  id: number;
  at: string;
  label: string;
  actor?: string;
  before?: string;
  after?: string;
}
type HistoryData = { events: Event[]; snapshots: Event[] };
type ReadResult<T> = { data: T } | { error: string } | null;

function diffLines(saved: string, current: string) {
  const before = saved.split("\n");
  const after = current.split("\n");
  let start = 0;
  let end = 0;
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
  while (end < Math.min(before.length, after.length) - start && before[before.length - end - 1] === after[after.length - end - 1]) end++;
  const old = before.slice(start, before.length - end);
  const next = after.slice(start, after.length - end);
  const lines: { kind: "added" | "removed" | "same"; text: string }[] = [];
  const width = next.length + 1;
  // Limit the comparison cost for exceptionally long edited briefs.
  if ((old.length + 1) * width > 1_000_000) {
    for (const text of old) lines.push({ kind: "removed", text });
    for (const text of next) lines.push({ kind: "added", text });
    return { lines, start, end, bounded: true };
  }
  const lengths = new Uint32Array((old.length + 1) * width);
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      lengths[i * width + j] = old[i] === next[j]
        ? 1 + lengths[(i + 1) * width + j + 1]
        : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) {
      lines.push({ kind: "same", text: old[i++] });
      j++;
    } else if (j === next.length || (i < old.length && lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])) {
      lines.push({ kind: "removed", text: old[i++] });
    } else {
      lines.push({ kind: "added", text: next[j++] });
    }
  }
  return { lines, start, end, bounded: false };
}

function Comparison({ saved, current }: { saved: string; current: string }) {
  const [mode, setMode] = useState<"changes" | "versions">("changes");
  const diff = useMemo(() => diffLines(saved, current), [saved, current]);
  return <section className="panel document-preview" aria-label="Brief comparison">
    <div className="choices">
      <button aria-pressed={mode === "changes"} onClick={() => setMode("changes")}>Changes</button>
      <button aria-pressed={mode === "versions"} onClick={() => setMode("versions")}>Both versions</button>
    </div>
    {mode === "versions" ? <div className="compare">
      <section><h3>Saved brief</h3><pre>{saved}</pre></section>
      <section><h3>Current brief</h3><pre>{current}</pre></section>
    </div> : saved === current ? <p>No changes in the brief text.</p> : <>
      {diff.bounded && <p>The changed section is too large for line matching. Open both versions for the full context.</p>}
      <div className="br-diff">
        {diff.start > 0 && <p>{diff.start} unchanged opening lines</p>}
        {diff.lines.map(({ kind, text }, index) => <div key={index} className={kind}>
          {kind === "added" ? <ins>+ {text}</ins> : kind === "removed" ? <del>− {text}</del> : <span>  {text}</span>}
        </div>)}
        {diff.end > 0 && <p>{diff.end} unchanged closing lines</p>}
      </div>
    </>}
  </section>;
}

export function History({ p, act }: { p: Project; act: Mutate }) {
  const [history, setHistory] = useState<ReadResult<HistoryData>>(null);
  const [snapshot, setSnapshot] = useState<ReadResult<Project>>(null);
  const [name, rename] = useState("");
  const [id, pick] = useState("");
  const [attempt, retry] = useState(0);
  const base = "/api/projects/" + encodeURIComponent(p.token) + "/work";
  useEffect(() => {
    const controller = new AbortController();
    setHistory(null);
    apiRequest(base + "/history", "GET", undefined, controller.signal)
      .then((data) => setHistory({ data }))
      .catch((error) => { if (!controller.signal.aborted) setHistory({ error: error.message }); });
    return () => controller.abort();
  }, [base, p.revision, attempt]);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    apiRequest(base + "/version/" + encodeURIComponent(id), "GET", undefined, controller.signal)
      .then((data) => setSnapshot({ data }))
      .catch((error) => { if (!controller.signal.aborted) setSnapshot({ error: error.message }); });
    return () => controller.abort();
  }, [id, base, attempt]);
  const data = history && "data" in history ? history.data : null;
  const selected = data?.snapshots.find((item) => String(item.id) === id);
  const saved = snapshot && "data" in snapshot ? snapshot.data : null;
  return <>
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (await act("snapshot", "", name)) rename("");
    }}>
      <Field label="Snapshot name">
        <input value={name} onChange={(event) => rename(event.target.value)} placeholder="Client review, round one" />
      </Field>
      <button className="btn primary">Save snapshot</button>
    </form>
    {!history ? <p role="status">Loading project history…</p>
      : "error" in history ? <p role="alert">{history.error} <button onClick={() => retry(attempt + 1)}>Retry history</button></p>
        : data?.snapshots.length ? <Field label="Compare snapshot">
          <select value={id} onChange={(event) => { setSnapshot(null); pick(event.target.value); }}>
            <option value="">Choose a version</option>
            {data.snapshots.map((item) => <option value={item.id} key={item.id}>{item.label} · {new Date(item.at).toLocaleString()}</option>)}
          </select>
        </Field> : <Empty>Save a snapshot to compare or restore the brief.</Empty>}
    {id && !snapshot && <p role="status">Loading snapshot…</p>}
    {id && snapshot && "error" in snapshot && <p role="alert">{snapshot.error} <button onClick={() => {
      setSnapshot(null);
      retry(attempt + 1);
    }}>Retry snapshot</button></p>}
    {saved && selected && <>
      <Comparison saved={saved.draft ?? compile(saved)} current={p.draft ?? compile(p)} />
      <button onClick={async () => {
        if (await confirmAction("Restore snapshot?", `Restore “${selected.label}” to ${p.name}. A snapshot of the current project will be saved first.`, "Restore snapshot")) await act("restore", id);
      }}>Restore snapshot</button>
    </>}
    {data && <section className="panel timeline">
      <h3>Decision timeline</h3>
      {data.events.length === 0 && <Empty>No recorded changes yet.</Empty>}
      {data.events.map((event) => <details className="timeline-node" key={event.id}>
        <summary>{event.label} · <time dateTime={event.at}>{new Date(event.at).toLocaleString()}</time>{event.actor && ` · ${event.actor}`}</summary>
        <p>Before · {event.before || "—"}</p>
        <p>After · {event.after || "—"}</p>
      </details>)}
    </section>}
  </>;
}
