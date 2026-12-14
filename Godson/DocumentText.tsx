import React from "react";

const briefHeadings = new Set([
  "Original request", "Approved scope", "Explicit exclusions", "Future and deferred",
  "Acceptance checklist", "Open completion checks", "Prioritised client questions",
  ...["Deliverable", "Constraint", "Assumption", "Exclusion", "Responsibility",
    "Milestone", "Integration", "Asset", "Criterion", "Conflict"].map((kind) => kind + " register"),
]);

function inline(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

const orderedItem = /^(\d+)\.\s+(.+)/;
const unorderedItem = /^[-*]\s+(.+)/;

/** Render plain text and a limited set of Markdown structures using React text nodes. */
export function DocumentText({ text, brief = false }: { text: string; brief?: boolean }) {
  const lines = text.split(/\r?\n/);
  const content: React.ReactNode[] = [];
  for (let index = 0; index < lines.length;) {
    const key = index;
    const line = lines[index++];
    if (!line.trim()) continue;
    if (/^```/.test(line)) {
      const code = [];
      while (index < lines.length && !/^```\s*$/.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index++;
      content.push(<pre key={key}><code>{code.join("\n")}</code></pre>);
    } else if (brief && line.startsWith("PROJECT BRIEF — ")) {
      content.push(<h1 key={key}>{inline(line)}</h1>);
    } else if (brief && briefHeadings.has(line)) {
      content.push(<h2 key={key}>{inline(line)}</h2>);
    } else if (/^#{1,6}\s/.test(line)) {
      content.push(<h3 key={key}>{inline(line.replace(/^#{1,6}\s+/, ""))}</h3>);
    } else if (orderedItem.test(line) || unorderedItem.test(line)) {
      const ordered = orderedItem.test(line);
      const pattern = ordered ? orderedItem : unorderedItem;
      const list = [line.match(pattern)!];
      while (index < lines.length) {
        const match = lines[index].match(pattern);
        if (!match) break;
        list.push(match);
        index++;
      }
      content.push(ordered
        ? <ol key={key} start={Number(list[0][1])}>{list.map((item, i) => <li key={i}>{inline(item[2])}</li>)}</ol>
        : <ul key={key}>{list.map((item, i) => <li key={i}>{inline(item[1])}</li>)}</ul>);
    } else {
      content.push(<p key={key}>{inline(line)}</p>);
    }
  }
  return <div className="br-document">{content}</div>;
}
