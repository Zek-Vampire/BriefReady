import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 860 },
      reducedMotion: width === 390 ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(10000);
    const exceptions = [];
    page.on("pageerror", (err) => exceptions.push(err.message));
    const nav = async (name) => {
      if (width === 390)
        await page.getByRole("button", { name: "Workspace menu" }).click();
      await page
        .getByRole("navigation")
        .getByRole("button", { name, exact: true })
        .click();
      await page
        .getByRole("heading", { name, exact: true, level: 1 })
        .waitFor();
    };
    await page.goto(process.env.BRIEFREADY_URL || "http://127.0.0.1:8000");
    await page.getByText("Skip to content", {exact:true}).first().waitFor({state:"attached"});
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent),
      "Skip to content",
    );
    await page.keyboard.press("Enter");
    await page.getByLabel("Project name (optional)").fill("Clothing launch");
    await page
      .getByLabel("Client request (required)")
      .fill(
        "A modern e-commerce website. 🧵 Customers should track their orders. Users should see their purchase status. Use Razorpay. Launch by the end of next month. We might introduce subscriptions later.",
      );
    await page.getByLabel("Use Groq for this project").uncheck();
    await page.getByRole("button", { name: "Analyse request" }).click();
    await page.getByLabel("Search evidence").fill("tracking");
    assert.match(await page.locator("mark").innerText(), /track/);
    await page
      .getByRole("button", {
        name: "Separate this evidence into a requirement",
      })
      .click();
    await page
      .getByRole("button", { name: "Review decisions", exact: true })
      .click();
    await page.getByLabel("Paste the client’s reply").fill("Use Stripe.");
    await page.getByRole("button", { name: "Interpret response" }).click();
    await page.getByRole("button", { name: "Approve update" }).click();
    await page.locator(".ledger .badge.confirmed").waitFor();
    await nav("Scope decisions");
    await page.getByRole("button", { name: "Add assumption" }).click();
    await page
      .getByLabel("Description (required)")
      .fill("Photographs will be supplied at kickoff.");
    await page.getByRole("button", { name: "Save record" }).click();
    await page
      .getByRole("heading", {
        name: "Photographs will be supplied at kickoff.",
      })
      .waitFor();
    await nav("Deliverables");
    await page.getByRole("button", { name: "Suggest components" }).click();
    await page.locator(".ledger").first().waitFor();
    await page.getByRole("button", { name: /^Responsibility / }).click();
    await page.getByRole("button", { name: "Add responsibility" }).click();
    await page.getByLabel("Description (required)").fill("Storefront handoff");
    await page.getByLabel("Implementation owner").fill("Developer");
    await page.getByLabel("Approver", { exact: true }).fill("Client");
    await page.getByRole("button", { name: "Save record" }).click();
    assert.match(
      await page
        .getByRole("table", { name: "Responsibility matrix" })
        .innerText(),
      /Developer/,
    );
    await nav("Acceptance");
    await page.getByRole("button", { name: "Suggest criteria" }).click();
    await page.locator(".ledger").first().waitFor();
    await nav("Compiled brief");
    await page
      .getByLabel("Editable handoff")
      .fill("Reviewed handoff from session one.");
    await page.getByText("Saved", { exact: true }).waitFor();
    await page.reload();
    assert.equal(
      await page.getByLabel("Editable handoff").inputValue(),
      "Reviewed handoff from session one.",
    );
    await nav("Project history");
    await page.getByLabel("Snapshot name").fill("Review one");
    await page.getByRole("button", { name: "Save snapshot" }).click();
    await page.getByLabel("Compare snapshot").selectOption({ index: 1 });
    await page
      .getByRole("heading", { name: "Saved brief", exact: true })
      .waitFor();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Restore snapshot" }).click();
    await page
      .getByText(/Restored snapshot/)
      .first()
      .waitFor();
    await nav("Project library");
    await page.getByRole("button", { name: /Clothing launch/ }).click();
    await page
      .getByRole("heading", { name: "Evidence explorer", level: 1 })
      .waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.deepEqual(exceptions, []);
    await page.close();
    console.log(
      "Verified project, evidence, response, registers, deliverables, acceptance, autosave, snapshots and library at " +
        width +
        "px.",
    );
  }
} finally {
  await browser.close();
}
