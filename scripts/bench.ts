/**
 * `bun run bench` — the four performance budgets from IMPLEMENTATION_PLAN.md §10.
 *
 * A regression is a failing test: ADR-0003 was reasoned, not measured (TBC-0002).
 * Spans are timed in Rust on one clock (`src-tauri/src/bench.rs`). `--idle` decides
 * ADR-0003: a tight loop never sees Windows reclaim the trimmed set. `--alt-hotkey`
 * measures the same path where PowerToys Run or Raycast holds Alt+Space.
 *
 *   bun run bench                  # 30 warm shows + idle memory
 *   bun run bench --runs 100
 *   bun run bench --idle 35        # one show after 35 minutes idle
 *   bun run bench --dev            # debug build (slower; not a budget)
 *   bun run bench --alt-hotkey     # Ctrl+Alt+F9 instead of Alt+Space
 */

import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { cargoTargetDir } from "./lib/cargo-target-dir";

const ROOT = resolve(import.meta.dir, "..");
const RESULTS = join(ROOT, "bench", "results");

/** Shows measured after the working set was trimmed. */
const TRIMMED_SHOWS = 5;

/** IMPLEMENTATION_PLAN.md §10. The `!e` p95 budget arrives with file search at v0.7. */
const BUDGETS = {
  show_to_first_pixel: { ms: 50, label: "Hotkey to first pixel" },
  query_to_first_entry: { ms: 30, label: "Keystroke to first Entry (Bangless)" },
  start_to_hotkey_ready: { ms: 500, label: "Process start to hotkey responsive" },
  idle_rss_mb: { mb: 150, label: "Idle RSS (warm, trimmed)" },
} as const;

type Args = { runs: number; idle: number; dev: boolean; altHotkey: boolean };

/**
 * The chord used with `--alt-hotkey`, and the key name `bench-input.ps1` sends
 * for it. They have to describe the same combination, and a Rust test checks the
 * accelerator string still parses.
 */
const ALT_HOTKEY = { accelerator: "Ctrl+Alt+F9", inputKey: "CtrlAltF9" } as const;

function parseArgs(argv: string[]): Args {
  const get = (name: string, fallback: number) => {
    const i = argv.indexOf(`--${name}`);
    if (i === -1) return fallback;
    const n = Number(argv[i + 1]);
    if (!Number.isFinite(n)) throw new Error(`--${name} needs a number`);
    return n;
  };
  return {
    runs: get("runs", 30),
    idle: get("idle", 0),
    dev: argv.includes("--dev"),
    altHotkey: argv.includes("--alt-hotkey"),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function powershell(script: string, args: string[] = []): Promise<string> {
  const proc = Bun.spawn(
    ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, ...args],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${script} failed (${code}): ${err.trim()}`);
  return out.trim();
}

type Record_ = { event: string; ms: number; ts: number };

function readLog(path: string): Record_[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record_);
}

/** The measured process, once spawned. Read by `waitFor` so a crash is not a timeout. */
let app: { exitCode: number | null } | null = null;

/**
 * Wait until `predicate` holds over the log, or give up.
 *
 * Says whether takyon.exe exited or is still running: a bare timeout hid which on
 * the first CI run. 0xC0000409 is Rust's abort, so a panic; see `logs\panic.log`.
 */
async function waitFor(
  path: string,
  predicate: (rows: Record_[]) => boolean,
  timeoutMs: number,
  what: string,
): Promise<Record_[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const rows = readLog(path);
    if (predicate(rows)) return rows;
    const code = app?.exitCode;
    if (code != null) {
      const hex = `0x${(code >>> 0).toString(16).toUpperCase()}`;
      throw new Error(`takyon.exe exited with code ${code} (${hex}) while waiting for ${what}`);
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}; takyon.exe is still running (hung, not crashed)`);
    }
    await sleep(20);
  }
}

function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return {
    n: s.length,
    min: s[0]!,
    p50: at(0.5),
    p95: at(0.95),
    max: s[s.length - 1]!,
    mean: s.reduce((a, b) => a + b, 0) / s.length,
  };
}

