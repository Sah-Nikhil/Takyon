/**
 * THE seam: the only file that talks to Tauri (ADR-0009). An ESLint rule enforces
 * it rather than trusting review.
 *
 * It buys two things. The UI runs outside Tauri, falling back to `api.mock.ts`,
 * which is what makes TBC-0007's visual layer possible at all. And every command
 * the frontend can issue sits in one reviewable place, which is how ADR-0002's
 * "no network on the Bangless path" stays checkable by reading.
 */

import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  isEnabled as autostartIsEnabledPlugin,
  enable as autostartEnablePlugin,
  disable as autostartDisablePlugin,
} from "@tauri-apps/plugin-autostart";
import {
  EVENT_HIDE,
  EVENT_SHOW,
  EVENT_TURN,
  type Action,
  type AgentKind,
  type AgentSettings,
  type AgentSnapshot,
  type PathReport,
  type TurnMessage,
  type SearchMessage,
  type WebSettings,
  EVENT_SEARCH,
  EVENT_FOCUS,
  EVENT_AWAKE,
  type AwakeView,
  type BlockList,
  type FocusBangLine,
  type FocusCategories,
  type FocusCategory,
  type FocusItem,
  type FocusMember,
  type FocusRefusal,
  type FocusSettings,
  type FocusSignal,
  type FocusStartRequest,
  type FocusStats,
  type FocusView,
  type AliasRow,
  type AppAliasRow,
  type Placement,
  type AppearanceMode,
  type WindowMode,
  type UiSize,
  type CalcPolicy,
  type ClipRetention,
  type ClipRow,
  type ViewKind,
  type FileIndexReport,
  type HotkeyStatus,
  type UpdateCheck,
  type UpdateNotice,
  type UpdateProgress,
  type QueryResult,
  type SettingsSnapshot,
  type ShowPayload,
  type ThirdPartyLicences,
  type ColorFormat,
  type PickerSettings,
} from "@takyon/shared";
import { mock } from "./api.mock";

/**
 * Runtime detection rather than a build-time alias. A build flag would mean the
 * browser build and the Tauri build are different bundles, so a visual test could
 * pass against code that never ships.
 */
export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const dismiss = () => (inTauri ? invoke<void>("dismiss") : mock.dismiss());

export const openSettings = () =>
  inTauri ? invoke<void>("open_settings") : mock.openSettings();

export const hotkeyStatus = () =>
  inTauri ? invoke<HotkeyStatus>("hotkey_status") : mock.hotkeyStatus();

/**
 * Ask the update feed whether a newer Takyon exists (ADR-0040). The only path
 * to it is About's button: nothing calls this on mount, show or a timer.
 */
export const updateCheck = () =>
  inTauri ? invoke<UpdateCheck>("update_check") : mock.updateCheck();

/**
 * Download, verify and install what the last check found. On Windows the app
 * exits into the installer, so a resolve means it never happened there.
 */
export function updateInstall(onProgress: (p: UpdateProgress) => void): Promise<void> {
  if (!inTauri) return mock.updateInstall(onProgress);
  const channel = new Channel<UpdateProgress>();
  channel.onmessage = onProgress;
  return invoke<void>("update_install", { onProgress: channel });
}

/** Enter on the Palette's update row: asks the feed if this run never did. */
export function updateInstallNow(onProgress: (p: UpdateProgress) => void): Promise<void> {
  if (!inTauri) return mock.updateInstallNow(onProgress);
  const channel = new Channel<UpdateProgress>();
  channel.onmessage = onProgress;
  return invoke<void>("update_install_now", { onProgress: channel });
}

/** The update row Rust holds in memory. The show event carries it too. */
export const updateNotice = () =>
  inTauri ? invoke<UpdateNotice | null>("update_notice") : mock.updateNotice();

/** "See what's new" was opened; Rust drops the row until the next update. */
export const dismissUpdateNotice = () =>
  inTauri ? invoke<void>("update_notice_dismiss") : mock.dismissUpdateNotice();

/** The daily background check (ADR-0040). On unless switched off. */
export const updateAutoCheck = () =>
  inTauri ? invoke<boolean>("update_auto_check") : mock.updateAutoCheck();

export const setUpdateAutoCheck = (on: boolean) =>
  inTauri ? invoke<void>("set_update_auto_check", { on }) : mock.setUpdateAutoCheck(on);

