/**
 * The IPC contract, mirroring the Rust structs on the other side of the seam.
 *
 * `IMPLEMENTATION_PLAN.md` §8 specifies the full V1 contract — `query`,
 * `activate`, `actions_for`, `index_status`. Only the commands v0.1 actually
 * implements are declared here. Declaring the rest ahead of time would give the
 * contract tests (TBC-0007's answer to fixture drift) nothing to check against,
 * and a type with no Rust behind it is a fixture that can never drift *into*
 * correctness.
 *
 * These types are `camelCase` because the Rust side serialises with
 * `#[serde(rename_all = "camelCase")]`. If a field here is `snake_case`, either
 * this file or that attribute is wrong.
 */

/**
 * The product name, for UI copy only (ADR-0020).
 *
 * **Never key anything off this.** Windows keys off the slug `com.v3sper.takyon`,
 * which reads alike but is a separate literal. A Rust test asserts this string
 * matches `identity::DISPLAY_NAME`.
 */
export const DISPLAY_NAME = "Takyon";

/** Which window a React root is being mounted into. Chosen by `?window=` on the URL. */
export type WindowKind = "palette" | "settings";

/**
 * Why the Palette became visible. The Palette always opens empty (ROADMAP v0.1),
 * so this carries no query — it exists so the bench harness can tell a measured
 * show from an incidental one, and so a debug show can skip the focus rules.
 */
export interface ShowPayload {
  /**
   * Monotonic id for this show, minted in Rust. The frontend echoes it back via
   * `reportFirstPixel` once the frame has actually been presented; Rust owns both
   * timestamps so the two clocks never have to be reconciled.
   */
  showId: number;
  /**
   * True when the window was shown by the debug no-steal-focus path
   * (`TAKYON_NO_FOCUS_STEAL=1`). Dismiss-on-focus-loss is suppressed for these,
   * or inspecting the Palette in devtools destroys it every time.
   */
  noFocusSteal: boolean;
  /** Moves whenever a setting is written. Same number as last time = nothing to reread. */
  settingsRev: number;
  /** The update row for the empty line, read from memory in Rust (ADR-0040). */
  notice?: UpdateNotice;
}

/**
 * `update::Notice`: the Palette's update row. `available` installs on Enter;
 * `whatsNew` opens the installed version's release page.
 */
export type UpdateNotice =
  | { kind: "available"; version: string }
  | { kind: "whatsNew"; version: string; url: string };

/**
 * `update::UpdateCheck`: what an update check found (ADR-0040).
 * `unconfigured` is every build `release.yml` did not sign: no feed, no request.
 */
export type UpdateCheck =
  | { state: "unconfigured" }
  | { state: "current"; version: string }
  | { state: "available"; version: string; notes?: string };

/** `update::UpdateProgress`: Install's progress. `total` is absent when unknown. */
export type UpdateProgress =
  | { phase: "downloading"; downloaded: number; total?: number }
  | { phase: "installing" };

/** Whether the global hotkey is live, and if not, why not. */
export interface HotkeyStatus {
  /** The binding as accelerator text, e.g. `Alt+Space`. */
  accelerator: string;
  registered: boolean;
  /**
   * Present exactly when `registered` is false. A taken hotkey must be reported,
   * never silently swallowed (IMPLEMENTATION_PLAN §7) — this is the string the
   * user is shown.
   */
  error?: string;
}

/** What a picked color is copied as. `picker::color::Format`. */
export type ColorFormat = "hex" | "rgb" | "hsl" | "oklch";

/** `picker::ipc::PickerSettings`: the color picker's shortcut and format. */
export interface PickerSettings {
  /** False where there is no picker (macOS): the rows are not drawn. */
  supported: boolean;
  /** One of `hotkeys`, or `"off"`. */
  hotkey: string;
  hotkeys: string[];
  /** False with no `error` means off, or not asked for yet. */
  registered: boolean;
  /** Why the shortcut was refused. Shown inline, never in a dialog. */
  error?: string;
  format: ColorFormat;
}

/**
 * What the file index can currently promise (§5 task 7).
 *
 * `stale` means events were dropped and a rescan is running, so results may be
 * missing. It must reach the user: an index that quietly misses files teaches
 * them not to trust the feature, which is worse than not having it (ADR-0007).
 */
