import { expect, test, type Page } from "./fixtures";
import { paletteHeight, VIEW_HEIGHT } from "@takyon/shared";

/**
 * v0.9's visual layer: the `!s` row, the answer surface, and the key page.
 *
 * TBC-0007's exposure is total — **provider, pages and summariser are fixtures
 * in `api.mock.ts`.** Real responses parse in `search/ddg.rs` and `search/exa.rs`; the real
 * network is `tests/web_search.rs`. This catches whether the surfaces draw.
 */

type Mock = {
  emitShow: () => void;
  setWebKeyStored: (key: string | null) => void;
  failWebSearch: (message: string | null) => void;
  holdSearchAtReading: (on: boolean) => void;
  setIndexing: (on: boolean) => void;
  openedUrls: () => string[];
};

async function open(page: Page, key: string | null = "BSA-test-key-9876") {
  await page.goto("/?window=palette");
  await page.evaluate((stored) => {
    const m = (window as unknown as { __takyon_mock: Mock }).__takyon_mock;
    m.setWebKeyStored(stored);
    m.emitShow();
  }, key);
  return page.getByPlaceholder("Search");
}

const fitTo = (page: Page, rows: number) =>
  page.setViewportSize({ width: 640, height: paletteHeight(rows, true) });

test("!s alone names the provider and says the query will leave", async ({ page }) => {
  const input = await open(page);
  await input.fill("!s");

  await expect(page.getByTestId("web-note")).toHaveText(
    "Exa · your question leaves this machine",
  );
  // No Entries at all: `!s` has nothing to rank.
  await expect(page.getByRole("option")).toHaveCount(0);

  await fitTo(page, 0);
  await expect(page).toHaveScreenshot("palette-web-empty.png");
});

/**
 * The bug this covers: `!s` reserved a status row *and* drew the application
 * walk's notice, so two rows rendered in a window sized for one. The list
 * scrolled, and the scrollbar sat over the message.
 */
test("the bang shows exactly one row, whatever the walk is doing", async ({ page }) => {
  const input = await open(page);
  await page.evaluate(() =>
    (window as unknown as { __takyon_mock: Mock }).__takyon_mock.setIndexing(true),
  );
  await input.fill("!s ferrari in f1");

  await expect(page.getByTestId("web-note")).toBeVisible();
  await expect(page.getByText("Indexing applications…")).toHaveCount(0);

  // One row in a window sized for one, so nothing scrolls and nothing is hidden
  // behind a scrollbar.
  const list = page.locator("[cmdk-list]");
  const overflow = await list.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a typed question offers Enter", async ({ page }) => {
  const input = await open(page);
  await input.fill("!s ferrari in f1");

  await expect(page.getByTestId("web-note")).toHaveText(
    "Search the web with Exa — press Enter",
  );
  await expect(page.getByText("Search", { exact: true })).toBeVisible();

  await fitTo(page, 0);
  await expect(page).toHaveScreenshot("palette-web-ready.png");
});

/**
 * The no-key state stopped being a dead end at ADR-0021. A fresh install
 * searches with the keyless provider, so the row names it rather than asking
 * for a key, and Enter works.
 */
test("with no key stored the keyless provider answers", async ({ page }) => {
  const input = await open(page, null);
  await input.fill("!s ferrari in f1");

  const note = page.getByTestId("web-note");
  await expect(note).toHaveText("Search the web with DuckDuckGo — press Enter");
  // Not an alert any more: nothing is wrong and there is nothing to fix.
  await expect(note).not.toHaveAttribute("role", "alert");
  await expect(page.getByText("Search", { exact: true })).toBeVisible();

  await fitTo(page, 0);
  await expect(page).toHaveScreenshot("palette-web-nokey.png");
});

/**
 * Arc Search's middle screen: the pages being read, by host, before a word of
 * the answer exists. This is what tells you whether to trust it.
 */