/** About's licence list, read from the bundled manifest only when its view opens. */
export const thirdPartyLicences = () =>
  inTauri ? invoke<ThirdPartyLicences>("third_party_licences") : mock.thirdPartyLicences();

/** Whether file Entries join Bangless results (v0.7 task 11). Default off. */
export const setFilesBangless = (on: boolean) =>
  inTauri ? invoke<void>("set_files_bangless", { on }) : mock.setFilesBangless(on);

export const setFilesFallback = (on: boolean) =>
  inTauri ? invoke<void>("set_files_fallback", { on }) : mock.setFilesFallback(on);

/** Whether a `!c` answer stays open on a click away (ADR-0042). */
export const setPinAnswers = (on: boolean) =>
  inTauri ? invoke<void>("set_pin_answers", { on }) : mock.setPinAnswers(on);

/** Whether a `!s` answer stays open on a click away (ADR-0042, amended). */
export const setPinSearch = (on: boolean) =>
  inTauri ? invoke<void>("set_pin_search", { on }) : mock.setPinSearch(on);

/** Replace the indexed roots and exclusions, then rebuild in the background. */
export const setFilesRoots = (roots: string[], excludes: string[]) =>
  inTauri
    ? invoke<void>("set_files_roots", { roots, excludes })
    : mock.setFilesRoots(roots, excludes);

/**
 * Forget every File Search preference, back to the probed defaults (v0.10).
 *
 * Returns the roots as they now stand rather than nothing: the defaults are
 * *computed* on each read (TBC-0005), so the page cannot know what a reset
 * produced without being told.
 */
export const resetFilesRoots = () =>
  inTauri ? invoke<string[]>("reset_files_roots") : mock.resetFilesRoots();

/** How many rows the owned recents list holds, for the confirmation. */
export const openedCount = () =>
  inTauri ? invoke<number>("opened_count") : mock.openedCount();

export const clearOpened = () =>
  inTauri ? invoke<number>("clear_opened") : mock.clearOpened();

/**
 * What the file index can promise right now (§5 task 7).
 *
 * Its own call rather than a field on `QueryResult`: the state changes on the
 * walk's schedule, not the user's, so riding the keystroke path would ship the
 * same three words on every keypress.
 */
export const fileIndexStatus = () =>
  inTauri
    ? invoke<FileIndexReport>("file_index_status")
    : mock.fileIndexStatus();

/**
 * One keystroke, one `invoke` — never one per Source (ADR-0009).
 *
 * `seq` is monotonic and echoed back. **Discard any response whose `seq` is lower
 * than the newest seen**, or a slow keystroke's results overwrite a fast one's
 * and the Palette answers a prefix of what is now typed.
 */
export const query = (q: string, seq: number) =>
  inTauri ? invoke<QueryResult>("query", { q, seq }) : mock.query(q, seq);

/**
 * Tell Rust the Entries for `seq` have been painted.
 *
 * §10's "hotkey to first Entry" budget, measurable from v0.2 because that is
 * when a Source exists to produce one. Rust holds both timestamps, as with
 * `reportFirstPixel`.
 */
export const reportFirstEntry = (seq: number) =>
  inTauri ? invoke<void>("report_first_entry", { seq }) : mock.reportFirstEntry(seq);

/**
 * Tell Rust when the calculator may answer (v0.4).
 *
 * Still pushed, because the rule is enforced inside the Source on the keystroke
 * path. Since v0.6 Rust also stores it, so startup no longer has to wait for a
 * window to mount before the choice takes effect.
 */
export const setCalcPolicy = (policy: CalcPolicy) =>
  inTauri ? invoke<void>("set_calc_policy", { policy }) : mock.setCalcPolicy(policy);

/**
 * Every stored preference, read once on mount (v0.6).
 *
 * Replaces the `localStorage` reads `prefs.ts` did through v0.5. Asynchronous,
 * which the Palette can afford: it mounts at startup while hidden, so the read
 * lands long before any show.
 */
export const settingsSnapshot = () =>
  inTauri ? invoke<SettingsSnapshot>("settings_snapshot") : mock.settingsSnapshot();

/** Turn our own animations off, or back on. */
export const setReduceMotion = (on: boolean) =>
  inTauri ? invoke<void>("set_reduce_motion", { on }) : mock.setReduceMotion(on);

/**
 * Carry v0.1's `localStorage` preferences into `settings.db` (task 8b).
 *
 * Only a window can read `localStorage`, so the values are sent rather than
 * found. Rust ignores any key it already holds, which is what makes calling this
 * on every mount safe.
 */