export type FileIndexState = "ready" | "building" | "stale";

/** The file index's state, plus the numbers TBC-0005's triggers are stated in. */
export interface FileIndexReport {
  state: FileIndexState;
  /** Present only while `state` is `building`. A progress row, not a promise. */
  pct?: number;
  /** Entries in the mapped file. Settings shows this live. */
  entries: number;
  /** Bumped by every rescan, so two results can be told apart. */
  generation: number;
}

/**
 * What an Entry is. Decides its icon fallback and, in Rust, where it sorts: apps
 * always rank above documents (§3).
 *
 * Only `app` is produced at v0.2. The rest are declared so adding one later is a
 * compile error at every site that has to care.
 */
export type EntryKind =
  | "app"
  | "file"
  | "folder"
  | "clip"
  | "calc"
  | "recent"
  | "system"
  | "systemTask"
  | "command";

/**
 * When the calculator is allowed to answer (v0.4).
 *
 * `automatic` matches Raycast: any unambiguous expression answers Bangless.
 * `explicit` answers only input starting with `=`. The spellings are the wire
 * format `sources/calc` parses, so renaming one breaks a saved setting.
 */
export type CalcPolicy = "automatic" | "explicit";

/**
 * Every stored preference a window reads on mount (v0.6).
 *
 * One response rather than one `invoke` per control, because the Palette reads
 * it too and reads it on the startup path. **Autostart is deliberately absent**:
 * the OS owns that answer and it is re-read every mount (ADR-0015).
 */
export interface SettingsSnapshot {
  reduceMotion: boolean;
  calcPolicy: CalcPolicy;
  recents: boolean;
  tray: boolean;
  placement: Placement;
  clipRetention: ClipRetention;
  clipBang: boolean;
  appearance: AppearanceMode;
  /**
   * Which family paints each half (v0.10): two independent choices over one
   * list. Plain strings, not a union — the registry lives in TypeScript, so an
   * id Rust does not recognise falls back in the renderer, not at the seam.
   */
  themeDark: string;
  themeLight: string;
  windowMode: WindowMode;
  uiSize: UiSize;
  /**
   * Whether tapping the Windows key opens the Palette (v0.10). Off by default:
   * it is a keyboard hook, not an accelerator (ADR-0024).
   */
  superHotkey: boolean;
  /**
   * Whether file Entries join Bangless results (v0.7 task 11). Default off —
   * `!e` is the door, this is the setting, and when on they sort below apps.
   */
  filesBangless: boolean;
  /**
   * Whether Windows Search answers for locations outside the indexed roots.
   * Default off: its coverage cannot be relied on and its queries cost 10-72 ms
   * against a 20 ms budget (TBC-0005).
   */
  filesFallback: boolean;
  /**
   * Whether a `!c` answer stays open when you click away (ADR-0042).
   * Default on. The plain list still closes on a click away (ADR-0001).
   */
  pinAnswers: boolean;
  /** Whether a `!s` answer stays open when you click away. Default off. */
  pinSearch: boolean;
  /** Indexed roots, and the names skipped inside them (TBC-0005). */
  filesRoots: string[];
  filesExcludes: string[];
}

/**
 * Appearance (v0.6, renamed at v0.10). `system` follows Windows; the other two
 * override it in both directions, which is what makes it an override.
 *
 * Was `Theme` over `ui.theme`. "Theme" means a palette family since ADR-0023,
 * so the values are unchanged and the migration is a key rename.
 */
export type AppearanceMode = "system" | "light" | "dark";

/**
 * The Palette's two shapes (v0.10).
 *
 * `compact` is TBC-0006's content-sized window: 68px empty, growing to eight
 * rows. `expanded` is a fixed [`EXPANDED_HEIGHT`] window that never resizes on
 * a keystroke, which is what buys headings and a first view.
 */
export type WindowMode = "compact" | "expanded";

/**
 * How tall the Expanded Palette is, logical pixels. Mirrors `EXPANDED_HEIGHT`
 * in `window.rs`; a Rust test asserts they agree.
 *
 * Shorter than [`VIEW_HEIGHT`]: a View is a reading surface and earns its
 * height, Expanded is still a launcher.
 */
export const EXPANDED_HEIGHT = 520;