test("while it reads it names the pages by host", async ({ page }) => {
  const input = await open(page);
  // Held rather than raced: the mock answers in twenty milliseconds.
  await page.evaluate(() =>
    (window as unknown as { __takyon_mock: Mock }).__takyon_mock.holdSearchAtReading(true),
  );
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s what happened in the chiefs game");
  await input.press("Enter");

  const reading = page.getByTestId("reading");
  await expect(reading).toContainText("Reading 6 web pages");
  await expect(reading).toContainText("espn.com");
  // The host, not the URL, and `www.` is dropped: it is noise on every row.
  await expect(reading).toContainText("theguardian.com");
  await expect(reading).not.toContainText("https://");
  await expect(page.getByRole("status")).toHaveText("Reading 6 web pages");

  await expect(page).toHaveScreenshot("palette-web-reading.png");
});

test("the answer is a headline and labelled findings, with its sources", async ({ page }) => {
  const input = await open(page);
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s what happened in the chiefs game");
  await input.press("Enter");

  // The header is the outbound state: warm, and in words (v0.9 task 7).
  await expect(page.getByTestId("outbound")).toHaveText("Left this machine · Exa");

  const findings = page.getByTestId("findings");
  // Level 2 specifically: since v0.10 an answer also carries `##` section
  // headings, and a bare heading role matches those too.
  await expect(findings.getByRole("heading", { level: 2 })).toHaveText(
    "Chiefs beat the Ravens to reach the Super Bowl",
  );
  await expect(findings).toContainText("Final score");
  await expect(findings).toContainText("Kansas City 17, Baltimore 10, at Baltimore.");
  // Reading across sources rather than summarising each: a disagreement between
  // two of them is a finding of its own.
  await expect(findings).toContainText("Sources disagree");
  // The citation numbers are gone from the prose and are buttons instead.
  await expect(findings).not.toContainText("[1][3]");
  await expect(findings.getByRole("button", { name: /^Source 1:/ })).toBeVisible();

  // The reading list has given way to the answer, and the sources sit below it.
  await expect(page.getByTestId("reading")).toHaveCount(0);
  await expect(page.getByTestId("sources")).toBeVisible();
  // The card strip Arc puts under the first group (ADR-0022).
  await expect(page.getByTestId("source-cards")).toBeVisible();

  // Wait for the terminal state before the shot. Without this the screenshot is
  // taken part-way through the stream, and which part varies per run — the flake
  // that made this the one test nobody trusted.
  await expect(page.getByRole("status")).toHaveText("Answered");
  await expect(page).toHaveScreenshot("palette-web-answered.png");
});

/** A citation inside a finding opens the source it points at. */
test("a citation opens its own source", async ({ page }) => {
  const input = await open(page);
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s what happened in the chiefs game");
  await input.press("Enter");
  await page.getByTestId("findings").getByRole("button", { name: /^Source 4:/ }).click();

  const opened = await page.evaluate(() =>
    (window as unknown as { __takyon_mock: Mock }).__takyon_mock.openedUrls(),
  );
  expect(opened).toContain("https://usatoday.com/sports/kelce");
});

/** A source row opens its URL, which is the only thing the list is for. */
test("a source opens in the browser", async ({ page }) => {
  const input = await open(page);
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s what happened in the chiefs game");
  await input.press("Enter");
  await page.getByTestId("sources").getByRole("button", { name: /Chiefs beat Ravens/ }).click();

  const opened = await page.evaluate(() =>
    (window as unknown as { __takyon_mock: Mock }).__takyon_mock.openedUrls(),
  );
  expect(opened).toContain("https://espn.com/nfl/recap");
});

/**
 * A failure is shown in the words it arrived in. Rust's sentences carry the fix,
 * and replacing them with a generic one is how a fixable state becomes a dead end.
 */
test("a failed search says why in its own words", async ({ page }) => {
  const input = await open(page);
  await page.evaluate(() =>
    (window as unknown as { __takyon_mock: Mock }).__takyon_mock.failWebSearch(
      "Exa is rate limiting. Wait a moment and ask again.",
    ),
  );
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s ferrari in f1");
  await input.press("Enter");

  await expect(page.getByRole("alert")).toHaveText(
    "Exa is rate limiting. Wait a moment and ask again.",
  );
  await expect(page).toHaveScreenshot("palette-web-failed.png");
});