export const migrateLocalPrefs = (legacy: Partial<SettingsSnapshot>) =>
  inTauri
    ? invoke<SettingsSnapshot>("migrate_local_prefs", legacy)
    : mock.migrateLocalPrefs(legacy);

/** Whether the Recents Source contributes Entries (v0.6). */
export const setRecents = (on: boolean) =>
  inTauri ? invoke<void>("set_recents", { on }) : mock.setRecents(on);

/**
 * Show or hide the tray icon.
 *
 * **Rejects while the hotkey is unregistered**: the Palette has no taskbar
 * button, so the tray would be the only way in and out.
 */
export const setTray = (on: boolean) =>
  inTauri ? invoke<void>("set_tray", { on }) : mock.setTray(on);

/** Which monitor the Palette opens on. */
export const setPlacement = (value: Placement) =>
  inTauri ? invoke<void>("set_placement", { value }) : mock.setPlacement(value);

/** The bindings the Keyboard page offers. Rust owns the list (ADR-0009). */
export const hotkeyChoices = () =>
  inTauri ? invoke<string[]>("hotkey_choices") : mock.hotkeyChoices();

/**
 * Rebind the global hotkey. Returns what is live afterwards.
 *
 * A refused chord leaves the previous binding registered, so the response is
 * the truth rather than the request — the control reads it, not what was clicked.
 */
export const setHotkey = (accelerator: string) =>
  inTauri
    ? invoke<HotkeyStatus>("set_hotkey", { accelerator })
    : mock.setHotkey(accelerator);

/** The color picker's shortcut and copied format (v0.19). */
export const pickerSettings = () =>
  inTauri ? invoke<PickerSettings>("picker_settings") : mock.pickerSettings();

/** Rebind the picker, or `"off"`. The response is the truth, as in `setHotkey`. */
export const setPickerHotkey = (choice: string) =>
  inTauri
    ? invoke<PickerSettings>("set_picker_hotkey", { choice })
    : mock.setPickerHotkey(choice);

export const setPickerFormat = (value: ColorFormat) =>
  inTauri ? invoke<void>("set_picker_format", { value }) : mock.setPickerFormat(value);

/** Executables whose clipboard is never recorded (ADR-0006). */
export const clipBlocklist = () =>
  inTauri ? invoke<string[]>("clip_blocklist") : mock.clipBlocklist();

/** Add or remove one executable. Returns the list as it now stands. */
export const setClipBlocked = (exe: string, blocked: boolean) =>
  inTauri
    ? invoke<string[]>("set_clip_blocked", { exe, blocked })
    : mock.setClipBlocked(exe, blocked);

/** Every alias, with the title of what it points at. */
export const aliases = () =>
  inTauri ? invoke<AliasRow[]>("aliases") : mock.aliases();

/** Every application and its aliases, for the Applications page. */
export const applicationRows = () =>
  inTauri ? invoke<AppAliasRow[]>("application_rows") : mock.applicationRows();

/**
 * Replace every alias pointing at one application.
 *
 * Set-shaped rather than one at a time: the field holds the whole list, so a
 * rename is a removal and an addition that must not half-apply.
 */
export const setAliasesFor = (target: string, aliases: string[]) =>
  inTauri
    ? invoke<void>("set_aliases_for", { target, aliases })
    : mock.setAliasesFor(target, aliases);

export const setAlias = (alias: string, target: string | null) =>
  inTauri ? invoke<void>("set_alias", { alias, target }) : mock.setAlias(alias, target);

/** Follow the system appearance, or override it (v0.6, renamed v0.10). */
export const setAppearance = (value: AppearanceMode) =>
  inTauri ? invoke<void>("set_appearance", { value }) : mock.setAppearance(value);

/**
 * Which family paints one half (v0.10).
 *
 * Rust stores the id without knowing what it means — the registry is in
 * TypeScript — so this is deliberately a string on both sides of the seam.
 */
export const setThemeFamily = (appearance: "dark" | "light", id: string) =>
  inTauri
    ? invoke<void>("set_theme_family", { appearance, id })
    : mock.setThemeFamily(appearance, id);

/** Compact or Expanded. Rust resizes the Palette before it returns (v0.10). */
export const setWindowMode = (value: WindowMode) =>
  inTauri ? invoke<void>("set_window_mode", { value }) : mock.setWindowMode(value);

