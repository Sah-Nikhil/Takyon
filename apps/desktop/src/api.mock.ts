/**
 * The browser-side stand-in for the Tauri bridge.
 *
 * This is what makes TBC-0007's visual layer possible: with these
 * implementations, the whole React app runs in the ordinary Vite dev server and
 * Playwright can drive it deterministically, with no Tauri, no hotkey and no
 * focus rules to fight.
 *
 * The exposure is worth restating because it is silent: **nothing here can catch
 * a bug where the UI is right and the Rust behind it is wrong.** Fixture data
 * always renders beautifully. Contract tests on the real serialised output are
 * the answer to that, and TBC-0007 already names them as the first thing to add.
 */

import type {
  Action,
  AgentKind,
  AgentTurnFailure,
  AgentSettings,
  AgentSnapshot,
  PathReport,
  AliasRow,
  AppAliasRow,
  TurnFailure,
  TurnMessage,
  CalcPolicy,
  ClipRetention,
  ClipRow,
  ViewKind,
  Entry,
  FileIndexReport,
  HotkeyStatus,
  QueryResult,
  SearchHit,
  SearchMessage,
  SettingsSnapshot,
  ShowPayload,
  WebSettings,
  BlockList,
  FocusBangLine,
  FocusCategories,
  FocusCategory,
  FocusItem,
  FocusMember,
  FocusRefusal,
  FocusSettings,
  FocusSignal,
  FocusStartRequest,
  FocusStats,
  FocusView,
  UpdateCheck,
  UpdateNotice,
  UpdateProgress,
  ThirdPartyLicences,
  ColorFormat,
  PickerSettings,
} from "@takyon/shared";
import { AWAKE_COMMAND_FIXTURE, awakeCommands, awakeMock } from "./awake/mock";

type ShowListener = (payload: ShowPayload) => void;

const showListeners = new Set<ShowListener>();
const hideListeners = new Set<() => void>();
const turnListeners = new Set<(message: TurnMessage) => void>();
let nextShowId = 1;
let nextTurnId = 1;

/**
 * One Agent of each state, so every card the Settings page can draw is on screen
 * at once: signed in, signed out, and not installed at all.
 */
let agentFixtures: AgentSnapshot[] = [
  {
    kind: "claude",
    label: "Claude Code",
    binary: "claude",
    installed: true,
    version: "2.1.261",
    health: "ready",
    signIn: {
      status: "in",
      label: "Claude Pro Subscription",
      account: "you@example.com",
    },
    efforts: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    kind: "codex",
    label: "Codex",
    binary: "codex",
    installed: false,
    health: "error",
    signIn: { status: "unknown" },
    message: "Codex (`codex`) was not found on PATH.",
    efforts: [],
  },
  {
    kind: "opencode",
    label: "opencode",
    binary: "opencode",
    installed: true,
    version: "1.18.27",
    health: "warning",
    signIn: { status: "out" },
    message: "No providers are connected to opencode. Run `opencode providers login`.",
    efforts: ["minimal", "high", "max"],
  },
];

/** Split into deltas on purpose — see `agentAsk` for why one event is not enough. */
let MOCK_ANSWER = ["The ", "sky ", "is ", "blue ", "because ", "of ", "Rayleigh ", "scattering."];

/**
 * Replace what the mock Agent answers, so a test can drive the renderer with
 * markdown. Split on spaces for the same reason the default is split: one event
 * would never catch a renderer that overwrites instead of appending.
 */
export function setAnswer(text: string) {
  MOCK_ANSWER = text.split(/(?<=\s)/);
}

let askOrder: AgentKind[] = ["claude", "codex", "opencode"];
let askEnabled: Record<AgentKind, boolean> = { claude: true, codex: true, opencode: true };
/** Whether an order or switch was ever written. False is a first run (ADR-0031). */
let askChosen = false;
let askCwd = "";
let askModels: Partial<Record<AgentKind, string>> = {};
let askEfforts: Partial<Record<AgentKind, string>> = {};
let searchModels: Partial<Record<AgentKind, string>> = {};

/** What each Agent would report from its own model listing. */
const AGENT_MODELS: Record<AgentKind, string[]> = {
  claude: ["opus", "sonnet", "haiku", "fable"],
  codex: ["gpt-5.3-codex", "gpt-5.3-codex-mini"],
  opencode: ["opencode/big-pickle", "opencode/nemotron-3-ultra-free"],
};

/** Hits the mock provider returns. Six, the number Arc Search reads. */
const SEARCH_HITS: SearchHit[] = [
  {
    title: "Chiefs beat Ravens in AFC Championship",
    url: "https://espn.com/nfl/recap",
    description: "Kansas City held on to win 17-10 at Baltimore.",
  },
  {
    title: "AFC Championship: as it happened",
    url: "https://www.theguardian.com/sport/live",
    description: "Minute by minute coverage of the game.",
  },
  {
    title: "Chiefs 17-10 Ravens: box score",
    url: "https://cnn.com/sport/box-score",
    description: "Scoring plays, turnovers and drive charts.",
  },
  {
    title: "Kelce's night in numbers",
    url: "https://usatoday.com/sports/kelce",
    description: "Eleven catches for 116 yards.",
  },
  {
    title: "What the win means for the Super Bowl",
    url: "https://today.com/sports/super-bowl",
    description: "Kansas City reach their fourth in five seasons.",
  },
  {
    title: "Reaction from both locker rooms",
    url: "https://twitter.com/nfl/status/1",
    description: "Players and coaches after the final whistle.",
  },
];

/**
 * Arc Search's answer shape: a headline, then labelled findings with the sources
 * behind each one. Split into deltas for the same reason `MOCK_ANSWER` is.
 */
const MOCK_SYNTHESIS = [
  "HEADLINE: Chiefs beat the Ravens to reach the Super Bowl\n",
  "- {score} **Final score** — Kansas City 17, Baltimore 10, at Baltimore. [1][3]\n",
  "- {star} **Standout** — [Travis Kelce](4) caught eleven passes for 116 yards. [4]\n",
  "- {warning} **Key play** — An interception in the fourth quarter ended it. [2]\n",
  "## What it means\n",
  "- {up} **Next up** — Kansas City reach their fourth Super Bowl in five seasons. [5]\n",
  "- {disagree} **Sources disagree** — [2] calls it a muffed catch; [3] scores a fumble. [2][3]\n",
];

/** What the mock was asked to open, so a test can assert on it. */
const opened: string[] = [];

/** Everything opened since the page loaded. Exposed on `window` in `main.tsx`. */
export function openedUrls(): string[] {
  return [...opened];
}

let webKey: string | null = null;
let webFailure: string | null = null;
let nextSearchId = 1;
const searchListeners = new Set<(message: SearchMessage) => void>();

function emitSearch(message: SearchMessage) {
  for (const l of searchListeners) l(message);
}

/**
 * Store or clear the key without going through Settings, so a Palette test can
 * reach the no-key state. Rust keeps this DPAPI-wrapped on disk; the mock's copy
 * dies with the page.
 */
export function setWebKeyStored(key: string | null) {
  webKey = key;
}

/**
 * Hold a search at its reading phase until released. The mock answers in about
 * twenty milliseconds, so asserting on a phase means racing it; a test that
 * wants the reading list asks for it to stand still instead.
 */
let holdReading = false;
let releaseReading: (() => void) | null = null;

export function holdSearchAtReading(on: boolean) {
  holdReading = on;
  if (!on && releaseReading) {
    releaseReading();
    releaseReading = null;
  }
}

let turnFailure: TurnFailure | null = null;

/** Fail every Turn with these facts, as Rust's `TurnFailure`. Null restores. */
export function failTurns(failure: TurnFailure | null) {
  turnFailure = failure;
}

let turnFallback: {
  from: AgentKind;
  to: AgentKind;
  label: string;
  failure: AgentTurnFailure;
} | null = null;

/** Make the asked Agent fail with `failure` and hand over to `to` (ADR-0041). */
export function fallBackTurns(
  fallback: { from: AgentKind; to: AgentKind; label: string; failure: AgentTurnFailure } | null,
) {
  turnFallback = fallback;
}

/** Make the next search fail with this message. Null restores success. */
export function failWebSearch(message: string | null) {
  webFailure = message;
}

function emitTurn(message: TurnMessage) {
  for (const l of turnListeners) l(message);
}

/**
 * Rank the Agents `!c` tries, without going through Settings.
 *
 * Exposed on `window` in `main.tsx` outside Tauri. Rust persists this in
 * `settings.db`; the mock's copy dies with the page, so a test that reordered
 * in the Settings window would find the default order again in the Palette.
 */
export function setAskOrder(order: AgentKind[]) {
  askOrder = [...order];
  askChosen = true;
}

/**
 * Uninstall one Agent, so a test can reach a first run with one installed.
 *
 * Fixtures leave two installed, which ADR-0031's first-run ranking ignores.
 */
export function setAgentMissing(kind: AgentKind) {
  agentFixtures = agentFixtures.map((snapshot) =>
    snapshot.kind === kind
      ? {
          ...snapshot,
          installed: false,
          version: undefined,
          health: "error" as const,
          signIn: { status: "unknown" as const },
          message: `${snapshot.label} (\`${snapshot.binary}\`) was not found on PATH.`,
          efforts: [],
        }
      : snapshot,
  );
}

