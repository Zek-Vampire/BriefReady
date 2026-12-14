import React, { useEffect, useId, useState } from "react";
export function Field({ label, children, help, error }: {
  label: string;
  children: React.ReactNode;
  help?: string;
  error?: string;
}) {
  const generated = useId();
  if (!React.isValidElement(children) || !["input", "select", "textarea"].includes(String(children.type))) {
    return <label className="field"><span>{label}</span>{children}</label>;
  }
  const id = children.props.id || generated;
  const describedBy = [children.props["aria-describedby"], help && id + "-help", error && id + "-error"].filter(Boolean).join(" ");
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    {React.cloneElement(children as React.ReactElement<any>, {
      id,
      "aria-describedby": describedBy || undefined,
      "aria-invalid": error ? true : children.props["aria-invalid"],
    })}
    {help && <small id={id + "-help"}>{help}</small>}
    {error && <small id={id + "-error"} role="alert">{error}</small>}
  </div>;
}
export function Pick({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (s: string) => void;
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </Field>
  );
}
export function Copy({
  text,
  label = "Copy",
}: {
  text: string;
  label?: string;
}) {
  const [msg, set] = useState("");
  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => set(""), 3500);
    return () => clearTimeout(timer);
  }, [msg, text]);
  return (
    <>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            set("Copied");
          } catch {
            set("Select and copy the text manually.");
          }
        }}
      >
        {label}
      </button>
      <small role="status">{msg}</small>
    </>
  );
}
const badgeTones: Record<string, string> = {
  approved: "confirmed", confirmed: "confirmed", ready: "confirmed", reviewed: "confirmed",
  succeeded: "confirmed", accepted: "confirmed", resolved: "confirmed",
  critical: "critical", failed: "critical", rejected: "critical",
  high: "high", pending: "high", proposed: "high", deferred: "high", stale: "high",
  open: "open", running: "open", cancelled: "cancelled",
};

export function Badge({ children }: { children: React.ReactNode }) {
  const key = typeof children === "string" ? children.toLowerCase() : "";
  return <span className={`badge ${badgeTones[key] ?? ""}`}>{children}</span>;
}
export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function download(text: string, name: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