/**
 * Arm or release the Windows-key hook (v0.10).
 *
 * Returns whether the hook is actually installed, not whether the preference was
 * stored: `SetWindowsHookExW` can refuse, and a switch that reads on against a
 * hook that is not there is the worst of the three possible states.
 */
export const setSuperHotkey = (on: boolean) =>
  inTauri ? invoke<boolean>("set_super_hotkey", { on }) : mock.setSuperHotkey(on);

/** Interface size. Rust resizes the Palette to match the CSS zoom. */
export const setUiSize = (value: UiSize) =>
  inTauri ? invoke<void>("set_ui_size", { value }) : mock.setUiSize(value);

/*
  The Settings window's own title bar (v0.6).

  Windows' native bar could not be themed, so the window is undecorated and the
  bar is drawn in React. These four go through the seam like everything else
  (ADR-0009), which is also what lets the browser build render it at all.
*/
export const windowMinimize = () =>
  inTauri ? getCurrentWindow().minimize() : mock.windowMinimize();

export const windowToggleMaximize = () =>
  inTauri ? getCurrentWindow().toggleMaximize() : mock.windowToggleMaximize();

export const windowIsMaximized = () =>
  inTauri ? getCurrentWindow().isMaximized() : mock.windowIsMaximized();

/**
 * Close the Settings window only.
 *
 * The Palette is hidden rather than destroyed (ADR-0003), so the process stays
 * alive with no visible window — which is the whole point of the warm model.
 */
export const windowClose = () =>
  inTauri ? getCurrentWindow().close() : mock.windowClose();

/** Notify on resize, so the maximize glyph can follow a drag to the top edge. */
export const onWindowResized = (cb: () => void): (() => void) => {
  if (!inTauri) return mock.onWindowResized(cb);
  const pending = getCurrentWindow().onResized(() => cb());
  let stop: (() => void) | undefined;
  void pending.then((un) => {
    stop = un;
  });
  return () => stop?.();
};

/** Open the crash-log folder. **Opens it — never uploads** (ADR-0010). */
export const openCrashLogs = () =>
  inTauri ? invoke<void>("open_crash_logs") : mock.openCrashLogs();

/**
 * How long clipboard history is kept, as stored (v0.5).
 *
 * Read from Rust rather than from `prefs.ts`: the retention sweep runs at
 * startup, before any window exists, so the value has to live somewhere Rust can
 * read first. `settings.db` is that place.
 */
export const clipRetention = () =>
  inTauri ? invoke<ClipRetention>("clip_retention") : mock.clipRetention();

/**
 * How many clips this retention would destroy, asked *before* changing it.
 *
 * The confirmation has to name the real number — "permanently delete 4,312
 * clipboard items", not "some items" (ROADMAP v0.6).
 */
export const clipRetentionImpact = (value: ClipRetention) =>
  inTauri
    ? invoke<number>("clip_retention_impact", { value })
    : mock.clipRetentionImpact(value);

/** Set retention and sweep now. Returns how many clips were destroyed. */
export const setClipRetention = (value: ClipRetention) =>
  inTauri
    ? invoke<number>("set_clip_retention", { value })
    : mock.setClipRetention(value);

/** Destroy the whole history. Returns how many clips went. */
export const clipClear = () =>
  inTauri ? invoke<number>("clip_clear") : mock.clipClear();

/**
 * Open or close a full-window View (v0.5).
 *
 * Rust owns it because the *native window* has to resize, which nothing inside
 * the webview can do — the same seam `setActionMenu` uses.
 */
export const setView = (view: ViewKind | null) =>
  inTauri ? invoke<void>("set_view", { view }) : mock.setView(view);

/**
 * A page of clipboard history for the surface, newest first.
 *
 * Previews only. Full content is fetched per clip at paste time, so a search
 * never ships every matching secret into the webview.
 */
export const clipPage = (query: string, limit?: number) =>
  inTauri
    ? invoke<ClipRow[]>("clip_page", { query, limit })
    : mock.clipPage(query, limit);

/** Bytes clipboard history occupies on disk, images included (v0.14). */
export const clipDiskBytes = () =>
  inTauri ? invoke<number>("clip_disk_bytes") : mock.clipDiskBytes();

/**
 * The URL for an image clip's thumbnail or full image (v0.14).
 *
 * Served by `takyon-clip`, decrypted per request and `no-store`: a screenshot
 * never lands in WebView2's disk cache. Bytes never ride in `clipPage`.
 */
