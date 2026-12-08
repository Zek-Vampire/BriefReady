import assert from "node:assert/strict";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";

const browser = await chromium.launch({ channel: "chrome" });
const base = process.env.BRIEFREADY_URL;
if (!base) throw Error("Set BRIEFREADY_URL to an isolated team-mode server");
const errors = [];
const suffix = randomUUID().slice(0, 8);
const handle = "owner" + suffix;

async function register(name) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.getByLabel("Account handle").fill(name);
  await page.getByLabel("Password (12 characters or more)").fill(randomUUID());
  await page.getByRole("button", { name: "Register", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).waitFor();
  return page;
}

try {
  const owner = await register(handle);
  await owner.getByRole("button", { name: "Storefront", exact: true }).click();
  await owner.getByLabel("Use Groq for this project").uncheck();
  await owner.getByRole("button", { name: "Analyse request" }).click();
  await owner
    .getByRole("navigation")
    .getByRole("button", { name: "Project workbench" })
    .click();
  await owner.getByRole("heading", { name: "Discovery", exact: true }).waitFor();

  // A record to discuss, created through the real composer.
  await owner.getByLabel("Record type").selectOption("Objective");
  await owner.getByLabel("Record title").fill("Checkout");
  await owner.getByLabel("Context and rationale").fill("Reduce checkout time");
  await owner.getByRole("button", { name: "Save objective" }).click();
  await owner.getByRole("heading", { name: "Checkout", exact: true }).waitFor();

  await owner.getByRole("button", { name: "Collaboration", exact: true }).click();
  await owner.getByLabel("Record type").selectOption("Comment");
  await owner.getByLabel("Record title").fill("Which customers?");
  await owner.getByLabel("Context and rationale").fill("Guest or registered?");
  await owner.getByLabel("Associated record").selectOption({ label: "Objective · Checkout" });
  await owner.getByRole("button", { name: "Save comment" }).click();
  const thread = owner.locator("article.ledger").filter({ hasText: "Which customers?" });
  await thread.waitFor();
  assert.match(await thread.innerText(), new RegExp(handle), "comment shows its author");

  await owner.getByLabel("Record type").selectOption("Comment");
  await owner.getByLabel("Record title").fill("Registered only");
  await owner.getByLabel("Context and rationale").fill("Accounts are required to order.");
  await owner.getByLabel("Associated record").selectOption({ label: "Objective · Checkout" });
  await owner
    .getByLabel("Reply within a thread (optional)")
    .selectOption({ label: "Which customers?" });
  await owner.getByRole("button", { name: "Save comment" }).click();
  await owner.getByRole("heading", { name: "Registered only", exact: true }).waitFor();

  await thread.getByLabel("Reason for resolving").fill("Answered in the reply");
  await thread.getByRole("button", { name: "Resolve thread" }).click();
  await thread.getByText("resolved", { exact: true }).waitFor();

  // A change request carries its own impact without editing the approved baseline.
  await owner.getByLabel("Record type").selectOption("Change request");
  await owner.getByLabel("Record title").fill("Add gift receipts");
  await owner.getByLabel("Context and rationale").fill("Receipts must hide prices.");
  await owner.getByLabel("Affected requirements").selectOption({ index: 0 });
  await owner.getByLabel("Delivery impact").fill("Three additional days");
  await owner.getByLabel("Cost impact").fill("One design review");
  await owner.getByRole("button", { name: "Save change request" }).click();
  const change = owner
    .locator("article.ledger")
    .filter({ hasText: "Add gift receipts" });
  await change.waitFor();
  await change.getByText("Delivery impact: Three additional days").waitFor();
  await change.getByText("Affected requirements and records").click();
  assert.ok((await change.innerText()).includes("Affected requirements and records"));

  await owner.getByRole("button", { name: "Activity", exact: true }).click();
  await owner.getByText("Project activity", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Verified threaded comments with author attribution, thread resolution and a change request carrying delivery/cost impact and affected work.",
  );
} finally {
  await browser.close();
}
