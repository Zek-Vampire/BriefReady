import assert from "node:assert/strict";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";

const browser = await chromium.launch({ channel: "chrome" });
const base = process.env.BRIEFREADY_URL;
if (!base) throw Error("Set BRIEFREADY_URL to an isolated team-mode server");
const errors = [];
const page = await browser.newPage();
page.on("pageerror", (e) => errors.push(e.message));

try {
  await page.goto(base);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.getByLabel("Account handle").fill("studio" + randomUUID().slice(0, 8));
  await page.getByLabel("Password (12 characters or more)").fill(randomUUID());
  await page.getByRole("button", { name: "Register", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).waitFor();

  await page.getByRole("button", { name: "Storefront", exact: true }).click();
  await page.getByLabel("Use Groq for this project").uncheck();
  await page.getByRole("button", { name: "Analyse request" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Project workbench" })
    .click();
  await page.getByRole("heading", { name: "Discovery", exact: true }).waitFor();

  // Completeness is computed from what the project actually contains.
  await page.getByText("Requirement completeness", { exact: true }).click();
  await page.getByRole("button", { name: "Assess coverage" }).click();
  await page.getByText(/% of \d+ categories discussed/).waitFor();
  await page.getByText("Gaps", { exact: true }).waitFor();

  // Readiness reports factors and a band, not a bare number.
  await page.getByText("Project readiness", { exact: true }).click();
  await page.getByRole("button", { name: "Assess readiness" }).click();
  await page.getByText(/\/100/).first().waitFor();

  // Source precedence is configuration; with no sources it explains itself.
  await page.getByText("Authoritative source order", { exact: true }).click();
  await page.getByRole("button", { name: "Load source order" }).click();
  await page.getByText("Upload documents first.").waitFor();

  // Refinement shows the proposal and applies only on an explicit click.
  const refine = page
    .locator("details")
    .filter({ hasText: "Refine a requirement" });
  await refine.getByText("Refine a requirement", { exact: true }).click();
  await refine.locator("select").selectOption({ index: 1 });
  await refine.getByRole("button", { name: "Propose wording" }).click();
  await refine.getByText("Proposed", { exact: true }).waitFor();
  const apply = refine.getByRole("button", { name: "Save as unapproved revision" });
  await apply.waitFor();
  assert.equal(await apply.isDisabled(), false, "a changed proposal can be saved");
  await apply.click();
  await refine
    .getByText("Saved as an unapproved revision. It still needs review and approval.")
    .waitFor();

  // The message must match persisted state, not just the UI toast.
  const persisted = await page.evaluate(async () => {
    const projects = await (await fetch("/api/v1/account/projects")).json();
    const project = await (await fetch("/api/projects/" + projects[0].token)).json();
    const row = project.rows.find(
      (entry) => entry.lifecycle === "Unreviewed" && entry.refinement,
    );
    const studio = await (
      await fetch("/api/v1/projects/" + projects[0].token + "/studio")
    ).json();
    return {
      lifecycle: row && row.lifecycle,
      previous: row && row.refinement.previous,
      revision: studio.items.some(
        (item) => item.kind === "Requirement revision" && item.status === "submitted",
      ),
    };
  });
  assert.equal(persisted.lifecycle, "Unreviewed");
  assert.equal(persisted.revision, true, "the refinement is a submitted revision");

  // Traceability lives on the Documents tab.
  await page.getByRole("button", { name: "Documents", exact: true }).first().click();
  await page
    .locator("summary")
    .filter({ hasText: "Traceability matrix" })
    .click();
  await page.getByRole("button", { name: "Build matrix" }).click();
  await page.getByText(/confirmed requirements fully traced/).waitFor();

  assert.deepEqual(errors, []);
  console.log(
    "Verified completeness, readiness, source precedence, refinement with explicit apply and the traceability matrix in the browser.",
  );
} finally {
  await browser.close();
}
