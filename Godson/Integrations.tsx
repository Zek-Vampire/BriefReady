import React, { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";
import type { Project } from "../Anushree/compiler";
type Provider = "github" | "jira";
type Connection = {
  id: string;
  provider: Provider;
  label: string;
  state: string;
  version: number;
  issue_type: string;
  autosync: number;
  legacy_block: number;
  webhook_scope: number | null;
  hook_state: string | null;
  hook_expires: number | null;
};
type Restored = {
  connection_id: string | null;
  operation_id: string;
  requirement_id: string;
  provider: Provider;
  destination_id: string;
  external_key: string | null;
  state: string;
};
type Link = {
  connection_id: string;
  operation_id: string;
  requirement_id: string;
  external_key: string | null;
  external_url: string | null;
  external_status: string | null;
  verified: number | null;
  job: string;
  drift: boolean;
  due: number;
};
type Panel = {
  providers: Record<Provider, boolean>;
  scopes: Record<Provider, string>;
  permissions: { manage: boolean; publish: boolean; sync: boolean };
  connections: Connection[];
  restored: Restored[];
  scheduler: boolean;
  jiraHooks: boolean;
  links: Link[];
  next: string | null;
  events: {
    action: string;
    at: number;
    status: string;
    previous: string;
    operation_id: string;
  }[];
};
type Preview = {
  expires: number;
  proof: string;
  operation: string;
  revision: number;
  hash: string;
  payload: object;
};
type Selection = {
  provider: Provider;
  state: string;
  items: {
    choice: string;
    label: string;
    installation: string;
    issueType: string;
  }[];
  truncated: boolean;
};
export function Integrations({ p }: { p: Project }) {
  const root =
    "/api/v1/projects/" + encodeURIComponent(p.token) + "/integrations";
  const [data, set] = useState<Panel>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [password, pw] = useState(""),
    [selection, choose] = useState<Selection>(),
    [preview, show] = useState<Preview>(),
    [destination, dest] = useState(""),
    [requirement, req] = useState(""),
    [notice, say] = useState("");
  const channel = useRef<BroadcastChannel | null>(null),
    abort = useRef(new AbortController());
  const request = (path: string, body?: object) =>
    apiRequest(root + path, body ? "POST" : "GET", body, abort.current.signal);
  const reload = async (cursor = "") =>
    set(await request(cursor ? "?cursor=" + encodeURIComponent(cursor) : ""));
  useEffect(() => {
    abort.current = new AbortController();
    reload().catch((e) => {
      if (e.name !== "AbortError") fail(e.message);
    });
    return () => {
      abort.current.abort();
      channel.current?.close();
    };
  }, [root]);
  useEffect(() => {
    show(undefined);
  }, [p.revision]);
  const act = async (fn: () => Promise<void>) => {
    wait(true);
    fail("");
    say("");
    pw("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
      if (!abort.current.signal.aborted) await reload().catch(() => {});
    } finally {
      wait(false);
    }
  };
  function start(provider: Provider) {
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      fail("Allow the authorization window and try again.");
      return;
    }
    popup.opener = null;
    channel.current?.close();
    choose(undefined);
    act(async () => {
      const x = await request("/start", { provider, password }).catch((e) => {
        popup.close();
        throw e;
      });
      if (abort.current.signal.aborted) {
        popup.close();
        return;
      }
      const ch = new BroadcastChannel("delivery-" + x.state);
      channel.current = ch;
      ch.onmessage = ({ data: m }) => {
        if (m.provider !== provider || m.state !== x.state) return;
        ch.close();
        act(async () => {
          await request("/finish", m);
          const page = await request("/destinations", {
            provider,
            state: x.state,
          });
          choose({ ...page, provider, state: x.state });
          say(
            page.items.length
              ? "Choose a destination."
              : "No eligible destinations. Check app access and permissions.",
          );
        });
      };
      popup.location.replace(x.url);
      say("Authorize in the new window, then return here.");
    });
  }
  const current = data?.connections.find(
    (x) => x.id === destination && x.state === "active",
  );
  const run = (step: string, d: Connection, extra: object = {}) =>
    act(async () => {
      const result = await request("/" + step, {
        connection: d.id,
        version: d.version,
        ...extra,
      });
      if (step === "preview") {
        show(result);
        return;
      }
      show(undefined);
      await reload();
      say("Delivery updated.");
    });
  return (
    <section aria-label="External delivery" className="delivery-panel">
      <div className="delivery-head">
        <div>
          <h3>External delivery</h3>
          <p>
            Approved requirements leave the workspace only after a password
            confirmation. Every external issue keeps a recorded link.
          </p>
        </div>
        {data && (
          <span className={data.scheduler ? "br-pill br-pill-ok" : "br-pill br-pill-quiet"}>
            {data.scheduler ? "Read-only sync on" : "Scheduler off"}
          </span>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <p role="status" className="delivery-status">{busy ? "Working…" : notice}</p>
      {data && (
        <p>
          {data.scheduler
            ? "Automatic read-only sync is enabled for this deployment."
            : "Automatic sync is off. Use Sync status for manual updates."}
        </p>
      )}
      {data && (
        <fieldset disabled={busy} className="delivery-fieldset">
          {!data.permissions.manage && (
            <p>
              Connecting requires project ownership and an organization Owner or
              Admin role.
            </p>
          )}
          {data.permissions.publish ? (
            <label className="delivery-confirm">
              <span>Confirm your password for connection changes, publishing or retry</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => pw(e.target.value)}
              />
            </label>
          ) : (
            <p>Only a project Owner can publish or review delivery.</p>
          )}
          <div className="delivery-providers">
            {(["github", "jira"] as const).map((k) => (
              <div key={k} className="delivery-provider" data-provider={k}>
                <div className="delivery-provider-head">
                  <span className="delivery-provider-name">{k === "github" ? "GitHub" : "Jira"}</span>
                  <span className={data.providers[k] ? "br-pill br-pill-ok" : "br-pill br-pill-warn"}>
                    {data.providers[k] ? "Configured" : "Needs setup"}
                  </span>
                </div>
                <p>
                  {data.providers[k]
                    ? data.scopes[k]
                    : "Provider configuration required on this server."}
                </p>
                <button
                  type="button"
                  disabled={
                    !password || !data.permissions.manage || !data.providers[k]
                  }
                  onClick={() => start(k)}
                >
                  Connect {k === "github" ? "GitHub" : "Jira"}
                </button>
              </div>
            ))}
          </div>
          {selection?.items.map((x) => (
            <button
              key={x.choice}
              type="button"
              disabled={!password}
              onClick={() =>
                act(async () => {
                  const r = await request("/select", {
                    provider: selection.provider,
                    state: selection.state,
                    choice: x.choice,
                    password,
                  });
                  choose(undefined);
                  show(undefined);
                  dest(r.id);
                  await reload();
                })
              }
            >
              Use {x.label}{" "}
              {x.installation
                ? " · installation " + x.installation
                : " · type " + x.issueType}
            </button>
          ))}
          {selection?.truncated && (
            <p>
              Destination discovery limit reached. Narrow the app’s access to
              see other destinations.
            </p>
          )}
          {data.connections.map((d) => (
            <div key={d.id} className="delivery-connection">
              <strong>{d.label}</strong>{" "}
              <span className={"br-pill " + (d.state === "active" ? "br-pill-ok" : "br-pill-quiet")}>{d.state}</span>{" "}
              <span className="delivery-issue-type">{d.issue_type}</span>{" "}
              {d.state !== "disconnected" && (
                <button
                  type="button"
                  disabled={!password || !data.permissions.manage}
                  onClick={() => run("disconnect", d, { password })}
                >
                  Disconnect
                </button>
              )}
              {d.state === "active" && (
                <p>
                  Automatic status sync: {d.autosync ? "on" : "off"}. It reads
                  the issue status only and never creates an issue.{" "}
                  <button
                    type="button"
                    disabled={!password || !data.permissions.manage}
                    onClick={() =>
                      run("automation", d, { password, enabled: !d.autosync })
                    }
                  >
                    {d.autosync ? "Disable auto-sync" : "Enable auto-sync"}
                  </button>
                </p>
              )}
              {d.state === "active" && d.provider === "jira" && (
                <div>
                  {!data.jiraHooks ? (
                    <p>
                      Jira notifications are unavailable. Use Sync status as the
                      manual fallback.
                    </p>
                  ) : !d.webhook_scope ? (
                    <p>
                      Reconnect Jira and allow webhook management before enabling
                      notifications.
                    </p>
                  ) : (
                    <>
                      <p>
                        Jira webhook: {d.hook_state || "not registered"}
                        {d.hook_expires
                          ? " · expires " +
                            new Date(d.hook_expires * 1000).toLocaleString()
                          : ""}
                      </p>
                      {d.hook_state === "active" ? (
                        <>
                          <button
                            type="button"
                            disabled={!password || !data.permissions.manage}
                            onClick={() =>
                              run("hook", d, { password, action: "renew" })
                            }
                          >
                            Renew webhook
                          </button>{" "}
                          <button
                            type="button"
                            disabled={!password || !data.permissions.manage}
                            onClick={() =>
                              run("hook", d, { password, action: "disable" })
                            }
                          >
                            Disable webhook
                          </button>
                        </>
                      ) : d.hook_state && d.hook_state !== "disabled" ? (
                        <>
                          <p>
                            Remove the old registration before enabling another.
                          </p>
                          <button
                            type="button"
                            disabled={!password || !data.permissions.manage}
                            onClick={() =>
                              run("hook", d, { password, action: "disable" })
                            }
                          >
                            Disable webhook
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={!password || !data.permissions.manage}
                          onClick={() =>
                            run("hook", d, { password, action: "enable" })
                          }
                        >
                          Enable webhook
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
              {d.legacy_block ? (
                <p>
                  Restored delivery history exists for this destination.
                  Publication stays blocked until the original issue is verified
                  below.
                </p>
              ) : null}
            </div>
          ))}
          {data.restored.length > 0 && (
            <section className="delivery-restored">
              <h4>Restored mappings</h4>
              <p>
                Restored history does not authorize publication. Verify the
                original issue before republishing.
              </p>
              {data.restored.map((r) => (
                <p key={r.operation_id}>
                  {r.provider} · {r.requirement_id} ·{" "}
                  {r.external_key || "no issue"} · {r.state}{" "}
                  {r.connection_id &&
                    r.state === "unverified" &&
                    r.external_key && (
                      <button
                        type="button"
                        disabled={!password || !data.permissions.manage}
                        onClick={() => {
                          const d = data.connections.find(
                            (x) => x.id === r.connection_id,
                          );
                          if (d)
                            run("attach", d, {
                              password,
                              operation: r.operation_id,
                            });
                        }}
                      >
                        Verify original issue
                      </button>
                    )}
                </p>
              ))}
            </section>
          )}
          {data.permissions.publish && data.connections.length > 0 && (
            <>
              <label>
                Destination
                <select
                  value={destination}
                  onChange={(e) => {
                    dest(e.target.value);
                    show(undefined);
                  }}
                >
                  <option value="">Select destination</option>
                  {data.connections
                    .filter((x) => x.state === "active")
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Approved requirement
                <select
                  value={requirement}
                  onChange={(e) => {
                    req(e.target.value);
                    show(undefined);
                  }}
                >
                  <option value="">Select requirement</option>
                  {p.rows
                    .filter(
                      (r) =>
                        r.lifecycle === "Confirmed" &&
                        !r.mergedInto &&
                        !("refinement_revision" in r && r.refinement_revision) &&
                        r.intent !== "Excluded" &&
                        !["Future phase", "Deferred"].includes(r.phase),
                    )
                    .map((r) => (
                      <option value={r.id} key={r.id}>
                        {r.title}
                      </option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                disabled={!current || !requirement}
                onClick={() =>
                  current && run("preview", current, { requirement })
                }
              >
                Preview issue
              </button>
              {preview && current && (
                <>
                  <p>
                    Check visibility before publishing to {current.label}.
                    Public issues can be read by anyone.
                  </p>
                  <pre
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    {JSON.stringify(preview.payload, null, 2)}
                  </pre>
                  <button
                    type="button"
                    disabled={!password}
                    onClick={() => {
                      show(undefined);
                      run("publish", current, {
                        operation: preview.operation,
                        revision: preview.revision,
                        hash: preview.hash,
                        proof: preview.proof,
                        expires: preview.expires,
                        requirement,
                        password,
                        confirm: true,
                      });
                    }}
                  >
                    Confirm and publish
                  </button>
                </>
              )}
            </>
          )}
          {data.links.map((l) => {
            const d = data.connections.find((x) => x.id === l.connection_id);
            if (!d) return null;
            const button = (label: string, path: string, allowed: boolean) => (
              <button
                type="button"
                disabled={!allowed || d.state !== "active"}
                onClick={() =>
                  run(path, d, {
                    operation: l.operation_id,
                    ...(path === "retry" ? { password } : {}),
                  })
                }
              >
                {label}
              </button>
            );
            return (
              <article key={l.operation_id} className="delivery-link">
                <h4>
                  {d.label} · {l.requirement_id}
                </h4>
                {l.external_url && (
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    href={l.external_url}
                  >
                    {l.external_key}
                  </a>
                )}{" "}
                {l.external_status} · {l.job}
                <p>
                  Last verified{" "}
                  {l.verified
                    ? new Date(l.verified * 1000).toLocaleString()
                    : "never"}
                </p>
                {["queued", "sending"].includes(l.job) && (
                  <p>Status read pending.</p>
                )}
                {["retryable", "failed"].includes(l.job) && (
                  <p>
                    {data.scheduler && l.due
                      ? "Next automatic read " +
                        new Date(l.due * 1000).toLocaleString()
                      : "Automatic sync is off. Use Sync status."}
                  </p>
                )}
                {l.drift && (
                  <p>
                    Approval changed. Review the original link before acting.{" "}
                    {button(
                      "Record review",
                      "review",
                      data.permissions.publish,
                    )}
                  </p>
                )}
                {l.external_key
                  ? button("Sync status", "sync", data.permissions.sync)
                  : l.job === "uncertain"
                    ? button("Reconcile", "reconcile", data.permissions.publish)
                    : ["retryable", "queued"].includes(l.job) &&
                      button(
                        "Retry delivery",
                        "retry",
                        !!password && data.permissions.publish,
                      )}
              </article>
            );
          })}
          <button type="button" onClick={() => act(() => reload())}>
            Refresh delivery
          </button>
          {data.next && (
            <button type="button" onClick={() => act(() => reload(data.next!))}>
              More links
            </button>
          )}
          <details className="delivery-history">
            <summary>Recent delivery history</summary>
            {data.events.map((x, i) => (
              <p key={i}>
                {new Date(x.at * 1000).toLocaleString()} · {x.action}{" "}
                {x.previous} → {x.status} {x.operation_id}
              </p>
            ))}
          </details>
        </fieldset>
      )}
    </section>
  );
}
