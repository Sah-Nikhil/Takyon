/**
 * Agents: one row each, switched on or off, ranked in the order `!c` walks.
 *
 * **The switch is what makes the Palette instant.** `!c` reads the order and the
 * switches — both stored preferences — so it names its Agent on the first
 * keystroke. Sign-in state could not do that job: reading it costs a process.
 *
 * **The model and effort are locked here and nowhere else.** Whatever a row says
 * is what every Turn uses; `agent_ask` reads the pair from `settings.db` rather
 * than taking it from the frontend.
 *
 * **There is no Sign in button, deliberately.** Takyon reads an Agent's Sign-in
 * state and never changes it (ADR-0017); the row carries the command to run.
 */

import { useCallback, useEffect, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";
import type { AgentKind, AgentSettings, AgentSnapshot, PathReport } from "@takyon/shared";
import { SEARCH_MODEL_SAME } from "@takyon/shared";

import * as api from "@/api";
import { preferences, refresh, setPinAnswers } from "@/prefs";
import {
  AGENT_LABELS,
  agentSummary,
  canAsk,
  HEALTH_DOT,
  pathSummary,
  versionLabel,
} from "@/agents/status";
import { Select } from "@/components/Select";
import { Group, IconAction, Row, Switch, useApplied } from "../controls";

/** Shown while `agent_settings` is still out. Rust's order, same reason. */
const DEFAULT_ORDER: AgentKind[] = ["claude", "codex", "opencode"];

export function Agents() {
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [snapshots, setSnapshots] = useState<AgentSnapshot[] | null>(null);
  const [pathReport, setPathReport] = useState<PathReport | null>(null);
  const [cwd, setCwd] = useState("");
  const [pinned, setPinned] = useState(() => preferences().pinAnswers);
  const pinApplied = useApplied(setPinAnswers, async () => (await refresh()).pinAnswers);

  // Order and switches re-read once a probe lands: on a first run it may have
  // ranked a sole installed Agent first (ADR-0031). Never `cwd`, maybe mid-edit.
  const landed = useCallback((next: AgentSnapshot[]) => {
    setSnapshots(next);
    void api.agentSettings().then((fresh) => {
      setSettings((s) => (s ? { ...s, order: fresh.order, enabled: fresh.enabled } : fresh));
    });
  }, []);

  // Three process spawns, so on mount and on demand — never per keystroke and
  // never at login (v0.8 Traps). The `PATH` report comes with it: a re-probe is
  // exactly when someone is asking why an Agent was not found.
  const probe = useCallback(() => {
    setSnapshots(null);
    void api.agentSnapshots().then(landed);
    void api.agentPathReport().then(setPathReport);
  }, [landed]);

  // Fetched here rather than through `probe`, which resets the rows to their
  // "Checking…" state synchronously — on mount they are already in it.
  useEffect(() => {
    void api.agentSettings().then((next) => {
      setSettings(next);
      setCwd(next.cwd);
    });
    void api.agentSnapshots().then(landed);
    void api.agentPathReport().then(setPathReport);
  }, [landed]);

  const cwdApplied = useApplied(api.setAskCwd, async () => (await api.agentSettings()).cwd);
  const order = settings?.order ?? DEFAULT_ORDER;

  const reorder = (from: number, to: number) => {
    const moved = order[from];
    if (!moved) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, moved);
    setSettings((s) => (s ? { ...s, order: next } : s));
    void api.setAskOrder(next);
  };

  const toggle = (agent: AgentKind, on: boolean) => {
    setSettings((s) => (s ? { ...s, enabled: { ...s.enabled, [agent]: on } } : s));
    void api.setAskEnabled(agent, on);
  };

  return (
    <>
      <Group>
        {/* Hand-built rows, so they write `pages.ts`'s anchor ids themselves. */}
        <div id="setting-ask-agent" className="flex items-start justify-between px-3.5 py-3">
          <div className="min-w-0 flex-1 basis-64">
            <span className="text-[14px] text-fg">Ask !c with</span>
            <p className="mt-1 text-[12.5px] leading-snug text-fg/60">
              Takyon runs the agent you already installed and signed in to. It never holds an
              account or a key of its own. `!c` asks the first agent switched on here and works
              down the list.
            </p>
            {pathSummary(pathReport) && (
              <p className="mt-1.5 text-[12px] leading-snug text-fg/46">
                {pathSummary(pathReport)}
              </p>
            )}
          </div>
          <div className="ms-4">
            <IconAction label="Check again" onClick={probe} disabled={snapshots === null}>
              <ArrowClockwise size={18} weight="duotone" aria-hidden />
            </IconAction>
          </div>
        </div>
        {order.map((agent, i) => (
          <AgentRow
            key={agent}
            agent={agent}
            rank={i + 1}
            enabled={settings?.enabled[agent] ?? true}
            snapshot={snapshots?.find((s) => s.kind === agent)}
            model={settings?.models[agent] ?? ""}
            effort={settings?.efforts[agent] ?? ""}
            searchModel={settings?.searchModels[agent] ?? ""}
            searchDefault={settings?.searchDefaults[agent]}
            canMoveUp={i > 0}
            canMoveDown={i < order.length - 1}
            onMove={(delta) => reorder(i, i + delta)}
            onToggle={(on) => toggle(agent, on)}
            onSettings={(next) => setSettings((s) => (s ? next(s) : s))}
          />
        ))}
      </Group>

      <Group>
        <Row
          id="ask-cwd"
          label="Run agents in"
          applied={cwdApplied.applied}
          error={cwdApplied.error}
          description="Leave this blank and every question is answered in an empty scratch folder. An agent pointed at a folder you did not choose is a bad surprise, so the default is one with nothing in it."
        >
          <input
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            onBlur={() => void cwdApplied.apply(cwd.trim(), setCwd)}
            spellCheck={false}
            placeholder={settings?.scratch ?? ""}
            aria-label="Run agents in"
            className="h-8 w-80 max-w-full rounded-md border border-edge bg-control px-2.5 text-[13px] text-fg outline-none placeholder:text-fg/46"
          />
        </Row>
        <Row
          id="pin-answers"
          label="Keep answers open when you click away"
          applied={pinApplied.applied}
          error={pinApplied.error}
          description="A !c answer stays on screen while you copy from it or work in the window behind. Press the hotkey to bring it back to the front, Esc to go back to the Palette. The plain launcher still closes when you click away; !s has its own switch under Web Search."
        >
          <Switch
            label="Keep answers open when you click away"
            checked={pinned}
            onChange={(on) => void pinApplied.apply(on, setPinned)}
          />
        </Row>
      </Group>
    </>
  );
}