/**
 * Interface size (v0.6). Applied as a root `zoom`, and **mirrored in Rust**,
 * which scales the Palette's window height by the same percentages. If the two
 * disagree the Palette is exactly the difference too short.
 */
export type UiSize = "small" | "default" | "large";

/**
 * Which monitor the Palette opens on (v0.6).
 *
 * Two pinned choices rather than a monitor list: a saved monitor index is wrong
 * the moment a display is unplugged, and it is wrong silently.
 */
export type Placement = "cursor" | "primary";

/**
 * Where an application was discovered (v0.7).
 *
 * The list groups on it. `commandLine` is the long tail — `a2ping`, `addr2line`,
 * `agentactivationruntimestarter` — real and launchable and never what anyone is
 * scrolling for, which is why it is collapsed by default.
 */
export type AppOrigin = "installed" | "store" | "game" | "commandLine";

/**
 * One application as the Applications page lists it (v0.7).
 *
 * Keyed by application rather than by alias, unlike `AliasRow`: an alias is
 * created *on* an application, so the list has to show the ones without any.
 */
export interface AppAliasRow {
  /** The Entry id. Opaque; the UI passes it back and never parses it. */
  id: string;
  title: string;
  /** Path or store, shown to tell two same-named applications apart. */
  subtitle?: string;
  /**
   * Icon key for `takyon-icon://`, absent where the shell had none. The row
   * draws an initial instead and never waits for one (§6).
   */
  icon?: string;
  /** Which discovery path found it, so the list can group rather than sprawl. */
  origin: AppOrigin;
  /** Every alias pointing here. Usually zero or one; the store allows more. */
  aliases: string[];
}

/** One alias and what it points at, for the Applications page (v0.6). */
export interface AliasRow {
  alias: string;
  /** The target Entry's id. Opaque; the UI never parses it. */
  target: string;
  /**
   * The target's title today. **Absent when the alias outlived its
   * application** — an uninstall, or a rename. The row still lists, so it can
   * be deleted rather than becoming an invisible rule.
   */
  title?: string;
}

/**
 * How long clipboard history is kept (v0.5, ADR-0006).
 *
 * A fixed list, not a duration: expiry **deletes** rather than hides. The
 * spellings are the wire format `clips::Retention` parses, so renaming one
 * resets a saved choice back to the default.
 */
export type ClipRetention = "forever" | "6-months" | "1-month" | "1-week" | "1-day";

/**
 * A full-window surface the Palette navigates into (v0.5).
 *
 * Not a second window: a third WebView2 would cost the login budget and a large
 * share of the 150 MB ceiling. The warm Palette grows, and Escape goes back.
 */
export type ViewKind = "clipboard-history" | "ask" | "web" | "focus" | "awake";

/**
 * How tall a full-window View is, logical pixels. Mirrors `VIEW_HEIGHT` in
 * `window.rs`; a Rust test asserts they agree.
 */
export const VIEW_HEIGHT = 560;

/** How tall the Awake view is in Compact. Mirrors `AWAKE_VIEW_HEIGHT` in `window.rs`. */
export const AWAKE_VIEW_HEIGHT = 404;

/** One clipboard row as the history surface draws it. */
export interface ClipRow {
  id: number;
  /** Unix seconds. The surface groups by day from this. */
  createdAt: number;
  kind: "text" | "image";
  /**
   * The executable that owned the clipboard, or the foreground window when
   * Windows reports no owner. Plaintext, and a known metadata leak (ADR-0008).
   */
  sourceExe?: string;
  /** Characters of the full text, or bytes of the stored PNG for an image. */
  len: number;
  /**
   * One line, capped at 160 characters. **The full content never travels with a
   * list** — a search response would otherwise ship every matching secret into
   * the webview.
   */
  preview: string;
  /** Pixel size, images only (v0.14). */
  width?: number;
  height?: number;
}

