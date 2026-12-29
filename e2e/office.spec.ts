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
