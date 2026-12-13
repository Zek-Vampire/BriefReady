import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, MessageSquare } from "lucide-react";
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

function renderAssistantReply(reply: string) {
  return reply.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith("**") && part.endsWith("**")
      ? <strong key={index}>{part.slice(2, -2)}</strong>
      : part,
  );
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
  useEffect(() => {
    if (log.current)
      log.current.scrollTop =
        turns.length <= 1 && pending === null ? 0 : log.current.scrollHeight;
  }, [turns.length, pending]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!message.trim() || busy) return;
    if (await send(message.trim())) setMessage("");
  }
  return (
    <div className="conversation">
      <div
        className="chatlog"
        role="log"
        aria-label="Project conversation"
        ref={log}
      >
        <div className="bubble client">
          <b>You</b>
          <p>{project.source}</p>
        </div>
        {turns.map((turn, i) => (
          <React.Fragment key={i}>
            {turn.message && (
              <div className="bubble client">
                <b>You</b>
                <p>{turn.message}</p>
              </div>
            )}
            <div className="bubble advisor">
              <b>
                <MessageSquare size={15} /> BriefReady assistant
              </b>
              <p>{renderAssistantReply(turn.reply)}</p>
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
                  <article className="proposal" key={j}>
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
              <div className="bubble client">
                <b>You</b>
                <p>{pending}</p>
              </div>
            )}
            <p role="status">BriefReady is thinking…</p>
          </>
        )}
      </div>
      {!turns.length && pending === null && (
        <button disabled={busy} onClick={() => send("")}>
          Get AI recommendations
        </button>
      )}
      <form onSubmit={submit}>
        <label htmlFor="assistant-message">Message BriefReady</label>
        <div className="compose">
          <input
            id="assistant-message"
            autoComplete="off"
            maxLength={1000}
            disabled={busy}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ask for alternatives, explain a constraint, or explore an idea…"
          />
          <button
            className="primary"
            disabled={busy || !message.trim()}
            aria-label="Send message"
          >
            <ArrowUp size={18} />
          </button>
        </div>
      </form>
    </div>
  );
}
