/**
 * The Palette. v0.1 was an input row; v0.2 fills in the list underneath it.
 *
 * Two rules are load-bearing and easy to lose in a later edit. **Nothing here
 * calls `invoke()`** — everything goes through `api.ts`, which is what keeps
 * TBC-0007's visual layer working. And **the Palette hides before anything
 * launches**, with Rust doing the hiding inside `activate`; a second hide here
 * would race it.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Command } from "cmdk";
import {
  BANNER_MARGIN,
  CALC_CAPTION_HEIGHT,
  CALC_CARD_HEIGHT,
  LIST_CHROME,
  MAX_VISIBLE_ROWS,
  ROW_HEIGHT,
  menuHeight,
  type Action,
  type Entry,
  type EntryKind,
} from "@takyon/shared";
import { InputMark } from "@/components/Mark";
import * as api from "@/api";
import { preferences, refresh } from "@/prefs";
import type {
  Ask,
  Web as WebMode,
  AgentKind,
  AgentSnapshot,
  FileIndexReport,
  HotkeyStatus,
  UpdateNotice,
  ViewKind,
} from "@takyon/shared";
import { AGENT_LABELS, agentSummary, benchedLast, blockedReason, pickAgent } from "@/agents/status";
import { AskView } from "./AskView";
import { SearchView } from "./SearchView";
import { CalcCard } from "./CalcCard";
import { ClipboardHistory } from "./ClipboardHistory";
import { FocusView } from "@/focus/FocusView";
import { AwakeView } from "@/awake/AwakeView";
import type { Intent as FocusIntent } from "@/focus/FocusRunning";
import { liveTheme } from "@/focus/FocusForm";
import { lengthText } from "@/focus/format";
import type { FocusBangLine } from "@takyon/shared";

/** Focus command Entries and the intent each opens the Focus view with. */
const FOCUS_COMMANDS: Record<string, FocusIntent> = {
  "command:focus-start": "start",
  "command:focus-complete": "complete",
  "command:focus-pause": "pause",
  "command:focus-resume": "resume",
};

/** Leaves the Palette for the screen; Rust hides it and takes over (v0.19). */
const PICK_COLOR = "command:pick-color";
import { Footer } from "./Footer";
import { EntryRow } from "./EntryRow";
import { groupEntries } from "./groups";
import { ActionMenu } from "./ActionMenu";
import { NOTICE_ID, NoticePill, NoticeRow, noticeCopy, type NoticeBusy } from "./UpdateNotice";

/**
 * What a click does, per Kind. Mirrors `actions::for_modifiers` with no modifier.
 *
 * Not a hardcoded "open": a calculation has nothing to open and a Clip has no
 * file, and Rust refuses both, so a click would silently do nothing.
 */
const PRIMARY_ACTION: Partial<Record<EntryKind, string>> = {
  calc: "copy_answer",
  clip: "paste",
  command: "open_command",
};

/**
 * A category heading in Expanded mode (v0.10).
 *
 * Not in `@takyon/shared` with the rest of the geometry, and that is the point:
 * every constant there exists because Rust sizes the window from it, and this
 * one reaches no window arithmetic at all.
 */
const GROUP_HEADING_HEIGHT = 28;

