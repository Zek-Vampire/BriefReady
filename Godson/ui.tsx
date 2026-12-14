import React, { useEffect, useRef, useState } from "react";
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

export function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("br-theme");
      if (saved === "dark" || saved === "light") return saved;
    } catch {}
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("br-theme", theme);
    } catch {}
  }, [theme]);
  return [theme, () => setTheme((value) => (value === "dark" ? "light" : "dark"))] as const;
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, toggle] = useTheme();
  return (
    <button type="button" className={"br-icon-btn " + className} onClick={toggle} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"} title={theme === "dark" ? "Use light theme" : "Use dark theme"}>
      {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

/**
 * Reveals its children once when they enter the viewport. It adds the animation class at
 * runtime, so content stays visible when JavaScript or IntersectionObserver is unavailable.
 */
export function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !("IntersectionObserver" in window)) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
         node.classList.add("br-reveal", "is-in");
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className={className} style={{ "--reveal-delay": delay + "ms" } as React.CSSProperties}>
      {children}
    </div>
  );
}

export type TabItem = { id: string; label: string; content: React.ReactNode };

/** Accessible tabs with arrow-key movement. No autoplay, no motion delay before text. */
export function Tabs({ label, items, className = "" }: { label: string; items: TabItem[]; className?: string }) {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function move(event: React.KeyboardEvent, index: number) {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
    setActive(next);
    refs.current[next]?.focus();
  }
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
            id={"br-tab-" + item.id}
            aria-selected={active === index}
            aria-controls={"br-panel-" + item.id}
            tabIndex={active === index ? 0 : -1}
            onClick={() => setActive(index)}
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
          id={"br-panel-" + item.id}
          aria-labelledby={"br-tab-" + item.id}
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
