import { expect, test } from "@playwright/test";

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`landing headings reveal completely at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/landing-template/index.html");
    const hero = page.locator("#hero-title .scroll-word");
    await expect(hero.first()).toBeVisible();
    await expect.poll(() => hero.evaluateAll(words => words.every(word => getComputedStyle(word).getPropertyValue("--word-fill") === "100.0%"))).toBe(true);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = "auto"; window.scrollTo(0, document.documentElement.scrollHeight); });
    const footer = page.locator(".footer-main h2 .scroll-word");
    await expect.poll(() => footer.evaluateAll(words => words.length > 0 && words.every(word => getComputedStyle(word).getPropertyValue("--word-fill") === "100.0%"))).toBe(true);
    await expect.poll(() => page.locator(".scroll-word").evaluateAll(words => words.every(word => getComputedStyle(word).getPropertyValue("--word-fill") === "100.0%"))).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("reduced motion leaves every heading readable without scrolling", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/landing-template/index.html");
  await expect.poll(() => page.locator(".scroll-word").evaluateAll(words => words.length > 0 && words.every(word => getComputedStyle(word).clipPath === "none"))).toBe(true);
});

test("the hero and footer remain readable without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:3010/landing-template/index.html");
  await expect(page.locator("#hero-title")).toBeVisible();
  await page.locator(".footer-main h2").scrollIntoViewIfNeeded();
  await expect(page.locator(".footer-main h2")).toBeVisible();
  await context.close();
});
