import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_HOTKEY, FORMATS, OFF, hotkeyNote, hotkeyOptions } from "./picker";

const rust = (file: string) =>
  readFileSync(new URL(`../../src-tauri/src/picker/${file}`, import.meta.url), "utf8");

test("v0_19 Off is offered last, after every shortcut Rust offers", () => {
  expect(hotkeyOptions(["Win+Shift+C", "Ctrl+Alt+C"])).toEqual([
    { value: "Win+Shift+C", label: "Win + Shift + C" },
    { value: "Ctrl+Alt+C", label: "Ctrl + Alt + C" },
    { value: OFF, label: "Off" },
  ]);
});

test("v0_19 with nothing bound the row points at the Command", () => {
  const bound = { hotkey: DEFAULT_HOTKEY, registered: true };
  expect(hotkeyNote(bound)).toContain("Click to copy");
  expect(hotkeyNote({ hotkey: OFF, registered: false })).toContain("Pick Color");
  expect(hotkeyNote({ ...bound, registered: false, error: "taken" })).toContain("Pick Color");
  // Another chord was refused and this one still works.
  expect(hotkeyNote({ ...bound, error: "taken" })).toContain("Click to copy");
});

test("v0_19 the default shortcut is the one Rust registers", () => {
  expect(rust("hotkey.rs")).toContain(`DEFAULT: &str = "${DEFAULT_HOTKEY}"`);
});

test("v0_19 every format offered is one Rust can write", () => {
  for (const { value } of FORMATS) expect(rust("color.rs")).toContain(`=> "${value}"`);
  expect(FORMATS).toHaveLength(4);
});
