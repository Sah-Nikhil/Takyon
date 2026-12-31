import { expect, test } from "bun:test";
import { aheadText, endText } from "./format";

const at = (day: number, h: number, m = 0) => new Date(2026, 0, day, h, m).getTime();

test("v0_19 an end today is a time, and past midnight says tomorrow", () => {
  expect(endText(at(15, 16, 30), at(15, 14, 30))).toMatch(/^until \D*\d+\D30\D*$/);
  expect(endText(at(16, 8), at(15, 14, 30))).toEndWith(" tomorrow");
  expect(endText(at(16, 0), at(15, 23, 59))).toEndWith(" tomorrow");
});

test("v0_19 an end seconds away is not 0 min", () => {
  expect(aheadText(at(15, 14) + 20_000, at(15, 14))).toBe("under 1 min");
  expect(aheadText(at(15, 16, 15), at(15, 14))).toBe("2 h 15 min");
});