export const clipImageUrl = (id: number, part: "thumb" | "full"): string =>
  inTauri ? convertFileSrc(`${part}-${id}`, "takyon-clip") : mock.clipImageUrl(id, part);

/** Whether `!v` reaches clipboard history. The command works either way. */
export const clipBang = () =>
  inTauri ? invoke<boolean>("clip_bang") : mock.clipBang();

export const setClipBang = (on: boolean) =>
  inTauri ? invoke<void>("set_clip_bang", { on }) : mock.setClipBang(on);

/**
 * Every action id and its label, for the footer (v0.4.5).
 *
 * Fetched once on mount. Labels live in Rust (ADR-0009), and the alternative is
 * an `invoke` on every arrow key.
 */
export const actionLabels = () =>
  inTauri ? invoke<Action[]>("action_labels") : mock.actionLabels();

/** The `Ctrl+K` menu for one Entry. Labels and accelerators live in Rust. */
export const actionsFor = (entryId: string) =>
  inTauri ? invoke<Action[]>("actions_for", { entryId }) : mock.actionsFor(entryId);

/**
 * Tell the window the action menu opened (`n` actions) or closed (`null`).
 *
 * The *native window* is too short for it, and nothing inside the webview can
 * make room. Exactly the class of bug the mocked visual layer cannot see
 * (TBC-0007); a Rust unit test covers the arithmetic instead.
 */
export const setActionMenu = (actions: number | null) =>
  inTauri
    ? invoke<void>("set_action_menu", { actions })
    : mock.setActionMenu(actions);

/**
 * Report the measured height of the hotkey-failure banner, or 0 if absent.
 *
 * Rust knows whether it is drawn, not how tall it came out — wrapping text, so
 * the layout engine decides. A constant on the Rust side was 16px short at 150%
 * and clipped the list's last row. The side that laid it out reports it.
 */
export const setBannerHeight = (height: number) =>
  inTauri
    ? invoke<void>("set_banner_height", { height: Math.ceil(height) })
    : mock.setBannerHeight(height);

/**
 * Perform an action on an Entry.
 *
 * Rust hides the Palette *before* launching (v0.2 task 7): `ShellExecuteW`
 * returns when the shell accepts the request, not when a window exists.
 */
export const activate = (entryId: string, actionId: string) =>
  inTauri
    ? invoke<void>("activate", { entryId, actionId })
    : mock.activate(entryId, actionId);

/**
 * The URL for an Entry's icon.
 *
 * The response carries an opaque key, not bytes. The key contains the source's
 * mtime, so the bytes can never change and it is cached immutably. Outside Tauri
 * it yields "", and the row keeps its placeholder.
 */
export const iconUrl = (key: string | undefined): string => {
  if (!key) return "";
  return inTauri ? convertFileSrc(key, "takyon-icon") : mock.iconUrl(key);
};

/**
 * The URL for a source host's favicon (ADR-0022).
 *
 * Keyed by host, not by page: hosts repeat across searches and pages never do,
 * which is what makes the disk cache worth having. Outside Tauri it yields "",
 * and the row draws its letter tile.
 */
export const faviconUrl = (host: string | undefined): string => {
  if (!host) return "";
  return inTauri ? convertFileSrc(host, "takyon-favicon") : mock.faviconUrl(host);
};

/**
 * Tell Rust this show's frame has been presented.
 *
 * Rust holds both timestamps, so the two clocks never have to be reconciled —
 * the usual way a latency number becomes fiction. The span includes one IPC hop
 * and excludes DWM's final present; `docs/tbc/0002` states both.
 */
export const reportFirstPixel = (showId: number) =>
  inTauri ? invoke<void>("report_first_pixel", { showId }) : mock.reportFirstPixel(showId);

/**
 * Autostart reads straight from the plugin and is deliberately NOT mirrored into
 * any settings store: Task Manager → Startup apps flips this behind the app's
 * back with no event to observe, so a cached copy would confidently display the
 * wrong state (ADR-0015).
 */
export const autostartIsEnabled = () =>
  inTauri ? autostartIsEnabledPlugin() : mock.autostartIsEnabled();

export const autostartSetEnabled = (on: boolean) => {
  if (!inTauri) return mock.autostartSetEnabled(on);
  return on ? autostartEnablePlugin() : autostartDisablePlugin();
};

