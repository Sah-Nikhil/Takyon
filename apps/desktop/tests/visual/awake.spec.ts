import { expect, test, type Page } from "./fixtures";
import { AWAKE_VIEW_HEIGHT, EXPANDED_HEIGHT } from "@takyon/shared";

/**
 * v0.19's visual layer: the Awake view and its Settings row. The session is the
 * mock's (`src/awake/mock.ts`); what Windows holds is `src-tauri/tests/awake.rs`.
 * The page clock stands at 14:30 UTC.
 */

type Mock = { emitShow: () => void };

async function open(page: Page, query = "", height = AWAKE_VIEW_HEIGHT) {
  await page.goto(`/?window=palette${query}`);
  await page.evaluate(() => {
    (window as unknown as { __takyon_mock: Mock }).__takyon_mock.emitShow();
  });
  const input = page.getByPlaceholder("Search");
  await input.fill("awake");
  await expect(page.getByRole("option", { name: /Keep Awake/ })).toBeVisible();
  await input.press("Enter");
  await page.setViewportSize({ width: 640, height });
}

const line = (page: Page) => page.getByRole("combobox", { name: "How long to keep awake" });
const turnOff = (page: Page) => page.getByRole("button", { name: "Turn off" });

test("v0_19 Keep Awake opens the chooser with every way to run", async ({ page }) => {
  await open(page);
  await expect(line(page)).toBeFocused();
  await expect(page.getByRole("option")).toHaveCount(5);
  await expect(page.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("option", { name: "2 h" })).toContainText("until 4:30 PM");
  await expect(page).toHaveScreenshot("awake-chooser.png");
});

test("v0_19 Enter keeps awake until turned off, and Enter again turns off", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Enter");
  await expect(turnOff(page)).toBeFocused();
  await expect(page.getByText("until turned off")).toBeVisible();
  await expect(page).toHaveScreenshot("awake-running.png");
  await page.keyboard.press("Enter");
  await expect(line(page)).toBeFocused();
});

test("v0_19 a held Enter starts nothing and ends nothing", async ({ page }) => {
  await open(page);
  await page.keyboard.down("Enter");
  await expect(turnOff(page)).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(turnOff(page)).toBeVisible();
});

test("v0_19 a preset is picked with the arrows and counts down", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByText("1:00:00")).toBeVisible();
  await expect(page.getByText("left · until 3:30 PM")).toBeVisible();
});

test("v0_19 a typed length or time says when it ends before Enter", async ({ page }) => {
  await open(page);
  await line(page).fill("until 5pm");
  const typed = page.getByRole("option");
  await expect(typed).toHaveCount(1);
  await expect(typed).toHaveText(/until 5:00 PM\s*2 h 30 min/);
  await expect(page).toHaveScreenshot("awake-typed.png");
  await line(page).press("Enter");
  await expect(page.getByText("2:30:00")).toBeVisible();
});

test("v0_19 what is not a length says so and Enter does nothing", async ({ page }) => {
  await open(page);
  await line(page).fill("soon");
  await expect(page.getByRole("status")).toHaveText("Not a length or a time");
  await expect(page.getByText("Keep awake", { exact: true })).toHaveCount(0);
  await line(page).press("Enter");
  await expect(turnOff(page)).toHaveCount(0);
  await expect(page).toHaveScreenshot("awake-unreadable.png");
});

test("v0_19 a refusal is shown in words and never as on", async ({ page }) => {
  await open(page, "&awakerefuse=1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Windows refused to keep this PC awake.");
  await expect(turnOff(page)).toHaveCount(0);
  await expect(page).toHaveScreenshot("awake-refused.png");
});

test("v0_19 a running session is there on return, and Change replaces its end", async ({ page }) => {
  await open(page, "&awake=timed");
  await expect(page.getByText("1:59:32")).toBeVisible();
  await expect(page).toHaveScreenshot("awake-timed.png");
  await page.getByRole("button", { name: "Change" }).click();
  await expect(line(page)).toBeFocused();
  // Back one step, not out: the session is still on.
  await page.keyboard.press("Escape");
  await expect(turnOff(page)).toBeFocused();
  await page.getByRole("button", { name: "Change" }).click();
  await page.keyboard.press("Enter");
  await expect(page.getByText("until turned off")).toBeVisible();
});

test("v0_19 the screen switch is reached by Tab and starts nothing", async ({ page }) => {
  await open(page);
  const screen = page.getByRole("switch", { name: "Keep the screen on too" });
  await page.keyboard.press("Tab");
  await expect(screen).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(screen).toHaveAttribute("aria-checked", "true");
  await expect(turnOff(page)).toHaveCount(0);
});

test("v0_19 Escape leaves the view for the search line", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Escape");
  await expect(page.getByPlaceholder("Search")).toHaveValue("");
});

test("v0_19 the view fills an Expanded Palette", async ({ page }) => {
  await open(page, "", EXPANDED_HEIGHT);
  await expect(page).toHaveScreenshot("awake-expanded.png");
});

test("v0_19 Settings finds the screen choice and writes it", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 });
  await page.goto("/?window=settings");
  const screen = page.getByRole("switch", { name: "Keep the screen on too" });
  await expect(screen).toBeEnabled();
  await screen.click();
  await expect(screen).toHaveAttribute("aria-checked", "true");
  await page.getByRole("searchbox").or(page.getByPlaceholder(/search/i)).first().fill("caffeine");
  await expect(page.getByText("Keep the screen on too").first()).toBeVisible();
});
