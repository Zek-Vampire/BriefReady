import React from 'react';

interface EditorProps {
  draft: string;
  copied: boolean;
  onEdit: (value: string) => void;
  onCopy: () => void;
}

export function BriefEditor({draft,copied,onEdit,onCopy}:EditorProps) {
  return <>
    <label htmlFor="brief">Editable handoff</label>
    <textarea id="brief" value={draft} onChange={event=>onEdit(event.target.value)} />
    <div className="actionbar">
      <button className="primary" onClick={onCopy}>{copied?'Copied':'Copy brief'}</button>
    </div>
  </>;
}
