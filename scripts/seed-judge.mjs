#!/usr/bin/env node
/**
 * Provision the isolated Round 3 judge workspace through the public APIs.
 *
 * Operator-only. Run it against a disposable local Worker/D1:
 *   node scripts/seed-judge.mjs --url http://127.0.0.1:8787
 *
 * It creates one account, one synthetic commerce project, a second source with
 * conflicting statements, approved decisions, criteria, an artifact, an analysis
 * run and history. Credentials go to an ignored local file, never to git or chat.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
function arg(name, fallback = "") {
  const index = args.indexOf("--" + name);
  return index >= 0 ? args[index + 1] : fallback;
}
const base = (arg("url", process.env.BRIEFREADY_URL || "http://127.0.0.1:8787")).replace(/\/$/, "");
const handle = arg("handle", process.env.JUDGE_HANDLE || "judge");
const credentialsPath = resolve(arg("credentials", "Siddharth/judge-credentials.local.txt"));
const previous = existsSync(credentialsPath) ? readFileSync(credentialsPath, "utf8") : "";
const storedPassword = /^Password:\s*(\S+)$/m.exec(previous)?.[1] || "";
const password = arg("password", process.env.JUDGE_PASSWORD || storedPassword || "Jr3-" + randomBytes(12).toString("base64url") + "!aA1");

const SOURCE = [
  "We need a commerce platform for our retail brand.",
  "Guests should be able to pay without creating an account.",
  "Refunds are available within 30 days of delivery.",
  "Customers need delivery tracking by email.",
  "We accept card payments through one payment provider.",
  "The storefront must work well on mobile.",
].join(" ");

const POLICY = [
  "Commerce policy note, operations team.",
  "An account is required before payment.",
  "Refunds close after 14 days.",
  "Delivery tracking is sent by SMS.",
].join("\n");

let cookies = "";
let csrf = "";
const origin = new URL(base).origin;
const PUBLIC = new Set([
  "/api/v1/account/signup",
  "/api/v1/account/signin",
  "/api/v1/account/recovery/reset",
]);

function keepCookies(response) {
  const values =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : (response.headers.get("set-cookie") || "").split(/,(?=\s*[^;=]+=)/);
  for (const value of values) {
    const pair = value.split(";")[0].trim();
    if (!pair) continue;
    const name = pair.split("=")[0];
    cookies = cookies
      .split("; ")
      .filter((entry) => entry && !entry.startsWith(name + "="))
      .concat(pair)
      .join("; ");
  }
}

async function api(path, { method = "GET", body, raw = false, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (cookies) requestHeaders.Cookie = cookies;
  if (body !== undefined && !raw) requestHeaders["Content-Type"] = "application/json";
  if (!["GET", "HEAD"].includes(method)) {
    // The Worker refuses cross-origin writes, exactly as a browser would send it.
    requestHeaders.Origin = origin;
    if (!PUBLIC.has(path)) {
      if (!csrf) csrf = (await api("/api/v1/account/csrf")).token;
      requestHeaders["X-CSRF-Token"] = csrf;
    }
  }
  const response = await fetch(base + path, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  keepCookies(response);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (!response.ok) {
    const error = Error(
      `${method} ${path} → ${response.status} ${data?.detail || data?.message || text || ""}`,
    );
    error.status = response.status;
    throw error;
  }
  return data;
}

function findRow(rows, pattern) {
  return rows.find((row) => pattern.test(`${row.id} ${row.title} ${row.question}`));
}

async function main() {
  let signedIn;
  try {
    signedIn = await api("/api/v1/account/signup", { method: "POST", body: { handle, password } });
    console.log("created account", signedIn.handle);
  } catch (error) {
    if (error.status !== 409) throw error;
    signedIn = await api("/api/v1/account/signin", { method: "POST", body: { handle, password } });
    console.log("signed in to existing account", signedIn.handle);
  }
  csrf = "";

  let project = await api("/api/projects", {
    method: "POST",
    body: {
      name: "Commerce platform",
      project_type: "E-commerce",
      use_groq: false,
      allow_local_fallback: true,
      source: SOURCE,
    },
  });
  const token = project.token;
  console.log("created project", token, "·", project.rows.length, "decisions");

  await api(
    `/api/v1/projects/${encodeURIComponent(token)}/sources?filename=commerce-policy.md&label=Commerce%20policy&revision=${project.revision}`,
    {
      method: "POST",
      raw: true,
      headers: { "Content-Type": "application/octet-stream" },
      body: POLICY,
    },
  );
  console.log("uploaded conflicting policy source");

  const decisions = [];
  const approve = async (id, pattern, answer, owner) => {
    const row =
      project.rows.find((candidate) => candidate.id === id) ||
      project.allRows.find((candidate) => candidate.id === id) ||
      findRow(project.rows, pattern);
    if (!row) {
      console.log("skip missing topic", id);
      return;
    }
    if (row.lifecycle === "Confirmed") return;
    project = await api(`/api/projects/${encodeURIComponent(token)}/${encodeURIComponent(row.id)}`, {
      method: "PUT",
      body: { answer, owner, origin: "Human approval", revision: project.revision },
    });
    decisions.push({ id: row.id, title: row.title, answer });
    console.log("approved", row.id);
  };
  await approve("checkout", /account|checkout/i, "Guest checkout. Shoppers pay without an account; order lookup uses a signed receipt link.", "Commerce lead");
  await approve("refunds", /refund/i, "Refunds within 30 days of delivery.", "Customer operations");
  await approve("orders", /deliver|track|order/i, "Delivery tracking is emailed when the parcel leaves the warehouse.", "Logistics lead");
  await approve("payment", /payment|provider|card/i, "One card payment provider for the first release.", "Finance lead");

  const confirmed = project.rows.filter((row) => row.lifecycle === "Confirmed");
  const primary = confirmed[0] || project.rows[0];

  async function entry(value, fields) {
    project = await api(`/api/projects/${encodeURIComponent(token)}/work/entry`, {
      method: "POST",
      body: { revision: project.revision, key: "", value, fields },
    });
  }
  if (primary) {
    await entry("Guest checkout completes without an account", {
      kind: "Criterion",
      related: primary.id,
      state: "Confirmed",
      target: "Checkout end-to-end test",
      review: "QA lead",
    });
    await entry("Guest orders can use a signed order lookup link", {
      kind: "Criterion",
      related: primary.id,
      state: "Confirmed",
      target: "Receipt link test",
      review: "QA lead",
    });
  }
  const refund = project.allRows.find((row) => row.id === "refunds") || findRow(project.allRows, /refund/i);
  if (refund) {
    await entry("Refund window and delivery evidence are recorded", {
      kind: "Criterion",
      related: refund.id,
      state: "Confirmed",
      target: "Refund policy review",
      review: "Customer operations",
    });
  }
  const orders = project.allRows.find((row) => row.id === "orders") || findRow(project.allRows, /order|deliver/i);
  if (orders) {
    await entry("Tracking email is sent for every dispatched parcel", {
      kind: "Criterion",
      related: orders.id,
      state: "Confirmed",
      target: "Dispatch notification test",
      review: "Logistics lead",
    });
  }
  await entry("The payment provider is not chosen until finance signs the contract", {
    kind: "Assumption",
    owner: "Finance lead",
    state: "Proposed",
    reason: "The request names one provider but no commercial agreement is recorded.",
  });

  const artifact = await api(`/api/v1/projects/${encodeURIComponent(token)}/studio/artifacts`, {
    method: "POST",
    body: {
      kind: "Requirements specification",
      title: "Commerce platform — requirements",
      requirements: confirmed.map((row) => row.id).slice(0, 6),
      notes: "Synthetic judge sample. Generated from approved decisions only.",
    },
  });
  console.log("generated artifact", artifact.id);

  const run = await api(`/api/v1/projects/${encodeURIComponent(token)}/analysis`, {
    method: "POST",
    body: { revision: project.revision, mode: "deterministic" },
  });
  console.log("analysis", run.run.status);

  const latest = await api(`/api/v1/projects/${encodeURIComponent(token)}/analysis/latest`);
  const history = await api(`/api/projects/${encodeURIComponent(token)}/work/history`);

  mkdirSync(dirname(credentialsPath), { recursive: true });
  const stamp = new Date().toISOString();
  const body = [
    "BriefReady · Round 3 judge access",
    "Local disposable workspace. Synthetic data only.",
    "",
    `URL: ${base}/#/login?demo=1`,
    `Handle: ${handle}`,
    `Password: ${password}`,
    "",
    `Project: Commerce platform (${token})`,
    `Confirmed decisions: ${project.rows.filter((row) => row.lifecycle === "Confirmed").length}`,
    `Open decisions: ${project.queue.length}`,
    `Criteria and assumptions: ${project.records.filter((record) => ["Criterion", "Assumption"].includes(record.kind)).length}`,
    `Artifact: ${artifact.id}`,
    `Analysis: ${latest?.run?.status || "none"} · ${latest?.findings?.length || 0} findings`,
    `History events: ${history.events.length}`,
    "",
    "Reset: stop the local Worker, delete the disposable persist directory, apply migrations, run scripts/seed-judge.mjs again.",
    `Created: ${stamp}`,
  ].join("\n") + "\n";
  writeFileSync(credentialsPath, body, { mode: 0o600 });
  chmodSync(credentialsPath, 0o600);
  console.log("wrote", credentialsPath);
  console.log("handle", handle, "· confirmed", body.match(/Confirmed decisions: (\d+)/)[1], "· open", project.queue.length);
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
