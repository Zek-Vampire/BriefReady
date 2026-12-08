import assert from "node:assert/strict";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";

const browser = await chromium.launch({ channel: "chrome" });
const base = process.env.BRIEFREADY_URL;
if (!base) throw Error("Set BRIEFREADY_URL to an isolated team-mode server");
const errors = [];
const suffix = randomUUID().slice(0, 8);
async function register(handle) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page.getByLabel("Account handle").fill(handle);
  await page.getByLabel("Password (12 characters or more)").fill(randomUUID());
  await page.getByRole("button", { name: "Register", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).waitFor();
  return page;
}
try {
  const owner = await register("owner" + suffix);
  const reviewer = await register("review" + suffix);
  await owner.getByRole("button", { name: "Storefront", exact: true }).click();
  await owner.getByLabel("Use Groq for this project").uncheck();
  await owner.getByRole("button", { name: "Analyse request" }).click();
  await owner
    .getByRole("navigation")
    .getByRole("button", { name: "Project workbench" })
    .click();
  await owner
    .getByRole("button", { name: "Explore possible interpretations" })
    .click();
  await owner.getByRole("checkbox").first().check();
  await owner
    .getByLabel("Selection, refinements or reason to reject")
    .fill("Start with the customer portal.");
  await owner
    .getByRole("button", { name: "Save discovery decision for review" })
    .click();
  await owner
    .getByRole("button", { name: "Collaboration", exact: true })
    .click();
  await owner
    .getByLabel("Registered account to invite")
    .fill("review" + suffix);
  await owner.getByRole("button", { name: "Create invitation" }).click();
  const code = await owner.getByLabel("One-time invitation code").inputValue();
  await reviewer
    .getByRole("navigation")
    .getByRole("button", { name: "Project library" })
    .click();
  await reviewer.getByText("Join an invited project", { exact: true }).click();
  await reviewer.getByLabel("Invitation code", { exact: true }).fill(code);
  await reviewer.getByRole("button", { name: "Accept invitation" }).click();
  await owner
    .getByLabel("Review rationale")
    .first()
    .fill("Please review the proposed scope.");
  await owner
    .getByRole("button", { name: "Submit for review" })
    .first()
    .click();
  await owner.getByText("submitted", { exact: true }).first().waitFor();
  await reviewer.reload();
  await reviewer
    .getByRole("button", { name: "Collaboration", exact: true })
    .click();
  await reviewer
    .getByLabel("Review rationale")
    .first()
    .fill("Scope fits the launch.");
  await reviewer.getByRole("button", { name: "Approve version" }).click();
  await reviewer.getByText("approved", { exact: true }).first().waitFor();
  await owner.reload();
  await owner.getByRole("button", { name: "Activity", exact: true }).click();
  await owner.getByRole("button", { name: "Mark read" }).first().click();
  assert.deepEqual(errors, []);
  console.log(
    "Verified two account registrations, project discovery, invitation, review, approval and notification with separate browser sessions.",
  );
} finally {
  await browser.close();
}
