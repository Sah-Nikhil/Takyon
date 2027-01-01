/**
 * The Awake view inside the Palette (v0.19): pick how long when nothing runs,
 * see and end it when something does.
 *
 * One line, like the Palette itself: rows to arrow through, or type a length
 * or a time and the rows give way to what Rust read. Enter starts; on the
 * running side Enter turns off.
 */

import { useEffect, useRef, useState } from "react";
import { Command } from "cmdk";
import { FOOTER_HEIGHT, type AwakeView as View } from "@takyon/shared";
import * as api from "@/api";
import { clock } from "@/focus/format";
import { Switch } from "@/settings/controls";
import { aheadText, endText, PRESETS } from "./format";

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function AwakeView({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<View | null>(null);
  /** Picking a new end for a session that is already on. */
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** False while the typed line is not a length: Enter then does nothing. */
  const [readable, setReadable] = useState(true);

  useEffect(() => {
    // Listen first: a change between the two must not be read over.
    const off = api.onAwake(setView);
    void api.awakeView().then(setView);
    return off;
  }, []);

  const settle = (call: Promise<View>) =>
    void call.then(
      (next) => {
        setView(next);
        setChanging(false);
        setError(null);
      },
      (why) => setError(String(why)),
    );
  const back = () => {
    setError(null);
    if (changing && view?.on) setChanging(false);
    else onClose();
  };
  const running = view?.on && !changing;

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-edge bg-plate shadow-panel"
      // Capture: the Enter that opened this, still held, must not start a
      // session and then turn it off.
      onKeyDownCapture={(e) => {
        if (e.key === "Enter" && e.repeat) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          back();
        }
      }}
    >
      {view === null ? null : running ? (
        <Running view={view} onBack={back} onChange={() => setChanging(true)} onStop={() => settle(api.awakeStop())} />
      ) : (
        <Chooser
          onBack={back}
          onStart={(text) => settle(api.awakeStart(text))}
          onRead={(ok) => {
            setReadable(ok);
            setError(null);
          }}
        />
      )}

      {error && (
        <p className="px-4 pb-2 text-[13px] text-warning" role="alert">
          {error}
        </p>
      )}

      {view && (
        <div className="flex shrink-0 items-center justify-between border-t border-seam px-4 py-2.5">
          <span className="text-[13px] text-fg/80">Keep the screen on too</span>
          <Switch
            label="Keep the screen on too"
            checked={view.screen}
            onChange={(on) => void api.awakeSetScreen(on).then(setView, (why) => setError(String(why)))}
          />
        </div>
      )}
      <div
        className="flex shrink-0 items-center justify-between border-t border-seam px-4 text-[11px] text-fg/60"
        style={{ height: FOOTER_HEIGHT }}
      >
        <span>The lid and power button still work as set. On battery, Windows may sleep anyway.</span>
        {(running || readable) && (
          <span className="flex items-center gap-2">
            {running ? "Turn off" : "Keep awake"}
            <kbd className="rounded border border-edge bg-key px-1.5 py-0.5 text-[10px] leading-none text-fg/64">↵</kbd>
          </span>
        )}
      </div>
    </div>
  );
}

function Back({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      aria-label="Back"
      className="grid size-7 shrink-0 place-items-center rounded-md text-fg/64 hover:bg-row-selected hover:text-fg"
    >
      ←
    </button>
  );
}

const row =
  "flex h-10 cursor-default items-center justify-between gap-4 rounded-md px-3 data-[selected=true]:bg-row-selected";

function Chooser({
  onBack,
  onStart,
  onRead,
}: {
  onBack: () => void;
  onStart: (text: string) => void;
  /** The line changed or was read: whether Enter has something to start. */
  onRead: (ok: boolean) => void;
}) {
  const now = useNow(5_000);
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string>(PRESETS[0].title);
  /** What Rust read in `text`; stale until it answers for this very text. */
  const [read, setRead] = useState<{ text: string; endsAt?: number | null; error?: string }>({ text: "" });
  const typed = text.trim() !== "";
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });
  const current = read.text === text ? read : null;

  useEffect(() => {
    if (!typed) return;
    let live = true;
    api.awakeDeadline(text).then(
      (endsAt) => live && setRead({ text, endsAt }),
      (why) => {
        if (!live) return;
        setRead({ text, error: String(why) });
        onReadRef.current(false);
      },
    );
    return () => {
      live = false;
    };
  }, [text, typed]);

  return (
    <Command
      shouldFilter={false}
      label="How long to keep awake"
      value={typed ? "typed" : selected}
      onValueChange={setSelected}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex items-center gap-3 border-b border-seam px-3 py-2">
        <Back onBack={onBack} />
        <Command.Input
          autoFocus
          value={text}
          onValueChange={(next) => {
            setText(next);
            setSelected(PRESETS[0].title);
            onRead(true);
          }}
          placeholder="Keep awake for 45m, 2h, or until 4:30pm"
          className="h-9 w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-fg/50"
        />
      </div>
      <Command.List className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {typed && current?.error ? (
          <p className="px-3 py-2.5 text-[13px] text-warning" role="status">
            {current.error}
          </p>
        ) : typed ? (
          // There before Rust answers, so a quick Enter is never lost: Rust
          // reads the text again on start and refuses in the same words.
          <Command.Item value="typed" onSelect={() => onStart(text)} className={row}>
            <span className="text-[14px] text-fg first-letter:uppercase">
              {current?.endsAt ? endText(current.endsAt, now) : text}
            </span>
            {current?.endsAt && (
              <span className="text-[12px] tabular-nums text-fg/60">{aheadText(current.endsAt, now)}</span>
            )}
          </Command.Item>
        ) : (
          PRESETS.map((p) => (
            <Command.Item key={p.title} value={p.title} onSelect={() => onStart(p.text)} className={row}>
              <span className="text-[14px] text-fg">{p.title}</span>
              {"ms" in p && (
                <span className="text-[12px] tabular-nums text-fg/60">{endText(now + p.ms, now)}</span>
              )}
            </Command.Item>
          ))
        )}
      </Command.List>
    </Command>
  );
}

const button =
  "h-9 rounded-lg border border-edge bg-control px-3.5 text-[13px] font-medium text-fg hover:bg-row-selected";

function Running({
  view,
  onBack,
  onChange,
  onStop,
}: {
  view: View;
  onBack: () => void;
  onChange: () => void;
  onStop: () => void;
}) {
  const now = useNow(500);
  return (
    <>
      <div className="flex items-center gap-3 border-b border-seam px-3 py-2">
        <Back onBack={onBack} />
        <span className="flex h-9 items-center text-[15px] text-fg">Keep Awake</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-start justify-center gap-5 px-10">
        {view.endsAt === undefined ? (
          <div>
            <p className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-fg">Awake</p>
            <p className="mt-1 text-[13px] text-fg/60">until turned off</p>
          </div>
        ) : (
          <div>
            <p className="font-mono text-[34px] font-medium leading-tight tabular-nums text-fg">
              {clock(view.endsAt - now)}
            </p>
            <p className="mt-1 text-[13px] text-fg/60">left · {endText(view.endsAt, now)}</p>
          </div>
        )}
        <div className="flex gap-2">
          <button type="button" autoFocus className={button} onClick={onStop}>
            Turn off
          </button>
          <button type="button" className={button} onClick={onChange}>
            Change
          </button>
        </div>
      </div>
    </>
  );
}
