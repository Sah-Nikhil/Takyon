import { expect, test, type Page } from "./fixtures";
import { BANNER_MARGIN, EMPTY_HEIGHT, menuHeight, paletteHeight } from "@takyon/shared";

/**
 * v0.20: the Compact window keeps one height while the Palette inside it follows
 * its content, and Rust clips the difference away.
 *
 * So the layout has to hold in a window taller than it. Clipping itself is
 * Win32's and is not reachable here.
 */

type Mock = {
  emitShow: (noFocusSteal?: boolean, settingsRev?: number) => void;
  emitHide: () => void;
  settingsReadCount: () => number;
  setStoredPreference: (patch: Record<string, unknown>) => void;
};

const mock = <T,>(page: Page, run: (m: Mock) => T) =>
  page.evaluate(
    `(${run.toString()})(window.__takyon_mock)`,
  ) as Promise<T>;

/** Taller than any Compact Palette, as the real window is. */
const TALL = 700;

async function open(page: Page, query = "") {
  await page.setViewportSize({ width: 640, height: TALL });
  await page.goto(`/?window=palette${query}`);
  await mock(page, (m) => m.emitShow());
  return page.getByPlaceholder("Search");
}

/**
 * The Palette's own box. Rust keeps `content_height`, which has always been 2px
 * more than an input row draws: too little would cut content off, more is slack.
 */
const fits = async (page: Page, kept: number) => {
  const slack = kept - (await box(page));
  expect(slack).toBeGreaterThanOrEqual(0);
  expect(slack).toBeLessThanOrEqual(2);
};

const box = (page: Page) =>
  page
    .locator("#root > div")
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().height));

test("v0_20 Compact follows its content in a window that is taller", async ({ page }) => {
  const input = await open(page);
  await fits(page, EMPTY_HEIGHT);

  await input.fill("photo");
  await expect(page.getByRole("option")).toHaveCount(1);
  await fits(page, paletteHeight(1));

  await input.fill("");
  await expect(page.getByRole("option")).toHaveCount(0);
  await fits(page, EMPTY_HEIGHT);
});

test("v0_20 the action menu sits inside the part Rust keeps", async ({ page }) => {
  const input = await open(page);
  await input.fill("photo");
  await expect(page.getByRole("option")).toHaveCount(1);
  await input.press("Control+k");

  const menu = page.getByPlaceholder("Search actions");
  await expect(menu).toBeVisible();
  const actions = (await page.getByRole("option").count()) - 1;
  const height = Math.max(paletteHeight(1), menuHeight(actions));
  await fits(page, height);
  const last = await page.getByRole("option").last().boundingBox();
  expect(last!.y + last!.height).toBeLessThanOrEqual(height);
});

test("v0_20 a menu above the hotkey banner leaves the banner its room", async ({ page }) => {
  const input = await open(page, "&hotkey=failed");
  await input.fill("photo");
  await expect(page.getByRole("option")).toHaveCount(1);
  const banner = (await page.getByRole("alert").boundingBox())!.height;
  await input.press("Control+k");
  await expect(page.getByPlaceholder("Search actions")).toBeVisible();
  const actions = (await page.getByRole("option").count()) - 1;
  const want = Math.max(paletteHeight(1), menuHeight(actions)) + banner + BANNER_MARGIN;
  expect(Math.abs((await box(page)) - want)).toBeLessThanOrEqual(1);
});

test("v0_20 a show rereads settings only when one was written", async ({ page }) => {
  await open(page);
  const show = (rev: number) =>
    page.evaluate((r) => {
      const m = (window as unknown as { __takyon_mock: Mock }).__takyon_mock;
      m.emitHide();
      m.emitShow(true, r);
    }, rev);
  const reads = () => mock(page, (m) => m.settingsReadCount());

  await show(5000);
  const before = await reads();
  await show(5000);
  await show(5000);
  await page.waitForTimeout(100);
  expect(await reads()).toBe(before);

  await show(5001);
  await expect.poll(reads).toBe(before + 1);
});

test("v0_20 Expanded still has its first view when nothing was reread", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 520 });
  await page.goto("/?window=palette");
  await mock(page, (m) => m.setStoredPreference({ windowMode: "expanded" }));
  const show = () =>
    page.evaluate(() => {
      const m = (window as unknown as { __takyon_mock: Mock }).__takyon_mock;
      m.emitHide();
      m.emitShow(true, 6000);
    });
  await show();
  await expect(page.getByRole("option").first()).toBeVisible();
  const reads = await mock(page, (m) => m.settingsReadCount());
  await show();
  await expect(page.getByRole("option").first()).toBeVisible();
  expect(await mock(page, (m) => m.settingsReadCount()), "reread after all").toBe(reads);
});