/**
 * Sign one Agent out, so a test can reach the state where nothing can answer.
 *
 * The fixtures leave one Agent signed in, which since the preference became an
 * order is what stops `!c` being blocked: it falls through instead. Blocked now
 * means every Agent is out, and this is how a test gets there.
 */
export function setAgentSignedOut(kind: AgentKind) {
  agentFixtures = agentFixtures.map((snapshot) =>
    snapshot.kind === kind
      ? { ...snapshot, health: "warning" as const, signIn: { status: "out" as const } }
      : snapshot,
  );
}

/**
 * Drive a show from a test or from the browser console. Exposed on `window` in
 * `main.tsx` when running outside Tauri — Playwright has no hotkey to press, so
 * without this the Palette in the dev server would never receive the event that
 * clears and focuses it.
 */
/** How often the settings were read, for the shows that must not read them. */
let settingsReads = 0;
export const settingsReadCount = () => settingsReads;

/**
 * `settingsRev` defaults to a new number, so a test that changed a setting sees
 * it. Pass the same one twice to say nothing was written in between.
 */
export function emitShow(noFocusSteal = true, settingsRev = nextShowId) {
  const payload: ShowPayload = {
    showId: nextShowId++,
    noFocusSteal,
    settingsRev,
    ...(updateNoticeState ? { notice: updateNoticeState } : {}),
  };
  for (const l of showListeners) l(payload);
}

export function emitHide() {
  for (const l of hideListeners) l();
}

/**
 * A small, fixed set of applications the browser build matches against.
 *
 * Covers the verification script's three matching cases plus a packaged app and a
 * Steam game, so every Entry shape the row renderer draws is exercised. `actions`
 * differs between them, or the `Ctrl+K` menu could never be wrong.
 */
const FIXTURES: Entry[] = [
  {
    id: "c:\\program files\\adobe\\photoshop.exe",
    title: "Adobe Photoshop",
    subtitle: "C:\\Program Files\\Adobe\\Photoshop.exe",
    kind: "app",
    icon: "0000000000000001",
    score: 700,
    actions: ["open", "run_as_admin", "reveal", "copy_path"],
  },
  {
    id: "c:\\program files\\microsoft vs code\\code.exe",
    title: "Visual Studio Code",
    subtitle: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
    kind: "app",
    icon: "0000000000000002",
    score: 700,
    actions: ["open", "run_as_admin", "reveal", "copy_path"],
  },
  {
    id: "c:\\windows\\system32\\notepad.exe",
    title: "Notepad",
    subtitle: "C:\\Windows\\System32\\notepad.exe",
    kind: "app",
    icon: "0000000000000003",
    score: 800,
    actions: ["open", "run_as_admin", "reveal", "copy_path"],
  },
  {
    id: "aumid:Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
    title: "Calculator",
    subtitle: "Store app",
    kind: "app",
    icon: "0000000000000004",
    score: 800,
    actions: ["open"],
  },
  /*
    Two installs of one tool, which is the only case that carries a version. The
    titles differ and the paths differ, so nothing else on the row tells them
    apart — see `version.rs`.
   */
  {
    id: "c:\\nvm4w\\nodejs\\node.exe",
    title: "node",
    subtitle: "C:\\nvm4w\\nodejs\\node.exe",
    kind: "app",
    score: 700,
    actions: ["open", "run_as_admin", "reveal", "copy_path"],
    version: "24.14.1",
  },
  {
    id: "c:\\program files\\nodejs\\node.exe",
    title: "Node.js",
    subtitle: "C:\\Program Files\\nodejs\\node.exe",
    kind: "app",
    score: 700,
    actions: ["open", "run_as_admin", "reveal", "copy_path"],
    version: "26.7",
  },
  {
    id: "steam:440",
    title: "Team Fortress 2",
    subtitle: "Steam",
    kind: "app",
    score: 700,
    actions: ["open"],
  },
  // The two system kinds (task 8). Open only, no icon, no path, no version. A
  // curated page shares the App tier; a control-panel task sits below every app.
  {
    id: "ms-settings:bluetooth",
    title: "Bluetooth",
    kind: "system",
    score: 900,
    actions: ["open"],
  },
  {
    id: "system:change how your keyboard works",
    title: "Change how your keyboard works",
    kind: "systemTask",
    score: 700,
    actions: ["open"],
  },
];

/**
 * Clipboard history for the `!v` view (v0.5).
 *
 * Separate from `FIXTURES` because that is the point: a Clip is unreachable from
 * a Bangless query (ADR-0006), so the two lists must not be one list that a
 * filter happens to split.
 */
const CLIP_FIXTURES: Entry[] = [
  {
    id: "clip:31",
    title: "https://github.com/tauri-apps/tauri/releases",
    kind: "clip",
    score: 0,
    actions: ["paste", "copy_clip", "delete_clip"],
  },
  {
    id: "clip:28",
    title: "Image 1920 × 1080",
    subtitle: "SnippingTool",
    kind: "clip",
    // An image clip's icon is its row id, a `takyon-clip` key (`query.rs`).
    icon: "28",
    score: 0,
    actions: ["paste", "copy_clip", "delete_clip"],
  },
  {
    id: "clip:30",
    title: "SELECT id, created_at FROM clips ORDER BY created_at DESC",
    kind: "clip",
    score: 0,
    actions: ["paste", "copy_clip", "delete_clip"],
  },
  {
    id: "clip:29",
    title: "com.v3sper.takyon",
    kind: "clip",
    score: 0,
    actions: ["paste", "copy_clip", "delete_clip"],
  },
];

/**
 * The Clipboard History command, as a Bangless row (v0.5).
 *
 * In `FIXTURES` rather than `CLIP_FIXTURES` on purpose: a command is reachable
 * Bangless and a clip never is (ADR-0006). The row carries no clip content.
 */
const COMMAND_FIXTURE: Entry = {
  id: "command:clipboard-history",
  title: "Clipboard History",
  subtitle: "Takyon",
  kind: "command",
  score: 700,
  actions: ["open_command"],
};

/**
 * The four Focus commands (v0.16). Offered only for queries naming "focus":
 * a narrower net than Rust's ranking, so earlier baselines keep their rows.
 */
const FOCUS_COMMAND_FIXTURES: Entry[] = [
  ["focus-start", "Start Focus Session"],
  ["focus-complete", "Complete Focus Session"],
  ["focus-pause", "Pause Focus Session"],
  ["focus-resume", "Resume Focus Session"],
].map(([slug, title], i) => ({
  id: `command:${slug}`,
  title: title!,
  subtitle: "Takyon",
  kind: "command",
  score: 690 - i,
  actions: ["open_command"],
}));

function focusCommands(q: string): Entry[] {
  if (!/focus/i.test(q)) return [];
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return FOCUS_COMMAND_FIXTURES.filter((e) => words.every((w) => e.title.toLowerCase().includes(w)));
}

/** Pick Color (v0.19), offered only when named, as the Focus commands are. */
const PICK_FIXTURE: Entry = {
  id: "command:pick-color",
  title: "Pick Color",
  subtitle: "Takyon",
  kind: "command",
  score: 695,
  actions: ["open_command"],
};

/**
 * What the picker's Settings report. `?picker=held` is the refused default:
 * PowerToys Color Picker has the chord.
 */
let picker: PickerSettings = {
  supported: true,
  hotkey: "Win+Shift+C",
  hotkeys: ["Win+Shift+C", "Win+Alt+C", "Ctrl+Alt+C", "Ctrl+Alt+Shift+C"],
  registered: true,
  format: "hex",
};
if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("picker") === "held") {
  picker = {
    ...picker,
    registered: false,
    error:
      "Another application is already holding Win+Shift+C. PowerToys Color Picker uses it by default.",
  };
}

/**
 * A 64x36 gradient as a PNG data URL, drawn once. Pixels are numbers rather
 * than colour literals, and the same bytes every run keep screenshots stable.
 */
let mockImageUrl = "";
/** Clip ids deleted this page load, so a delete visibly removes its row. */
const deletedClips = new Set<string>();
function mockImage(): string {
  if (mockImageUrl) return mockImageUrl;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 36;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const data = ctx.createImageData(64, 36);
  for (let i = 0; i < 64 * 36; i++) {
    const x = i % 64;
    const y = Math.floor(i / 64);
    data.data.set([40 + x * 3, 60 + y * 4, 160 - x, 255], i * 4);
  }
  ctx.putImageData(data, 0, 0);
  mockImageUrl = canvas.toDataURL("image/png");
  return mockImageUrl;
}

/** Rows for the history surface. Day offsets so grouping has something to do. */
const now = Math.floor(Date.now() / 1000);
const CLIP_ROWS: ClipRow[] = [
  {
    id: 31,
    createdAt: now - 600,
    kind: "text",
    sourceExe: "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    len: 44,
    preview: "https://github.com/tauri-apps/tauri/releases",
  },
  {
    id: 28,
    createdAt: now - 3_000,
    kind: "image",
    sourceExe: "C:\\Windows\\SystemApps\\SnippingTool.exe",
    len: 1_482_113,
    preview: "Image 1920 × 1080",
    width: 1920,
    height: 1080,
  },
  {
    id: 30,
    createdAt: now - 90_000,
    kind: "text",
    sourceExe: "C:\\Windows\\System32\\notepad.exe",
    len: 56,
    preview: "SELECT id, created_at FROM clips ORDER BY created_at DESC",
  },
  {
    id: 29,
    createdAt: now - 200_000,
    kind: "text",
    sourceExe: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
    len: 19,
    preview: "com.v3sper.takyon",
  },
];

