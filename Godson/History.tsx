import React, { useEffect, useState } from "react";
import { api, compile, Project, Mutate } from "../Anushree/compiler";
import { Empty, Field } from "./Controls";
interface Event {
  id: number;
  at: string;
  label: string;
  before?: string;
  after?: string;
}
export function History({ p, act }: { p: Project; act: Mutate }) {
  const [data, set] = useState<{ events: Event[]; snapshots: Event[] }>({
      events: [],
      snapshots: [],
    }),
    [name, rename] = useState(""),
    [v, version] = useState<Project | null>(null),
    [id, pick] = useState(""),
    [err, error] = useState("");
  useEffect(() => {
    let live = true;
    api("/" + p.token + "/work/history")
      .then((x) => live && set(x))
      .catch((e) => live && error(e.message));
    return () => {
      live = false;
    };
  }, [p.revision, p.token]);
  useEffect(() => {
    let live = true;
    version(null);
    if (id)
      api("/" + p.token + "/work/version/" + id)
        .then((x) => live && version(x))
        .catch((e) => live && error(e.message));
    return () => {
      live = false;
    };
  }, [id, p.token]);
  return (
    <>
      <Field label="Snapshot name">
        <input
          value={name}
          onChange={(e) => rename(e.target.value)}
          placeholder="Client review, round one"
        />
      </Field>
      <button
        onClick={async () => {
          if (await act("snapshot", "", name)) rename("");
        }}
      >
        Save snapshot
      </button>
      {data.snapshots.length ? (
        <Field label="Compare snapshot">
          <select value={id} onChange={(e) => pick(e.target.value)}>
            <option value="">Choose a version</option>
            {data.snapshots.map((e) => (
              <option value={e.id} key={e.id}>
                {e.label} · {new Date(e.at).toLocaleString()}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <Empty>Save a snapshot to compare or restore the brief.</Empty>
      )}
      {v && (
        <>
          <div className="compare">
            {[v, p].map((x, i) => (
              <section key={i}>
                <h3>{i ? "Current brief" : "Saved brief"}</h3>
                <pre>{x.draft ?? compile(x)}</pre>
              </section>
            ))}
          </div>
          <button
            onClick={() => {
              if (
                confirm(
                  "Restore this snapshot? The current version will also be saved.",
                )
              )
                void act("restore", id);
            }}
          >
            Restore snapshot
          </button>
        </>
      )}
      {err && <p role="alert">{err}</p>}
      <h3>Decision timeline</h3>
      {data.events.map((e) => (
        <details key={e.id}>
          <summary>
            {e.label} <small>{new Date(e.at).toLocaleString()}</small>
          </summary>
          <p>Before · {e.before || "—"}</p>
          <p>After · {e.after || "—"}</p>
        </details>
      ))}
    </>
  );
}
