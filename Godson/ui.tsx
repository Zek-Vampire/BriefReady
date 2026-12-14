import React, { useId, useRef, useState, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

/**
 * Aurora primitives. Native semantics first, no UI framework, no new runtime deps.
 * Everything here is decorative or navigational; domain state stays in the existing hooks.
 */

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="br-wordmark">
      <span className="br-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <path d="M8 24V9.5A2.5 2.5 0 0 1 10.5 7H18a5.5 5.5 0 0 1 0 11H9.5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
          <circle cx="23" cy="23.5" r="2.6" fill="currentColor" />
          <path d="M17.5 18 22 22.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity=".7" />
        </svg>
      </span>
      {!compact && <span className="br-wordmark-text">BriefReady</span>}
    </span>
  );
}

/** The signature motif: evidence fans into one decision, then a delivery line. */
export function Motif({ className = "" }: { className?: string }) {
  return (
    <svg className={"br-motif " + className} viewBox="0 0 220 48" fill="none" aria-hidden="true">
      <path d="M2 9h34c14 0 20 15 34 15h28M2 24h68M2 39h34c14 0 20-15 34-15" stroke="currentColor" strokeWidth="1" opacity=".45" />
      <circle cx="70" cy="24" r="3.4" className="br-motif-node" />
      <path d="M76 24h56M132 24h20c12 0 16 7 26 7h40" stroke="currentColor" strokeWidth="1" opacity=".7" />
      <circle cx="112" cy="24" r="2" fill="currentColor" opacity=".8" />
      <path d="M198 31v10" stroke="currentColor" strokeWidth="1" opacity=".35" />
      <circle cx="198" cy="44" r="2.4" fill="currentColor" />
    </svg>
  );
}

function getTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function applyTheme(theme: "dark" | "light") {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#151224" : "#f4f0f8");
  window.dispatchEvent(new Event("briefready:theme"));
}

function subscribeTheme(listener: () => void) {
  const system = matchMedia("(prefers-color-scheme: dark)");
  function updateSystem() {
    try { if (localStorage.getItem("br-theme")) return; } catch {}
    applyTheme(system.matches ? "dark" : "light");
  }
  function syncStorage(event: StorageEvent) {
    if (event.key !== "br-theme" && event.key !== null) return;
    if (event.newValue === "dark" || event.newValue === "light") applyTheme(event.newValue);
    else updateSystem();
  }
  window.addEventListener("briefready:theme", listener);
  window.addEventListener("storage", syncStorage);
  system.addEventListener("change", updateSystem);
  return () => {
    window.removeEventListener("briefready:theme", listener);
    window.removeEventListener("storage", syncStorage);
    system.removeEventListener("change", updateSystem);
  };
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme);
  return [theme, () => {
    const next = getTheme() === "dark" ? "light" : "dark";
    try { localStorage.setItem("br-theme", next); } catch {}
    applyTheme(next);
  }] as const;
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, toggle] = useTheme();
  return (
    <button type="button" className={"br-icon-btn " + className} onClick={toggle} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"} title={theme === "dark" ? "Use light theme" : "Use dark theme"}>
      {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

export type TabItem = { id: string; label: string; content: React.ReactNode };

/** Accessible tabs with arrow-key movement. No autoplay, no motion delay before text. */
export function Tabs({ label, items, className = "" }: { label: string; items: TabItem[]; className?: string }) {
  const scope = useId();
  const [selected, setActive] = useState(items[0]?.id);
  const match = items.findIndex((item) => item.id === selected);
  const active = match === -1 ? 0 : match;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function move(event: React.KeyboardEvent, index: number) {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
    setActive(items[next].id);
    refs.current[next]?.focus();
  }
  if (!items.length) return null;
  return (
    <div className={"br-tabs " + className}>
      <div role="tablist" aria-label={label} className="br-tablist">
        {items.map((item, index) => (
          <button
            key={item.id}
            ref={(node) => {
              refs.current[index] = node;
            }}
            role="tab"
            id={scope + "-tab-" + item.id}
            aria-selected={active === index}
            aria-controls={scope + "-panel-" + item.id}
            tabIndex={active === index ? 0 : -1}
            onClick={() => setActive(item.id)}
            onKeyDown={(event) => move(event, index)}
            className={active === index ? "is-active" : ""}
          >
            {item.label}
          </button>
        ))}
      </div>
      {items.map((item, index) => (
        <div
          key={item.id}
          role="tabpanel"
          id={scope + "-panel-" + item.id}
          aria-labelledby={scope + "-tab-" + item.id}
          hidden={active !== index}
          tabIndex={0}
          className="br-tabpanel"
        >
          {item.content}
        </div>
      ))}
    </div>
  );
}

/** A section heading used on public pages. */
export function SectionHead({
  eyebrow,
  title,
  copy,
  id,
}: {
  eyebrow: string;
  title: React.ReactNode;
  copy?: string;
  id?: string;
}) {
  return (
    <header className="br-section-head" id={id}>
      <span className="br-eyebrow">
        <i aria-hidden="true" />
        {eyebrow}
      </span>
      <h2>{title}</h2>
      {copy && <p>{copy}</p>}
    </header>
  );
}