/** A single actionable row in the Palette (CONTEXT.md: Entry, never "result"). */
export interface Entry {
  /**
   * Stable across restarts, and the Frecency key from v0.3. Derived from the
   * resolved target path, never from the display name — see `entry.rs`.
   */
  id: string;
  title: string;
  subtitle?: string;
  kind: EntryKind;
  /**
   * An opaque key into the icon blob, **not** a path and not bytes. `api.ts`
   * turns it into a `takyon-icon://` URL for the browser to fetch; the bytes
   * never travel in this response, because doing so would put every icon through
   * the IPC serialiser on every keystroke (`icons.rs`).
   */
  icon?: string;
  score: number;
  /** Ids only. The labels live in Rust's `actions.rs` and arrive via `actionsFor`. */
  actions: string[];
  /**
   * Shown beside the title, and only where two same-named executables disagree
   * about theirs — two Node installs, two R installs. Absent on almost every
   * row: `version.rs` explains why it is not read for everything.
   */
  version?: string;
  /**
   * Labels under a calculation card's halves, in place of `Expression` and
   * `Result`. A time zone answer names both zones in words (v0.17).
   */
  labels?: [string, string];
}

/** One row of the `Ctrl+K` action menu. */
export interface Action {
  id: string;
  label: string;
  /**
   * Accelerator text such as `Ctrl+Enter`, shown in the menu so the shortcut is
   * discoverable rather than folklore (ROADMAP v0.2).
   */
  accelerator?: string;
}

/** What one keystroke gets back. */
export interface QueryResult {
  /**
   * Echoed from the request. **Discard any response whose `seq` is lower than the
   * newest already seen** (§3): without that, a slow keystroke's results overwrite
   * a fast one's and the Palette shows answers for a prefix of what is now in the
   * input.
   */
  seq: number;
  entries: Entry[];
  /**
   * Reserve one row in the window for a status line.
   *
   * **Not "the application walk is running".** Both meanings until v0.9 put two rows
   * in a one-row window for `!s`; the walk reports in Settings and the tray now.
   */
  statusRow: boolean;
  /**
   * Present exactly when the line is `!c` (v0.8). The Ask Mode has no Entries to
   * rank — the answer streams over `EVENT_TURN` — so `entries` stays empty and
   * this carries the question plus which Agent would answer it.
   */
  ask?: Ask;
  /**
   * Present exactly when the line is `!s` (v0.9). Same shape and same reason as
   * `ask`: the answer streams, so there is nothing to rank.
   */
  web?: Web;
  /** `!f` with the Bang switched on (v0.16): the line after the Bang. */
  focus?: { line: string };
}

/** The `!s` Mode's state for one keystroke. */
export interface Web {
  /** The question, trimmed. Empty means the Bang alone was typed. */
  query: string;
  /** The keyed service, named so the row can say it. */
  provider: string;
  /**
   * The service that answers with no key (ADR-0021). A missing key selects this
   * one rather than being a dead end, so the row names it instead of asking.
   */
  keylessProvider: string;
  /** Whether a key is stored. Read from a cached flag, never from disk. */
  hasKey: boolean;
}

/** The `!c` Mode's state for one keystroke. */
export interface Ask {
  /** The question, trimmed. Empty means the Bang alone was typed. */
  query: string;
  /** Which Agent answers. Null when every Agent is switched off. */
  agent: AgentKind | null;
  /**
   * The switched-on Agents in preference order. No Sign-in state in it: knowing
   * costs three process spawns and this is the keystroke path, so the Palette
   * refines the choice once its own probe lands.
   */
  order: AgentKind[];
  /**
   * Agents in `order` that failed recently and are asked last (ADR-0041). Kept
   * apart from `order` so the row can name the preference it skipped.
   */
  benched?: AgentKind[];
}

/**
 * Row geometry, logical pixels.
 *
 * Shared because Rust sizes the window from these and the CSS draws rows with
 * them (TBC-0006). Disagreement clips the last row or leaves a shadowed empty
 * strip. A Rust test asserts the values match.
 */
export const ROW_HEIGHT = 44;
/** Rows visible before the list scrolls instead of the window growing. */
export const MAX_VISIBLE_ROWS = 8;
/** The Palette with nothing in it: gutter, border, input row, and the same below. */
export const EMPTY_HEIGHT = 68;
/**
 * Space the Entry list adds beyond its rows: 8px padding plus a 1px hairline.
 *
 * The border counts — border-box with an explicit height puts padding and border
 * inside it, so reserving only the padding grows a scrollbar on a list that fits.
 */
export const LIST_CHROME = 9;

/**
 * The "Calculator" caption above the card, including the gap under it (v0.4.5).
 */