const fmt = (n: number) => n.toFixed(1).padStart(7);

function verdict(actual: number, budget: number) {
  return actual <= budget ? "PASS" : "OVER BUDGET";
}

async function main() {
  const args = parseArgs(Bun.argv.slice(2));

  const profile = args.dev ? "debug" : "release";
  const exe = join(cargoTargetDir(ROOT), profile, "takyon.exe");
  if (!existsSync(exe)) {
    console.error(
      `No ${profile} binary at ${exe}\n` +
        (args.dev
          ? "Run `bun run dev` once to produce one."
          : "Run `bun run build` first. Benching a debug build measures the compiler, not the product — pass --dev only if that is what you meant."),
    );
    process.exit(1);
  }

  mkdirSync(RESULTS, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logPath = join(RESULTS, `${stamp}.jsonl`);

  console.log(`Takyon bench — ${profile} build`);
  console.log(`  binary: ${exe}`);
  console.log(`  log:    ${logPath}\n`);

  if (args.altHotkey) {
    console.log(
      `  hotkey: ${ALT_HOTKEY.accelerator} (--alt-hotkey)\n` +
        `          Measuring the same code path; only the chord differs.\n`,
    );
  }

  const child = Bun.spawn([exe], {
    env: {
      ...process.env,
      TAKYON_BENCH_LOG: logPath,
      ...(args.altHotkey ? { TAKYON_HOTKEY: ALT_HOTKEY.accelerator } : {}),
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  app = child;

  let failed = false;
  let entryFailed = false;
  let trimmedFailed = false;
  try {
    await waitFor(
      logPath,
      (rows) => rows.some((r) => r.event === "start_to_hotkey_ready"),
      15_000,
      "the hotkey to be registered",
    );

    /*
      Every span starts at a hotkey press, so a taken chord measures nothing.
      Checked here, not left to a "painted frame" timeout that reads as a render
      bug. PowerToys Run, Raycast and the window menu all contest `Alt+Space`.
    */
    if (readLog(logPath).some((r) => r.event === "hotkey_unavailable")) {
      throw new Error(
        `${args.altHotkey ? ALT_HOTKEY.accelerator : "Alt+Space"} could not be ` +
          "registered, so nothing here can be measured.\n" +
          "  Something else is holding it — PowerToys Run and Raycast both use\n" +
          "  Alt+Space by default.\n" +
          (args.altHotkey
            ? "  Even the fallback chord is taken. Close whatever owns it."
            : "  Either close it, or re-run with `--alt-hotkey` to measure the same\n" +
              `  code path on ${ALT_HOTKEY.accelerator} instead.`),
      );
    }

    // The window exists but has never been shown, so its first show includes
    // WebView2's first paint. That is a real cost but it is not the cost being
    // budgeted, so it is spent here and discarded.
    await sleep(1500);
    await show(ROOT, logPath, 0, args);
    await hide(ROOT);
    await sleep(400);

    const warmup = readLog(logPath).filter((r) => r.event === "show_to_first_pixel").length;

    if (args.idle > 0) {
      console.log(
        `Idling ${args.idle} minutes before a single show. This is the measurement\n` +
          `that decides ADR-0003 — a tight loop never sees Windows reclaim the\n` +
          `trimmed working set, which is exactly what a real user hits.\n`,
      );
      await sleep(args.idle * 60_000);
    } else {
      for (let i = 0; i < args.runs; i++) {
        await show(ROOT, logPath, warmup + i, args);
        await typeOneEntry(ROOT, logPath, i);
        await hide(ROOT);
        // Reopened at once, so nothing was trimmed: `TRIMMED_SHOWS` pays for that.
        await sleep(250);
        process.stdout.write(`\r  shows: ${i + 1}/${args.runs}`);
      }
      process.stdout.write("\n\n");

      // The slower half since v0.20: hidden past `window::TRIM_AFTER` (3 s), so
      // the memory was given back and this show faults it in again.
      let trims = readLog(logPath).filter((e) => e.event === "trimmed").length;
      for (let i = 0; i < TRIMMED_SHOWS; i++) {
        // Seen to happen, not assumed from the clock: an untrimmed show is fast
        // and would pass for the slow one.
        await waitFor(
          logPath,
          (r) => r.filter((e) => e.event === "trimmed").length > trims,
          8_000,
          "the memory to be given back after a hide",
        );
        trims = readLog(logPath).filter((e) => e.event === "trimmed").length;
        await show(ROOT, logPath, warmup + args.runs + i, args);
        await hide(ROOT);
        process.stdout.write(`\r  shows after a trim: ${i + 1}/${TRIMMED_SHOWS}`);
      }
      process.stdout.write("\n\n");
    }

    if (args.idle > 0) {
      await show(ROOT, logPath, warmup, args);
      await hide(ROOT);
    }

    // Settle before measuring memory: the trim happens on a background thread
    // 3 s after hide, and reading before it would measure the untrimmed state.
    await sleep(5000);
    const mem = JSON.parse(
      await powershell(join(ROOT, "scripts", "bench-mem.ps1"), ["-RootPid", String(child.pid)]),
    ) as { processes: number; workingSet: number; privateBytes: number };

    const rows = readLog(logPath);
    const counted = rows
      .filter((r) => r.event === "show_to_first_pixel")
      .slice(warmup)
      .map((r) => r.ms);
    const shows = args.idle > 0 ? counted : counted.slice(0, args.runs);
    const trimmed = args.idle > 0 ? [] : counted.slice(args.runs);
    const startup = rows.find((r) => r.event === "start_to_hotkey_ready")?.ms ?? NaN;
    const rssMb = mem.workingSet / 1024 / 1024;
    const privMb = mem.privateBytes / 1024 / 1024;

    if (shows.length === 0) {
      throw new Error(
        "no shows were recorded. The hotkey almost certainly failed to register — " +
          "PowerToys Run holds Alt+Space by default.",
      );
    }

    const s = stats(shows);
    console.log("Results");
    console.log("-------");
    console.log(`${BUDGETS.show_to_first_pixel.label} (budget ${BUDGETS.show_to_first_pixel.ms} ms)`);
    console.log(`  n=${s.n}  min ${fmt(s.min)}  p50 ${fmt(s.p50)}  p95 ${fmt(s.p95)}  max ${fmt(s.max)}  ms`);
    console.log(`  ${verdict(s.p95, BUDGETS.show_to_first_pixel.ms)} on p95\n`);

    // No budget yet: the page no longer waits for the keyboard, so a slow
    // handover would otherwise show nowhere (v0.20).
    const keyboard = rows.filter((r) => r.event === "show_to_keyboard").map((r) => r.ms);
    if (keyboard.length > 0) {
      const k = stats(keyboard);
      console.log("Hotkey to keyboard focus (no budget)");
      console.log(`  n=${k.n}  p50 ${fmt(k.p50)}  p95 ${fmt(k.p95)}  max ${fmt(k.max)}  ms\n`);
    }

    if (trimmed.length > 0) {
      const t = stats(trimmed);
      console.log("The same, after the memory was given back");
      console.log(`  n=${t.n}  min ${fmt(t.min)}  p50 ${fmt(t.p50)}  max ${fmt(t.max)}  ms`);
      console.log(`  ${verdict(t.max, BUDGETS.show_to_first_pixel.ms)} on max\n`);
      trimmedFailed = t.max > BUDGETS.show_to_first_pixel.ms;
    }

    console.log(`${BUDGETS.start_to_hotkey_ready.label} (budget ${BUDGETS.start_to_hotkey_ready.ms} ms)`);
    console.log(`  ${fmt(startup)} ms   ${verdict(startup, BUDGETS.start_to_hotkey_ready.ms)}`);
    console.log(`  Process start only. Session start to process start belongs to`);
    console.log(`  Windows and needs a reboot — see the manual script.\n`);

    console.log(`${BUDGETS.idle_rss_mb.label} (budget ${BUDGETS.idle_rss_mb.mb} MB)`);
    console.log(`  ${fmt(rssMb)} MB working set across ${mem.processes} processes`);
    console.log(`  ${fmt(privMb)} MB committed`);
    console.log(`  ${verdict(rssMb, BUDGETS.idle_rss_mb.mb)}`);
    console.log(`  The gap between the two is how much the trim on hide actually`);
    console.log(`  released. If they are close, trimming is not buying what`);
    console.log(`  ADR-0003 assumed and TBC-0002's first trigger has fired.\n`);

    console.log(
      `${BUDGETS.query_to_first_entry.label} (budget ${BUDGETS.query_to_first_entry.ms} ms)`,
    );
    const entryMs = rows.filter((r) => r.event === "query_to_first_entry").map((r) => r.ms);
    if (entryMs.length === 0) {
      console.log("  No samples. Nothing matched the injected keystroke, which on a");
      console.log("  machine with applications installed means the pipeline answered");
      console.log("  with nothing — worth investigating rather than ignoring.\n");
    } else {
      const e = stats(entryMs);
      console.log(
        `  n=${e.n}  min ${fmt(e.min)}  p50 ${fmt(e.p50)}  p95 ${fmt(e.p95)}  max ${fmt(e.max)}  ms`,
      );
      console.log(`  ${verdict(e.p95, BUDGETS.query_to_first_entry.ms)} on p95`);
      console.log("  Keystroke to the frame that drew its Entries. The Palette opens");
      console.log("  empty (ADR-0001), so nothing can be drawn until something is");
      console.log("  typed — this is the span a slow Source regresses.\n");
      entryFailed = e.p95 > BUDGETS.query_to_first_entry.ms;
    }

    if (args.idle > 0) {
      console.log(
        `This was the post-idle measurement (${args.idle} min). Compare it against a\n` +
          `warm run: if the first show after idle is dramatically slower, TBC-0002's\n` +
          `third trigger has fired and the warm-window model needs revisiting.\n`,
      );
    }

    console.log(`Write these into docs/tbc/0002 with the machine and the date.`);

    failed =
      s.p95 > BUDGETS.show_to_first_pixel.ms ||
      rssMb > BUDGETS.idle_rss_mb.mb ||
      trimmedFailed ||
      entryFailed;
  } finally {
    // The Palette is a hidden window with no taskbar button, so a bench run that
    // exits without this leaves an invisible process holding Alt+Space — and the
    // next run then measures nothing and blames the hotkey.
    child.kill();
    await child.exited;
  }

  if (failed) {
    console.error("\nAt least one budget was missed. Treat this as a failing test.");
    // 2, not 1: CI warns on a missed budget but fails on 1, which is a harness
    // that measured nothing (a thrown error exits 1). Both are non-zero here.
    process.exit(2);
  }
}

/**
 * Type one character into the open Palette and wait for its Entries to paint.
 *
 * §10's "hotkey to first Entry" budget. A timeout is swallowed: a machine where `c`
 * matches nothing still reports the other budgets, and shows as a smaller n.
 */
async function typeOneEntry(root: string, logPath: string, alreadySeen: number) {
  await powershell(join(root, "scripts", "bench-input.ps1"), ["-Key", "LetterC"]);
  try {
    await waitFor(
      logPath,
      (r) => r.filter((x) => x.event === "query_to_first_entry").length > alreadySeen,
      2_000,
      "the Palette to paint Entries",
    );
  } catch {
    // Reported by its absence from the sample set.
  }
}

async function show(root: string, logPath: string, alreadySeen: number, args: Args) {
  await powershell(join(root, "scripts", "bench-input.ps1"), [
    "-Key",
    args.altHotkey ? ALT_HOTKEY.inputKey : "AltSpace",
  ]);
  await waitFor(
    logPath,
    (rows) => rows.filter((r) => r.event === "show_to_first_pixel").length > alreadySeen,
    5_000,
    "the Palette to report a painted frame",
  );
}

async function hide(root: string) {
  await powershell(join(root, "scripts", "bench-input.ps1"), ["-Key", "Escape"]);
}

await main();
