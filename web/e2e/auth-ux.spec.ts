import { expect, test } from "@playwright/test";

async function openSignup(page: import("@playwright/test").Page) {
  await page.goto("/w/_?tab=docket");
  await page.getByRole("button", { name: "Create an account" }).click();
  await expect(page.getByRole("heading", { name: "Open your research docket." })).toBeVisible();
}

test("signup clouds move, can pause, and do not obstruct the form", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openSignup(page);
  const cloud = page.locator(".auth-clouds i").first();
  await expect(cloud).toHaveCSS("animation-name", "auth-cloud-drift");
  const first = await cloud.evaluate((element) => getComputedStyle(element).transform);
  await expect.poll(() => cloud.evaluate((element) => getComputedStyle(element).transform)).not.toBe(first);
  await page.getByRole("button", { name: "Pause clouds" }).click();
  await expect(cloud).toHaveCSS("animation-play-state", "paused");
  await page.getByLabel("Email", { exact: true }).fill("researcher@example.com");
  await page.getByLabel("Password", { exact: true }).fill("example-password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
});

test("signup stays within a phone viewport and respects reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSignup(page);
  await expect(page.locator(".auth-clouds i").first()).toHaveCSS("animation-name", "none");
  await expect(page.getByRole("button", { name: "Pause clouds" })).toBeHidden();
  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflows).toBe(false);
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Return to your docket." })).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).not.toHaveAttribute("minlength");
});