const ACTION_LABELS: Record<string, Action> = {
  open: { id: "open", label: "Open", accelerator: "Enter" },
  run_as_admin: {
    id: "run_as_admin",
    label: "Run as administrator",
    accelerator: "Ctrl+Enter",
  },
  reveal: { id: "reveal", label: "Open file location", accelerator: "Ctrl+Shift+Enter" },
  copy_path: { id: "copy_path", label: "Copy path", accelerator: "Ctrl+Shift+C" },
  copy_answer: { id: "copy_answer", label: "Copy answer", accelerator: "Enter" },
  paste: { id: "paste", label: "Paste", accelerator: "Enter" },
  copy_clip: { id: "copy_clip", label: "Copy to clipboard", accelerator: "Ctrl+Enter" },
  delete_clip: {
    id: "delete_clip",
    label: "Delete from history",
    accelerator: "Ctrl+D",
  },
  open_command: { id: "open_command", label: "Open Command", accelerator: "Enter" },
};

/** The `!v` Bang, parsed the way `bang.rs` parses it: position 0, then the rest. */
function clipQuery(q: string): string | null {
  if (!q.startsWith("!v")) return null;
  const rest = q.slice(2);
  if (rest !== "" && !/^\s/.test(rest)) return null;
  return rest.trim().toLowerCase();
}

/** The `!c` Bang, parsed the same way. Case is kept: it is a question, not a key. */
function askQuery(q: string): string | null {
  if (!/^!c/i.test(q)) return null;
  const rest = q.slice(2);
  if (rest !== "" && !/^\s/.test(rest)) return null;
  return rest.trim();
}

/** The `!s` Bang, parsed the same way. Case is kept: it is a question. */
function webQuery(q: string): string | null {
  if (!/^!s/i.test(q)) return null;
  const rest = q.slice(2);
  if (rest !== "" && !/^\s/.test(rest)) return null;
  return rest.trim();
}

/**
 * A deliberately crude stand-in for `rank.rs`.
 *
 * Substring, not the six-rung ladder. Reimplementing it here would be a second
 * matcher agreeing with the real one only until someone changed one. Being
 * obviously not the real thing is the property that matters.
 */
function matches(entry: Entry, needle: string): boolean {
  const q = needle.trim().toLowerCase();
  if (!q) return false;
  // Bangless never sees a clip (ADR-0006). Asserted in the visual layer, so the
  // mock has to be incapable of it rather than merely not doing it.
  if (entry.kind === "clip") return false;
  const words = entry.title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const acronym = words.map((w) => w[0]).join("");
  return (
    entry.title.toLowerCase().startsWith(q) ||
    words.some((w) => w.startsWith(q)) ||
    (q.length >= 2 && acronym.startsWith(q)) ||
    (entry.subtitle ?? "").toLowerCase().includes(`\\${q}`)
  );
}

/**
 * Force the browser build to report an in-progress application walk.
 *
 * Exposed on `window` alongside `emitShow` so Playwright can screenshot the
 * indexing state, which is otherwise a sub-second window that no test could catch
 * reliably.
 */
let indexing = false;
export function setIndexing(on: boolean) {
  indexing = on;
}

/**
 * Whether the browser build reports the hotkey as registered.
 *
 * From `?hotkey=failed` on the URL, not a setter: the Palette asks in a mount
 * effect, so a setter would lose that race. Not hypothetical — Raycast holds
 * `Alt+Space` here, so the banner is the default view.
 */
const hotkeyRegistered =
  typeof window === "undefined" ||
  new URLSearchParams(window.location.search).get("hotkey") !== "failed";

/** What the browser build reports as bound. Moved by `setHotkey`. */
let liveHotkey = "Alt+Space";

/** `?altspace=free` lets Alt+Space bind, so a successful reset can be driven. */
const altSpaceFree =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("altspace") === "free";

/** Whether the browser build's title bar shows the restore glyph. */
let maximized = false;

/** The last value passed to `setActionMenu`, for the visual layer to assert on. */
let lastMenuRequest: number | null = null;
export function menuRequest() {
  return lastMenuRequest;
}

/** The last value passed to `setBannerHeight`, likewise. */
let lastBannerHeight = 0;
export function bannerRequest() {
  return lastBannerHeight;
}

/** The last View pushed across the seam, for a test to assert against. */
let lastView: ViewKind | null = null;
export function viewRequest() {
  return lastView;
}

/** Whether the browser build reports `!v` as enabled. Default matches Rust's. */
let lastBang = true;

/** The retention the browser build reports. Default matches Rust's. */
let lastRetention: ClipRetention = "1-month";
export function retentionRequest() {
  return lastRetention;
}

/** The last mode pushed across the seam, for a test to assert against. */
let lastCalcPolicy: CalcPolicy = "automatic";
export function calcPolicyRequest() {
  return lastCalcPolicy;
}

/** The preferences the browser build reports. Defaults match Rust's. */
let snapshot: SettingsSnapshot = {
  reduceMotion: false,
  calcPolicy: "automatic",
  recents: true,
  tray: true,
  placement: "cursor",
  clipRetention: "1-month",
  clipBang: true,
  // `system`, matching Rust. Deterministic anyway: `playwright.config.ts` pins
  // `colorScheme: "dark"`, so what "system" resolves to is fixed by the harness
  // rather than by whatever the machine running the suite happens to be set to.
  appearance: "system",
  themeDark: "vela",
  themeLight: "vela",
  windowMode: "compact",
  uiSize: "default",
  superHotkey: false,
  filesBangless: false,
  filesFallback: false,
  pinAnswers: true,
  pinSearch: false,
  filesRoots: ["C:\\Users\\you\\Documents", "C:\\Programming"],
  filesExcludes: ["node_modules", ".git", "target"],
};

/** Rows in the owned recents list, for the clear-history confirmation. */
let openedRows = 12;

/** Executables excluded from clipboard capture, as the browser build reports. */
let blocked: string[] = ["keepass.exe", "1password.exe"];

/** Aliases the browser build reports. One points at nothing, deliberately. */
let aliasRows: AliasRow[] = [
  { alias: "ps", target: "app:photoshop", title: "Adobe Photoshop 2022" },
  { alias: "vpn", target: "app:gone" },
];

/**
 * Applications for the alias editor, title-sorted as Rust sorts them.
 *
 * Deliberately mixed: two with an alias, one with two, and several with none,
 * because the empty state is the row the editor exists to fill. Four carry an
 * icon key and four do not, so the initial-placeholder path is drawn too.
 */
let appRows: AppAliasRow[] = [
  { id: "app:photoshop", title: "Adobe Photoshop 2022", subtitle: "C:\\Program Files\\Adobe\\Photoshop.exe", icon: "0000000000000001", origin: "installed", aliases: ["ps"] },
  { id: "app:premiere", title: "Adobe Premiere Pro", subtitle: "C:\\Program Files\\Adobe\\Premiere.exe", icon: "0000000000000002", origin: "installed", aliases: ["prem", "pr"] },
  { id: "app:explorer", title: "File Explorer", subtitle: "C:\\Windows\\explorer.exe", icon: "0000000000000003", origin: "installed", aliases: ["explorer"] },
  { id: "app:firefox", title: "Firefox", subtitle: "C:\\Program Files\\Mozilla Firefox\\firefox.exe", origin: "installed", aliases: [] },
  { id: "app:chrome", title: "Google Chrome", subtitle: "C:\\Program Files\\Google\\Chrome\\chrome.exe", origin: "installed", aliases: ["chrome"] },
  { id: "app:notepad", title: "Notepad", subtitle: "C:\\Windows\\System32\\notepad.exe", origin: "installed", aliases: [] },
  { id: "app:code", title: "Visual Studio Code", subtitle: "C:\\Program Files\\Microsoft VS Code\\Code.exe", origin: "installed", aliases: [] },
  { id: "app:calculator", title: "Calculator", subtitle: "Store app", icon: "0000000000000004", origin: "store", aliases: [] },
  { id: "app:tf2", title: "Team Fortress 2", subtitle: "Steam", origin: "game", aliases: [] },
  // The long tail, and the reason the group is collapsed by default.
  { id: "app:a2ping", title: "a2ping", subtitle: "C:\\TeX\\miktex\\bin\\x64\\a2ping.exe", origin: "commandLine", aliases: [] },
  { id: "app:addr2line", title: "addr2line", subtitle: "C:\\MinGW\\bin\\addr2line.exe", origin: "commandLine", aliases: [] },
  { id: "app:adb", title: "adb", subtitle: "C:\\Users\\you\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe", origin: "commandLine", aliases: [] },
];

/**
 * Stand in for the other window having written a preference.
 *
 * The two windows share `settings.db` and nothing else, so this is what "Settings
 * changed it while the Palette was hidden" looks like from the browser build.
 */
export function setStoredPreference(patch: Partial<SettingsSnapshot>) {
  snapshot = { ...snapshot, ...patch };
}

/**
 * What an empty line returns in Expanded mode (v0.10).
 *
 * No Frecency table here, so it is a fixed slice with **more than one Kind in
 * it**: grouping is what the suite tests, and all-applications draws one heading
 * and proves nothing. Empty in Compact, matching `query.rs`.
 */