/**
 * One Agent: rank, name, state, switch, and its locked pair.
 *
 * A switched-off Agent keeps its status line but loses its pickers — a model
 * chosen for an Agent `!c` will never reach is a control that means nothing.
 */
function AgentRow({
  agent,
  rank,
  enabled,
  snapshot,
  model,
  effort,
  searchModel,
  searchDefault,
  canMoveUp,
  canMoveDown,
  onMove,
  onToggle,
  onSettings,
}: {
  agent: AgentKind;
  rank: number;
  enabled: boolean;
  snapshot: AgentSnapshot | undefined;
  model: string;
  effort: string;
  searchModel: string;
  searchDefault: string | undefined;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (delta: number) => void;
  onToggle: (on: boolean) => void;
  onSettings: (next: (s: AgentSettings) => AgentSettings) => void;
}) {
  const [models, setModels] = useState<string[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchSaving, setSearchSaving] = useState(false);
  const label = snapshot?.label ?? AGENT_LABELS[agent];
  const summary = agentSummary(snapshot);
  const version = versionLabel(snapshot?.version);
  // Pickers only where they can mean something: switched on, installed, and not
  // signed out. Everything else gets the sentence that says what to do instead.
  const usable = enabled && canAsk(snapshot);

  // One spawn, and only once the Agent is known to be usable — a signed-out
  // Agent's model list is a question nobody asked.
  useEffect(() => {
    if (!usable) return;
    let live = true;
    void api.agentModels(agent).then((list) => {
      if (live) setModels(list);
    });
    return () => {
      live = false;
    };
  }, [agent, usable]);

  return (
    <div id={`setting-agent-${agent}`} className="px-3.5 py-3">
      {/*
        Two lines, not one wrapping row: the pickers are wider than the space
        left beside the status text, and letting them share it dropped the
        switch into the middle of the card.
      */}
      <div className="flex items-start gap-3">
        <span className="w-4 shrink-0 pt-0.5 text-end text-[12px] tabular-nums text-fg/46">
          {rank}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`text-[14px] ${enabled ? "text-fg" : "text-fg/56"}`}>{label}</span>
            {version && <span className="text-[11.5px] text-fg/46">{version}</span>}
          </div>
          <div className="mt-1 flex items-start gap-2">
            <span
              aria-hidden
              className={`mt-1.5 size-2 shrink-0 rounded-full ${
                enabled ? HEALTH_DOT[snapshot?.health ?? "warning"] : "bg-fg/20"
              }`}
            />
            {/* Siblings, not nested: the headline has to stay its own exact
                string, or nothing can assert on it. */}
            <div className="min-w-0">
              <p className="text-[12.5px] leading-snug text-fg/60">
                {enabled ? summary.headline : "Off"}
              </p>
              {enabled && summary.detail && (
                <p className="text-[12.5px] leading-snug text-fg/50">{summary.detail}</p>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/*
            A switched-off Agent cannot be reordered: `!c` walks the switched-on
            ones, so its position is inert and moving it looks like it did
            something. Switch it on first, then rank it.
          */}
          <Move
            label={`Move ${label} up`}
            glyph="↑"
            on={enabled && canMoveUp}
            onClick={() => onMove(-1)}
          />
          <Move
            label={`Move ${label} down`}
            glyph="↓"
            on={enabled && canMoveDown}
            onClick={() => onMove(1)}
          />
          <Switch checked={enabled} label={`Use ${label} for !c`} onChange={onToggle} />
        </div>
      </div>

      {usable ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 ps-7">
          <Picker
            label={`Model for ${label}`}
            value={model}
            options={models}
            emptyLabel="Agent default"
            loadingLabel="Reading models…"
            onChange={(next) => {
              void api.setAskModel(agent, next);
              onSettings((s) => ({ ...s, models: { ...s.models, [agent]: next } }));
            }}
          />
          <Picker
            label={`Effort for ${label}`}
            value={effort}
            options={snapshot?.efforts ?? []}
            emptyLabel="Agent default"
            loadingLabel="Agent default"
            onChange={(next) => {
              void api.setAskEffort(agent, next);
              onSettings((s) => ({ ...s, efforts: { ...s.efforts, [agent]: next } }));
            }}
          />
          {/*
            `!s` only. Defaults fast rather than to `!c`'s model: summarising
            pages already read needs speed, not depth (ADR-0041).
          */}
          <Select
            label={`Model for !s with ${label}`}
            value={searchModel}
            disabled={models === null || searchSaving}
            placeholder={
              models === null
                ? "Reading models…"
                : searchDefault
                  ? `!s: ${searchDefault} (fast)`
                  : "!s: same as !c"
            }
            options={[
              { value: SEARCH_MODEL_SAME, label: "!s: same as !c" },
              ...(models ?? [])
                .filter((m) => m !== searchDefault)
                .map((m) => ({ value: m, label: `!s: ${m}` })),
            ]}
            onChange={(next) => {
              setSearchError(null);
              setSearchSaving(true);
              void api.setSearchModel(agent, next).then(
                () => onSettings((s) => ({
                  ...s,
                  searchModels: { ...s.searchModels, [agent]: next },
                })),
                (error: unknown) => setSearchError(error instanceof Error ? error.message : String(error)),
              ).finally(() => setSearchSaving(false));
            }}
            className="w-52 max-w-full"
          />
          {searchError && (
            <p className="basis-full text-[12.5px] text-warning" role="alert">
              {searchError}
            </p>
          )}
        </div>
      ) : (
        enabled && (
          <p className="mt-2 ps-7 text-[12.5px] text-fg/50">Sign in to choose a model</p>
        )
      )}
    </div>
  );
}

/** One step up or down the preference order. Keyboard-reachable, unlike a drag. */
function Move({
  label,
  glyph,
  on,
  onClick,
}: {
  label: string;
  glyph: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={!on}
      onClick={onClick}
      className="size-6 shrink-0 rounded-md border border-edge text-[12px] text-fg/80 hover:text-fg disabled:border-seam disabled:text-fg/20"
    >
      {glyph}
    </button>
  );
}

/**
 * A locked-down choice: a list, never free text.
 *
 * `null` options means the list is still being read. An empty array means the
 * Agent would not say, and the only choice left is its own default.
 */
function Picker({
  label,
  value,
  options,
  emptyLabel,
  loadingLabel,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[] | null;
  emptyLabel: string;
  loadingLabel: string;
  onChange: (value: string) => void;
}) {
  const loading = options === null;
  return (
    <Select
      label={label}
      value={value}
      disabled={loading}
      placeholder={loading ? loadingLabel : emptyLabel}
      options={(options ?? []).map((option) => ({ value: option, label: option }))}
      onChange={onChange}
      className="w-44 max-w-full"
    />
  );
}
