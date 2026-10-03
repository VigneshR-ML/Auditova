import { expect, test } from "@playwright/test";

test("public landing page presents the evidence-first workflow", async ({ page }) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", {
      name: "Put your idea on trial before you put money into it.",
    }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Open a case" }).first()).toBeVisible();

  // The redesigned page keeps the original claim -> evidence narrative.
  await expect(
    page.getByRole("heading", { name: "An idea is not evidence." }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "From claim to decision." }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Every material claim points back to a source.",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Auditova actively tries to prove you wrong.",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "The report is the beginning of the case.",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "The best workflow is still scattered.",
    }),
  ).toBeVisible();
  await expect(page.locator(".lp-comparison-table tbody tr")).toHaveCount(7);
  await expect(
    page.getByRole("heading", { name: "Coverage is stated. Gaps are visible." }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Public records are released only with owner approval.",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Deeper research, stated plainly." }),
  ).toBeVisible();
});

test("landing page renders verified pricing", async ({ page }) => {
  await page.goto("/");

  const pricing = page.locator(".pricing-cards");
  await expect(pricing.locator(".plan")).toHaveCount(3);
  await expect(pricing.locator(".plan").nth(0)).toContainText("$0");
  await expect(pricing.locator(".plan").nth(1)).toContainText("$19");
  await expect(pricing.locator(".plan").nth(1)).toContainText("RECOMMENDED");
  await expect(pricing.locator(".plan").nth(2)).toContainText("$49");
});

test("landing page uses a single shared header and footer", async ({ page }) => {
  await page.goto("/");

  // AuditovaApp already wraps public pages in PublicHeader/PublicFooter,
  // so the landing page must not render its own duplicates.
  await expect(page.locator("header.public-header")).toHaveCount(1);
  await expect(page.locator("footer.public-footer")).toHaveCount(1);
  await expect(page.locator("header.landing-nav")).toHaveCount(0);
});

test("public navigation is interactive", async ({ page }) => {
  // Guards against a non-hydrated client bundle: DOM-only assertions above would
  // still pass while every button is inert.
  await page.goto("/");

  await page.locator("header.public-header nav button", { hasText: "Pricing" }).click();
  await expect(page.locator("h1")).toHaveText("Limits should be as clear as the evidence.");

  await page.locator("header.public-header nav button", { hasText: "Product" }).click();
  await expect(page.locator("h1")).toHaveText(
    "Put your idea on trial before you put money into it.",
  );
});

test("landing page does not overflow horizontally", async ({ page }) => {
  await page.goto("/");

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("competitor comparison stays contained on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");

  const comparison = page.locator(".lp-comparison-scroll");
  await expect(comparison).toBeVisible();
  await expect(comparison.locator(".lp-comparison-table")).toContainText("Skoora");

  const dimensions = await comparison.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth);

  const documentOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(documentOverflow).toBeLessThanOrEqual(1);
});

test("waitlist submits consent and an idempotency key", async ({ page }) => {
  let requestBody: unknown;
  let idempotencyKey = "";
  await page.route("**/api/public/waitlist", async (route) => {
    requestBody = route.request().postDataJSON();
    idempotencyKey = route.request().headers()["idempotency-key"] ?? "";
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: { accepted: true } }),
    });
  });

  await page.goto("/#waitlist");
  const form = page.locator("form.lp-waitlist-form");
  await form.getByLabel("Email address").fill("founder@example.com");
  await form.getByLabel(/What would you put on trial/).fill("A research workflow");
  await form.getByLabel(/I agree that Auditova may email me/).check();
  await form.getByRole("button", { name: "Join waitlist" }).click();

  await expect(form.getByRole("status")).toContainText("You are on the waitlist");
  expect(requestBody).toEqual({
    email: "founder@example.com",
    useCase: "A research workflow",
    consent: true,
    source: "landing",
  });
  expect(idempotencyKey).toMatch(/^[\da-f-]{36}$/);
});

test("footer legal links navigate to real App Router pages", async ({ page }) => {
  await page.goto("/");

  const privacyLink = page.locator("footer.public-footer").getByRole("link", {
    name: "Privacy",
  });
  await expect(privacyLink).toHaveAttribute("href", "/privacy");
  await privacyLink.click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "Privacy, stated plainly." })).toBeVisible();

  await page.getByRole("link", { name: "Terms" }).first().click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("heading", { name: "Terms for a careful beta." })).toBeVisible();

  await page.getByRole("link", { name: "Contact" }).first().click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(page.getByRole("link", { name: "support@auditova.app" }).first()).toBeVisible();
});