function expandedSuggestions(): Entry[] {
  if (snapshot.windowMode !== "expanded") return [];
  return [
    ...FIXTURES.filter((e) => e.kind === "app").slice(0, 4),
    COMMAND_FIXTURE,
    ...FIXTURES.filter((e) => e.kind === "system").slice(0, 2),
  ];
}

/**
 * Whether the browser build reports autostart as registered.
 *
 * Seeded from `__takyon_autostart` set before page load: the switch reads it on mount.
 * **True by default, as on a real install** (`firstrun::maybe_enable`, ADR-0015); a
 * false default drew every baseline with a switch the product ships turned on.
 */
let lastAutostart =
  (globalThis as { __takyon_autostart?: boolean }).__takyon_autostart ?? true;

/**
 * An error the next autostart write should reject with, or null to succeed.
 *
 * The one thing the mock can do that a real machine cannot do on demand: refuse
 * the registry write. tbd v0.1 §3's fix is a `try`/`catch`/`finally` that no
 * other test reaches, and forcing the failure by hand means a group policy.
 */
let autostartFailure: string | null = null;
/** Report autostart as unregistered, which no real first run leaves behind. */
export function setAutostart(on: boolean) {
  lastAutostart = on;
}

export function failAutostart(message: string | null) {
  autostartFailure = message;
}

/**
 * What the next update check finds (ADR-0040). Every state needs a feed, a
 * signature or a broken network to reach for real; `offline` and `badSignature`
 * are the two failures About must word differently.
 */
export type UpdateScenario = "available" | "current" | "unconfigured" | "offline" | "badSignature";
let updateScenario: UpdateScenario = "available";
let updateChecks = 0;
let updateFound = false;
export function setUpdateScenario(scenario: UpdateScenario) {
  updateScenario = scenario;
}
/** How many checks ran, so a test can prove About never checks on its own. */
export function updateCheckCount() {
  return updateChecks;
}

/**
 * The Palette's update row. None by default, so every existing Palette baseline
 * stays as it was; a test that wants one asks for it before the next show.
 */
let updateNoticeState: UpdateNotice | null = null;
let autoCheck = true;
export function setUpdateNotice(notice: UpdateNotice | null) {
  updateNoticeState = notice;
}

/**
 * About's licence list. A handful of real-looking rows rather than the 356 a
 * build ships: the visual layer checks layout, search and expansion, and the
 * Rust contract test checks the generated file.
 */
const MIT =
  "MIT License\n\nCopyright (c) Meta Platforms, Inc. and affiliates.\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction.";
const LICENCES: ThirdPartyLicences = {
  components: [
    {
      kind: "crate",
      name: "jiff",
      version: "0.2.15",
      licence: "Unlicense OR MIT",
      licenceName: "The Unlicense (Unlicense) OR MIT License (MIT)",
      repository: "https://github.com/BurntSushi/jiff",
      texts: [1, 2],
      canonical: false,
    },
    {
      kind: "crate",
      name: "serde",
      version: "1.0.228",
      licence: "MIT OR Apache-2.0",
      licenceName: "MIT License (MIT) OR Apache License 2.0 (Apache-2.0)",
      repository: "https://github.com/serde-rs/serde",
      texts: [3, 4],
      canonical: false,
    },
    {
      kind: "crate",
      name: "tauri",
      version: "2.11.5",
      licence: "Apache-2.0 OR MIT",
      licenceName: "Apache License 2.0 (Apache-2.0) OR MIT License (MIT)",
      repository: "https://github.com/tauri-apps/tauri",
      texts: [3, 4],
      canonical: false,
    },
    {
      kind: "crate",
      name: "windows-link",
      version: "0.2.1",
      licence: "MIT OR Apache-2.0",
      licenceName: "MIT License (MIT) OR Apache License 2.0 (Apache-2.0)",
      repository: null,
      texts: [5],
      canonical: true,
    },
    {
      kind: "npm",
      name: "@phosphor-icons/react",
      version: "2.1.10",
      licence: "MIT",
      licenceName: "MIT License (MIT)",
      repository: "https://github.com/phosphor-icons/react",
      texts: [2],
      canonical: false,
    },
    {
      kind: "npm",
      name: "react",
      version: "19.2.0",
      licence: "MIT",
      licenceName: "MIT License (MIT)",
      repository: "https://github.com/facebook/react",
      texts: [0],
      canonical: false,
    },
  ],
  texts: [
    { name: "LICENSE", text: MIT },
    { name: "UNLICENSE", text: "This is free and unencumbered software released into the public domain." },
    { name: "LICENSE-MIT", text: "The MIT License (MIT)\n\nCopyright (c) 2015 Andrew Gallant" },
    { name: "LICENSE-APACHE", text: "Apache License\nVersion 2.0, January 2004\nhttp://www.apache.org/licenses/\n\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION" },
    { name: "LICENSE-MIT", text: "Permission is hereby granted, free of charge, to any\nperson obtaining a copy of this software." },
    { name: "MIT", text: "MIT License\n\nCopyright (c) <year> <copyright holders>" },
  ],
};
let licenceLoads = 0;
let licenceFailure: string | null = null;
/** How many times the list was read, so a test can prove About alone reads nothing. */
export function licenceLoadCount() {
  return licenceLoads;
}
export function failLicences(message: string | null) {
  licenceFailure = message;
}

/** The same, for a `settings.db` write. An unwritable database is the real case. */
let preferenceFailure: string | null = null;
export function failPreferenceWrite(message: string | null) {
  preferenceFailure = message;
}

/**
 * Calculator rows for the visual layer, as a lookup table.
 *
 * **A fixture, not an implementation.** Reimplementing the real rules here would
 * give the screenshots something to agree with that is not the product. Answers
 * are copied from the Rust unit tests, so drift shows as a stale screenshot.
 */
const CALC_FIXTURES: Record<string, string> = {
  "12*1.18": "14.16",
  "10+30%": "13",
  "40 kg to lb": "88.1849 lb",
  "2024": "2,024",
};

/** v0.17's time zone card, copied from `v0_17_a_time_zone_answer_is_one_calc_card`. */
const TZ_FIXTURES: Record<string, Entry> = {
  "time in tokyo": {
    id: "calc:6:00 PM JST",
    title: "6:00 PM JST",
    subtitle: "11:00 AM CEST",
    kind: "calc",
    score: 1000,
    actions: ["copy_answer"],
    labels: [
      "your time · Central European Summer Time, UTC+2 · Wed 7 Oct",
      "Tokyo · Japan Standard Time, UTC+9 · Wed 7 Oct",
    ],
  },
};

/** Four-step date card exercises Compact value wrapping. */
const DATE_FIXTURES: Record<string, Entry> = {
  "1 month and 1 day and 1 month and 1 day from now": {
    id: "calc:30 December 2026",
    title: "30 December 2026",
    subtitle: "today + 1 month + 1 day + 1 month + 1 day",
    kind: "calc",
    score: 1000,
    actions: ["copy_answer"],
    labels: ["today · Wed 28 Oct 2026", "Wednesday"],
  },
};

function calcFixture(q: string): Entry[] {
  const card = TZ_FIXTURES[q.trim()] ?? DATE_FIXTURES[q.trim()];
  if (card) return [card];
  const answer = CALC_FIXTURES[q.trim()];
  if (!answer) return [];
  return [
    {
      id: `calc:${answer}`,
      title: answer,
      subtitle: q.trim(),
      kind: "calc",
      score: 1000,
      actions: ["copy_answer"],
    },
  ];
}

/* ------------------------------------------------------------------ Focus */

const MIN = 60_000;

/** The built-ins, trimmed: enough rows to draw every surface. */
const FOCUS_BUILTINS: FocusCategory[] = [
  {
    id: "social",
    name: "Social",
    icon: "UsersThree",
    items: [
      { key: "site:x.com", label: "X" },
      { key: "site:instagram.com", label: "Instagram" },
      { key: "site:reddit.com", label: "Reddit" },
      { key: "site:tiktok.com", label: "TikTok" },
    ],
  },
  {
    id: "messaging",
    name: "Messaging",
    icon: "ChatsCircle",
    items: [
      { key: "exe:discord.exe", label: "Discord" },
      { key: "exe:slack.exe", label: "Slack" },
      { key: "exe:whatsapp.exe", label: "WhatsApp" },
    ],
  },
  {
    id: "video",
    name: "Video & streaming",
    icon: "PlayCircle",
    items: [
      { key: "site:youtube.com", label: "YouTube" },
      { key: "site:netflix.com", label: "Netflix" },
      { key: "site:twitch.tv", label: "Twitch" },
    ],
  },
  {
    id: "news",
    name: "News",
    icon: "Newspaper",
    items: [
      { key: "site:news.google.com", label: "Google News" },
      { key: "site:bbc.com", label: "BBC" },
    ],
  },
  {
    id: "shopping",
    name: "Shopping",
    icon: "ShoppingBag",
    items: [
      { key: "site:amazon.com", label: "Amazon" },
      { key: "site:flipkart.com", label: "Flipkart" },
    ],
  },
  {
    id: "games",
    name: "Games",
    icon: "GameController",
    dynamic: "games",
    items: [{ key: "exe:steam.exe", label: "Steam" }],
  },
];

