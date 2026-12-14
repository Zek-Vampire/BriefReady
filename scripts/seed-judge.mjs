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
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
function arg(name, fallback = "") {
  const index = args.indexOf("--" + name);
  return index >= 0 ? args[index + 1] : fallback;
}
const target = new URL(arg("url", process.env.BRIEFREADY_URL || "http://127.0.0.1:8787"));
if (target.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) ||
  target.pathname !== "/" || target.username || target.password || target.search || target.hash) {
  throw new Error("The sample seeder requires a local HTTP Worker origin.");
}
const base = target.origin;
const handle = arg("handle", process.env.JUDGE_HANDLE || "sample");
const seedId = createHash("sha256").update(JSON.stringify([base, handle])).digest("hex").slice(0, 12);
const credentialsPath = resolve(arg("credentials", `Siddharth/judge-${seedId}-credentials.local.txt`));
const sampleName = "Commerce platform · Sample v1";
const artifactTitle = "Commerce platform — requirements";
let password;

function writeCredentials(lines = []) {
  const temp = credentialsPath + "." + randomUUID();
  writeFileSync(temp, [
    "BriefReady sample workspace",
    `URL: ${base}/#/login`,
    `Handle: ${handle}`,
    `Password: ${password}`,
    ...lines,
  ].join("\n") + "\n", { mode: 0o600, flag: "wx" });
  renameSync(temp, credentialsPath);
}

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
    redirect: "error",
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

  const projects = await api("/api/v1/account/projects");
  const candidates = projects.filter((item) => item.role === "Owner" && (item.name === sampleName || item.name === "Commerce platform"));
  const existing = [];
  for (const item of candidates) {
    const project = await api(`/api/projects/${encodeURIComponent(item.token)}`);
    if (project.source === SOURCE && project.project_type === "E-commerce") existing.push(project);
  }
  if (existing.length > 1) throw new Error("Multiple matching sample projects exist. This run did not select or remove any of them.");
  let project = existing[0] ?? await api("/api/projects", {
    method: "POST",
    body: {
      name: sampleName,
      project_type: "E-commerce",
      use_groq: false,
      allow_local_fallback: true,
      source: SOURCE,
    },
  });
  const token = project.token;
  const projectPath = `/api/v1/projects/${encodeURIComponent(token)}`;
  console.log(existing.length ? "Resuming sample project." : "Created sample project.");
  writeCredentials([`Project: ${token}`, "Status: Project created"]);

  const sources = await api(projectPath + "/sources");
  const policySources = sources.sources.filter((source) => source.label === "Commerce policy");
  if (policySources.length > 1) throw new Error("Multiple policy sources exist. The sample did not change them.");
  if (policySources.length) {
    const version = policySources[0].current;
    if (!version) throw new Error("The existing policy source is missing its current version.");
    const saved = await api(projectPath + `/sources/${encodeURIComponent(policySources[0].id)}/versions/${encodeURIComponent(version.id)}/text`);
    if (String(saved.text).replaceAll("\r\n", "\n").trim() !== POLICY.trim()) {
      throw new Error("The sample policy differs from the seed text. The existing source was preserved.");
    }
    console.log("Skipped policy upload. The source is already present.");
  } else {
    await api(projectPath + `/sources?filename=commerce-policy.md&label=Commerce%20policy&revision=${project.revision}`, {
      method: "POST",
      raw: true,
      headers: { "Content-Type": "application/octet-stream" },
      body: POLICY,
    });
  }
  project = await api(`/api/projects/${encodeURIComponent(token)}`);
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
    console.log("approved", row.id);
  };
  await approve("checkout", /account|checkout/i, "Guest checkout. Shoppers pay without an account; order lookup uses a signed receipt link.", "Commerce lead");
  await approve("refunds", /refund/i, "Refunds within 30 days of delivery.", "Customer operations");
  await approve("orders", /deliver|track|order/i, "Delivery tracking is emailed when the parcel leaves the warehouse.", "Logistics lead");
  await approve("payment", /payment|provider|card/i, "One card payment provider for the first release.", "Finance lead");

  const confirmed = project.rows.filter((row) => row.lifecycle === "Confirmed");
  const primary = confirmed[0] || project.rows[0];

  async function entry(value, fields) {
    if (project.records.some((record) => record.kind === fields.kind && record.title === value)) return;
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

  let existingArtifact;
  for (let offset = 0; ; offset += 80) {
    const board = await api(projectPath + `/studio?offset=${offset}`);
    existingArtifact = board.items.find((item) => item.kind === "Artifact" && item.body?.title === artifactTitle);
    if (existingArtifact || offset + 80 >= board.total) break;
  }
  const artifact = existingArtifact ?? await api(projectPath + "/studio/artifacts", {
    method: "POST",
    body: {
      kind: "Requirements specification",
      title: artifactTitle,
      requirements: confirmed.map((row) => row.id).slice(0, 6),
      notes: "Synthetic judge sample. Generated from approved decisions only.",
    },
  });
  console.log(existingArtifact ? "Skipped artifact generation. A sample artifact exists." : "Generated sample artifact.");
  let latest = await api(projectPath + "/analysis/latest").catch((error) => {
    if (error.status === 404) return null;
    throw error;
  });
  if (latest?.run?.status !== "succeeded" || latest.stale) {
    latest = await api(projectPath + "/analysis", {
      method: "POST",
      body: { revision: project.revision, mode: "deterministic" },
    });
  }
  if (latest.run?.status !== "succeeded") throw new Error("Sample analysis did not complete.");
  const history = await api(`/api/projects/${encodeURIComponent(token)}/work/history`);
  if (!confirmed.length || !artifact.id || !history.events.length) throw new Error("The sample is incomplete.");
  writeCredentials([
    `Project: ${token}`,
    `Open project: ${base}/#${token}/analysis`,
    "Status: Verified seed",
    `Confirmed decisions: ${confirmed.length}`,
    `Open decisions: ${project.queue.length}`,
    `Artifact: ${artifact.id}`,
    `History events: ${history.events.length}`,
  ]);
  console.log("Sample verified. Credentials stored in", credentialsPath);
}

async function provision() {
  mkdirSync(dirname(credentialsPath), { recursive: true });
  const lock = credentialsPath + ".lock";
  mkdirSync(lock, { mode: 0o700 });
  try {
    const previous = existsSync(credentialsPath) ? readFileSync(credentialsPath, "utf8") : "";
    const priorOrigin = /^URL: (.+)$/m.exec(previous)?.[1];
    const priorHandle = /^Handle: (.+)$/m.exec(previous)?.[1];
    if (previous && (!priorOrigin || new URL(priorOrigin).origin !== base || priorHandle !== handle)) {
      throw new Error("The credential file belongs to a different origin or account.");
    }
    const storedPassword = /^Password: (.+)$/m.exec(previous)?.[1];
    password = arg("password", process.env.JUDGE_PASSWORD || storedPassword || "Sample-" + randomBytes(18).toString("base64url") + "!1");
    if (previous) chmodSync(credentialsPath, 0o600);
    else writeCredentials(["Status: Ready to provision"]);
    await main();
  } finally {
    rmdirSync(lock);
  }
}

provision().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
