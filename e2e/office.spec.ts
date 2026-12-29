import { expect, test } from "@playwright/test";

test("dashboard reflects the real unconfigured workspace state", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Namaste! I’m Ananya." })).toBeVisible();
  await expect(page.getByText("Provider setup needed")).toBeVisible();
  await expect(page.getByText("No reports yet.")).toBeVisible();

  await page.getByRole("button", { name: "Social accounts" }).click();
  await expect(page.getByText("Connection setup is not configured in this release.").first()).toBeVisible();
  await expect(page.getByText("Not connected").first()).toBeVisible();
});

test("employee directory stays usable at a mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "AI employees" }).click();

  await expect(page.getByRole("heading", { name: "Good people, clear responsibilities." })).toBeVisible();
  await expect(page.locator(".employee-card")).toHaveCount(10);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("manual tasks persist in the task list and expose their execution history", async ({ page }) => {
  const taskTitle = "E2E manual task record";
  await page.goto("/");
  await page.getByRole("button", { name: "Create a task" }).click();
  await page.getByLabel("Task title").fill(taskTitle);
  await page.getByLabel("Execution mode").selectOption("manual");
  await page.getByRole("button", { name: "Add to task queue" }).click();

  await expect(page.getByText(taskTitle).first()).toBeVisible();
  await page.getByRole("button", { name: `View ${taskTitle} details` }).click();
  await expect(page.getByRole("dialog")).toContainText("MANUAL TASK RECORD");
  await expect(page.getByRole("dialog")).toContainText("EXECUTION HISTORY");
});

test("virtual office renders Ananya's cabin, meeting room, and 9 specialist desks", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Virtual office" }).click();
  await expect(page.getByRole("heading", { name: "Virtual AI Office" })).toBeVisible();
  await expect(page.locator(".desk-card")).toHaveCount(9);
  await page.getByRole("button", { name: "Enter meeting room" }).click();
  await expect(page.getByRole("heading", { name: "AI Meeting Room" })).toBeVisible();
  await page.getByRole("button", { name: "Start live meeting →" }).click();
  await expect(page.getByText("Live Transcript")).toBeVisible();
});

test("content studios, workflow pipeline, and honest analytics work end to end", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Content studios" }).click();
  await expect(page.getByRole("heading", { name: "Content Studios" })).toBeVisible();

  await page.getByRole("tab", { name: "Meera · SEO Studio" }).click();
  await page.getByPlaceholder("35–70 chars recommended").fill("Complete YouTube SEO Tutorial in Hindi for Beginners");
  await page.getByRole("button", { name: "Score metadata" }).click();
  await expect(page.getByText("Search volume, competition, and live rankings are NEVER fabricated")).toBeVisible();

  await page.getByRole("tab", { name: "Rohan · Community Inbox" }).click();
  await page.getByPlaceholder("Comment in English, Hindi, or Hinglish…").fill("Where is my refund? You cheated my UPI payment!");
  await page.getByRole("button", { name: "Classify & draft reply" }).click();
  await expect(page.getByText(/Human approval required \(financial\)/)).toBeVisible();

  await page.getByRole("button", { name: "Workflow" }).click();
  await page.getByPlaceholder("Video or campaign title…").fill("E2E Launch Video");
  await page.getByRole("button", { name: "Create pipeline →" }).click();
  await expect(page.getByText("E2E Launch Video")).toBeVisible();
  await expect(page.locator(".stage-card")).toHaveCount(10);

  await page.getByRole("button", { name: "Analytics" }).click();
  await expect(page.getByText("Unavailable").first()).toBeVisible();
});

