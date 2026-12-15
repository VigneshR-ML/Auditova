import { expect, test } from "@playwright/test";

test("public landing presents the sample report, citations, and waitlist", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Stress-test your startup idea/i }),
  ).toBeVisible();
  await expect(page.locator("#sample-verdict")).toBeVisible();
  await expect(page.locator(".lp-report")).toContainText("CASE PC-0217");
  expect(await page.locator(".lp-coverage-card").count()).toBeGreaterThanOrEqual(2);
  await expect(page.locator("#waitlist")).toBeVisible();
});

test("hero CTAs scroll to sample verdict and waitlist", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Inspect sample verdict/i }).click();
  await expect(page.locator("#sample-verdict")).toBeInViewport();
  await page.getByRole("button", { name: /Join early-access waitlist/i }).click();
  await expect(page.locator("#waitlist")).toBeInViewport();
});

test("sign in action opens the sign in view", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Return to your docket." })).toBeVisible();
});
