import { test as base } from "@playwright/test";

/**
 * Wall clock every visual spec renders against.
 *
 * Clip rows in `api.mock.ts` are offsets from `Date.now()`, so a baseline that
 * shows a weekday or a timestamp drifts every day. `setFixedTime` pins Date and
 * leaves timers alone, unlike `clock.install`, which stops debounces firing.
 */
export const FIXED_NOW = new Date("2026-01-15T14:30:00Z");

// Playwright's second argument is `use` by convention; named `run` here because
// `react-hooks/rules-of-hooks` reads a bare `use(...)` call as a React hook.
export const test = base.extend({
  page: async ({ page }, run, info) => {
    const refused: string[] = [];
    page.on("requestfailed", (r) => refused.push(`${r.url()}: ${r.failure()?.errorText}`));
    await page.clock.setFixedTime(FIXED_NOW);
    // `goto` resolves on `load`, which on a cold CI Vite can precede `main.tsx`
    // installing the mock: `__takyon_mock` read as undefined once on PR #22.
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const response = await goto(url, options);
      const mounted = (timeout: number) =>
        page.waitForFunction(() => "__takyon_mock" in window, null, { timeout });
      try {
        await mounted(10_000);
      } catch {
        // Once in a few thousand loads a hosted runner gets a blank page: a
        // module never arrived (PR #39). One reload, said aloud. A page that is
        // really broken is blank again and fails here.
        const why = refused.join("; ") || "no request failed";
        info.annotations.push({ type: "blank page, reloaded", description: why });
        console.warn(`[visual] blank page, reloading "${info.title}": ${why}`);
        await page.reload();
        await mounted(15_000);
      }
      return response;
    };
    await run(page);
  },
});

export { expect, type Page } from "@playwright/test";
