import React, { useState } from "react";
import { Brand } from "../Godson/redline/primitives";
import { DocumentText } from "../Godson/DocumentText";

interface EditorProps {
  draft: string;
  copied: boolean;
  onEdit: (value: string) => void;
  onCopy: () => void;
}

export function BriefEditor({draft,copied,onEdit,onCopy}:EditorProps) {
  const [editing, setEditing] = useState(false);
  return <section aria-label="Compiled brief">
    <div className="brief-toolbar">
      <div className="segmented">
      <button type="button" className={!editing ? "selected" : undefined} aria-pressed={!editing} onClick={() => setEditing(false)}>Preview</button>
      <button type="button" className={editing ? "selected" : undefined} aria-pressed={editing} onClick={() => setEditing(true)}>Edit brief</button>
      </div>
      <button type="button" className="btn primary" onClick={onCopy}>{copied ? "Copied" : "Copy brief"}</button>
    </div>
    {editing ? <>
      <label htmlFor="brief">Editable handoff</label>
      <textarea id="brief" className="brief-editor" value={draft} onChange={(event) => onEdit(event.target.value)} />
    </> : <article className="brief-sheet">
      <div className="paper-brand"><Brand /><span className="mono">PROJECT HANDOFF</span></div>
      <DocumentText text={draft} brief />
    </article>}
  </section>;
}