/** Subscribe to the Palette being shown. Returns an unsubscribe function. */
export function onShow(cb: (payload: ShowPayload) => void): () => void {
  if (!inTauri) return mock.onShow(cb);
  const p = listen<ShowPayload>(EVENT_SHOW, (e) => cb(e.payload));
  return () => {
    void p.then((un) => un());
  };
}

export function onHide(cb: () => void): () => void {
  if (!inTauri) return mock.onHide(cb);
  const p = listen(EVENT_HIDE, () => cb());
  return () => {
    void p.then((un) => un());
  };
}

/** Whether the first application walk is still running. Settings and the tray
 *  are the only things that ask; the Palette stopped at v0.9. */
export const appsIndexing = () =>
  inTauri ? invoke<boolean>("apps_indexing") : mock.appsIndexing();

// ── Agents (v0.8) ───────────────────────────────────────────────────

/**
 * Probe every Agent. Three process spawns, so call it on mount, never per
 * keystroke — the Palette's `!c` empty state reads a cached copy.
 */
export const agentSnapshots = () =>
  inTauri ? invoke<AgentSnapshot[]>("agent_snapshots") : mock.agentSnapshots();

export const agentSettings = () =>
  inTauri ? invoke<AgentSettings>("agent_settings") : mock.agentSettings();

/**
 * Where the searched `PATH` came from (v0.11). `null` before hydration has run.
 *
 * Asked alongside the probe, because a missing Agent and a `PATH` that was never
 * hydrated are the same sentence to a user and different bugs to us.
 */
export const agentPathReport = () =>
  inTauri ? invoke<PathReport | null>("agent_path_report") : mock.agentPathReport();

/** The order `!c` tries Agents in. Rust caches it for the keystroke path. */
export const setAskOrder = (order: AgentKind[]) =>
  inTauri ? invoke<void>("set_ask_order", { order }) : mock.setAskOrder(order);

/** Switch one Agent on or off. `!c` skips a switched-off Agent, unprobed. */
export const setAskEnabled = (agent: AgentKind, enabled: boolean) =>
  inTauri
    ? invoke<void>("set_ask_enabled", { agent, enabled })
    : mock.setAskEnabled(agent, enabled);

/** Where a Turn runs. Blank restores the Scratch directory (ADR-0017). */
export const setAskCwd = (path: string) =>
  inTauri ? invoke<void>("set_ask_cwd", { path }) : mock.setAskCwd(path);

/** The models this Agent offers, for the Settings picker. One spawn per call. */
export const agentModels = (agent: AgentKind) =>
  inTauri ? invoke<string[]>("agent_models", { agent }) : mock.agentModels(agent);

/** Lock in the model. Used for every Turn; there is no per-query override. */
export const setAskModel = (agent: AgentKind, model: string) =>
  inTauri ? invoke<void>("set_ask_model", { agent, model }) : mock.setAskModel(agent, model);

/** Lock in the effort level, from that Agent's own vocabulary. */
export const setAskEffort = (agent: AgentKind, effort: string) =>
  inTauri ? invoke<void>("set_ask_effort", { agent, effort }) : mock.setAskEffort(agent, effort);

/** The model `!s` writes with. Blank restores the fast default. */
export const setSearchModel = (agent: AgentKind, model: string) =>
  inTauri ? invoke<void>("set_search_model", { agent, model }) : mock.setSearchModel(agent, model);

/**
 * Start a Turn. Resolves with its id; the answer arrives on `onTurn`.
 *
 * `tools` is false for the first Turn and true for every follow-up: an Agent that
 * can edit files must never be one keystroke from the global hotkey.
 */
export const agentAsk = (args: {
  agent: AgentKind;
  prompt: string;
  session?: string;
  tools: boolean;
}) =>
  inTauri
    ? invoke<number>("agent_ask", {
        agent: args.agent,
        prompt: args.prompt,
        session: args.session ?? null,
        tools: args.tools,
      })
    : mock.agentAsk(args);

/** Stop a Turn. The only thing that does — never the Palette's Escape. */
export const agentCancel = (turnId: number) =>
  inTauri ? invoke<void>("agent_cancel", { turnId }) : mock.agentCancel(turnId);

/** Subscribe to Turn events. Returns an unsubscribe function. */
export function onTurn(cb: (message: TurnMessage) => void): () => void {
  if (!inTauri) return mock.onTurn(cb);
  const p = listen<TurnMessage>(EVENT_TURN, (e) => cb(e.payload));
  return () => {
    void p.then((un) => un());
  };
}

