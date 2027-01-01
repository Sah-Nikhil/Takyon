/**
 * Awake's half of the browser build. Holds nothing awake: what Windows does is
 * answered in `src-tauri/tests/awake.rs`, never here.
 *
 * `?awake=on` or `?awake=timed` opens with a session running;
 * `?awakerefuse=1` makes Windows refuse every start.
 */

import type { AwakeView, Entry } from "@takyon/shared";

export const AWAKE_COMMAND_FIXTURE: Entry = {
  id: "command:keep-awake",
  title: "Keep Awake",
  subtitle: "Takyon",
  kind: "command",
  score: 690,
  actions: ["open_command"],
};

/** A narrower net than Rust's ranking, so earlier baselines keep their rows. */
export function awakeCommands(q: string): Entry[] {
  return /awake/i.test(q) ? [AWAKE_COMMAND_FIXTURE] : [];
}

/** `parse`: `api.mock.ts`'s reading of a length. Rust's is `awake::session`. */
export function awakeMock(parse: (text: string) => number) {
  const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const mode = params.get("awake");
  const refuses = params.get("awakerefuse") === "1";
  const listeners = new Set<(view: AwakeView) => void>();
  let view: AwakeView = {
    on: mode === "on" || mode === "timed",
    screen: false,
    ...(mode === "timed" ? { endsAt: Date.now() + 119 * 60_000 + 32_000 } : {}),
  };

  const set = (next: AwakeView) => {
    view = next;
    for (const cb of listeners) cb(view);
    return view;
  };
  const deadline = (text: string) => (text.trim() ? Date.now() + parse(text) : null);

  return {
    awakeView: async () => view,
    awakeDeadline: async (text: string) => deadline(text),
    awakeStart: async (text: string) => {
      const endsAt = deadline(text);
      if (refuses) throw "Windows refused to keep this PC awake.";
      return set({ on: true, screen: view.screen, ...(endsAt === null ? {} : { endsAt }) });
    },
    awakeStop: async () => set({ on: false, screen: view.screen }),
    awakeSetScreen: async (screen: boolean) => set({ ...view, screen }),
    onAwake: (cb: (view: AwakeView) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
