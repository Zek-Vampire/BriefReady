import React, { useEffect, useRef, useState } from "react";
import { compile, Project, Mutate } from "./compiler";
import { BriefEditor } from "./BriefEditor";
import { download } from "../Godson/Controls";
import { useFindingSummary } from "../Godson/useProject";

export function Draft({ p, act, userId }: { p: Project; act: Mutate; userId?:string }) {
  const findings = useFindingSummary(p.token, p.revision);
  const key = "br-draft-" + (userId ? userId+"-" : "") + p.token,
    base = p.draft?.trim() ? p.draft : compile(p);
  const [text, set] = useState(() => localStorage.getItem(key) ?? base),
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
    const ok = await commit("draft", "", value);
    sending.current = false;
    if (ok && localStorage.getItem(key) === value) localStorage.removeItem(key);
    if (mounted.current) {
      if (ok && latest.current.text !== value) void persist();
      else
        note(ok ? "Saved" : "Draft retained on this device. Reload to retry.");
    }
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (localStorage.getItem(key) !== null) void persist();
    };
  }, [key]);
  useEffect(() => {
    if (text === base) {
      localStorage.removeItem(key);
      return;
    }
    const timer = setTimeout(() => void persist(), 750);
    return () => clearTimeout(timer);
  }, [text, base, key]);
  function edit(value: string) {
    localStorage.setItem(key, value);
    set(value);
    copy(false);
    note("Saving draft…");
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
          onClick={() => {
            if (
              confirm("Replace this draft with the current structured brief?")
            )
              edit(compile(p));
          }}
        >
          Recompile from decisions
        </button>
      </div>
      <p role="status">{status}</p>
      <pre className="print-only">{text}</pre>
    </>
  );
}