// ── Web search (v0.9) ───────────────────────────────────────────────

/** What Settings shows for `!s`. The key itself never crosses this seam. */
export const webSettings = () =>
  inTauri ? invoke<WebSettings>("web_settings") : mock.webSettings();

/** Store the key, or clear it with a blank string. */
export const setWebKey = (keyValue: string) =>
  inTauri ? invoke<void>("set_web_key", { keyValue }) : mock.setWebKey(keyValue);

/**
 * Run one search. Resolves with its id; progress arrives on `onSearch` and the
 * answer on `onTurn`, because the answer is an ordinary Turn.
 */
export const webSearch = (query: string) =>
  inTauri ? invoke<number>("web_search", { query }) : mock.webSearch(query);

/** Stop a search between steps. The Turn it started is stopped by `agentCancel`. */
export const webCancel = (searchId: number) =>
  inTauri ? invoke<void>("web_cancel", { searchId }) : mock.webCancel(searchId);

/** Open one source in the default browser. Rust refuses anything but http(s). */
export const openUrl = (url: string) =>
  inTauri ? invoke<void>("open_url", { url }) : mock.openUrl(url);

/** Enter on `!s`: the query, in the default browser's own search engine. */
export const openWebQuery = (query: string) =>
  inTauri ? invoke<void>("open_web_query", { query }) : mock.openWebQuery(query);

/** Subscribe to search progress. Returns an unsubscribe function. */
export function onSearch(cb: (message: SearchMessage) => void): () => void {
  if (!inTauri) return mock.onSearch(cb);
  const p = listen<SearchMessage>(EVENT_SEARCH, (e) => cb(e.payload));
  return () => {
    void p.then((un) => un());
  };
}

/* ------------------------------------------------------------------ Focus */

/** Local time of day, ms since midnight: `until 4:30pm` is read against it. */
export const localMsOfDay = (now = new Date()) =>
  ((now.getHours() * 60 + now.getMinutes()) * 60 + now.getSeconds()) * 1000 + now.getMilliseconds();

/** Live validation for the Duration field: length in ms, or rejects with why. */
export const focusParseDuration = (text: string) =>
  inTauri
    ? invoke<number>("focus_parse_duration", { text, localMsOfDay: localMsOfDay() })
    : mock.focusParseDuration(text);

export const focusParseBang = (line: string) =>
  inTauri
    ? invoke<FocusBangLine>("focus_parse_bang", { line, localMsOfDay: localMsOfDay() })
    : mock.focusParseBang(line);

export const focusView = () =>
  inTauri ? invoke<FocusView>("focus_view") : mock.focusView();

/** Keys on `list` that Focus will refuse, for the start form. */
export const focusPreview = (list: BlockList) =>
  inTauri ? invoke<FocusRefusal[]>("focus_preview", { list }) : mock.focusPreview(list);

/** Rejects with a `FocusError`. */
export const focusStart = (request: FocusStartRequest) =>
  inTauri ? invoke<FocusView>("focus_start", { request }) : mock.focusStart(request);

export const focusPause = (breakMinutes: number | null) =>
  inTauri ? invoke<FocusView>("focus_pause", { breakMinutes }) : mock.focusPause(breakMinutes);

export const focusResume = () =>
  inTauri ? invoke<FocusView>("focus_resume") : mock.focusResume();

export const focusExtend = (minutes: number) =>
  inTauri ? invoke<FocusView>("focus_extend", { minutes }) : mock.focusExtend(minutes);

export const focusComplete = () =>
  inTauri ? invoke<FocusView>("focus_complete") : mock.focusComplete();

export const focusSnooze = (key: string) =>
  inTauri ? invoke<void>("focus_snooze", { key }) : mock.focusSnooze(key);

/** Strict friction: the retyped goal. True starts the 30 s countdown. */
export const focusTypeGoal = (text: string) =>
  inTauri ? invoke<boolean>("focus_type_goal", { text }) : mock.focusTypeGoal(text);

export const focusResetFriction = () =>
  inTauri ? invoke<void>("focus_reset_friction") : mock.focusResetFriction();

export const focusCategories = () =>
  inTauri ? invoke<FocusCategories>("focus_categories") : mock.focusCategories();

