/**
 * The settings window's control vocabulary.
 *
 * Every page is built from these four, which is what keeps forty controls from
 * becoming forty layouts. The shape is Raycast's: a group heading sits *outside*
 * a card, and each row is `label + description .......... control`.
 *
 * Apply-on-change is the rule (ROADMAP v0.6), so nothing here has a save button.
 * `Applied` is a confirmation, not a promise: it appears after the write lands.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowUUpLeft } from "@phosphor-icons/react";
import { TITLEBAR_HEIGHT } from "./TitleBar";

/** Hover delay before a tip shows; focus shows it at once. */
const TIP_DELAY_MS = 400;
/** Hover grace before a tip hides, so the pointer can cross the gap into it. */
const TIP_GRACE_MS = 120;
/** Tip's gap from its trigger, and its minimum gap from the window edge. */
const TIP_GAP = 6;
const TIP_EDGE = 8;

/**
 * Tooltip pill above its trigger, T3 Code's shape. Replaces native `title`, which
 * WebView2 draws as an unthemed Windows box. Portalled: Group cards clip overflow.
 * Hover and focus open it independently; Escape, a click, Enter or a scroll
 * dismiss it until the next entry. `z-40`: dialogs and Select popups sit above.
 */
function Tip({ text, children }: { text: string; children: ReactNode }) {
  const wrap = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const open = (hovered || focused) && !dismissed;

  const hoverIn = () => {
    window.clearTimeout(timer.current);
    if (hovered) return; // Back from the tip inside the grace window.
    timer.current = window.setTimeout(() => {
      setDismissed(false);
      setHovered(true);
    }, TIP_DELAY_MS);
  };
  const hoverOut = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHovered(false), TIP_GRACE_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Escape works wherever focus is; a scroll or resize would strand a fixed tip.
  useEffect(() => {
    if (!open) return;
    const dismiss = () => setDismissed(true);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);

  // Measured once rendered: clamped inside the window, flipped below rather than over the title bar.
  useLayoutEffect(() => {
    const anchor = wrap.current?.getBoundingClientRect();
    const el = tip.current;
    if (!open || !anchor || !el) return setPos(null);
    const { width: w, height: h } = el.getBoundingClientRect();
    const left = Math.min(Math.max(anchor.left + anchor.width / 2 - w / 2, TIP_EDGE), window.innerWidth - w - TIP_EDGE);
    const above = anchor.top - h - TIP_GAP;
    const top = above < TITLEBAR_HEIGHT + TIP_EDGE ? anchor.bottom + TIP_GAP : above;
    setPos({ left, top });
  }, [open, text]);

  return (
    <span ref={wrap} className="inline-flex" onPointerEnter={hoverIn} onPointerLeave={hoverOut}
      onFocus={() => { setDismissed(false); setFocused(true); }} onBlur={() => setFocused(false)}
      onPointerDown={() => setDismissed(true)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setDismissed(true)}>
      {children}
      {open && createPortal(
        <span ref={tip} role="tooltip" style={pos ?? { left: 0, top: 0, visibility: "hidden" }}
          onPointerEnter={() => window.clearTimeout(timer.current)} onPointerLeave={hoverOut}
          className="fixed z-40 whitespace-nowrap rounded-md border border-hairline bg-card px-2 py-1 text-[12px] text-fg shadow-panel">
          {text}
        </span>,
        document.body,
      )}
    </span>
  );
}

/** Compact action: outlined rounded square, Agents' reorder arrows' style. */
export function IconAction({ label, onClick, disabled, children }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tip text={label}>
      <button type="button" aria-label={label} onClick={onClick} disabled={disabled}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-edge text-fg/80 transition-colors hover:bg-row-hover hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:border-seam disabled:text-fg/20 disabled:hover:bg-transparent">
        {children}
      </button>
    </Tip>
  );
}

/**
 * Per-setting reset beside the label, T3 Code's pattern: borderless, muted, small.
 * Callers render it only while the value differs from the default.
 */
export function ResetAction({ label, onClick }: {
  /** Full name, default included ("Reset hotkey to default"): the tip is not announced. */
  label: string;
  onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <Tip text="Reset to default">
      <button type="button" aria-label={label} onClick={onClick}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg/56 transition-colors hover:bg-row-hover hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
        <ArrowUUpLeft size={12} weight="duotone" aria-hidden />
      </button>
    </Tip>
  );
}

/** "Opens a page" glyph. Hand-drawn: Phosphor's duotone caret fills into a play triangle. */
export function ChevronRight() {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className="size-3.5" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.5 2.5 8 6l-3.5 3.5" />
    </svg>
  );
}

/** How long "Applied" stays up. Long enough to read, short enough not to nag. */
const APPLIED_MS = 1400;

/** A heading above a card. Absent for the first group on a page, as in Raycast. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      {title && (
        <h2 className="mb-2 px-1 text-[13px] font-medium text-fg/60">{title}</h2>
      )}
      <div className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline bg-card">
        {children}
      </div>
    </section>
  );
}

/**
 * One setting: what it is on the left, the control on the right.
 *
 * `id` is the anchor the settings search scrolls to, so it has to match the
 * control id declared in the page registry (`nav.ts`).
 */
