/** Awake's words. Pure, so `bun test` covers them without a DOM. */

import { lengthText, untilText } from "../focus/format";

/** What each row of the chooser sends to Rust: the text a user could type. */
export const PRESETS = [
  { text: "", title: "Until turned off" },
  { text: "30m", title: "30 min", ms: 30 * 60_000 },
  { text: "1h", title: "1 h", ms: 60 * 60_000 },
  { text: "2h", title: "2 h", ms: 120 * 60_000 },
  { text: "4h", title: "4 h", ms: 240 * 60_000 },
] as const;

/** "until 4:30 PM", or "until 8:00 AM tomorrow" once midnight is between. */
export function endText(endsAt: number, now: number): string {
  const sameDay = new Date(endsAt).toDateString() === new Date(now).toDateString();
  return `until ${untilText(endsAt)}${sameDay ? "" : " tomorrow"}`;
}

/** How far off an end is, for the typed row: "45 min", never "0 min". */
export function aheadText(endsAt: number, now: number): string {
  const ms = endsAt - now;
  return ms < 60_000 ? "under 1 min" : lengthText(ms);
}
