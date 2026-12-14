import React, { useState } from "react";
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
    <div className="actionbar">
      <button type="button" aria-pressed={!editing} onClick={() => setEditing(false)}>Preview</button>
      <button type="button" aria-pressed={editing} onClick={() => setEditing(true)}>Edit brief</button>
      <button type="button" className="primary" onClick={onCopy}>{copied ? "Copied" : "Copy brief"}</button>
    </div>
    {editing ? <>
      <label htmlFor="brief">Editable handoff</label>
      <textarea id="brief" value={draft} onChange={(event) => onEdit(event.target.value)} />
    </> : <DocumentText text={draft} brief />}
  </section>;
}
