import { expect, test } from "@playwright/test";

const landing = (page: import("@playwright/test").Page) =>
  page.frameLocator('iframe[title="Auditova — evidence, research, and decisions"]');

test("public landing presents the sample report and source registry", async ({ page }) => {
  await page.goto("/");
  const frame = landing(page);
  await expect(frame.getByRole("heading", { name: /Before you build it/ })).toBeVisible();
  await expect(frame.locator(".workspace-preview")).toBeVisible();
  await expect(frame.locator(".confidence-value")).toHaveText("83%");
  await expect(frame.locator(".confidence-demo")).toContainText("ILLUSTRATIVE SCORE");
  await expect(frame.locator(".report-sheet")).toHaveCount(3);
  await expect(frame.locator(".registry-card")).toHaveCount(4);
});

test("landing chapters navigate and requested header links are absent", async ({ page }) => {
  await page.goto("/");
  const frame = landing(page);
  const hypothesis = frame.locator(".report-index a").nth(1);
  await hypothesis.focus();
  await page.keyboard.press("Enter");
  await expect(frame.locator("#evidence-panel-1")).toBeInViewport();
  await expect(frame.locator(".desktop-nav")).toHaveCount(0);
  await expect(frame.locator(".site-header .sign-in")).toHaveCount(0);
  await expect(frame.locator(".hero-footnote")).toHaveCount(0);
});

test("embedded sign in action returns to the app route", async ({ page }) => {
  await page.goto("/");
  const frame = landing(page);
  await frame.locator('a[data-app-view="sign-in"]').click();
  await expect(page.getByRole("heading", { name: "Return to your docket." })).toBeVisible();
});