export const CALC_CAPTION_HEIGHT = 22;
/**
 * The calculator card: expression, arrow, result, and a label under each.
 *
 * A calculation is drawn as this instead of a `ROW_HEIGHT` row, so it is the one
 * Entry whose height is not uniform. `window.rs` mirrors both constants.
 */
export const CALC_CARD_HEIGHT = 116;

/**
 * The footer strip naming what Enter does (v0.4.5 task 4).
 *
 * Drawn only when the list is, so it is added in the same branch. Raycast shows
 * no footer over an empty Palette either — there is no selected row to describe.
 */
export const FOOTER_HEIGHT = 34;

/**
 * One row of the `Ctrl+K` menu, and the chrome around its list.
 *
 * **Measured from the rendered menu, not chosen.** A Playwright test measures the
 * real menu and asserts these still describe it.
 */
export const ACTION_ROW_HEIGHT = 33;
export const MENU_CHROME = 51;
export const MENU_MARGIN = 16;

/**
 * The banner's 8px top margin, which a bounding box excludes.
 *
 * Its height is **measured at runtime**, never a constant: wrapping text, so the
 * layout engine decides from font, DPI and width. A constant measured at 100%
 * was 16px short at 150% and the flex column clipped the list's last row.
 */
export const BANNER_MARGIN = 8;

/**
 * How tall the Palette must be to hold an `actions`-row menu.
 *
 * The menu overlays the Palette but is taller than a one-row one, so opening it
 * has to grow the window or the last actions are cut off.
 */
export function menuHeight(actions: number): number {
  return MENU_CHROME + actions * ACTION_ROW_HEIGHT + MENU_MARGIN;
}

/**
 * How tall the Palette is, for rows plus an optional open menu and banner
 * (TBC-0006).
 *
 * Mirrors Rust's `window::content_height`; a Rust test asserts the constants
 * above agree.
 */
export function paletteHeight(
  rows: number,
  indexing = false,
  menuActions: number | null = null,
  bannerHeight = 0,
  calcCard = false,
  expanded = false,
): number {
  // The card replaces a row rather than joining it, and the cap applies to what
  // is left: eight rows *plus* a card is taller than the shape TBC-0006 chose.
  const card = calcCard ? CALC_CAPTION_HEIGHT + CALC_CARD_HEIGHT : 0;
  const listRows =
    rows === 0 && indexing
      ? 1
      : Math.min(Math.max(rows - (calcCard ? 1 : 0), 0), MAX_VISIBLE_ROWS);
  // Expanded is a fixed window: the list scrolls inside it rather than the
  // window growing, so none of the row arithmetic above applies. The menu still
  // does, because a menu taller than the window is cut off in either mode — but
  // at this height it never is.
  const content = expanded
    ? EXPANDED_HEIGHT
    : card === 0 && listRows === 0
      ? EMPTY_HEIGHT
      : EMPTY_HEIGHT + card + listRows * ROW_HEIGHT + LIST_CHROME + FOOTER_HEIGHT;
  // `max`, never a sum: the menu sits on top of the list rather than below it, so
  // a tall list already has the room and only a short one has to grow.
  const withMenu =
    menuActions === null ? content : Math.max(content, menuHeight(menuActions));
  // The banner, by contrast, *is* a sum: it sits below everything else rather
  // than over it, so it always needs its own space.
  return bannerHeight > 0 ? withMenu + bannerHeight + BANNER_MARGIN : withMenu;
}

/** Event names Rust emits. String constants so a rename is a compile error on both sides. */
export const EVENT_SHOW = "takyon://show";
export const EVENT_HIDE = "takyon://hide";
/** Every Turn streams over this one channel; `turnId` says which. */
export const EVENT_TURN = "takyon://turn";

// ── Agents (v0.8) ───────────────────────────────────────────────────

/**
 * Which Agent. The spellings are stored preferences on the Rust side, so
 * renaming one breaks a saved setting rather than only a type.
 */
export type AgentKind = "claude" | "codex" | "opencode";

/**
 * What Takyon can say about an Agent's credentials (`CONTEXT.md` §Agents).
 *
 * `unknown` is not a failure: installed but would not answer, which is a
 * different sentence from `out` and must stay one (ADR-0017).
 */
export type SignInStatus = "in" | "out" | "unknown";