export function Palette() {
  const [value, setValue] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  /*
    The file index's state, read only while `!e` is being typed (v0.7 task 7).
    Off the keystroke path deliberately: it changes on the walk's schedule, not
    the user's, so riding `query` would ship the same three words per keypress.
   */
  const [fileIndex, setFileIndex] = useState<FileIndexReport | null>(null);
  const [selected, setSelected] = useState("");
  const [menu, setMenu] = useState<Action[] | null>(null);
  const [hotkey, setHotkey] = useState<HotkeyStatus | null>(null);
  /*
    The full-window surface, when one is open (v0.5). Null is the root search.
    Rust holds the same answer because the *native window* has to resize, which
    nothing in here can do.
   */
  const [view, setView] = useState<ViewKind | null>(null);
  /** Which Focus command opened the Focus view (v0.16). */
  const [focusIntent, setFocusIntent] = useState<FocusIntent>("start");
  /** `!f`: the line as typed, and what Rust read out of it (v0.16). */
  const [focusLine, setFocusLine] = useState<string | null>(null);
  const [focusBang, setFocusBang] = useState<FocusBangLine | null>(null);
  const [focusGoal, setFocusGoal] = useState<string | undefined>(undefined);
  /** Action labels for the footer, by id. Fetched once; Rust owns the words. */
  const [labels, setLabels] = useState<Record<string, Action>>({});
  /*
    Whether the window is on screen. Created hidden in Tauri and alive between
    summons (docs/tbc/0002), so this starts false and the show event flips it;
    in the browser there is no window and the app is visible from first paint.
    It exists to stop the idle pulse animating against a hidden window.
   */
  const [shown, setShown] = useState(!api.inTauri);
  /*
    Compact or Expanded (v0.10). Seeded from the cache and re-read on every show,
    which is the same sync point every other preference uses — Rust has already
    resized the window by then, so the two can never disagree on screen.
   */
  const [mode, setWindowMode] = useState(() => preferences().windowMode);
  /** `settingsRev` of the last snapshot read. Null until the first show. */
  const settingsRead = useRef<number | null>(null);
  /*
    The `!c` Mode's state for this keystroke, or null. Rust decides, because
    `bang.rs` owns the grammar and which Agent answers is a stored preference.
   */
  const [ask, setAsk] = useState<Ask | null>(null);
  /*
    Every Agent's Sign-in state, read only while `!c` is being typed. Off the
    keystroke path for the same reason `fileIndex` is, and more so: a probe is
    three process spawns (v0.8 Traps).
   */
  const [agents, setAgents] = useState<AgentSnapshot[] | null>(null);
  /** Whether a probe is in flight, so a typed question fires exactly one. */
  const probing = useRef(false);
  /**
   * The question the Ask view is answering, and who is answering it. Null when
   * the view is closed. Resolved at Enter, so a later probe cannot move it.
   */
  const [asking, setAsking] = useState<{ agent: AgentKind; query: string } | null>(null);
  /*
    The `!s` Mode's state for this keystroke, or null. Rust decides, exactly as
    it does for `!c`, and no request is made while it is being typed (ADR-0002).
   */
  const [web, setWeb] = useState<WebMode | null>(null);
  /** The query the search view is answering. Null when the view is closed. */
  const [searching, setSearching] = useState<string | null>(null);
  /*
    The update row (ADR-0040), handed over by the show event from Rust's memory.
    A ref too: `runQuery` is stable, and selects the row on the empty line.
   */
  const [notice, setNotice] = useState<UpdateNotice | null>(null);
  const noticeRef = useRef<UpdateNotice | null>(null);
  const [noticeBusy, setNoticeBusy] = useState<NoticeBusy>(null);
  const filesBang = value.trimStart().toLowerCase().startsWith("!e");
  const inputRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  /** The banner as measured, for the menu to leave room above it. */
  const [bannerHeight, setBannerHeight] = useState(0);

  /*
    Sequence numbers (IMPLEMENTATION_PLAN §3).
    
    Refs, not state: both are read and written inside the same async callback,
    and a state update would not be visible to a response arriving before React
    re-renders — exactly the fast-keystroke case this exists to handle.
   */
  const nextSeq = useRef(1);
  const newestSeen = useRef(0);

  /*
    Asked when `!e` is typed, and re-asked while it is not Ready. A Stale index
    must say so rather than serve what it happens to remember (ADR-0007), and
    Building must not read as "no such file".
   */
  useEffect(() => {
    // Left as it was when `!e` was last typed rather than cleared here: the note
    // below is gated on `filesBang` anyway, and clearing synchronously in an
    // effect is a render-phase write.
    if (!filesBang) return;
    let live = true;
    const read = () => {
      void api.fileIndexStatus().then((r) => {
        if (live) setFileIndex(r);
      });
    };
    read();
    const timer = setInterval(read, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [filesBang]);

  const runQuery = useCallback((q: string) => {
    const seq = nextSeq.current++;
    void api.query(q, seq).then((result) => {
      if (result.seq < newestSeen.current) return;
      newestSeen.current = result.seq;
      setEntries(result.entries);
      setAsk(result.ask ?? null);
      setWeb(result.web ?? null);
      setFocusLine(result.focus?.line ?? null);
      if (result.focus) void api.focusParseBang(result.focus.line).then(setFocusBang);
      else setFocusBang(null);
      // Selection follows the top Entry on every new result set. From v0.3 the
      // Stability rule freezes it ~100 ms after the last keystroke so that a late
      // Source cannot move what Enter is about to launch; until then, "the top
      // one" is the whole rule.
      setSelected(
        q.trim() === "" && noticeRef.current ? NOTICE_ID : (result.entries[0]?.id ?? ""),
      );

      // §10's "hotkey to first Entry" budget. Reported only when an Entry is
      // actually on screen — the empty query on every show would otherwise
      // report a paint of nothing and flatter the number badly.
      if (result.entries.length > 0) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => void api.reportFirstEntry(result.seq));
        });
      }
    });
  }, []);

  useEffect(() => {
    void api.hotkeyStatus().then(setHotkey);
  }, []);

  // For a mount after the first show, which never saw its payload.
  useEffect(() => {
    void api.updateNotice().then((n) => {
      noticeRef.current = n;
      setNotice(n);
      if (n) setSelected(NOTICE_ID);
    });
  }, []);

  /*
    Probed on the first `!c` of a summon, then reused. Once rather than on an
    interval, unlike the file index: an Agent's Sign-in state changes when the
    user runs a CLI command, not while they type.
   */
  useEffect(() => {
    if (ask === null || agents !== null || probing.current) return;
    // One probe in flight, ever. `ask` is a fresh object per keystroke and the
    // probe takes seconds, so without the ref a typed question fires one probe
    // per character — 30 `opencode` processes for a sentence (v0.11.1).
    probing.current = true;
    let live = true;
    void api
      .agentSnapshots()
      .then((all) => {
        if (live) setAgents(all);
      })
      .finally(() => {
        probing.current = false;
      });
    return () => {
      live = false;
    };
  }, [ask, agents]);

  useEffect(() => {
    void api
      .actionLabels()
      .then((all) => setLabels(Object.fromEntries(all.map((a) => [a.id, a]))));
  }, []);

  useEffect(() => {
    runQuery(value);
  }, [value, runQuery]);

  useEffect(() => {
    return api.onShow((payload) => {
      // ROADMAP v0.1: the Palette always opens empty. Nothing is remembered
      // between invocations, deliberately (ADR-0001).
      setValue("");
      setEntries([]);
      setMenu(null);
      setView(null);
      setAsk(null);
      setAsking(null);
      setWeb(null);
      setSearching(null);
      // Dropped rather than kept: an Agent signed in or out through its CLI
      // between two summons, and a stale card is worse than a second probe.
      setAgents(null);
      // Rust read it from memory before showing and sized the window for it.
      noticeRef.current = payload.notice ?? null;
      setNotice(payload.notice ?? null);
      setSelected(payload.notice ? NOTICE_ID : "");
      // A failed install says so once; an install still downloading keeps going.
      setNoticeBusy((b) => (b && typeof b === "object" && "error" in b ? null : b));
      setShown(true);
      /*
        Expanded has to ask again, and only Expanded. The query effect rides
        `value`, which was already empty, so clearing it re-runs nothing. In
        Compact that is right; in Expanded the empty line *is* the first view,
        so the same code left a 520px window with nothing in it.
       */
      const firstView = (windowMode: string) => {
        if (windowMode === "expanded") runQuery("");
      };
      /*
        The Settings window may have written a preference while the Palette was
        hidden. Every show says whether anything was, so the two windows agree
        without cross-window plumbing (prefs.ts), and a show with nothing new
        costs no read and no second render (v0.20).
       */
      if (settingsRead.current === payload.settingsRev) {
        firstView(preferences().windowMode);
      } else {
        void refresh().then(
          (next) => {
            // Only once read: a failed read is tried again on the next show.
            settingsRead.current = payload.settingsRev;
            setWindowMode(next.windowMode);
            firstView(next.windowMode);
          },
          () => firstView(preferences().windowMode),
        );
      }
      inputRef.current?.focus();

      // Two frames, not one. The first rAF callback runs *before* the browser
      // paints, so reporting there measures asking for a frame rather than
      // having one. The second fires after the paint was committed.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          // Focused twice, here and above. The synchronous call is the one that
          // usually wins; this one covers the case where the webview had not yet
          // been given keyboard focus by the host when the event arrived, which
          // otherwise leaves the caret invisible and the first keystroke lost.
          inputRef.current?.focus();
          void api.reportFirstPixel(payload.showId);
        });
      });
    });
    // `runQuery` is stable, so this listener is still registered once per mount.
  }, [runQuery]);

  /*
    The keyboard arrives after the show event since v0.20, and a slow handover
    can outlast both focus calls above. Only when nothing holds focus: the menu
    and the views keep theirs.
   */
  useEffect(() => {
    const claim = () => {
      const held = document.activeElement;
      if (held === null || held === document.body) inputRef.current?.focus();
    };
    window.addEventListener("focus", claim);
    return () => window.removeEventListener("focus", claim);
  }, []);

  useEffect(() => {
    return api.onHide(() => {
      setShown(false);
      setMenu(null);
      // `window::reset_shape` already cleared the View on the Rust side, so this
      // only catches the React half up.
      setView(null);
      // Cleared on hide, not just on the next show. `window::hide` resets the
      // shape and clips the window to one row, so eight rows left mounted
      // behind it disagree with the window for as long as it stays hidden.
      // No `setActionMenu(null)`: `reset_shape` already did that.
      setValue("");
      setEntries([]);
      setAsk(null);
      // The Ask view goes with the window. A Turn it started does not — only
      // `agentCancel` stops one, and `useTurn` fires that on unmount.
      setAsking(null);
      setWeb(null);
      setSearching(null);
    });
  }, []);


  /*
    Measure the hotkey-failure banner and tell the window how tall it is.
    
    Wrapping text below the list in a flex column, so a too-short window takes the
    difference out of the list and clips its last Entry. A ResizeObserver, not one
    measurement on mount: a DPI change re-wraps without remounting.
   */
  useEffect(() => {
    const el = bannerRef.current;
    if (!el) {
      // No banner: report zero so a window still holding space for a previous one
      // shrinks back rather than showing an empty strip.
      void api.setBannerHeight(0);
      return;
    }
    const report = () => {
      const { height } = el.getBoundingClientRect();
      setBannerHeight(height);
      void api.setBannerHeight(height);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hotkey]);

  /*
    Rust is told too, and is not optional: the native window has to grow to the
    surface's height, which nothing in the webview can do (TBC-0006).
   */
  const openView = useCallback((next: ViewKind) => {
    setView(next);
    void api.setView(next);
  }, []);

  const closeView = useCallback(() => {
    setView(null);
    void api.setView(null);
    setAsking(null);
    // Back to an empty root, which is where every summon starts (ADR-0001).
    setValue("");
    setEntries([]);
  }, []);

  /*
    Enter on the `!c` row, never a keystroke: a Turn is a process, and asking as
    the user types would spawn one per character.
   */
  const startAsk = useCallback(() => {
    if (!ask || !ask.query) return;
    // The resolved Agent, not the first preference: the row already names the
    // one that will answer, and the view must ask that same one.
    const agent = pickAgent(benchedLast(ask.order, ask.benched), agents);
    if (!agent) return;
    // Refuses only on a probe that came back and said no. Before it lands the
    // Turn goes ahead and the Agent's own error is the answer.
    if (blockedReason(agents?.find((a) => a.kind === agent))) return;
    setAsking({ agent, query: ask.query });
    setView("ask");
    void api.setView("ask");
  }, [ask, agents]);

  /*
    Enter on the `!s` row. A search is a paid request and an Agent Turn, so it
    happens once, on Enter, never per keystroke (v0.9 Traps).
   */
  const startSearch = useCallback(() => {
    if (!web || !web.query) return;
    setSearching(web.query);
    setView("web");
    void api.setView("web");
  }, [web]);

  /*
    Enter on `!f`. With a length, the session starts with the last Block list;
    without one, the form opens with the goal already typed.
   */
  const startFocusBang = useCallback(() => {
    if (focusLine === null || !focusBang) return;
    if (focusBang.lengthMs) {
      const lengthMs = focusBang.lengthMs;
      void api
        .focusLastList()
        .then((list) => api.focusStart({ goal: focusBang.goal, lengthMs, strict: false, list, theme: liveTheme() }))
        .finally(() => {
          setFocusIntent("start");
          setFocusGoal(undefined);
          setView("focus");
          void api.setView("focus");
        });
      return;
    }
    setFocusGoal(focusBang.goal);
    setFocusIntent("start");
    setView("focus");
    void api.setView("focus");
  }, [focusBang, focusLine]);

  /*
    Enter on the update row. Installing exits into the installer on Windows, so
    success never comes back; a failure stays on the row until the next show.
   */
  const activateNotice = useCallback(() => {
    if (!notice) return;
    if (notice.kind === "whatsNew") {
      noticeRef.current = null;
      setNotice(null);
      void api.dismissUpdateNotice();
      void api.openUrl(notice.url);
      return;
    }
    if (noticeBusy && !(typeof noticeBusy === "object" && "error" in noticeBusy)) return;
    setNoticeBusy({ downloaded: 0 });
    api
      .updateInstallNow((p) =>
        setNoticeBusy(p.phase === "installing" ? "installing" : { downloaded: p.downloaded, total: p.total }),
      )
      .catch((e: unknown) => setNoticeBusy({ error: e instanceof Error ? e.message : String(e) }));
  }, [notice, noticeBusy]);

  const closeMenu = useCallback(() => {
    setMenu(null);
    void api.setActionMenu(null);
  }, []);

  const run = useCallback(
    (entryId: string, actionId: string) => {
      if (!entryId) return;
      closeMenu();
      // A command navigates into a surface instead of launching, so it never
      // reaches the shell and the window stays up.
      if (actionId === "open_command") {
        void api.activate(entryId, actionId);
        if (entryId === PICK_COLOR) return;
        const focus = FOCUS_COMMANDS[entryId];
        if (focus) {
          setFocusIntent(focus);
          openView("focus");
        } else if (entryId === "command:keep-awake") {
          openView("awake");
        } else {
          openView("clipboard-history");
        }
        return;
      }
      // No hide here either: Rust hides inside `activate`, before it asks the
      // shell for anything, so the window is gone before the app paints.
      const done = api.activate(entryId, actionId);
      // Deleting a clip is the one action Rust leaves the Palette open for, so
      // the list has to be asked again or the deleted row stays on screen.
      if (actionId === "delete_clip") void done.then(() => runQuery(value));
      else void done;
    },
    [closeMenu, openView, runQuery, value],
  );

  const openMenu = useCallback(() => {
    if (!selected) return;
    void api.actionsFor(selected).then((actions) => {
      // An Entry with no actions gets no menu, rather than an empty box. An empty
      // popover reads as a bug; nothing happening reads as "not applicable here".
      if (actions.length === 0) return;
      setMenu(actions);
      // The window has to grow before the menu is drawn into it, or its last
      // rows fall outside the native window entirely. Rust owns that, because it
      // is the window that is too short and nothing in the webview can see it.
      void api.setActionMenu(actions.length);
    });
  }, [selected]);

  // Bound to the document, not the <Command> element.
  //
  // A React `onKeyDown` only fires for events bubbling from inside it, so Escape
  // did nothing whenever focus sat on `body` — which happens after a hide/show
  // cycle. Escape is one of three ways out; it cannot depend on that.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // The menu closes first. Escape means "back one step", and dismissing the
        // whole Palette from an open menu loses the query as well as the menu.
        if (menu) return; // ActionMenu stops propagation and handles its own.
        // Same rule one level up: a surface goes back to the search that opened
        // it. Each View handles its own Escape and stops it; one reaching here
        // came from `body` (e.g. a `!s` answer, which has no input), so go back.
        if (view) {
          if (e.defaultPrevented) return;
          e.preventDefault();
          closeView();
          return;
        }
        e.preventDefault();
        void api.dismiss();
      }
      // Ctrl+, opens Settings (v0.6 task 1), the same window the tray item opens.
      // Bound here rather than as a global shortcut: it is only meaningful while
      // the Palette has focus, and a second system-wide chord is a second thing
      // to collide with.
      if (e.key === "," && e.ctrlKey) {
        e.preventDefault();
        void api.openSettings();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menu, view, closeView]);

  /*
    Modifier accelerators, matching Rust's `actions::for_modifiers`.
    
    The chord table lives in Rust so that it is one definition rather than two —
    this reads the state and names the action, it does not decide what the action
    means. Rebinding at v0.6 changes the Rust table and this keeps working.
   */
  const actionForEvent = (e: React.KeyboardEvent, kind: EntryKind | undefined) => {
    // Kind-aware since v0.4, matching `actions::for_modifiers`. A calculation has
    // nothing to open, elevate or reveal, so every chord copies its answer rather
    // than reaching an action it does not have.
    if (kind === "calc") return "copy_answer";
    // A Clip has nothing to launch either. Enter pastes it back where you were;
    // Ctrl+Enter only loads the clipboard, for pasting somewhere Takyon's
    // synthesised keystroke cannot reach.
    if (kind === "clip") return e.ctrlKey ? "copy_clip" : "paste";
    // A command opens its surface whatever the modifiers, for the same reason a
    // calculation copies: the other chords reach actions it does not have.
    if (kind === "command") return "open_command";
    if (e.ctrlKey && e.shiftKey) return "reveal";
    if (e.ctrlKey) return "run_as_admin";
    return "open";
  };

  /** The row Enter would act on, and its Kind. */
  const selectedEntry = entries.find((e) => e.id === selected);
  const selectedKind = selectedEntry?.kind;

  /*
    The height Rust reserved for the list, chrome included.
    
    `LIST_CHROME` is not decoration: border-box with an explicit height puts the
    `py-1` padding and the 1px top border *inside* it, so `rows * ROW_HEIGHT`
    alone clips the last row and grows a scrollbar on a list that fits.
   */
  /*
    A calculation is drawn as a card, not a row, so it is subtracted before the
    cap: eight rows *plus* a card is taller than the shape TBC-0006 chose. Rust
    computes the same number in `window::content_height`, and a test asserts the
    constants agree — this side only decides how tall the list box is drawn.
   */
  const calcCard = entries[0]?.kind === "calc";
  const listRows = Math.min(
    Math.max(entries.length - (calcCard ? 1 : 0), 0),
    MAX_VISIBLE_ROWS,
  );
  const listHeight =
    (calcCard ? CALC_CAPTION_HEIGHT + CALC_CARD_HEIGHT : 0) +
    listRows * ROW_HEIGHT +
    LIST_CHROME;
  /*
    What `!e` says about the index, or null when there is nothing to say. Ready
    is silent: a working index needs no announcement, and a row that is always
    there is one nobody reads when it finally matters.
   */
  const fileIndexNote = !filesBang
    ? null
    : fileIndex?.state === "stale"
      ? "Some changes were missed — rescanning, results may be incomplete"
      : // Rust reserved the row via `statusRow`, so falling back to the general
        // wording keeps a reserved row from rendering empty while the first
        // status read is still in flight.
        fileIndex?.state === "building"
        ? "Building the file index…"
        : null;

  /*
    The one row `!c` shows before Enter: which Agent would answer, and whether it
    can. A signed-out Agent gets the sentence and no row to press (ADR-0017).
   */
  // Benched Agents last, the order a Turn walks; `skipped` still reads the
  // preference, so a benched first choice is named as unavailable.
  const askKind = ask ? pickAgent(benchedLast(ask.order, ask.benched), agents) : null;
  const askAgent = askKind ? agents?.find((a) => a.kind === askKind) : undefined;
  // Amber and unpressable, in the only two states that earn it: nothing is
  // switched on, or the probe came back and the Agent it named cannot answer.
  // An unfinished probe is neither — `!c` asks anyway.
  const askBlocked = !ask
    ? null
    : askKind === null
      ? "No agent is switched on. Turn one on in Settings."
      : blockedReason(askAgent);
  const askLabel = askAgent?.label ?? (askKind ? AGENT_LABELS[askKind] : "");
  // Named when it is not the first preference, or the row silently answers as
  // someone else. The order is a preference, so falling through is normal.
  const skipped = ask && askKind && askKind !== ask.order[0] ? ask.order[0] : null;
  const askFallback = skipped
    ? ` · ${agents?.find((a) => a.kind === skipped)?.label ?? AGENT_LABELS[skipped]} unavailable`
    : "";
  const askNote = !ask
    ? null
    : (askBlocked ??
      (ask.query
        ? `Ask ${askLabel} — press Enter${askFallback}`
        : `${askLabel}${askAgent ? ` · ${agentSummary(askAgent).headline}` : ""}${askFallback}`));

  /*
    The one row `!s` shows before Enter: which service the question will go to,
    and that it will go somewhere. Since ADR-0021 a missing key is not a dead
    end — it selects the keyless provider — so there is no action to prompt for.
   */
  const searchWith = !web ? "" : web.hasKey ? web.provider : web.keylessProvider;
  const webNote = !web
    ? null
    : web.query
      ? `Search the web with ${searchWith} — press Enter`
      : `${searchWith} · your question leaves this machine`;

  /*
    Expanded mode (v0.10). Read once per show rather than per keystroke: Rust
    sizes the window from the same preference, so anything that changes it has
    already resized before the next summon.
   */
  const expanded = mode === "expanded";
  const groups = expanded ? groupEntries(entries) : [];

  /*
    Compact's list appears only when there is something in it. Expanded's is the
    window — it is always there, because a fixed-height panel with the list
    branch switched off is a tall empty box with a hairline across the top.
   */
  /* `!f`'s one row: what Enter will start, or why it cannot yet. */
  const focusNote =
    focusLine === null
      ? null
      : !focusBang || !focusBang.goal
        ? "Start a Focus session: a goal and a length, like write report 45m"
        : focusBang.error
          ? `${focusBang.goal} · ${focusBang.error}`
          : focusBang.lengthMs
            ? `Focus on ${focusBang.goal} for ${lengthText(focusBang.lengthMs)} — press Enter`
            : `Focus on ${focusBang.goal} — press Enter to pick a length`;

  /* Empty line only: Compact pill, Expanded row. */
  const showNotice = notice !== null && value === "" && view === null;
  const noticeSelected = showNotice && selected === NOTICE_ID;

  const showList =
    expanded ||
    entries.length > 0 ||
    focusNote !== null ||
    webNote !== null ||
    fileIndexNote !== null ||
    askNote !== null;

  /** One row or one card, the same in both modes. */
  const renderEntry = (entry: Entry) => (
    <Command.Item
      key={entry.id}
      value={entry.id}
      // Not a hardcoded "open": a calculation has nothing to open, and Rust
      // refuses that action, so a click would silently do nothing.
      onSelect={() => run(entry.id, PRIMARY_ACTION[entry.kind] ?? "open")}
      // A calculation carries its own selected state, on the card rather than on
      // this wrapper, which also holds the caption.
      className={
        entry.kind === "calc"
          ? "cursor-default"
          : "cursor-default rounded-md data-[selected=true]:bg-row-selected"
      }
    >
      {entry.kind === "calc" ? (
        <CalcCard entry={entry} selected={entry.id === selected} />
      ) : (
        <EntryRow entry={entry} selected={entry.id === selected} />
      )}
    </Command.Item>
  );

  /*
    Replaces the root rather than overlaying it: Rust has already resized to
    `VIEW_HEIGHT`, so a list left mounted under it would be a second scrollable
    thing in a window sized for one.
   */
  if (view === "focus") {
    return (
      <div className="relative flex h-full w-full flex-col p-2">
        <FocusView intent={focusIntent} initialGoal={focusGoal} onClose={closeView} />
      </div>
    );
  }

  if (view === "awake") {
    return (
      <div className="relative flex h-full w-full flex-col p-2">
        <AwakeView onClose={closeView} />
      </div>
    );
  }

  if (view === "clipboard-history") {
    return (
      <div className="relative flex h-full w-full flex-col p-2">
        <ClipboardHistory onClose={closeView} />
      </div>
    );
  }

  if (view === "web" && searching && web) {
    return (
      <div className="relative flex h-full w-full flex-col p-2">
        <SearchView
          query={searching}
          provider={web.hasKey ? web.provider : web.keylessProvider}
          onClose={closeView}
        />
      </div>
    );
  }

  if (view === "ask" && asking) {
    return (
      <div className="relative flex h-full w-full flex-col p-2">
        <AskView
          agent={asking.agent}
          question={asking.query}
          snapshot={agents?.find((a) => a.kind === asking.agent)}
          snapshots={agents}
          onClose={closeView}
        />
      </div>
    );
  }

  return (
    /*
      Compact is as tall as its content, never the window: the window keeps one
      height and Rust clips it (`window::clip`). The menu is laid over this box,
      so an open one has to make a short Palette tall enough to hold it.
     */
    <div
      className={`relative flex w-full flex-col p-2 ${expanded ? "h-full" : ""}`}
      style={
        menu && !expanded
          ? {
              minHeight:
                menuHeight(menu.length) + (bannerHeight > 0 ? bannerHeight + BANNER_MARGIN : 0),
            }
          : undefined
      }
    >
      <Command
        shouldFilter={false}
        value={selected}
        onValueChange={setSelected}
        /*
          A flex column in Expanded, so the list can take the space between the
          input row and the footer. Compact is left as it was: there the window
          is exactly as tall as its content, so nothing has any slack to
          distribute and a flex context would only be a way to get it wrong.
         */
        /*
          Plate opaque, no `backdrop-blur`. Window is `transparent: true`, so
          there is no backdrop to blur: v0.10.0 shipped `bg-plate/95` with a blur
          doing nothing, and 5% of whatever sat behind read through as ghost text.
         */
        className={`overflow-hidden rounded-xl border border-edge bg-plate shadow-panel ${
          expanded ? "flex h-full flex-col" : ""
        }`}
        onKeyDown={(e) => {
          if (menu) return;
          if (e.key === "k" && e.ctrlKey) {
            e.preventDefault();
            openMenu();
            return;
          }
          // Every non-Enter accelerator in `actions.rs`'s table needs a branch
          // here, or the menu advertises a shortcut that does nothing. A Rust
          // test asserts the two sides still agree.
          if (e.key.toLowerCase() === "c" && e.ctrlKey && e.shiftKey) {
            e.preventDefault();
            // A calculation has no path, so this chord is not offered on one and
            // must not be sent: Rust refuses it, which would surface as an error
            // toast for a keystroke that should have done nothing.
            if (selectedKind !== "calc") run(selected, "copy_path");
            return;
          }
          // Destroys the clip, and only a clip: the chord is not offered on any
          // other Kind, and sending it would surface an error toast for a
          // keystroke that should have done nothing.
          if (e.key.toLowerCase() === "d" && e.ctrlKey) {
            if (selectedKind === "clip") {
              e.preventDefault();
              run(selected, "delete_clip");
            }
            return;
          }
          // Expanded notice sits above Entries; Up from first Entry returns to it.
          if (e.key === "ArrowUp" && expanded && showNotice && selected === entries[0]?.id) {
            e.preventDefault();
            setSelected(NOTICE_ID);
            return;
          }
          if (e.key === "Enter" && noticeSelected) {
            e.preventDefault();
            activateNotice();
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            // `!c` has no Entry to activate: the answer streams into a surface
            // rather than being launched.
            if (ask) startAsk();
            else if (web) startSearch();
            else if (focusLine !== null) startFocusBang();
            else run(selected, actionForEvent(e, selectedKind));
          }
        }}
      >
        <div className="flex items-center gap-3 px-4">
          {/*
            The particle breathes only while the Palette is up and the query is
            still empty. Both halves matter: pulsing while hidden animates
            nothing anyone can see, and pulsing while the user types would read
            as "working" when the shell is in fact idle.
          */}
          {/*
            `entries.length === 0` as well as an empty query, which matters only
            in Expanded: its first view *is* an empty query, with eleven
            suggestions under it. A mark breathing over a full list reads as
            "working" while the shell is in fact idle and waiting.
          */}
          <InputMark
            pulse={shown && value === "" && entries.length === 0}
            className="shrink-0 text-fg/60"
          />
          <Command.Input
            ref={inputRef}
            value={value}
            onValueChange={setValue}
            autoFocus
            placeholder="Search"
            className="h-12 w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-fg/50"
          />
          {showNotice && !expanded && notice && (
            <NoticePill
              notice={notice}
              busy={noticeBusy}
              selected={noticeSelected}
              onActivate={activateNotice}
            />
          )}

        </div>

        {/*
          The list is capped at twelve Entries by the ranker (§3) and shows eight
          at a time, so there is nothing here worth virtualising: a windowing
          library would add a dependency and a measurement pass to avoid rendering
          four rows. The ROADMAP asks for a virtualised list, and this is the
          honest reading of that requirement at this cap — revisit it the day a
          Source returns an unbounded set, which by §3 is never on this path.
        */}
        {showList && (
          <Command.List
            /*
              Compact reserves exactly the height Rust grew the window by, so the
              two agree to the pixel (TBC-0006). Expanded has no such number to
              agree with — the window is fixed — so the list takes whatever is
              left between the input row and the footer.
             */
            style={
              expanded
                ? undefined
                : { height: entries.length > 0 ? listHeight : ROW_HEIGHT + LIST_CHROME }
            }
            /*
              `px-2` so a selected row's rounded background insets from the panel
              edge; without it the highlight ran full width into the border. The
              8px here plus the row's own 8px is the input row's `px-4`, which
              puts an icon directly under the mark.
             */
            className={`overflow-y-auto border-t border-seam px-2 py-1 ${
              expanded ? "min-h-0 flex-1" : ""
            }`}
          >
            {/*
              Above the results, not below: Stale means the list may be missing
              rows, and a caveat under the answer is one nobody reads (ADR-0007).
             */}
            {showNotice && expanded && notice && (
              <Command.Item
                value={NOTICE_ID}
                onSelect={activateNotice}
                className="cursor-default rounded-md data-[selected=true]:bg-row-selected"
              >
                <NoticeRow notice={notice} busy={noticeBusy} />
              </Command.Item>
            )}
            {fileIndexNote && (
              <div
                className="flex items-center px-2 text-[13px] text-fg/56"
                style={{ height: ROW_HEIGHT }}
              >
                {fileIndexNote}
              </div>
            )}
            {/*
              One row, and never a pressable one when the Agent cannot answer:
              the sentence is the whole response in that case (ADR-0017).
             */}
            {/*
              Warm rather than neutral, in both its states: this is the row that
              says a keystroke will leave the machine (`docs/brand.md`).
             */}
            {webNote && (
              <div
                className="flex items-center px-2 text-[13px] text-outbound/90"
                style={{ height: ROW_HEIGHT }}
                data-testid="web-note"
              >
                {webNote}
              </div>
            )}
            {focusNote && (
              <div
                className="flex items-center px-2 text-[13px] text-fg/80"
                style={{ height: ROW_HEIGHT }}
                data-testid="focus-note"
              >
                {focusNote}
              </div>
            )}
            {askNote && (
              <div
                className={`flex items-center px-2 text-[13px] ${
                  askBlocked ? "text-warning" : "text-fg/80"
                }`}
                style={{ height: ROW_HEIGHT }}
                role={askBlocked ? "alert" : undefined}
              >
                {askNote}
              </div>
            )}
            {/*
              Compact draws one flat list; Expanded groups it and labels each
              section. Only Expanded, because a heading in a 68px window that
              grows a row at a time costs a whole row to say "Applications" over
              one application.
             */}
            {expanded
              ? groups.map((group) => (
                  <div key={group.kind}>
                    {group.label && (
                      <div
                        // A heading and an `EntryRow`'s Kind label can carry the
                        // same word — a Settings section over rows each labelled
                        // Settings — so the two need telling apart from outside.
                        data-group-heading={group.kind}
                        className="flex items-end px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[0.06em] text-fg/50"
                        style={{ height: GROUP_HEADING_HEIGHT }}
                      >
                        {group.label}
                      </div>
                    )}
                    {group.entries.map(renderEntry)}
                  </div>
                ))
              : entries.map(renderEntry)}
          </Command.List>
        )}

        {/*
          Only with the list, matching Raycast: an empty Palette has no selected
          row to describe. `FOOTER_HEIGHT` is added to the window in the same
          branch, on both sides of the seam.
         */}
        {showList && (
          <Footer
            entry={selectedEntry}
            labels={labels}
            // `!c` has no Entry, so the footer names the Bang's own verb instead
            // of a menu that has nothing to open. `null` where there is nothing
            // for Enter to do either — an unanswerable Agent, or no question yet.
            hint={
              noticeSelected && notice
                ? noticeCopy(notice, noticeBusy).action
                : ask
                ? ask.query && !askBlocked
                  ? "Ask"
                  : null
                : web
                  ? web.query
                    ? "Search"
                    : null
                  : focusLine !== null
                    ? focusBang?.goal
                      ? "Start Focus"
                      : null
                    : undefined
            }
          />
        )}
      </Command>

      {menu && (
        <ActionMenu
          actions={menu}
          onRun={(actionId) => run(selected, actionId)}
          onClose={() => {
            closeMenu();
            inputRef.current?.focus();
          }}
        />
      )}

      {/*
        IMPLEMENTATION_PLAN §7: a taken hotkey must be *reported*, never silently
        swallowed. A dialog fires at startup as well, but that one is dismissable
        and this one is not — if the binding is dead, the surface it was supposed
        to open should say so every time it is reached by any other route.
      */}
      {hotkey && !hotkey.registered && (
        <div
          ref={bannerRef}
          role="alert"
          className="mt-2 rounded-lg border border-warning/30 bg-warning/10 px-4 py-2 text-[13px] text-warning"
        >
          <span className="font-medium">{hotkey.accelerator} could not be registered.</span>{" "}
          {hotkey.error ?? "Another application is holding it."} Takyon can still be opened
          from the tray icon.
        </div>
      )}
    </div>
  );
}