const PROTECTED = ["exe:explorer.exe", "exe:takyon.exe"];

/** Apps the mock machine has: Discord and Steam, two games through Steam. */
const FOCUS_KNOWN = [
  { key: "exe:discord.exe", icon: "app:discord" },
  { key: "exe:steam.exe", icon: "app:steam" },
];
const FOCUS_GAMES: FocusItem[] = [
  { key: "entry:steam:730", label: "Counter-Strike 2" },
  { key: "entry:steam:570", label: "Dota 2" },
];

/** `with_edits`, for the mock: the user's edits over the shipped list. */
type MockEdit = { category: string; item: FocusItem; removed: boolean };
let focusEdits: MockEdit[] = [];
function focusBuiltins(): FocusCategory[] {
  return FOCUS_BUILTINS.map((c) => {
    let items = [...c.items];
    const added: string[] = [];
    const removed: FocusItem[] = [];
    for (const e of focusEdits.filter((x) => x.category === c.id)) {
      if (e.removed) {
        items = items.filter((i) => i.key !== e.item.key);
        removed.push(e.item);
      } else if (!items.some((i) => i.key === e.item.key)) {
        items.push(e.item);
        added.push(e.item.key);
      }
    }
    return { ...c, items, added, removed };
  });
}

let focusCustom: FocusCategory[] = [];
let nextCustom = 1;
let focusLast: BlockList = { categories: ["social", "video"], items: ["exe:discord.exe"] };
const focusPrefs: FocusSettings = {
  snoozeMinutes: 3,
  restoreApps: false,
  confetti: true,
  confettiAmount: 70,
  surface: "bar",
  bang: false,
  hurdleShutdown: "strict",
  hurdleIdle: "strict",
  barPlace: "bottom",
  barOpacity: 90,
};
const focusListeners = new Set<(signal: FocusSignal) => void>();
const IDLE_VIEW: FocusView = {
  running: false,
  goal: "",
  strict: false,
  remainingMs: 0,
  endsAt: 0,
  paused: false,
  refused: [],
};
let focusNow: FocusView = IDLE_VIEW;
/** `?refusals=1`: Discord runs as administrator and Opera GX is open. */
let focusRefusals = false;
let frictionAt: number | null = null;

function emitFocus(signal: FocusSignal) {
  for (const cb of focusListeners) cb(signal);
}

function focusTick(): FocusView {
  if (!focusNow.running) return focusNow;
  const remainingMs = focusNow.paused
    ? focusNow.remainingMs
    : Math.max(0, focusNow.endsAt - Date.now());
  const frictionMs = frictionAt === null ? null : Math.max(0, frictionAt + 30_000 - Date.now());
  return { ...focusNow, remainingMs, frictionMs };
}

function changed(view: FocusView): FocusView {
  focusNow = view;
  const shown = focusTick();
  emitFocus({ kind: "view", view: shown });
  return shown;
}

/** Strict: has the retyped goal's countdown run out? */
function frictionReady() {
  return !focusNow.strict || (frictionAt !== null && Date.now() - frictionAt >= 30_000);
}

/** `?focus=running|strict|paused`, `&goal=…`, `?focusbang=1`, `?refusals=1`, `?baropacity=50`. */
(() => {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  // `?focusbang=1`: `!f` switched on, as Settings would leave it.
  if (params.get("focusbang") === "1") focusPrefs.bang = true;
  // `?baropacity=50`: the bar's panel at that opacity.
  const opacity = Number(params.get("baropacity"));
  if (opacity >= 30 && opacity <= 100) focusPrefs.barOpacity = opacity;
  focusRefusals = params.get("refusals") === "1";
  const mode = params.get("focus");
  if (mode !== "running" && mode !== "strict" && mode !== "paused") return;
  const remainingMs = 23 * MIN + 41_000;
  focusNow = {
    running: true,
    goal: params.get("goal") ?? "Write Focus manual page",
    strict: mode === "strict",
    remainingMs,
    endsAt: Date.now() + remainingMs,
    paused: mode === "paused",
    breakEndsAt: mode === "paused" ? Date.now() + 5 * MIN : null,
    refused: [],
  };
})();

/** Mirror of `duration.rs` for the shapes the form offers; not a full parser. */
function mockDuration(text: string): number {
  const t = text.trim().toLowerCase();
  if (t.startsWith("until ")) return 150 * MIN;
  const m =
    /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)?\s*(?:(\d+)\s*(?:m|min|mins|minutes?)?)?$/.exec(
      t,
    );
  if (!m) throw "Not a length or a time";
  const n = Number(m[1]);
  const hours = m[2]?.startsWith("h") ?? false;
  const ms = hours ? n * 60 * MIN + Number(m[3] ?? 0) * MIN : n * MIN;
  if (ms === 0) throw "Too short";
  if (ms > 24 * 60 * MIN) throw "Longer than a day";
  return ms;
}

let focusHistoryCleared = false;

/**
 * A believable fortnight, fixed rather than random so screenshots are stable.
 * Minutes per day, oldest first; the page clock is pinned by the fixture.
 */
const STATS_MINUTES = [0, 95, 140, 60, 0, 25, 180, 120, 75, 0, 210, 45, 160, 90];