export interface SignIn {
  status: SignInStatus;
  /** The Agent's own words — "Claude Pro Subscription", "2 providers connected". */
  label?: string;
  /** The account the Agent named, where it names one. */
  account?: string;
}

/** How usable an Agent is right now. T3 Code's states, same meanings. */
export type AgentHealth = "ready" | "warning" | "error";

/**
 * Everything a Settings card and the `!c` empty state need.
 *
 * Facts only. The headline is assembled in `agents/status.ts`, the way T3 Code's
 * `providerStatus.ts` does it.
 */
export interface AgentSnapshot {
  kind: AgentKind;
  label: string;
  /** The command the user would type, and the "not found" sentence's subject. */
  binary: string;
  installed: boolean;
  version?: string;
  health: AgentHealth;
  signIn: SignIn;
  /** The Agent's own sentence, carrying the command to run when signed out. */
  message?: string;
  /**
   * Effort levels this Agent accepts, weakest first. Each CLI spells effort
   * differently, so the list is the Agent's own vocabulary rather than ours.
   */
  efforts: string[];
}

/**
 * Where the `PATH` Takyon searches came from.
 *
 * A GUI process inherits the `PATH` that existed at login, so Takyon asks the
 * login shell (unix) or the registry (Windows) for the real one. Shown in
 * Settings because "`!c` says Claude isn't installed" is otherwise unreadable.
 */
export interface PathReport {
  /** A shell's own name, `launchctl`, or `registry`. Absent means nothing answered. */
  source?: string;
  /** Directories on the hydrated `PATH`. */
  entries: number;
  /** How many of those the inherited `PATH` did not have. */
  added: number;
}

/** Agent preferences, in one response for the same reason as `SettingsSnapshot`. */
export interface AgentSettings {
  /** The preference order, first to last. Every Agent appears once. */
  order: AgentKind[];
  /** Which Agents are switched on. `!c` walks the order and skips the rest. */
  enabled: Partial<Record<AgentKind, boolean>>;
  /** Empty means the Scratch directory below, never the process cwd. */
  cwd: string;
  scratch: string;
  /**
   * The locked-in model per Agent. Chosen in Settings, used for **every** Turn,
   * and there is no per-query override anywhere. Absent is the Agent's default.
   */
  models: Partial<Record<AgentKind, string>>;
  /** The locked-in effort level per Agent. Same rule as the model. */
  efforts: Partial<Record<AgentKind, string>>;
  /**
   * The model each Agent writes `!s` answers with, as stored. Absent is the fast
   * default in `searchDefaults`; `SEARCH_MODEL_SAME` is `!c`'s model (ADR-0041).
   */
  searchModels: Partial<Record<AgentKind, string>>;
  /** Each Agent's fast `!s` default, named so Settings can show it. */
  searchDefaults: Partial<Record<AgentKind, string>>;
}

/** The stored `!s` model meaning "whatever `!c` uses". Rust's `SEARCH_MODEL_SAME`. */
export const SEARCH_MODEL_SAME = "@ask";

/** Why a Turn failed. Rust's `TurnFailure`; the copy is `turnFailureCopy`. */
export type TurnFailureReason =
  | "notFound"
  | "launcherBroken"
  | "spawnFailed"
  | "agentError"
  | "exited"
  | "silent"
  /** Every Agent in a chain of two or more failed (ADR-0041). */
  | "exhausted";

/**
 * One Agent's failure, flattened beside `kind`. `agent` is the display label.
 * `binary` on notFound (the command) and launcherBroken (the shim's path).
 */
export interface AgentTurnFailure {
  reason: Exclude<TurnFailureReason, "exhausted">;
  agent: string;
  binary?: string;
  /** Exit code, on `exited`. Absent when the process was killed. */
  code?: number;
  /** stderr's tail or the `io::Error`, capped at 2,000 characters. */
  detail?: string;
  /** The Agent's own words, on `agentError`. */
  message?: string;
}

/** Every Agent in a chain failed. Names no one Agent, so it has no `agent`. */
export interface ExhaustedTurnFailure {
  reason: "exhausted";
  /** Each Agent asked, in order, by display label. */
  tried: readonly string[];
  /** Why the last one failed. The others each had a `fallback` event. */
  last: AgentTurnFailure;
}

export type TurnFailure = AgentTurnFailure | ExhaustedTurnFailure;