export function Row({
  id,
  label,
  description,
  error,
  applied,
  reset,
  children,
}: {
  id: string;
  label: string;
  description?: ReactNode;
  error?: string | null;
  applied?: boolean;
  /** A `ResetAction`, shown beside the label. */
  reset?: ReactNode;
  children: ReactNode;
}) {
  // Wrapping, not a breakpoint. The widest control — six hotkey chips — is wider
  // than the content pane at *every* window size, so it has to be able to drop
  // onto its own line rather than squeeze the label to one word per line.
  return (
    <div
      id={`setting-${id}`}
      className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-3.5 py-3"
    >
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex items-center gap-2">
          <span className="text-[14px] text-fg">{label}</span>
          {reset}
          {applied && (
            <span className="text-[11px] text-accent" role="status">
              Applied
            </span>
          )}
        </div>
        {description && (
          <p className="mt-1 text-[12.5px] leading-snug text-fg/60">{description}</p>
        )}
        {/*
          Beside the control rather than in a toast: the message explains why this
          switch did not move, and it has to still be there when you look back at
          it (tbd v0.1 §3).
        */}
        {error && (
          <p className="mt-1.5 text-[12.5px] leading-snug text-warning" role="alert">
            {error}
          </p>
        )}
      </div>
      {/*
        Not `shrink-0`: once this wraps onto its own line it has to be able to use
        the width it just gained, or the chips run off the card instead of
        wrapping within it. Fixed-size controls carry their own `shrink-0`.
      */}
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** A two-state switch. Pill rather than a checkbox, matching the reference. */
/** A range with its value read out beside it, in the accent. */
export function Slider({
  value,
  min,
  max,
  step = 1,
  label,
  format = String,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  label: string;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <span className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 w-32 cursor-pointer accent-accent"
      />
      <span className="w-10 text-right font-mono text-[12px] tabular-nums text-fg/70">{format(value)}</span>
    </span>
  );
}

export function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:opacity-40 ${
        checked ? "bg-accent" : "bg-control"
      }`}
    >
      {/*
        The knob is the foreground in both states, never the plate: on the unlit
        track (8% of the foreground) a plate-coloured knob is invisible, which is
        what a switch must never be.
      */}
      <span
        className={`absolute top-[3px] size-4 rounded-full transition-[left,background-color] ${
          checked ? "left-[19px] bg-plate" : "left-[3px] bg-fg/70"
        }`}
      />
    </button>
  );
}

/**
 * Pinned options as chips (ROADMAP v0.6: chips rather than free text or sliders
 * where the option set is small).
 */
export function Chips<T extends string>({
  value,
  options,
  label,
  onChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  label: string;
  onChange: (value: T) => void;
}) {
  return (
    // One track rather than loose buttons: six chords side by side read as six
    // controls, and they are one choice.
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-wrap items-center gap-1 rounded-card border border-hairline bg-control/40 p-1"
    >
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={chosen}
            onClick={() => onChange(option.value)}
            /*
              The chosen one is *lifted*, not merely tinted. 10% of the
              foreground on a near-black plate is a shade, and the old row could
              be read as having nothing selected at all.
            */
            className={`rounded-control px-2.5 py-1 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60 ${
              chosen
                ? "bg-plate text-fg ring-1 ring-accent/45 shadow-[0_1px_3px_var(--color-scrim)]"
                : "text-fg/68 hover:bg-row-hover hover:text-fg/90"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A destructive change, held until it is confirmed by name.
 *
 * ROADMAP v0.6: the dialog names the consequence with the **real count**, not
 * "some items". A generic warning teaches people to click through it, which is
 * exactly the habit you do not want in front of an irreversible delete.
 */
export function Confirm({
  title,
  consequence,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  consequence: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const cancelNow = useRef(onCancel);
  useEffect(() => {
    cancelNow.current = onCancel;
  });
  // Modal for the keyboard too: Cancel takes focus (safe default before a
  // delete), Tab cycles the two buttons, focus returns to the trigger after.
  // Document capture, not onKeyDown: focus can still leave the buttons.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelNow.current();
      } else if (e.key === "Tab") {
        const [first, last] = [cancel.current, confirm.current];
        const at = document.activeElement;
        const inside = at === first || at === last;
        if (!inside || at === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (before?.isConnected) before.focus();
    };
  }, []);
  // Backdrop/card click would drop focus to <body>; keep it on a button.
  const keepFocus = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!(e.target as HTMLElement).closest("button")) e.preventDefault();
  };
  const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={keepFocus}
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-6"
    >
      <div className="w-full max-w-md rounded-card border border-hairline bg-card p-5">
        <h3 className="text-[14px] font-medium text-fg">{title}</h3>
        <p className="mt-2 text-[13px] leading-snug text-fg/72">{consequence}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancel}
            type="button"
            onClick={onCancel}
            className={`rounded-control px-3 py-1.5 text-[13px] text-fg/72 transition-colors hover:bg-row-hover hover:text-fg ${ring}`}
          >
            Cancel
          </button>
          <button
            ref={confirm}
            type="button"
            onClick={onConfirm}
            className={`rounded-control bg-warning/90 px-3 py-1.5 text-[13px] font-medium text-plate transition-colors hover:bg-warning ${ring}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Apply-on-change, with the confirmation and the error handling in one place.
 *
 * The optimistic value is shown immediately and then **replaced by whatever the
 * refetch returns**, never by what was clicked. That is ADR-0015's rule for
 * autostart, and it costs nothing to apply to every control.
 */
export function useApplied<T>(
  write: (value: T) => Promise<void>,
  refetch: () => Promise<T>,
): {
  applied: boolean;
  error: string | null;
  apply: (value: T, optimistic: (value: T) => void) => Promise<void>;
} {
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const apply = useCallback(
    async (value: T, optimistic: (value: T) => void) => {
      setError(null);
      optimistic(value);
      try {
        await write(value);
        setApplied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setApplied(false), APPLIED_MS);
      } catch (e) {
        setApplied(false);
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        // Whether it threw or not. A refused write has to leave the control
        // showing what is actually true, not what was clicked.
        optimistic(await refetch());
      }
    },
    [write, refetch],
  );

  return { applied, error, apply };
}
