import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, MessageSquare } from "lucide-react";
import { Icon } from "./redline/icons";
import { DocumentText } from "./DocumentText";
import { Project } from "../Anushree/compiler";

export interface Recommendation {
  topic: string;
  proposal: string;
  reason: string;
}
export interface Turn {
  message: string;
  reply: string;
  recommendations: Recommendation[];
}
interface Props {
  project: Project;
  turns: Turn[];
  busy: boolean;
  pending: string | null;
  send: (message: string) => Promise<boolean>;
  approve: (r: Recommendation) => void;
  reject: (r: Recommendation) => void;
}

export function Assistant({
  project,
  turns,
  busy,
  pending,
  send,
  approve,
  reject,
}: Props) {
  const [message, setMessage] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [nearLatest, setNearLatest] = useState(true);
  const [error, setError] = useState("");
  function scrollLatest() {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }
  useEffect(() => {
    if (follow.current && (turns.length > 1 || pending !== null)) scrollLatest();
  }, [turns.length, pending]);
  async function submit() {
    const value = message.trim();
    if (!value || busy) return;
    setError("");
    if (await send(value)) setMessage((current) => current.trim() === value ? "" : current);
    else setError("The message could not be sent. Your draft is still here.");
  }
  return (
    <div className="assistant-layout">
    <section className="conversation chat-panel" aria-label="Project assistant">
      <header><span className="assistant-avatar"><Icon name="chat"/></span><div><b>BriefReady assistant</b><small>{project.name}</small></div></header>
      <div
        className="chatlog chat-scroll"
        role="log"
        aria-label="Project conversation"
        ref={log}
        onScroll={(event) => {
          const node = event.currentTarget;
          follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 72;
          setNearLatest(follow.current);
        }}
      >
        <div className="bubble client user-message">
          <b>You</b>
          <p>{project.source}</p>
        </div>
        {turns.map((turn, i) => (
          <React.Fragment key={i}>
            {turn.message && (
              <div className="bubble client user-message">
                <b>You</b>
                <p>{turn.message}</p>
              </div>
            )}
            <div className="bubble advisor assistant-message chat-turn">
              <b>
                <MessageSquare size={15} /> BriefReady assistant
              </b>
              <DocumentText text={turn.reply} />
              {turn.recommendations.map((rec, j) => {
                // Recommendations are stored with the turn. Approving a parent
                // decision can make child decisions inactive, but those rows
                // still exist in allRows and should remain visibly linked.
                const row = project.allRows.find((r) => r.id === rec.topic);
                const inScope = project.rows.some((r) => r.id === rec.topic);
                const approved =
                  row?.lifecycle === "Confirmed" &&
                  row?.answer === rec.proposal;
                const rejected = project.records.some(
                  (e) =>
                    e.title === rec.proposal &&
                    e.related === rec.topic &&
                    e.state === "Rejected",
                );
                return (
                  <article className="proposal decision-block" key={j}>
                    <small>{row?.title || "Earlier recommendation"}</small>
                    <strong>{rec.proposal}</strong>
                    <p>{rec.reason}</p>
                    <button
                      disabled={busy || !row || !inScope || approved || rejected}
                      onClick={() => approve(rec)}
                    >
                      {rejected
                        ? "Rejected"
                        : approved
                          ? "Approved"
                          : !row
                            ? "Not linked to a project decision"
                            : !inScope
                              ? "Outside current scope"
                            : row.answer
                              ? "Replace approved decision"
                              : "Approve recommendation"}
                    </button>{" "}
                    {!approved && !rejected && (
                      <button disabled={busy} onClick={() => reject(rec)}>
                        Reject suggestion
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          </React.Fragment>
        ))}
        {pending !== null && (
          <>
            {pending && (
              <div className="bubble client user-message">
                <b>You</b>
                <p>{pending}</p>
              </div>
            )}
            <p role="status">Waiting for a response…</p>
          </>
        )}
      </div>
      {!turns.length && pending === null && (
        <button disabled={busy} onClick={() => send("")}>
          Get AI recommendations
        </button>
      )}
      {!nearLatest && <button type="button" onClick={scrollLatest}>Jump to latest message</button>}
      <form className="composer" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label htmlFor="assistant-message">Message BriefReady</label>
        <div className="compose">
          <textarea
            rows={3}
            id="assistant-message"
            aria-describedby="assistant-message-help"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submit();
              }
            }}
            autoComplete="off"
            maxLength={1000}
            disabled={busy}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ask for alternatives, explain a constraint, or explore an idea…"
          />
          <button
            className="btn primary"
            disabled={busy || !message.trim()}
            aria-label="Send message"
          >
            <ArrowUp size={18} />
          </button>
        </div>
        <p id="assistant-message-help" className="sub">Enter to send · Shift+Enter for a new line · {message.length} / 1000</p>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
      <aside className="panel">
        <h2>Project context</h2>
        <p className="context-name">{project.name}</p>
        <p className="context-stat">{project.queue.length} decisions awaiting review</p>
        <p className="context-stat">{project.allRows.length} recorded requirements</p>
        <a className="btn secondary" href={`#${project.token}/analysis`}>Open evidence <Icon name="arrow"/></a>
      </aside>
    </div>
  );
}