/**
 * The answer has no input, so focus sits on `body` after the window is
 * refocused or a click lands on plain text. Escape still goes back one step to
 * the root Palette rather than doing nothing or dismissing the window.
 */
test("Escape goes back from an answer even with focus on the page body", async ({ page }) => {
  const input = await open(page);
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s what happened in the chiefs game");
  await input.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Answered");

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.keyboard.press("Escape");

  await expect(page.getByTestId("findings")).toHaveCount(0);
  await expect(page.getByPlaceholder("Search")).toBeVisible();
  await expect(page.getByPlaceholder("Search")).toHaveValue("");
});

/**
 * ADR-0042 as amended: `!s` keeps its own click-away setting, off by default,
 * while `!c` keeps its default-on setting. Footers state only what applies.
 */
test("a search answer does not stay open by default, and Settings can pin it", async ({ page }) => {
  const input = await open(page);
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s ferrari in f1");
  await input.press("Enter");
  await expect(page.getByText("Esc to go back", { exact: true })).toBeVisible();
  await expect(page.getByText(/Stays open when you click away/)).toHaveCount(0);

  await page.setViewportSize({ width: 880, height: 620 });
  await page.goto("/?window=settings");
  await page.getByRole("button", { name: "Web Search" }).click();
  const pin = page.getByRole("switch", { name: "Keep search answers open when you click away" });
  await expect(pin).not.toBeChecked();
  await pin.click();
  await expect(pin).toBeChecked();

  // `!c`'s own switch is untouched by the search one.
  await page.getByRole("button", { name: "Agents", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: "Keep answers open when you click away" }),
  ).toBeChecked();
});

/** Pinned by the user, a search answer says so, as a `!c` answer does. */
test("a pinned search answer says it stays open", async ({ page }) => {
  await page.goto("/?window=palette");
  await page.evaluate(() => {
    const m = (window as unknown as {
      __takyon_mock: Mock & { setStoredPreference: (p: { pinSearch: boolean }) => void };
    }).__takyon_mock;
    m.setStoredPreference({ pinSearch: true });
    m.emitShow();
  });
  const input = page.getByPlaceholder("Search");
  await page.setViewportSize({ width: 640, height: VIEW_HEIGHT });
  await input.fill("!s ferrari in f1");
  await input.press("Enter");
  await expect(page.getByText("Stays open when you click away · Esc to go back")).toBeVisible();
});

test.describe("the Web Search settings page", () => {
  test.use({ viewport: { width: 880, height: 620 } });

  test("with no key it explains what !s does without one", async ({ page }) => {
    await page.goto("/?window=settings");
    await page.evaluate(() =>
      (window as unknown as { __takyon_mock: Mock }).__takyon_mock.setWebKeyStored(null),
    );
    await page.getByRole("button", { name: "Web Search" }).click();

    await expect(page.getByText(/Without one, !s searches with DuckDuckGo/)).toBeVisible();
    await expect(page.getByLabel("Exa key")).toHaveAttribute("type", "password");
    await expect(page).toHaveScreenshot("settings-web-search.png");
  });

  test("a stored key is shown as its last four characters and nothing more", async ({ page }) => {
    await page.goto("/?window=settings");
    await page.getByRole("button", { name: "Web Search" }).click();

    await page.getByLabel("Exa key").fill("exa-secret-value-4321");
    await page.getByRole("button", { name: "Save" }).click();

    await expect(page.getByText(/A key is stored \(…4321\)/)).toBeVisible();
    // The value itself must never come back to the webview.
    await expect(page.getByText("exa-secret-value-4321")).toHaveCount(0);
    await expect(page.getByLabel("Exa key")).toHaveValue("");
    // The anchor settings search scrolls to; it was `brave-key-clear` until d0.11.10.
    await expect(page.locator("#setting-exa-key-clear")).toHaveCount(1);
    await expect(page).toHaveScreenshot("settings-web-search-stored.png");
  });
});