/** A Focus category's items marked installed or not, plus Games' detected games. */
export const focusMembers = (id: string) =>
  inTauri ? invoke<FocusMember[]>("focus_members", { id }) : mock.focusMembers(id);

/** Fetch icons for sites just added (ADR-0037). Resolves to how many arrived. */
export const focusFetchIcons = (keys: string[]) =>
  inTauri ? invoke<number>("focus_fetch_icons", { keys }) : mock.focusFetchIcons(keys);

/** Add to (`removed: false`) or take out of a built-in Focus category. */
export const focusEditBuiltin = (category: string, item: FocusItem, removed: boolean) =>
  inTauri
    ? invoke<void>("focus_edit_builtin", { category, item, removed })
    : mock.focusEditBuiltin(category, item, removed);

export const focusResetBuiltin = (category: string) =>
  inTauri ? invoke<void>("focus_reset_builtin", { category }) : mock.focusResetBuiltin(category);

export const focusSaveCategory = (category: FocusCategory) =>
  inTauri
    ? invoke<FocusCategory>("focus_save_category", { category })
    : mock.focusSaveCategory(category);

export const focusDeleteCategory = (id: string) =>
  inTauri ? invoke<void>("focus_delete_category", { id }) : mock.focusDeleteCategory(id);

export const focusExportCategories = (ids: string[]) =>
  inTauri ? invoke<string>("focus_export_categories", { ids }) : mock.focusExportCategories(ids);

export const focusImportCategories = (json: string) =>
  inTauri
    ? invoke<FocusCategory[]>("focus_import_categories", { json })
    : mock.focusImportCategories(json);

export const focusLastList = () =>
  inTauri ? invoke<BlockList>("focus_last_list") : mock.focusLastList();

export const focusSettings = () =>
  inTauri ? invoke<FocusSettings>("focus_settings") : mock.focusSettings();

/** One Focus preference; Rust refuses unknown keys and values. */
export const focusSetSetting = (key: string, value: string) =>
  inTauri ? invoke<void>("focus_set_setting", { key, value }) : mock.focusSetSetting(key, value);

/** The bar's pill measured `width` logical px; Rust sizes its window to it. */
export const focusBarFit = (width: number) =>
  inTauri ? invoke<void>("focus_bar_fit", { width }) : mock.focusBarFit(width);

/** Open the bar's `up` or `down` dock for its hover buttons, or close both. */
export const focusBarReveal = (side: "up" | "down" | null) =>
  inTauri ? invoke<void>("focus_bar_reveal", { side }) : mock.focusBarReveal(side);

export const focusClearHistory = () =>
  inTauri ? invoke<void>("focus_clear_history") : mock.focusClearHistory();

export function onFocus(cb: (signal: FocusSignal) => void): () => void {
  if (!inTauri) return mock.onFocus(cb);
  const p = listen<FocusSignal>(EVENT_FOCUS, (e) => cb(e.payload));
  return () => {
    void p.then((un) => un());
  };
}

/** Focus stats over the last `days` local days; days bucket by this clock. */
export const focusStats = (days: number) =>
  inTauri
    ? invoke<FocusStats>("focus_stats", { days, utcOffsetMin: -new Date().getTimezoneOffset() })
    : mock.focusStats(days);

/* ------------------------------------------------------------------ Awake */

export const awakeView = () =>
  inTauri ? invoke<AwakeView>("awake_view") : mock.awakeView();

/** When a typed line would end, ms; null = until turned off. Rejects with why not. */
export const awakeDeadline = (text: string) =>
  inTauri ? invoke<number | null>("awake_deadline", { text }) : mock.awakeDeadline(text);

/** Start, or replace what runs. Rejects with the sentence to show. */
export const awakeStart = (text: string) =>
  inTauri ? invoke<AwakeView>("awake_start", { text }) : mock.awakeStart(text);

export const awakeStop = () =>
  inTauri ? invoke<AwakeView>("awake_stop") : mock.awakeStop();

/** Remembered, and applied at once to a running session. */
export const awakeSetScreen = (on: boolean) =>
  inTauri ? invoke<AwakeView>("awake_set_screen", { on }) : mock.awakeSetScreen(on);

export function onAwake(cb: (view: AwakeView) => void): () => void {
  if (!inTauri) return mock.onAwake(cb);
  const p = listen<AwakeView>(EVENT_AWAKE, (e) => cb(e.payload));
  return () => {
    void p.then((un) => un());
  };
}