/** One thing that happened during a Turn, as Rust tags it. */
export type TurnEvent =
  | { kind: "started"; session?: string; model?: string }
  | { kind: "text"; delta: string }
  | { kind: "done"; session?: string }
  | ({ kind: "failed" } & TurnFailure)
  /**
   * `from` wrote nothing and could not answer; `to` is asked next (ADR-0041).
   * `agent` is `from`'s display label, `label` is `to`'s. A session from its
   * `started` was the failed Agent's: drop it.
   */
  | ({ kind: "fallback"; from: AgentKind; to: AgentKind; label: string } & AgentTurnFailure);

/** A `TurnEvent` with the Turn it belongs to. Rust flattens the two together. */
export type TurnMessage = TurnEvent & { turnId: number };

// ── Web search (v0.9) ───────────────────────────────────────────────

/** The channel `!s` reports progress on. The answer itself is a Turn. */
export const EVENT_SEARCH = "takyon://search";

/** One search result, before its page has been read. */
export interface SearchHit {
  title: string;
  url: string;
  /** The provider's own snippet, with its highlight markup stripped. */
  description: string;
}

/**
 * One thing that happened during a search.
 *
 * `answering` carries a `turnId`: the answer arrives on `EVENT_TURN` like any
 * other Turn, so streaming and cancellation are not written twice.
 */
export type SearchEvent =
  | { kind: "searching"; provider: string }
  | { kind: "reading"; sources: SearchHit[] }
  | { kind: "answering"; turnId: number; agent: string }
  /**
   * Favicons for this search's hosts are on disk now.
   *
   * Sources go on screen before their icons exist, so every host new to the
   * cache draws a letter tile first. This is what lets those rows ask again.
   */
  | { kind: "icons" }
  | { kind: "failed"; message: string };

/** A `SearchEvent` with the search it belongs to. Rust flattens the two. */
export type SearchMessage = SearchEvent & { searchId: number };

/** What Settings shows for web search. The key itself never crosses IPC. */
export interface WebSettings {
  /** The keyed provider, used when a key is stored. */
  provider: string;
  /**
   * The provider that answers with no key at all, and whenever the keyed one
   * fails (ADR-0021). `!s` is never a dead end, so this always has a value.
   */
  keylessProvider: string;
  hasKey: boolean;
  /** Last four characters of the stored key, so a wrong paste is visible. */
  hint?: string;
  /** Where a key comes from. In the response so provider and page move together. */
  signupUrl: string;
}

/* ------------------------------------------------------------------ Focus */

/** `focus/ipc.rs`. Every Focus change, plus a block and the session ending. */
export const EVENT_FOCUS = "takyon://focus";

/** What one Focus session blocks. Keys: `site:`, `exe:`, `package:`, `entry:`. */
export interface BlockList {
  /** Focus category ids: built-in (`social`) or custom (`custom:3`). */
  categories: string[];
  items: string[];
}

/** `service::View`: the running Focus session, or `running: false`. */
export interface FocusView {
  running: boolean;
  goal: string;
  strict: boolean;
  remainingMs: number;
  /** Wall-clock ms. The frontend counts down from this itself. */
  endsAt: number;
  paused: boolean;
  breakEndsAt?: number | null;
  /** Keys Focus will not touch: shell, Takyon itself. */
  refused: string[];
  /** Strict countdown left once the goal is retyped; absent before. */
  frictionMs?: number | null;
}

export type FocusSignal =
  | { kind: "view"; view: FocusView }
  | { kind: "blocked"; key: string; label: string; snoozable: boolean }
  | { kind: "ended"; outcome: "expired" | "completed" }
  | { kind: "bar"; opacity: number };

export type FocusError =
  | { kind: "alreadyRunning" }
  | { kind: "notRunning" }
  | { kind: "nothingToBlock" }
  | { kind: "needsFriction" }
  | { kind: "notAllowed" }
  | { kind: "unsupported" }
  | { kind: "duration"; reason: string }
  | { kind: "storage"; reason: string };

/** `rules::Refusal`: what the start form says Focus cannot do, before it starts. */
export type FocusRefusal =
  | { kind: "protected"; key: string }
  | { kind: "elevated"; key: string; name: string }
  | { kind: "browser"; name: string; elevated: boolean };

export interface FocusItem {
  key: string;
  label: string;
}

