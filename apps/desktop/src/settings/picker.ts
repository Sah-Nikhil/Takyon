/** The color picker's Settings rows, as data. Wording lives here, tested. */

import type { ColorFormat, PickerSettings } from "@takyon/shared";

/** Match Rust's `picker::hotkey::DEFAULT` and `picker::color::Format`'s. */
export const DEFAULT_HOTKEY = "Win+Shift+C";
export const DEFAULT_FORMAT: ColorFormat = "hex";
export const OFF = "off";

export const FORMATS: { value: ColorFormat; label: string }[] = [
  { value: "hex", label: "Hex" },
  { value: "rgb", label: "RGB" },
  { value: "hsl", label: "HSL" },
  { value: "oklch", label: "OKLCH" },
];

/** The shortcut list: what Rust offers, then Off. */
export function hotkeyOptions(hotkeys: string[]): { value: string; label: string }[] {
  return [
    ...hotkeys.map((h) => ({ value: h, label: h.replace(/\+/g, " + ") })),
    { value: OFF, label: "Off" },
  ];
}

/** What the shortcut row says under its label. */
export function hotkeyNote(s: Pick<PickerSettings, "hotkey" | "registered" | "error">): string {
  // The Command is the way in that always works, so say so when it is the only one.
  if (s.hotkey === OFF || (s.error && !s.registered)) {
    return "Type “Pick Color” in the Palette instead.";
  }
  return "Freezes the screen and magnifies the pixels under the cursor. Click to copy one.";
}
