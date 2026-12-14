import React, { useEffect, useRef, useState } from "react";
import { compile, Project, Mutate } from "./compiler";
import { BriefEditor } from "./BriefEditor";
import { confirmAction } from "../Godson/questionDialog";
import { download } from "../Godson/Controls";
import { useFindingSummary } from "../Godson/useProject";

function localDraft(key: string, update?: string | null) {
  try {
    if (update === null) localStorage.removeItem(key);
    else if (update !== undefined) localStorage.setItem(key, update);
    return { value: localStorage.getItem(key), available: true };
  } catch {
    return { value: null, available: false };
  }
}

export function Draft({ p, act, userId }: { p: Project; act: Mutate; userId?:string }) {
  const findings = useFindingSummary(p.token, p.revision);
  const key = "br-draft-" + (userId ? userId+"-" : "") + p.token,
    base = p.draft?.trim() ? p.draft : compile(p);
  const [text, set] = useState(() => localDraft(key).value ?? base),
    [copied, copy] = useState(false),
    [status, note] = useState("");
  const latest = useRef({ text, base, act });
  latest.current = { text, base, act };
  const sending = useRef(false),
    mounted = useRef(true);
  async function persist() {
    if (sending.current) return;
    const { text: value, base: saved, act: commit } = latest.current;
    if (value === saved) return;
    sending.current = true;
    let ok = false;
    try {
      ok = await commit("draft", "", value);
    } finally {
      sending.current = false;
    }
    if (ok && localDraft(key).value === value) localDraft(key, null);
    if (mounted.current) {
      if (ok && latest.current.text !== value) void persist();
      else if (ok) note("Draft saved.");
      else note(localDraft(key).available
        ? "Could not save to the server. Your local draft is retained."
        : "Could not save to the server or this device. Copy or export your edits before leaving.");
    }
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (latest.current.text !== latest.current.base) void persist();
    };
  }, [key]);
  useEffect(() => {
    if (text === base) {
      localDraft(key, null);
      return;
    }
    const timer = setTimeout(() => void persist(), 750);
    return () => clearTimeout(timer);
  }, [text, base, key]);
  function edit(value: string) {
    const { available } = localDraft(key, value);
    set(value);
    copy(false);
    note(available ? "Saving draft…" : "Local storage unavailable. Saving to the server…");
  }
  return (
    <>
      {findings && findings.critical + findings.high > 0 && (
        <p className="alert" role="status">
          {findings.critical + findings.high} open high-severity intelligence
          finding{findings.critical + findings.high === 1 ? "" : "s"} have not been
          reviewed.{" "}
          <a href={"#" + p.token + "/intelligence"}>Review intelligence</a>
        </p>
      )}
      <p className="sub">
        Manual edits are saved as a handoff draft. Requirement decisions stay in
        the structured record.
      </p>
      <BriefEditor
        draft={text}
        copied={copied}
        onEdit={edit}
        onCopy={async () => {
          try {
            await navigator.clipboard.writeText(text);
            copy(true);
          } catch {
            note("Select and copy the text manually.");
          }
        }}
      />
      <div className="choices">
        <button onClick={() => download(text, p.name + ".txt")}>
          Export text
        </button>
        <button onClick={() => window.print()}>Print brief</button>
        <button
          onClick={async () => {
            if (await confirmAction("Recompile brief?", "Replace this draft with the current approved project decisions and registers.", "Recompile brief"))
              edit(compile(p));
          }}
        >
          Recompile from decisions
        </button>
      </div>
      <p role="status">{status}</p>
      {status.startsWith("Could not") && <button onClick={() => void persist()}>Retry saving draft</button>}
      <pre className="print-only">{text}</pre>
    </>
  );
}