export interface FocusCategory {
  /** `social` built-in, `custom:3` custom, `""` when not yet saved. */
  id: string;
  name: string;
  /** Phosphor icon name. */
  icon: string;
  /** `games`: plus every installed game, resolved at session start. */
  dynamic?: string | null;
  copiedFrom?: string | null;
  items: FocusItem[];
  /** Built-ins: keys the user added, also in `items`. */
  added?: string[];
  /** Built-ins: shipped items or detected games the user took out. */
  removed?: FocusItem[];
}

/** `members::Member`: one thing a Focus category holds, on this machine. */
export interface FocusMember {
  key: string;
  label: string;
  kind: "site" | "app";
  /** Apps only: found on this machine. */
  installed: boolean;
  icon?: string | null;
  /** Built-ins: the user put it there. */
  added: boolean;
  /** Games: found through a launcher rather than listed. */
  detected: boolean;
}

export interface FocusCategories {
  builtins: FocusCategory[];
  custom: FocusCategory[];
}

export interface FocusSettings {
  /** 0 = No Snooze. */
  snoozeMinutes: number;
  restoreApps: boolean;
  /** Confetti when a session ends; off = a toast. */
  confetti: boolean;
  /** Percent of the most confetti, 40 to 100. */
  confettiAmount: number;
  surface: "bar" | "tray";
  bang: boolean;
  hurdleShutdown: "strict" | "always" | "never";
  hurdleIdle: "strict" | "always" | "never";
  /** Edge the floating bar opens on, centred, unless it was dragged. */
  barPlace: "bottom" | "top";
  /** Floating bar panel opacity, percent, 30 to 100. */
  barOpacity: number;
}

/** `!f` line split into goal and a trailing duration. */
export interface FocusBangLine {
  goal: string;
  lengthMs?: number | null;
  error?: string | null;
}

/** Colours the block page is painted in: the live theme half. */
export interface PageTheme {
  plate: string;
  fg: string;
  accent: string;
}

export interface FocusStartRequest {
  goal: string;
  lengthMs: number;
  strict: boolean;
  list: BlockList;
  theme?: PageTheme;
}

/** `stats::Stats`: Focus over a range of local days. */
export interface FocusStats {
  focusedMs: number;
  sessions: number;
  fullLength: number;
  endedEarly: number;
  strict: number;
  blocks: number;
  snoozes: number;
  /** One per day in the range, oldest first, zeros included. */
  days: { start: number; focusedMs: number; sessions: number; blocks: number }[];
  /** Focus category ids by focused time with them blocked, most first. */
  categories: { id: string; focusedMs: number }[];
  /** Block list keys by times blocked, most first, at most ten. */
  blocked: { key: string; count: number }[];
}

/* ------------------------------------------------------------------ Awake */

/** `awake/ipc.rs`. Every change, whoever made it. Payload: [`AwakeView`]. */
export const EVENT_AWAKE = "takyon://awake";

/** `awake::ipc::View`: whether Keep Awake holds this PC up, and until when. */
export interface AwakeView {
  on: boolean;
  /** Wall-clock ms. Absent while on = until turned off. */
  endsAt?: number;
  /** The screen too: what is held while on, the remembered choice while off. */
  screen: boolean;
}

/**
 * `THIRD_PARTY_NOTICES.json`: About's licence list, generated beside the
 * notices file by `scripts/third-party-notices.ts` from the same components.
 * Rust passes the file through unread (`notices.rs`).
 */
export interface ThirdPartyLicences {
  /** Crates first, then npm, each by name then version. */
  components: LicenceComponent[];
  /** Deduplicated: several components point at one text by index. */
  texts: LicenceText[];
}

export interface LicenceComponent {
  kind: "crate" | "npm";
  name: string;
  version: string;
  /** SPDX expression as the package declares it. `null`: none declared. */
  licence: string | null;
  /** The expression with SPDX names expanded, e.g. `MIT License (MIT)`. */
  licenceName: string | null;
  repository: string | null;
  /** Indices into `texts`. */
  texts: number[];
  /** True when the package ships no text and `texts` are canonical SPDX copies. */
  canonical: boolean;
}

export interface LicenceText {
  /** File name, e.g. `LICENSE-MIT`, or the SPDX id for a canonical text. */
  name: string;
  text: string;
}