function mockStats(days: number): FocusStats {
  if (focusHistoryCleared) {
    return { focusedMs: 0, sessions: 0, fullLength: 0, endedEarly: 0, strict: 0, blocks: 0, snoozes: 0, days: [], categories: [], blocked: [] };
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const list = Array.from({ length: days }, (_, i) => {
    const minutes = STATS_MINUTES[(STATS_MINUTES.length - days + i + STATS_MINUTES.length * 7) % STATS_MINUTES.length] ?? 0;
    return {
      start: today.getTime() - (days - 1 - i) * 86_400_000,
      focusedMs: minutes * MIN,
      sessions: minutes ? Math.ceil(minutes / 50) : 0,
      blocks: Math.round(minutes / 9),
    };
  });
  const focusedMs = list.reduce((a, d) => a + d.focusedMs, 0);
  const sessions = list.reduce((a, d) => a + d.sessions, 0);
  return {
    focusedMs,
    sessions,
    fullLength: Math.round(sessions * 0.7),
    endedEarly: sessions - Math.round(sessions * 0.7),
    strict: Math.round(sessions * 0.3),
    blocks: list.reduce((a, d) => a + d.blocks, 0),
    snoozes: Math.round(sessions / 3),
    days: list,
    categories: [
      { id: "social", focusedMs: Math.round(focusedMs * 0.8) },
      { id: "video", focusedMs: Math.round(focusedMs * 0.55) },
      { id: "messaging", focusedMs: Math.round(focusedMs * 0.3) },
    ],
    blocked: [
      { key: "site:youtube.com", count: 41 },
      { key: "exe:discord.exe", count: 27 },
      { key: "site:x.com", count: 19 },
      { key: "site:reddit.com", count: 8 },
    ],
  };
}

const focusMock = {
  focusParseDuration: async (text: string) => mockDuration(text),
  focusParseBang: async (line: string): Promise<FocusBangLine> => {
    const m = /^(.*?)\s*(\d+(?:\.\d+)?\s*(?:h|m)\w*(?:\s*\d+\s*m\w*)?|until .+)$/i.exec(line.trim());
    if (!m) return { goal: line.trim(), lengthMs: null, error: null };
    try {
      return { goal: m[1]!.trim(), lengthMs: mockDuration(m[2]!), error: null };
    } catch (e) {
      return { goal: m[1]!.trim(), lengthMs: null, error: String(e) };
    }
  },
  focusView: async () => focusTick(),
  focusPreview: async (list: BlockList): Promise<FocusRefusal[]> => {
    const out: FocusRefusal[] = list.items
      .filter((k) => PROTECTED.includes(k))
      .map((key) => ({ kind: "protected", key }));
    if (!focusRefusals) return out;
    if (list.items.includes("exe:discord.exe")) out.push({ kind: "elevated", key: "exe:discord.exe", name: "Discord" });
    const sites = list.categories.length > 0 || list.items.some((k) => k.startsWith("site:"));
    if (sites) out.push({ kind: "browser", name: "Opera GX", elevated: false });
    return out;
  },
  focusStart: async (request: FocusStartRequest) => {
    if (focusNow.running) throw { kind: "alreadyRunning" };
    const items = request.list.items.filter((k) => !PROTECTED.includes(k));
    if (request.list.categories.length + items.length === 0) throw { kind: "nothingToBlock" };
    focusLast = request.list;
    frictionAt = null;
    return changed({
      running: true,
      goal: request.goal.trim() || "Focus",
      strict: request.strict,
      remainingMs: request.lengthMs,
      endsAt: Date.now() + request.lengthMs,
      paused: false,
      refused: request.list.items.filter((k) => PROTECTED.includes(k)),
    });
  },
  focusPause: async (breakMinutes: number | null) => {
    if (!focusNow.running) throw { kind: "notRunning" };
    if (!frictionReady()) throw { kind: "needsFriction" };
    frictionAt = null;
    const remainingMs = Math.max(0, focusNow.endsAt - Date.now());
    return changed({
      ...focusNow,
      paused: true,
      remainingMs,
      breakEndsAt: breakMinutes ? Date.now() + breakMinutes * MIN : null,
    });
  },
  focusResume: async () => {
    if (!focusNow.running) throw { kind: "notRunning" };
    return changed({
      ...focusNow,
      paused: false,
      endsAt: Date.now() + focusNow.remainingMs,
      breakEndsAt: null,
    });
  },
  focusExtend: async (minutes: number) => {
    if (!focusNow.running) throw { kind: "notRunning" };
    return changed({
      ...focusNow,
      endsAt: focusNow.endsAt + minutes * MIN,
      remainingMs: focusNow.remainingMs + minutes * MIN,
    });
  },
  focusComplete: async () => {
    if (!focusNow.running) throw { kind: "notRunning" };
    if (!frictionReady()) throw { kind: "needsFriction" };
    frictionAt = null;
    changed(IDLE_VIEW);
    emitFocus({ kind: "ended", outcome: "completed" });
    return IDLE_VIEW;
  },
  focusSnooze: async (_key: string) => {
    if (focusNow.strict || focusPrefs.snoozeMinutes === 0) throw { kind: "notAllowed" };
  },
  focusTypeGoal: async (text: string) => {
    const ok = text.trim() === focusNow.goal.trim();
    if (ok) frictionAt = Date.now();
    changed(focusNow);
    return ok;
  },
  focusResetFriction: async () => {
    frictionAt = null;
  },
  focusCategories: async (): Promise<FocusCategories> => ({
    builtins: focusBuiltins(),
    custom: focusCustom,
  }),
  focusMembers: async (id: string): Promise<FocusMember[]> => {
    const c = [...focusBuiltins(), ...focusCustom].find((x) => x.id === id);
    if (!c) return [];
    const out: FocusMember[] = c.items.map((i) => {
      const known = FOCUS_KNOWN.find((k) => k.key === i.key);
      return {
        ...i,
        kind: i.key.startsWith("site:") ? "site" : "app",
        installed: Boolean(known) || i.key.startsWith("entry:"),
        icon: known?.icon ?? null,
        added: (c.added ?? []).includes(i.key),
        detected: false,
      };
    });
    if (c.dynamic === "games") {
      for (const g of FOCUS_GAMES) {
        if ((c.removed ?? []).some((r) => r.key === g.key)) continue;
        out.push({ ...g, kind: "app", installed: true, icon: null, added: false, detected: true });
      }
    }
    return out;
  },
  focusEditBuiltin: async (category: string, item: FocusItem, removed: boolean) => {
    const prior = focusEdits.find((e) => e.category === category && e.item.key === item.key);
    focusEdits = focusEdits.filter((e) => e !== prior);
    const shipped = FOCUS_BUILTINS.find((c) => c.id === category)?.items.some((i) => i.key === item.key);
    const undo = removed ? prior !== undefined && !prior.removed : shipped;
    if (!undo) focusEdits.push({ category, item, removed });
  },
  focusFetchIcons: async (_keys: string[]) => 0,
  focusBarFit: async (_width: number) => {},
  focusBarReveal: async (_side: "up" | "down" | null) => {},
  focusResetBuiltin: async (category: string) => {
    focusEdits = focusEdits.filter((e) => e.category !== category);
  },
  focusSaveCategory: async (category: FocusCategory) => {
    if (!category.name.trim()) throw "A Focus category needs a name";
    const saved = { ...category, id: category.id || `custom:${nextCustom++}` };
    focusCustom = [...focusCustom.filter((c) => c.id !== saved.id), saved];
    return saved;
  },
  focusDeleteCategory: async (id: string) => {
    focusCustom = focusCustom.filter((c) => c.id !== id);
  },
  focusExportCategories: async (ids: string[]) =>
    JSON.stringify(
      {
        version: 1,
        categories: focusCustom.filter((c) => ids.length === 0 || ids.includes(c.id)),
      },
      null,
      2,
    ),
  focusImportCategories: async (json: string) => {
    const file = JSON.parse(json) as { categories: FocusCategory[] };
    const saved: FocusCategory[] = [];
    for (const c of file.categories) {
      let name = c.name;
      for (let n = 2; focusCustom.some((x) => x.name === name); n++) name = `${c.name} (${n})`;
      const one = { ...c, id: `custom:${nextCustom++}`, name };
      focusCustom = [...focusCustom, one];
      saved.push(one);
    }
    return saved;
  },
  focusLastList: async () => focusLast,
  focusSettings: async () => ({ ...focusPrefs }),
  focusSetSetting: async (key: string, value: string) => {
    const k = key.replace("focus.", "");
    if (k === "snooze_minutes") focusPrefs.snoozeMinutes = Number(value);
    if (k === "restore_apps") focusPrefs.restoreApps = value === "1";
    if (k === "confetti") focusPrefs.confetti = value === "1";
    if (k === "confetti_amount") focusPrefs.confettiAmount = Number(value);
    if (k === "surface") focusPrefs.surface = value as FocusSettings["surface"];
    if (k === "bang") focusPrefs.bang = value === "1";
    if (k === "hurdle_shutdown")
      focusPrefs.hurdleShutdown = value as FocusSettings["hurdleShutdown"];
    if (k === "hurdle_idle") focusPrefs.hurdleIdle = value as FocusSettings["hurdleIdle"];
    if (k === "bar_place") focusPrefs.barPlace = value as FocusSettings["barPlace"];
    if (k === "bar_opacity") {
      focusPrefs.barOpacity = Number(value);
      emitFocus({ kind: "bar", opacity: focusPrefs.barOpacity });
    }
  },
  focusClearHistory: async () => {
    focusHistoryCleared = true;
  },
  focusStats: async (days: number): Promise<FocusStats> => mockStats(days),
  onFocus: (cb: (signal: FocusSignal) => void) => {
    focusListeners.add(cb);
    return () => {
      focusListeners.delete(cb);
    };
  },
};

export const mock = {
  dismiss: async () => {
    emitHide();
  },
  openSettings: async () => {},
  query: async (q: string, seq: number): Promise<QueryResult> => {
    // `!c` carries no Entries at all: the answer streams, so the response says
    // only which Agent would answer and what was asked.
    const ask = askQuery(q);
    if (ask !== null) {
      const route = askOrder.filter((kind) => askEnabled[kind]);
      return {
        seq,
        entries: [],
        statusRow: false,
        ask: { query: ask, agent: route[0] ?? null, order: route },
      };
    }
    // `!f` with the Bang on: the line goes back untouched (v0.16).
    if (focusPrefs.bang && /^!f(\s|$)/i.test(q)) {
      return { seq, entries: [], statusRow: true, focus: { line: q.replace(/^!f\s*/i, "") } };
    }
    // `!s` carries no Entries either, and no request is made here: typing the
    // Bang sends nothing, exactly as `query.rs` does it (ADR-0002).
    const web = webQuery(q);
    if (web !== null) {
      return {
        seq,
        entries: [],
        statusRow: false,
        web: {
          query: web,
          provider: "Exa",
          keylessProvider: "DuckDuckGo",
          hasKey: webKey !== null,
        },
      };
    }
    // `!v` is its own view. Unlike a Bangless query, an empty one lists history
    // rather than nothing — the Mode *is* the list.
    const clips = clipQuery(q);
    if (clips !== null) {
      return {
        seq,
        entries: CLIP_FIXTURES.filter(
          (e) => !deletedClips.has(e.id) && e.title.toLowerCase().includes(clips),
        ),
        statusRow: false,
      };
    }
    return {
      seq,
      entries: q.trim()
        ? [
            ...calcFixture(q),
            ...[...FIXTURES, COMMAND_FIXTURE].filter((e) => matches(e, q)),
            ...focusCommands(q),
            ...awakeCommands(q),
            ...(/^(pick|colou?r)/i.test(q.trim()) ? [PICK_FIXTURE] : []),
          ]
        : // Expanded's first view (v0.10). Rust answers the empty line with the
          // top Frecency Entries in that mode only; here the same branch hands
          // back a fixed slice, so the suggestions view has something to draw
          // and something to group.
          expandedSuggestions(),
      // The walk reserves no row since v0.9: it reports in Settings and the
      // tray, and `indexing` here only drives those.
      statusRow: false,
    };
  },
  /** The same table Rust ships, so the footer draws in the browser build too. */
  actionLabels: async (): Promise<Action[]> => Object.values(ACTION_LABELS),
  actionsFor: async (entryId: string): Promise<Action[]> => {
    // A calc id is not in FIXTURES: it is minted per query, exactly as Rust mints
    // one per keystroke, so its menu comes from the id rather than a lookup.
    const entry = entryId.startsWith("calc:")
      ? { actions: ["copy_answer"] }
      : (CLIP_FIXTURES.find((e) => e.id === entryId) ??
        [...FIXTURES, COMMAND_FIXTURE, PICK_FIXTURE, ...FOCUS_COMMAND_FIXTURES, AWAKE_COMMAND_FIXTURE].find((e) => e.id === entryId));
    // `flatMap`, not `map().filter(Boolean)`: with `noUncheckedIndexedAccess`
    // the lookup is `Action | undefined` and `filter` does not narrow it.
    // Returning `[]` for an unknown id also mirrors Rust.
    return (entry?.actions ?? []).flatMap((id) => {
      const action = ACTION_LABELS[id];
      return action ? [action] : [];
    });
  },
  /**
   * No window to resize outside Tauri. Recorded rather than ignored so a test can
   * at least assert the Palette *told* the window — the resize itself is Rust's,
   * and its arithmetic is unit-tested there.
   */
  setActionMenu: async (actions: number | null) => {
    lastMenuRequest = actions;
  },
  /** Also recorded rather than acted on: there is no window here to grow. */
  setBannerHeight: async (height: number) => {
    lastBannerHeight = Math.ceil(height);
  },
  /** Recorded, not enforced: the rule this sets lives in Rust (TBC-0007). */
  setCalcPolicy: async (mode: CalcPolicy) => {
    lastCalcPolicy = mode;
  },
  activate: async (entryId: string, actionId: string) => {
    // Launching is the one thing the browser build genuinely cannot do. Hiding is
    // what the real path does first, so the mock does that much and stops —
    // except for the one action Rust does not hide for, which it applies.
    if (actionId === "delete_clip") deletedClips.add(entryId);
    else emitHide();
  },
  /** Retention, recorded rather than applied: there is no history here to sweep. */
  clipRetention: async (): Promise<ClipRetention> => lastRetention,
  clipRetentionImpact: async (_value: ClipRetention) => CLIP_FIXTURES.length,
  setClipRetention: async (value: ClipRetention) => {
    lastRetention = value;
    return 0;
  },
  clipClear: async () => 0,
  clipDiskBytes: async () => 6_291_456,
  /** A drawn gradient stands in for a screenshot; no protocol handler here. */
  clipImageUrl: (_id: number, _part: "thumb" | "full") => mockImage(),
  /** Recorded, not applied: there is no native window here to resize. */
  setView: async (view: ViewKind | null) => {
    lastView = view;
  },
  clipPage: async (query: string, limit?: number) => {
    const q = query.trim().toLowerCase();
    // Images have no text to match, as in Rust: a query never finds one.
    const live = CLIP_ROWS.filter((c) => !deletedClips.has(`clip:${c.id}`));
    const hits = q
      ? live.filter((c) => c.kind === "text" && c.preview.toLowerCase().includes(q))
      : live;
    return hits.slice(0, limit ?? 200);
  },
  clipBang: async () => lastBang,
  setClipBang: async (on: boolean) => {
    lastBang = on;
  },
  /**
   * No protocol handler outside Tauri, so no icon. The empty string makes the row
   * render its placeholder, which is what keeps the screenshots identical on every
   * machine regardless of what is installed on it.
   */
  iconUrl: (_key: string) => "",
  // No favicons in the mock: the visual suite must draw the letter tiles, which
  // is the state every source is in until Rust has fetched one.
  faviconUrl: (_host: string) => "",
  /**
   * Ready with a plausible count. The visual suite never walks a disk, so a
   * Building state here would be permanent rather than transient.
   */
  setFilesBangless: async (on: boolean) => {
    snapshot = { ...snapshot, filesBangless: on };
  },
  setFilesFallback: async (on: boolean) => {
    snapshot = { ...snapshot, filesFallback: on };
  },
  setPinAnswers: async (on: boolean) => {
    if (preferenceFailure !== null) throw new Error(preferenceFailure);
    snapshot = { ...snapshot, pinAnswers: on };
  },
  setPinSearch: async (on: boolean) => {
    if (preferenceFailure !== null) throw new Error(preferenceFailure);
    snapshot = { ...snapshot, pinSearch: on };
  },
  setFilesRoots: async (roots: string[], excludes: string[]) => {
    snapshot = { ...snapshot, filesRoots: roots, filesExcludes: excludes };
  },
  // Fixed rather than probed: the browser build has no machine to probe, and a
  // screenshot suite needs the same two roots back every time it resets.
  resetFilesRoots: async () => {
    const roots = ["C:\\Users\\you\\Documents", "C:\\Programming"];
    snapshot = {
      ...snapshot,
      filesRoots: roots,
      filesExcludes: ["node_modules", ".git", "target"],
      filesBangless: false,
      filesFallback: false,
    };
    return roots;
  },
  openedCount: async () => openedRows,
  clearOpened: async () => {
    const gone = openedRows;
    openedRows = 0;
    return gone;
  },
  fileIndexStatus: async (): Promise<FileIndexReport> => ({
    state: "ready",
    entries: 26844,
    generation: 1,
  }),
  hotkeyStatus: async (): Promise<HotkeyStatus> => ({
    accelerator: liveHotkey,
    registered: hotkeyRegistered,
    ...(hotkeyRegistered
      ? {}
      : { error: "Another application is already holding it." }),
  }),
  updateCheck: async (): Promise<UpdateCheck> => {
    updateChecks++;
    updateFound = false;
    switch (updateScenario) {
      case "unconfigured":
        return { state: "unconfigured" };
      case "current":
        return { state: "current", version: __APP_VERSION__ };
      case "offline":
        throw new Error("Couldn't reach the update feed. Check the connection and try again.");
      default:
        updateFound = true;
        return {
          state: "available",
          version: "1.0.0",
          notes: [
            "- **Update notices.** The Palette shows when a new version is ready.",
            "- Faster first paint.",
          ].join("\n\n"),
        };
    }
  },
  /** Halts at `installing`, as a real one does: Windows exits into the installer. */
  updateInstall: async (onProgress: (p: UpdateProgress) => void): Promise<void> => {
    if (!updateFound) throw new Error("Check for updates first.");
    const total = 8_000_000;
    for (const downloaded of [2_000_000, 6_000_000, total]) {
      onProgress({ phase: "downloading", downloaded, total });
    }
    if (updateScenario === "badSignature") {
      throw new Error("The download failed its signature check. Nothing was installed.");
    }
    onProgress({ phase: "installing" });
    await new Promise<never>(() => {});
  },
  /** Same rule as Rust: a row from an earlier run checks again before installing. */
  updateInstallNow: async (onProgress: (p: UpdateProgress) => void): Promise<void> => {
    if (!updateFound) {
      if (updateScenario === "offline") {
        throw new Error("Couldn't reach the update feed. Check the connection and try again.");
      }
      updateFound = updateScenario === "available" || updateScenario === "badSignature";
      if (!updateFound) throw new Error("Takyon is already up to date.");
    }
    return mock.updateInstall(onProgress);
  },
  updateNotice: async () => updateNoticeState,
  dismissUpdateNotice: async () => {
    if (updateNoticeState?.kind === "whatsNew") updateNoticeState = null;
  },
  thirdPartyLicences: async (): Promise<ThirdPartyLicences> => {
    licenceLoads++;
    if (licenceFailure) throw new Error(licenceFailure);
    return LICENCES;
  },
  updateAutoCheck: async () => autoCheck,
  setUpdateAutoCheck: async (on: boolean) => {
    autoCheck = on;
  },
  reportFirstPixel: async (_showId: number) => {},
  reportFirstEntry: async (_seq: number) => {},
  autostartIsEnabled: async () => lastAutostart,
  autostartSetEnabled: async (on: boolean) => {
    // Refused first, written second — the order the registry uses. A rejected
    // write must leave the reported state untouched, or the test would pass on a
    // mock that lies in the same direction as the bug.
    if (autostartFailure !== null) throw new Error(autostartFailure);
    lastAutostart = on;
  },
  settingsSnapshot: async (): Promise<SettingsSnapshot> => {
    settingsReads++;
    return snapshot;
  },
  setReduceMotion: async (on: boolean) => {
    // Same order as autostart: refused first, written second, so a test cannot
    // pass against a mock that lies in the same direction as the bug.
    if (preferenceFailure !== null) throw new Error(preferenceFailure);
    snapshot = { ...snapshot, reduceMotion: on };
  },
  migrateLocalPrefs: async (legacy: Partial<SettingsSnapshot>): Promise<SettingsSnapshot> => {
    // Same rule as Rust's: a value already held wins, so this is idempotent.
    snapshot = { ...legacy, ...snapshot };
    return snapshot;
  },
  setRecents: async (on: boolean) => {
    snapshot = { ...snapshot, recents: on };
  },
  setTray: async (on: boolean) => {
    // Mirrors the Rust rule: the tray cannot be hidden while the hotkey is dead.
    if (!on && !hotkeyRegistered) {
      throw new Error(
        "The tray icon is the only way in while the hotkey is unregistered. Rebind the hotkey first.",
      );
    }
    snapshot = { ...snapshot, tray: on };
  },
  setPlacement: async (value: SettingsSnapshot["placement"]) => {
    snapshot = { ...snapshot, placement: value };
  },
  hotkeyChoices: async () => [
    "Alt+Space",
    "Ctrl+Space",
    "Alt+Shift+Space",
    "Ctrl+Shift+Space",
    "Ctrl+Alt+Space",
    "Ctrl+Shift+P",
  ],
  setHotkey: async (accelerator: string): Promise<HotkeyStatus> => {
    // One chord stands in for "already held by something else", so the refusal
    // path has a way to be exercised without a second application.
    if (accelerator === "Alt+Space" && !altSpaceFree) {
      return {
        accelerator: liveHotkey,
        registered: true,
        error: "Another application is already holding it. Kept " + liveHotkey + ".",
      };
    }
    liveHotkey = accelerator;
    return { accelerator, registered: true };
  },
  pickerSettings: async () => ({ ...picker }),
  // `Win+Alt+C` stands in for a chord something else holds.
  setPickerHotkey: async (choice: string): Promise<PickerSettings> => {
    const { error: _, ...rest } = picker;
    if (choice === "Win+Alt+C") {
      const kept = picker.registered ? ` Kept ${picker.hotkey}.` : " No shortcut is bound.";
      picker = { ...rest, error: `Another application is already holding ${choice}.${kept}` };
    } else {
      picker = { ...rest, hotkey: choice, registered: choice !== "off" };
    }
    return { ...picker };
  },
  setPickerFormat: async (value: ColorFormat) => {
    picker = { ...picker, format: value };
  },
  clipBlocklist: async () => [...blocked],
  setClipBlocked: async (exe: string, block: boolean) => {
    const name = exe.trim().toLowerCase();
    if (!name) throw new Error("an executable name is required");
    blocked = block
      ? [...new Set([...blocked, name])]
      : blocked.filter((e) => e !== name);
    return [...blocked];
  },
  aliases: async () => [...aliasRows],
  applicationRows: async (): Promise<AppAliasRow[]> => appRows,
  setAliasesFor: async (target: string, next: string[]) => {
    const wanted = next.map((a) => a.trim().toLowerCase()).filter(Boolean);
    appRows = appRows.map((row) =>
      row.id === target ? { ...row, aliases: wanted } : row,
    );
  },
  setAlias: async (alias: string, target: string | null) => {
    const name = alias.trim();
    if (!name) throw new Error("an alias needs a name");
    aliasRows =
      target === null
        ? aliasRows.filter((r) => r.alias !== name)
        : [...aliasRows.filter((r) => r.alias !== name), { alias: name, target }];
    aliasRows.sort((a, b) => a.alias.localeCompare(b.alias));
  },
  setAppearance: async (value: SettingsSnapshot["appearance"]) => {
    snapshot = { ...snapshot, appearance: value };
  },
  setThemeFamily: async (appearance: "dark" | "light", id: string) => {
    snapshot =
      appearance === "dark"
        ? { ...snapshot, themeDark: id }
        : { ...snapshot, themeLight: id };
  },
  setWindowMode: async (value: SettingsSnapshot["windowMode"]) => {
    snapshot = { ...snapshot, windowMode: value };
  },
  // Always true in the browser: there is no hook to install and no way to fail,
  // so the switch settles where it was clicked. The Tauri path is the one that
  // can disagree, which is why the command returns a boolean at all.
  setSuperHotkey: async (on: boolean) => {
    snapshot = { ...snapshot, superHotkey: on };
    return on;
  },
  setUiSize: async (value: SettingsSnapshot["uiSize"]) => {
    snapshot = { ...snapshot, uiSize: value };
  },
  // The browser build has no window to drive, so these record intent and let the
  // title bar render and be asserted on like any other control.
  windowMinimize: async () => {},
  windowToggleMaximize: async () => {
    maximized = !maximized;
  },
  windowIsMaximized: async () => maximized,
  windowClose: async () => {},
  onWindowResized: (_cb: () => void) => () => {},
  openCrashLogs: async () => {},
  onShow: (cb: ShowListener) => {
    showListeners.add(cb);
    return () => {
      showListeners.delete(cb);
    };
  },
  onHide: (cb: () => void) => {
    hideListeners.add(cb);
    return () => {
      hideListeners.delete(cb);
    };
  },
  appsIndexing: async () => indexing,
  // Rust's `lead_sole_agent`: a first run with one Agent installed ranks it first.
  agentSnapshots: async (): Promise<AgentSnapshot[]> => {
    const installed = agentFixtures.filter((snapshot) => snapshot.installed);
    const sole = installed.length === 1 ? installed[0]?.kind : undefined;
    if (sole && !askChosen) {
      askOrder = [sole, ...askOrder.filter((kind) => kind !== sole)];
      askEnabled = { ...askEnabled, [sole]: true };
      askChosen = true;
    }
    return agentFixtures;
  },
  // The Windows shape, which is what the screenshots are rasterised on.
  agentPathReport: async (): Promise<PathReport | null> => ({
    source: "registry",
    entries: 42,
    added: 3,
  }),
  agentSettings: async (): Promise<AgentSettings> => ({
    order: [...askOrder],
    enabled: { ...askEnabled },
    cwd: askCwd,
    scratch: String.raw`C:\Users\you\AppData\Local\v3sper\takyon\scratch`,
    models: { ...askModels },
    efforts: { ...askEfforts },
    searchModels: { ...searchModels },
    // Rust's `AgentDriver::search_model` defaults, as the real call returns them.
    searchDefaults: { claude: "haiku", codex: "gpt-6-luna", opencode: "opencode/big-pickle" },
  }),
  agentModels: async (agent: AgentKind) => [...AGENT_MODELS[agent]],
  setAskOrder: async (order: AgentKind[]) => {
    askOrder = [...order];
    askChosen = true;
  },
  setAskEnabled: async (agent: AgentKind, enabled: boolean) => {
    askEnabled = { ...askEnabled, [agent]: enabled };
    askChosen = true;
  },
  setAskCwd: async (path: string) => {
    askCwd = path.trim();
  },
  setAskModel: async (agent: AgentKind, model: string) => {
    askModels = { ...askModels, [agent]: model.trim() };
  },
  setAskEffort: async (agent: AgentKind, effort: string) => {
    askEfforts = { ...askEfforts, [agent]: effort.trim() };
  },
  setSearchModel: async (agent: AgentKind, model: string) => {
    if (preferenceFailure !== null) throw new Error(preferenceFailure);
    searchModels = { ...searchModels, [agent]: model.trim() };
  },
  agentAsk: async (args: { agent: AgentKind; prompt: string; session?: string }) => {
    const turnId = nextTurnId++;
    const session = args.session ?? `mock-session-${turnId}`;
    if (turnFailure !== null) {
      const failure = turnFailure;
      setTimeout(() => emitTurn({ turnId, kind: "failed", ...failure }), 10);
      return turnId;
    }
    // Three ticks rather than one: a single event would never catch a renderer
    // that overwrites the answer instead of appending to it.
    emitTurn({ turnId, kind: "started", session, model: "mock-model" });
    // Rust's order on a fallback: the failed Agent's `started`, then `fallback`,
    // then the next Agent's answer. Synchronous on purpose: a missing Agent
    // falls back before `agentAsk` returns, and `useTurn` must buffer it.
    const handover = turnFallback;
    if (handover) {
      const { from, to, label, failure } = handover;
      emitTurn({ turnId, kind: "fallback", from, to, label, ...failure });
    }
    for (const [i, delta] of MOCK_ANSWER.entries()) {
      setTimeout(() => emitTurn({ turnId, kind: "text", delta }), 10 * (i + 1));
    }
    setTimeout(
      () => emitTurn({ turnId, kind: "done", session }),
      10 * (MOCK_ANSWER.length + 1),
    );
    return turnId;
  },
  agentCancel: async (_turnId: number) => {},
  webSettings: async (): Promise<WebSettings> => ({
    provider: "Exa",
    keylessProvider: "DuckDuckGo",
    hasKey: webKey !== null,
    hint: webKey ? `…${webKey.slice(-4)}` : undefined,
    signupUrl: "https://dashboard.exa.ai/api-keys",
  }),
  setWebKey: async (keyValue: string) => {
    webKey = keyValue.trim() === "" ? null : keyValue.trim();
  },
  webSearch: async (query: string) => {
    const searchId = nextSearchId++;
    if (webFailure !== null) {
      setTimeout(() => emitSearch({ searchId, kind: "failed", message: webFailure! }), 10);
      return searchId;
    }
    if (webKey === null) {
      setTimeout(
        () =>
          emitSearch({
            searchId,
            kind: "failed",
            message: "No Exa key. Add one in Settings → Web search.",
          }),
        10,
      );
      return searchId;
    }
    // The same three phases Rust emits, in order and on separate ticks: a
    // renderer that skips straight to the answer would pass a single-event mock.
    emitSearch({ searchId, kind: "searching", provider: webKey !== null ? "Exa" : "DuckDuckGo" });
    const turnId = nextTurnId++;
    setTimeout(() => emitSearch({ searchId, kind: "reading", sources: SEARCH_HITS }), 10);
    const answering = () => {
      emitSearch({ searchId, kind: "answering", turnId, agent: "Claude Code" });
      emitTurn({ turnId, kind: "started", session: `mock-search-${turnId}` });
      for (const [i, delta] of MOCK_SYNTHESIS.entries()) {
        setTimeout(() => emitTurn({ turnId, kind: "text", delta }), 10 * (i + 1));
      }
      setTimeout(() => emitTurn({ turnId, kind: "done" }), 10 * (MOCK_SYNTHESIS.length + 1));
    };
    if (holdReading) {
      releaseReading = answering;
    } else {
      setTimeout(answering, 20);
    }
    void query;
    return searchId;
  },
  webCancel: async (_searchId: number) => {},
  openUrl: async (url: string) => {
    opened.push(url);
  },
  openWebQuery: async (query: string) => {
    opened.push(`search:${query}`);
  },
  onSearch: (cb: (message: SearchMessage) => void) => {
    searchListeners.add(cb);
    return () => {
      searchListeners.delete(cb);
    };
  },
  onTurn: (cb: (message: TurnMessage) => void) => {
    turnListeners.add(cb);
    return () => {
      turnListeners.delete(cb);
    };
  },
  ...focusMock,
  ...awakeMock(mockDuration),
};
