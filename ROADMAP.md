# Takyon Build Plan

A phased, dependency-ordered roadmap. Each phase ends with something you can
actually use — no phase leaves you holding half-wired plumbing. Check items off as
you go; this file is the tracker.

Domain terms are defined in [`CONTEXT.md`](./CONTEXT.md). Settled tradeoffs live in
[`docs/adr/`](./docs/adr/); decisions we expect to revisit, with switching costs,
live in [`docs/tbc/`](./docs/tbc/); **what each phase left undone, and which phase
owns it, is in [`docs/tbd/`](./docs/tbd/)**; work deferred past V1 is in
[`docs/plans/post-v1.md`](./docs/plans/post-v1.md).

**v0.1 and v0.2 are built.** v0.1's outstanding item is a real code-signing
certificate for the UIAccess helper, which is a v1.0 blocker rather than a v0.1
one. v0.2's is its manual verification pass.

---

## v0.1 — The warm shell

**Goal:** an empty Palette that appears instantly and proves the core bet.

- [x] Bun workspace: `apps/desktop` (Tauri 2 + React 19 + Vite 7 + Tailwind v4) and `packages/shared`
- [x] Global hotkey (`Alt+Space`) via `tauri-plugin-global-shortcut`; a failed registration is reported in a dialog and in the Palette, never swallowed. **Rebinding is v0.6** — it needs the settings UI
- [ ] **UIAccess helper + code signing** — helper crate, `uiAccess="true"` manifest, named-pipe protocol and `scripts/dev-sign-uiaccess.ps1` all exist and work against a self-signed certificate. **A real certificate is still outstanding and is a v1.0 blocker** — [`docs/tbd/v0.1.md`](./docs/tbd/v0.1.md), detail in `docs/plans/uiaccess-signing.md`
- [x] One Palette window created at startup, hidden — never destroyed (ADR-0003)
- [x] Working-set trim on hide; show path does no allocation or window creation. The trim walks the **whole process tree**, because essentially all the resident memory is in WebView2's descendants rather than in the Rust host
- [x] Dismiss on Escape and on focus loss; always opens empty
- [x] Tray icon: settings, quit — with both glyph polarities and a runtime swap when the system theme changes
- [x] Autostart via `tauri-plugin-autostart` + `tauri-plugin-single-instance`, on by default via first-run prompt, **never registered in dev builds**. The `Run` value is named `com.v3sper.takyon`, not "Takyon" (ADR-0020), the OS owns the answer and Takyon re-reads it rather than caching it (ADR-0015), `self_heal_autostart` repoints it after an update moves the binary, and the NSIS uninstall hook deletes both the `Run` value and its `StartupApproved` flag. Two gaps carried forward: a refused write is not reported to the user (v0.6) and the value is written unquoted, which starts mattering when v1.0 installs into `C:\Program Files\Takyon` (v1.0) — [`docs/tbd/v0.1.md`](./docs/tbd/v0.1.md) §3 and §4
- [x] `bun run bench` — all four budgets measured on a release build and written into `docs/tbc/0002`: first pixel p95 **22.6 ms** / 50, **first show after 35 min idle 22.8 ms** / 50, start-to-hotkey **311.6 ms** / 500, idle RSS **~107 MB** / 150. The post-idle show is the one that decided ADR-0003 and it shows no cold-start penalty at all
- [x] Deferred init: hotkey live within ~50 ms of launch; everything else after
- [x] The idle beat: the mark animates while the Palette is open and empty, stops on the first keystroke and while hidden. **Settings → Turn off animations** kills it, as does Windows' own reduce-motion setting. Spec in `docs/brand.md`; storage is `localStorage` behind `src/prefs.ts` until `settings.db` exists

**Exit criteria:** you press `Alt+Space` anywhere in Windows, an empty Palette
appears in under 50 ms, Escape dismisses it, and the benchmark numbers are written
into `docs/tbc/0002` as the first real evidence for or against the warm model.

---

## v0.2 — Launching applications

**Goal:** it replaces the Start menu for opening things.

- [x] **Amended at v0.9**: the "Indexing applications…" row is gone from the Palette. The walk reports in the tray tooltip and in Settings → Applications instead, because the row was competing with a Bang's own status line — [`docs/tbd/v0.9.md`](./docs/tbd/v0.9.md) §10
- [x] `AppSource`: Start Menu `.lnk` (user + machine), `shell:AppsFolder` (UWP/Store), bare `.exe` on PATH, Steam games. **1032 applications in ~480 ms** on the dev machine, release build, on the deferred-init thread. No disk cache — PowerToys Run deleted theirs for three bug classes it could not fix (microsoft/PowerToys#6048), and the expensive half is already persisted in `icons.bin`. Revisit with a number if that walk ever exceeds ~1 s. **`.lnk` files are never `Resolve`d**: raw path plus an existence check, because `Resolve` hunts the network for moved UNC targets and can trigger MSI repair
- [x] Matching: the six-rung ladder from §3, which was **amended** — its 900/800 rungs described the same set, so one was unreachable
- [x] Icon extraction into a single memory-mapped `icons.bin`, lazy fill, off the UI thread, placeholder while missing. Reaches the webview through a **`takyon-icon://` URI scheme**, not as bytes in the query response; §6 records why
- [x] Launch on Enter; Palette dismisses immediately, not after the app appears. Everything goes through `ShellExecuteW`, including plain executables, so nothing inherits our handles
- [x] **`Ctrl+K` action menu** as a shared primitive — every Source and Mode contributes actions to it (open, reveal in Explorer, copy path, run as administrator). A packaged app is offered only Open, because it has no file
- [x] Modifier accelerators for the common actions, table-driven in `actions.rs` and listed inside the menu so they're discoverable rather than folklore. **The rebinding UI is v0.6** — it needs `settings.db`; the mechanism is data now so that phase is a change of values, not of code
- [x] Keyboard-only navigation. **The list is not virtualised**, deliberately: §3 caps it at twelve Entries and eight are on screen, so a windowing library would add a dependency and a measurement pass to avoid rendering four rows. Revisit if a Source ever returns an unbounded set
- [ ] **Run the manual verification script** ([`docs/verify/v0.2.md`](./docs/verify/v0.2.md)). What is open and who owns it: [`docs/tbd/v0.2.md`](./docs/tbd/v0.2.md). Short version — **26 of 41 steps confirmed, 3 partial, 2 blocked, 1 failed, 9 never run** after two scripted passes on 2026-08-27, repeatable with `scripts/verify-drive.ps1`. All nine remaining need a person: an uninstall, the UAC prompt, a Steam game, or an application actually starting. That pass ran entirely at 150% scaling, which is what the dev machine has always been, so `D7` is nearly closed. **C5 fails**: `icons.bin` is 12 bytes and has never held an icon. Steam stays blocked because this machine's library holds no game

**Exit criteria:** you use it instead of the Start menu for a full day and don't
reach for the Start menu once. *Not yet claimed — that is a day of use, not a
test run.*

**Packaged as 0.2.0 on 2026-08-28**, the first release artifact for this phase —
`releases/` held nothing newer than v0.1.3, dated before five of v0.2's own
commits. Cut deliberately before the exit criterion is met, because both the
criterion and the unfinished verification script need an installed build to run
against.

**That installer also carries v0.3 task 0**, which is why `code` reaches the
right application and `explorer` is no longer called a Store app in a build
labelled 0.2.0. `C5` above is fixed in it: `icons.bin` holds icons.

**0.2.2 carries v0.3 tasks 1 to 3** — the ranker learns. Three patch releases now
carry v0.3 work, which is awkward and deliberate: release versions move when a
phase ships, and v0.3 ships as 0.3.0 once its Sources land. The alternative was
claiming a phase that is a quarter done.

**0.2.1 follows the same day** with the scrollbar the Palette had been leaving to
Windows — white track, stepper arrows, inside a near-black panel. Now a 4px inset
thumb drawn from the palette's own token ([ADR-0016 is the sibling
rule](./docs/adr/0016-the-second-line-is-disambiguation.md); the scrollbar
reasoning is a comment in `styles.css`, including why `color-scheme: dark` is the
wrong fix for a `transparent: true` window).

---

## v0.3 — Ranking that learns, and the Sources it ranks

**Goal:** it starts guessing right before you finish typing, and it knows about
the things v0.2 could not see.

- [x] **Fix `EntryId` first.** Launch arguments are excluded from identity, so nine Start Menu shortcuts collapse onto `cmd.exe`, three onto `javacpl.exe`, three onto x86 `powershell.exe` — **15 distinctly-named applications** dropped, then returned by `AppsFolder` mislabelled `Store app` with a truncated action menu and past `is_noise`. Frecency keys on `EntryId`, so this lands before task 1 or the usage database is wrong from the first launch ([`docs/tbd/v0.2.md`](./docs/tbd/v0.2.md) §9). **Done:** arguments join the id, `Store app` is detected rather than asserted (38 packaged of 112 AUMIDs), `is_noise` moved to `sources/apps/noise.rs` and now covers both discovery paths
- [x] **Make `icons.bin` actually persist.** `flush()` runs once per launch, right after the walk, before a single icon has been extracted — the file has always been 12 bytes ([`docs/tbd/v0.2.md`](./docs/tbd/v0.2.md) §10). **Done:** written on a 750 ms debounce after extraction instead; 12 bytes → 492 KB in one driven session
- [x] **The second line only when it disambiguates** ([ADR-0016](./docs/adr/0016-the-second-line-is-disambiguation.md)) — landed with task 0. Zero of 1036 applications currently share a title, so the applications list shows none at all; the rule earns its place as this phase's Sources start competing in one list
- [x] **Duplicate handling — settled without the learned-collapse feature.** Built learned collapse (icon + process evidence, [TBC-0008](./docs/tbc/0008-learned-identity-aliases.md)), then **retired it**: it needed two learned launches before it could hide a duplicate, so a fresh machine showed both rows — counterintuitive, and neither Raycast nor PowerToys does it ([prior art](./docs/prior-art/ranking-and-dedup.md)). Replaced by two static rules correct from first launch: a Windows-dir binary the shell already lists as an app is dropped at discovery (`explorer` joins `calc`/`notepad` in `WINDOWS_DIR_APP_DUPLICATES`), and two genuinely different same-named executables stay two rows disambiguated by **version** (`node` 24.14.1 beside `Node.js` 26.7). Exe-stem matches also yield to name matches, so `chrome` no longer surfaces a fork's `chrome.exe`
- [x] `frecency.db` — per-Entry decayed frequency + recency, updated on every launch. `rusqlite` with SQLite bundled in; WAL; the `usage` table from IMPLEMENTATION_PLAN §4. Written only for Open and Run as administrator, never for reveal or copy path
- [x] Ranking: Frecency over raw match quality; Apps always sort above documents, and **System entries carry a 0.8 weight applied after the Frecency lift** — `dis` matched Discord and the Display page at 796.5 apiece and a 0.3% Frecency gap picked the winner, which is a coin flip rather than a ranking ([`docs/tbd/v0.3.md`](./docs/tbd/v0.3.md) §10). Saturating lift, `1 + 0.6·w/(w+1)`, applied in the pipeline rather than in a Source — so a Source now hands up 64 candidates against the 12 the Palette shows, or a much-used Entry would be cut one step before its lift
- [x] **Stability rule**: the top Entry freezes 100 ms after the last keystroke; late Sources may only append below. Keyed on the exact query string, so a new keystroke is a new question and clears it. Inside the delay the list still reorders — the guarantee is about a *stopped* query, not a frozen first answer
- [x] User-defined aliases resolved before matching, from the `aliases` table in `settings.db`. Applied to the app list **in place**, so a new alias is live without a re-walk — discovery runs once at login, and an alias needing the next one would look broken all session. **The editor is v0.6**; until then an alias is one `INSERT` by hand
- [x] Recently-opened files as a cheap Bangless Source — `%APPDATA%\Microsoft\Windows\Recent`, no index, no watcher. Always below apps by kind tier. Rebuilt on a 20-second timer rather than per keystroke, because a few hundred shortcuts through COM would blow the 20 ms budget many times over. No **Run as administrator**: a document cannot be elevated
- [x] **A version beside the title where two same-named executables disagree** ([ADR-0016](./docs/adr/0016-the-second-line-is-disambiguation.md), extended) — `node` 24.14.1 beside `Node.js` 26.7, two R installs, Chrome beside Helium. Nothing else on those rows told them apart, because ADR-0016's second line triggers on a shared *title* and these do not share one. **Only the colliding filenames are read**: all 1233 executables costs 13.3 s against a 450 ms walk, the 16 that collide cost 3 ms
- [x] **System entries Source** — control panel tasks via the All Tasks shell folder (`{ED7BA470-…}`, **198 tasks** walked with the `IEnumShellItems` path `appsfolder.rs` uses) plus a curated `ms-settings:` table (35 pages). Two Kinds, split once the 198 tasks were seen competing: `System` (the 35 curated pages) **shares the App rank tier**, `SystemTask` (the control-panel tasks) sits below every app because they are long sentences that only ever match by word prefix — a settings page is a destination like an app, so it competes on match quality and Frecency rather than sitting below apps (corrected after `display` surfaced `DisplaySwitch` above the Display page; IMPLEMENTATION_PLAN §3). Launch is by the item's captured **PIDL** through `SEE_MASK_IDLIST`, not a parsing name — an All Tasks item is positional (`::{ControlPanel}\0\…`) and has no reparseable name. `ComScope` extracted to `com.rs`, now shared by three callers. All 198 PIDLs bind for launch in a test; the actual window-open is manual (verify §SY). Closed the largest v0.2 coverage gap — Raycast surfaces ~1187 here and Takyon surfaced none
- [x] **Game launcher Sources** — built as a seam rather than one more special case. `GameLibrary` (`sources/apps/games.rs`) with **Steam and Epic** behind it, and one `LaunchTarget::Game { launcher, id }` replacing the per-store variant that was starting to multiply. Steam's EntryIds are untouched by the move: `steam:440` is what v0.2 wrote and what `{slug}:{id}` still produces, so nothing learned was invalidated. Epic reads the `.item` JSON manifests and **existence-checks the executable** — all seven on the dev machine are stale, so the Source correctly contributes **nothing here**, while Raycast lists all seven as launchable. DLC needs no rule: its manifest names no executable. Games launch through the launcher's own URI, never their exe (`com.epicgames.launcher://apps/<AppName>?action=launch&silent=true`), so DRM, cloud saves and playtime all still work. **Xbox and Game Pass need no Source at all** — MSIX packages with AUMIDs, already listed by `appsfolder.rs`. GOG and Battle.net are neither installed here nor built: both would be written blind against docs and verified against nothing ([`docs/tbd/v0.3.md`](./docs/tbd/v0.3.md) §9). EA stays deferred — its install path exists only in a log, not a manifest
- [x] **Desktop shortcuts**, reusing the `.lnk` walk, **kept only when no other Source already found the app**. Desktop loses every collision so `EntryId` stays on the Start Menu copy. Top level only — a folder on the Desktop is the user's filing, not an application menu. **The roots come from `SHGetKnownFolderPath`, not `%USERPROFILE%\Desktop`**, and that is not pedantry: this machine's Desktop is OneDrive-redirected, so the env-var path holds 9 stale shortcuts while the real one holds 15. Measured: **15 shortcuts, 0 new applications** — 13 already found at the same target, and both Roblox entries point at an old `C:\Program Files` install that the Start Menu copy supersedes. The rule earns nothing here and costs one `read_dir` of two directories; it pays on a machine where a portable executable's only shortcut is on the Desktop
- [x] **winget Source — measured, and declined.** Not 4 packages on the dev machine but **115**, and the measurement was decisive against building it twice over. Every launchable one is already reachable by the name a person would type — `terminal`, `visual studio code`, `onedrive`, `ollama`, `rustup`, `zen`, `docker` — while the apparent misses are winget's own naming ("Roblox Player for Example") and runtimes nobody launches (VC++ redistributables, `WindowsAppRuntime.*`, SDKs, a printer driver). More decisively: **`winget list` carries no launch target** — a package id and a version, no path, no AUMID, and no "winget run" — so the Source could only list rows it cannot open. It is an installer inventory, not an application list ([`docs/tbd/v0.3.md`](./docs/tbd/v0.3.md) §12; listing checked in at `tests/winget-list.txt`)

**Exit criteria:** after a week of use, your ten most-used applications are all
reachable in one or two keystrokes — and the new Sources have pushed none of them
down. `bluetooth` reaches the Bluetooth settings page without the Start menu.

**Packaged as 0.3.0 on 2026-09-01** — the first release whose number matches its
phase. Every task is done: 0 to 10 built and green, 11 measured and declined.
`bluetooth` reaches its settings page, which is half the criterion. *The other
half is not claimed*: a week of use is a week, not a test run.

The verification script is closed except for what this machine cannot answer.
§SY1–SY5, §EP3, §DK1–DK4 and §RK1–RK7 all pass, and the 14 steps that need no
window are now **driven** by `v0_3_run_the_verify_steps_that_need_no_launch`
rather than typed. What is left is written down as blocked, with what would
unblock each: Recents needs `Start_TrackDocs` on, Epic and Steam each need a game
installed ([`docs/verify/v0.3.md`](./docs/verify/v0.3.md) § Permanently blocked).

Two things the phase learned the hard way, both from live use rather than tests.
`dis` selected the Display settings page over Discord on a **0.3%** Frecency gap —
fixed with a per-Kind weight (App 1.0, System 0.8) applied after the lift, not a
tier. And `disk` reached the Storage page above **Disk Cleanup**, because task 8
had loaded its curated keywords onto the *user alias* rung: a keyword Takyon ships
must never outrank a name the user can see. `TIER_KEYWORD` at 850 fixed it.
Both are in [`docs/tbd/v0.3.md`](./docs/tbd/v0.3.md) §10.

---

## v0.4 — Calculator and converter

**Goal:** the second reflex after launching.

- [x] Inline expression evaluation, result as the top Entry, Enter copies it
- [x] Unit conversion — length, mass, temperature, data, time, all from static tables
- [ ] Currency conversion — **deferred to v0.9**. It needs a rate source, so ADR-0002 requires it to be Bang-gated or opt-in, and at v0.4 neither gate exists: `bang.rs` is v0.9 and there is no settings store until v0.6. No currency code was written, and a test asserts no currency unit resolves. [`docs/tbd/v0.4.md`](./docs/tbd/v0.4.md) §2
- [x] **New:** `=` forces a calculation, and a Settings switch chooses whether anything else may

**Exit criteria:** you stop opening a calculator app. **Met** — `12*1.18` and
`40 kg to lb` both answer inline and offline.

The parser is hand-rolled rather than a crate; the plan said otherwise and
[TBC-0011](./docs/tbc/0011-hand-rolled-expression-parser.md) records why it
changed. Detection follows Raycast's rules, adopted after watching them work and
fail on this machine — including the one that fails: in the default Policy,
`2022` takes the top row from **Adobe Photoshop 2022**. That is a known cost with
a one-switch cure, written up in [`docs/tbd/v0.4.md`](./docs/tbd/v0.4.md) §1.
ADR-0016 gained a Calc exemption so an answer keeps its expression.

---

## v0.4.5 — Presentation

**Goal:** the Palette reads like Raycast's, which is cleaner than what v0.4
shipped.

- [x] Calculator card — expression, arrow, result, a label under each, captioned. Green-lit against the v0.4.5 installer, 2026-09-02
- [ ] Section headers — **not approved.** Grouping by category puts back the gate v0.3 removed: `dis` returned Display above Discord and `disk` returned Storage above Disk Cleanup until apps and settings were made to compete in one list. See the plan
- [x] Right-aligned kind labels — "Application", "Settings". ADR-0016 amended with why a Kind column is not the decoration its second-line rule rejects
- [x] Footer bar showing what Enter does — "Open ↵ | Actions Ctrl K", becoming "Copy answer" on a calculation. Replaces the floating `Ctrl K` hint

**Exit criteria:** a calculation reads as an answer rather than a list row; every
row says what it is; the footer says what Enter will do; and the window is exactly
as tall as its content in each combination.

Deliberately gated: task 1 shipped and was judged on screen before 3 and 4 were
built. Section headers stay unbuilt. Plan in [`docs/plans/v0.4.5-presentation.md`](./docs/plans/v0.4.5-presentation.md),
verification in [`docs/verify/v0.4.5.md`](./docs/verify/v0.4.5.md).

The card is not `ROW_HEIGHT` tall, so `window::content_height` and
`paletteHeight` both had to learn about it (TBC-0006). That arithmetic is the one
part the mocked visual layer cannot check — a card that overflows screenshots
perfectly and clips against the real window — so it is covered by Rust unit tests
instead.

---

## v0.5 — Clipboard history

**Goal:** useful without ever becoming a liability.

- [x] Clipboard watcher — `AddClipboardFormatListener` on a **message-only window** on its own thread, because the Palette's window belongs to Tauri's message loop. Polling `GetClipboardSequenceNumber` was the alternative and is worse twice over: it misses a copy-then-copy inside the interval, and it wakes a process whose premise is being idle (ADR-0003). `clips.db` (SQLite, WAL, `PRAGMA secure_delete = ON` at every open), AES-256-GCM per row with a fresh nonce, key wrapped with DPAPI in `creds\clip.key.dpapi` and bound to the user account
- [x] Retention chosen from a fixed list: forever / 6 months / 1 month / 1 week / 1 day; expiry deletes rather than hides. Swept at startup and hourly. **The default is one month**, and it lives in `settings.db`'s `settings` table rather than in the frontend — the sweep runs before any window exists, so a default held in `localStorage` would sweep over a chosen `forever` on every launch. That table was v0.6's and had to open early; [`docs/tbd/v0.5.md`](./docs/tbd/v0.5.md) §1 owns the UI that edits it
- [x] Honour `ExcludeClipboardContentFromMonitorProcessing`, **and `CanIncludeInClipboardHistory`** — an application that told Windows not to keep a copy meant it for us too. Plus the user-editable blocklist, matched on the **clipboard owner's** executable rather than the foreground window's: a copy from a context menu leaves the owner right and the foreground wrong
- [x] Clipboard Entries **never appear in Bangless results** (ADR-0006) — own view only. Structural rather than filtered: `ClipStore` does not implement `Source`, so it is not in `query.rs`'s registry and there is no rule for a later phase to forget
- [x] **A "Clipboard History" Command, found by typing** — Raycast's shape, and the correction that made this phase usable. A Bang is a shortcut for people who already know it exists; a launcher's answer to "where is my clipboard history" has to be typing `clipboard`. New `EntryKind::Command` and `sources/commands.rs`, sharing the App rank tier because a command is a destination you ask for by name. **This does not weaken ADR-0006**: what is excluded Bangless is clipboard *content*, and the command row carries none — the shoulder-surfing guarantee is untouched, which is why the Source could be added at all
- [x] **The history surface** — a full-window View the Palette navigates *into*: back arrow, filter input, type control, day-grouped list, detail pane with Information (source, type, characters, copied), and a "Paste ↵ | Actions Ctrl K" footer. **Not a second window**: another WebView2 would cost the login budget and a large share of the 150 MB ceiling, so the warm Palette resizes to `VIEW_HEIGHT` and `Escape` navigates back rather than dismissing
- [x] **`!v` becomes a toggle** (`clips.bang` in `settings.db`, default on). Turned off, `!v` is ordinary text that falls through to Bangless and matches nothing — the command is still there, so the feature never disappears with the accelerator
- [x] Paste-back — clipboard first, then a synthesised `Ctrl+V` after an 80 ms settle. Ordered that way deliberately: a failed keystroke leaves the user one manual paste away, a failed copy leaves them with nothing. Format preservation is a seam (`ClipKind`) rather than code, because only text is captured at v0.5
- [x] **New:** `bang.rs`, brought forward from v0.9 because `!v` needs it. Position 0, ident to whitespace, unknown Bang falls through to Bangless (IMPLEMENTATION_PLAN §9). The registry and the `!` picker stay parked in [`docs/plans/bang-registry.md`](./docs/plans/bang-registry.md)

**Exit criteria:** copying a password out of a password manager leaves no trace in
the history, verified by inspecting the database. *Not yet claimed* — the storage
half is proven twice over, by `tests/clips_disk.rs` against a real file (a swept
clip's ciphertext is absent from `clips.db`, its WAL and its shm) and by a driven
pass against the release build on 2026-09-02, which copied a string, found it
through `!v`, got the exact original bytes back from `Ctrl+Enter`, and got
**nothing** for the same string typed Bangless. What is missing is the password
manager itself, and a second Windows account for the DPAPI claim. **25 of the 35
steps** in [`docs/verify/v0.5.md`](./docs/verify/v0.5.md) are confirmed, driven by
[`scripts/verify-drive-v0.5.ps1`](./scripts/verify-drive-v0.5.ps1) against an
isolated `LOCALAPPDATA`; [`docs/tbd/v0.5.md`](./docs/tbd/v0.5.md) §2 lists what
each of the nine remaining ones needs, and none of them is a code change.

**Two bugs survived every automated layer and died on the first driven run**, both
in the watcher — the one file whose Win32 half no test can reach. A copy past the
4 MB cap was **stored truncated** rather than skipped: the scan stopped *at*
`MAX_CHARS`, so an oversized clip arrived exactly at the limit and looked
acceptable. A 5 MB copy became a row of exactly 4,194,304 characters, which is
half a document filed silently. And **`source_exe` was NULL on every row**:
attribution used `GetClipboardOwner` alone, and Windows reports no owner at all
for a .NET or WinRT copier, which is most of them. With no source recorded the
blocklist could never match — half of ADR-0006's exclusion story, dead, with a
green test suite above it. Owner now falls back to the foreground window, which
is what the plan asked for by name. Both are covered by unit tests on extracted
pure functions (`text_within_cap`, `attribution`) so they cannot come back.

**Packaged as 0.5.0 on 2026-09-03**, the second release whose number matches its
phase. The clipboard is reachable three ways — the **Clipboard History** command
in ordinary results, the surface it opens, and `!v` for anyone who wants the
shortcut — and the exit criterion is still the one thing not claimed, because it
needs a password manager this pass could not drive.

Two things the phase decided rather than inherited. **Retention defaults to one
month** — history stays useful, and a password copied once does not sit in the file
for years; either extreme is one setting away. And **a repeat of the newest clip
moves that row rather than adding one**, because copying the same thing twice is
routine and two identical rows are never what anyone wanted — but only the *newest*
collapses, so A, B, A is genuinely three events. *(Superseded after v0.13.0: a
repeat anywhere in history now moves its row, because paste-back re-captures
what it pastes and the newest-only rule filled history with duplicates. ADR-0008,
amendment v0.13.x.)*

---

## v0.6 — Settings

**Goal:** every decision so far becomes the user's.

**Built in three slices**, because the phase is the largest in V1 and one
unreviewable diff was the alternative. Slice 1 is the shell and the plumbing;
slice 2 the remaining feature pages; slice 3 appearance and the colour question.

- [x] **Slice 1.** Separate settings window, `Ctrl+,` from the Palette and from the tray
- [x] `settings.db`; UI is the only editor (no hand-edited config file). Extended rather than created — `prefs.rs` and the `settings` table opened at v0.5 for `clips.retention`
- [x] **Two-tier navigation, Raycast-style**: a short fixed set of app-level pages above a divider, then one alphabetical page per feature. Every future Source or Mode adds a tier-two page without touching the navigation — `navSections` is pure and `nav.test.ts` holds the promise by appending a page and asserting where it lands. **Pages for features that do not exist yet are deliberately absent**: File Search arrives with v0.7 and AI with v0.8, and shipping them now as disabled rows would put dead controls in a window whose whole point is that every control does something
- [x] Settings search box — and it returns **individual settings, not page names**, because past ~15 pages "Clipboard History" is not what someone is hunting for, "retention" is. t3code's `searchSettings` is the reference
- [x] Migrate the v0.1 "Turn off animations" switch from `localStorage` into `settings.db`. **The calculator Policy went with it**, since `prefs.ts` held both and migrating one is half a job. Migration is idempotent — a key already stored wins, so a stale legacy value cannot undo a later choice
- [x] **Autostart moves to General and gains nothing else.** The one behavioural fix landed: a refused registry write now shows its error beside the control and refetches in a `finally`, closing [`docs/tbd/v0.1.md`](./docs/tbd/v0.1.md) §3. Still read from the OS on every mount, never mirrored (ADR-0015). No "close to tray" and no "start hidden"
- [x] Every control offers **pinned, explicit options** — chips rather than free-text or sliders. `controls.tsx` is the whole vocabulary: `Group`, `Row`, `Switch`, `Chips`, `useApplied`
- [x] Apply-on-change with a brief "Applied" confirmation, and **no save button anywhere**. The optimistic value is always replaced by what the refetch returns, never by what was clicked — ADR-0015's rule for autostart, applied to every control because it costs nothing
- [x] **A bug the phase found rather than fixed:** the calculator Policy was pushed from the frontend only, so every keystroke before the Palette mounted answered under Automatic whatever had been chosen — a restart silently reverting the setting. Rust now reads it at startup, as it already did for `clips.bang`
- [x] **And the one that mattered more: the Settings window had never rendered.** `settings::open` built the window on the main thread, where `WebviewWindowBuilder::build()` blocks waiting for the event loop it is itself blocking. The frame appeared — right size, right title — and only the webview never loaded, so it was a title bar over a white rectangle, and `build()` never returned so nothing after it logged. It now spawns. The call path is unchanged since v0.1, and nothing caught it because the visual suite reaches that route through Vite rather than through Tauri. See CLAUDE.md gotchas; `scripts/verify-drive-v0.6.ps1` now samples pixels for it
- [x] **Slice 2.** Hotkey rebinding from pinned chords with a reset — the old binding is released first, and a refused chord restores the previous one rather than leaving nothing bound. Tray visibility, **refused while the hotkey is unregistered** because the tray would be the only way in and out. Monitor placement (cursor or primary — two choices, not a monitor list, since a saved index is silently wrong once a display is unplugged). Recents toggle, aliases editor, clipboard retention, `!v` toggle and the capture blocklist. Closes [`docs/tbd/v0.3.md`](./docs/tbd/v0.3.md) §3 and [`docs/tbd/v0.5.md`](./docs/tbd/v0.5.md) §1, §6, §7
- [x] **The destructive confirmation names the real count**, asked from Rust before the change: "will permanently delete 3 clipboard items… overwritten, not moved — there is nothing to restore from"
- [x] **Slice 3.** Appearance: follows Windows by default, with an override that wins in **both** directions, plus pinned interface sizes. **A full light theme**, not just the plumbing — and only four tokens are restated, because every separation is an alpha of `--color-fg` and follows for free
- [x] Interface size is a root `zoom` **mirrored by Rust**, which scales the Palette's window by the same integer percentages. A font scale would have left the Palette's fixed pixel heights behind
- [x] Local crash logs (ADR-0010): a panic hook writing to `logs\panic.log` under the data directory, capped, with an Advanced page button that opens the folder. **Nothing is ever sent, and there is no code path that could**
- [ ] **Resolve the colour question** in `docs/brand.md`. The light palette slice 3 ships is *derived* — same Cherenkov hue darkened to survive white — and still needs the real decision. Everything is `color-mix` over `--color-plate` and `--color-fg`, so the swap remains one edit
- [ ] Bangless-file-search toggle, index roots + exclusions with a live entry count — **deferred to v0.7**, which is when an index exists to have roots
- [ ] [`docs/tbd/v0.3.md`](./docs/tbd/v0.3.md) §10's per-Kind ranking weight, which named v0.6 as its owner. **Not built** — it is a ranking constant rather than a setting, and exposing a weight as a control is a worse answer than choosing the number

**Exit criteria:** nothing in the app requires editing a file or a registry key.
*Met for everything that exists: the hotkey, autostart, appearance, interface
size, placement, tray, recents, aliases, retention, the `!v` Bang and the
clipboard blocklist are all reachable from the window. Index roots are the one
listed item still unreachable, and there is no index for them to point at
until v0.7.*

**Packaged as 0.6.0.** Cut deliberately with two things outstanding, both
recorded rather than quietly closed:

- **The colour question is still open** (`docs/brand.md`). The plan made it a ship
  gate; the light palette in this release is *derived* — the same Cherenkov hue
  darkened to survive white — not decided. Every surface is `color-mix` over
  `--color-plate` and `--color-fg`, so settling it stays one edit and redraws no
  asset.
- **`docs/verify/v0.6.md` has not been run by a person.** S1, S3 and S5 are driven
  by `scripts/verify-drive-v0.6.ps1`; sections A, M, K, L, C, A2, P2 and D need a
  real registry, a pre-v0.6 profile and a second monitor. The installer exists
  partly so that pass has something to run against.

What *is* verified: 408 Rust tests, 21 TypeScript, 67 Playwright, all four
performance budgets, and the settings window driven against the release binary
with a pixel check that it actually paints.

**Three changes landed after 0.6.0 was cut**, so they are not in that installer:

- **The Keyboard row was unusable below ~900px.** Six chips are wider than the
  content pane at every window size, and the control refused to shrink — it
  squeezed the label to one word per line and drew the first chip over it. Rows
  wrap now, and a Playwright test runs at the 680×480 minimum.
- **Autostart is on by default rather than asked.** The first-run modal existed
  because declining had to be possible and there was nowhere else to do it — and
  the Settings window that was supposed to be that place had never rendered.
  Every guard is unchanged: never from a debug build, a `target\` directory, or
  under the bench harness.
- **The Settings window draws its own title bar.** Windows' native bar is a light
  strip with square buttons on a window built from near-black surfaces, and it
  cannot be themed. Undecorated plus `settings/TitleBar.tsx`, which also means it
  follows the light theme.

**Manual verification:** [`docs/verify/v0.6.md`](./docs/verify/v0.6.md), written
for slice 1 and grown by each later slice. Almost everything slice 1 claims is
covered automatically; what is left is the real Tauri window, the real registry
and the process lifetime.

---

## v0.7 — File search (`!e`)

**Goal:** fast, scoped file search with no elevation and no service (ADR-0007).

Delivered in three slices — the index offline, then keeping it true, then the
surface. See the plan for what each covers and why.

**Slice 1 landed.** Measured on a release build against this machine's real roots:
26,844 entries, a **916 ms** walk against a 60 s budget, a **2.5 MB** index against
the ~150 MB TBC-0005 watches for, and a query worst case of **568 µs** against the
20 ms p95 target.

Queries under three characters take a **linear prefix scan**, not the recent set
this plan first specified: 646 µs over 26,846 names is 3% of the budget, and it
finds a two-letter folder the recent set has never seen. `C:\Data\0Projects\Create\HH`
is the case that raised it.

**Slice 2 landed.** All four exit criteria now met — a file created a second ago is
findable through the real `ReadDirectoryChangesW` path, asserted end to end rather
than by calling the apply function directly. The index is wired into boot: mapped
if it exists, walked in the background only if it does not, watched either way.

**Slice 3 landed.** `!e`, the two toggles, the roots editor and the owned recents
list. The Windows Search fallback is built and shipped **off**: it is asked only
after the local index has answered and only when that answer came up short, and
never on the Bangless path at all.

**Then the scope changed, on evidence.** Curated roots missed `C:\GG`, `C:\Data`
and `C:\FC 26 Live Editor` — three top-level folders visible in Explorer and
invisible to `!e`, which is exactly the trigger TBC-0005 wrote for itself.
Whole-drive scope measured at 13% of the walk budget and 16% of the size budget,
so the default is now every fixed drive with a 33-name exclusion list.

That change exposed a regression curation had been hiding: worst-case query went
to **20.8 ms** against a 20 ms budget, because the query built a `Haystack` per
candidate and a full path per scoring candidate. A byte-level prefilter and
deferring path reconstruction until after the cut brought it to **2.6 ms**.

Files also gained a substring rung the application ladder does not have. `!e FC 26`
returned nothing for `EA SPORTS FC 26`: name-prefix wants the start of the name,
word-prefix compares whole words, and a phrase in the middle clears neither.

**Two more bugs the whole-drive scope surfaced**, both found by driving real paths
rather than by a test:

- **Short queries were truncated by walk order, not by score.** `!e HH` returned
  `hh.aac` from Downloads and never the three folders named exactly `HH`, because
  the scan stopped at the limit before reaching them. It now scores every match
  and cuts afterwards, the same fix the trigram path needed
- **`copy_to_clipboard` had no retry**, so a second Copy path in quick succession
  failed silently. The Windows clipboard is one global lock and `OpenClipboard`
  fails outright while another process holds it — and Takyon races *itself*, since
  `clips::watch` opens the clipboard on every change notification. Ten attempts,
  10 ms apart. A v0.2 bug that `!e` made reachable by putting Copy path in front
  of every file

- [x] `FileIndex` trait; unelevated parallel directory walk over curated roots. Reparse points are indexed but never descended, or an unbounded-depth walk cycles through the first junction it meets
- [x] Memory-mapped inverted index on disk; mmap at boot, never re-walk at startup. Generation-named files, because Windows will not replace a file that is still mapped
- [x] `ReadDirectoryChangesW` watchers per root for live updates. Deltas land in an in-memory overlay rather than rewriting a 2.5 MB file per event; a query reads mapped hits minus deletions plus additions, and a rebuild folds the overlay back in
- [x] **Watcher-overflow detection** triggering a scoped rescan of the affected subtree, with an index generation counter so a stale index is never silently served. `Stale` is set **before** the rescan, so a rescan that cannot run leaves the index saying so rather than reporting Ready — there is a test for exactly that ordering
- [x] Default roots + user-editable roots and exclusions in settings; skip `node_modules`, `.git`, `AppData` by default. **Scope changed after the phase's own trigger fired**: the default is now every fixed drive, not curated folders, because three separate top-level folders a user could see in Explorer were unfindable. 309,802 entries, 2.3 s, 24.6 MB against budgets of 60 s and ~150 MB. See TBC-0005's second amendment
- [x] Windows Search fallback for locations outside the walked roots — **built, behind a settings toggle, default off.** Measured: it returns zero rows for `C:\Programming\SELF` on a machine whose whole C: drive is in crawl scope, and its queries run 10–72 ms against a 20 ms budget. On by default it would read as working and hide the gap
- [x] `!e` Mode: filenames and folder names, actions for open / reveal in Explorer / copy path. An empty `!e` is its own state, not nothing — it lists what Takyon has opened ([TBC-0010](./docs/tbc/0010-takyon-owned-recents.md)), which is the first thing that table can answer
- [x] Optional setting: surface file Entries Bangless too (default off, always below apps). The Bang is unaffected by it: `!e` is the door, this is the setting
- [x] **A recents list Takyon owns** — one `opened` table in `frecency.db`, written from `record_activation`, existence-checked on read (ADR-0013) and capped at 100. The Settings control that clears it ships in the same phase, which TBC-0010 makes a condition of shipping the list at all
- [x] **A File Search settings page**, with the live entry count beside the roots. TBC-0005's two triggers are both stated in that number and neither is visible without it
- [x] **Aliases can finally be created**, which v0.6 claimed and did not build. The Applications page lists every application with an editable alias field, filterable by title or by alias; [`docs/tbd/v0.3.md`](./docs/tbd/v0.3.md) §3 carries what was actually shipped when and why the record was wrong

**Exit criteria:** `!e` returns in under 20 ms at p95, the initial walk completes
in under 60 s in the background without competing with login, the index survives a
reboot without re-walking, and a file created one second ago is findable.
*All four met.* Measured on this machine at whole-drive scope: p95 well under
20 ms with a 2.6 ms worst case, a 2.3 s warm walk (7.8 s cold), the index mapped
at boot with no re-walk, and a created file findable through the real
`ReadDirectoryChangesW` path within a second.

**Packaged as 0.7.0.** Cut with three things outstanding, recorded rather than
quietly closed:

- **`docs/verify/v0.7.md` has not been run by a person.** W4 (watcher overflow
  under a real `git checkout`) and S3 (the Windows Search fallback) cannot be
  reached any other way. `scripts/verify-drive-v0.7.ps1` drives the two steps a
  mocked webview structurally cannot — real icons in the Settings list, and `!e`
  against real drives — and has been run once, partially.
- **The bench predates the last two fixes.** The four budgets were green on the
  build before the clipboard retry and the short-query ranking fix; neither
  touches a measured span, but the number on record is from the earlier binary.
- **The UIAccess helper is still unsigned**, so the Palette will not appear over
  an elevated window. A v1.0 blocker carried since v0.1.

What *is* verified: 454 Rust unit tests, 44 integration across five binaries, 75
Playwright, typecheck, lint, and the comment ceiling.

---

## v0.8 — Agents (`!c`)

**Goal:** ask a question from the hotkey; get an answer in place.

- [x] `AgentDriver` trait and a registry, with drivers for **Claude Code, Codex and opencode** — the surface and the shape follow T3 Code's `ProviderDriver` (ADR-0017)
- [x] CLI subprocess per Turn, streaming JSON rendered as it arrives, buffered to the newline
- [x] Detect a missing or signed-out Agent and explain it, rather than failing silently
- [x] Inline answer in the Palette; **tools disabled** on the first Turn, and every Turn in the Scratch directory
- [x] Promotion to the Chat Surface on the first follow-up (ADR-0001), which is where tools turn on
- [x] Chat Surface: the same launcher window showing a conversation, never a second window
- [x] **Model and effort locked in Settings** per authenticated Agent, from that Agent's own list — the only pair a Turn can use
- [x] Settings → Agents: one row per Agent, ranked, with a switch, its Sign-in state and its locked pair
- [x] One `!c` for all three; which Agent answers is a preference (`docs/plans/bang-registry.md`)
- [x] **`!c` never waits on a probe** (ADR-0018): the ranked order and the switches are stored preferences, so the Palette names its Agent on the first keystroke and Enter starts a Turn before any Agent has been probed

**Exit criteria:** a question answers inline in the Palette, a follow-up promotes
into a Chat Surface in the same window, and Escape goes back one step rather than
destroying a conversation.

*Sign-in is delegated to each Agent's own CLI and Takyon never runs it
(ADR-0017); the terminal-launching version is TBC-0012. What the phase left
undone is `docs/tbd/v0.8.md` — start with §1, the permission UI, and §3, which
is the price one window charges: a conversation dies when the Palette does.*

---

## v0.9 — Web search (`!s`)

**Goal:** an answer in the Palette, not a browser tab.

- [x] `SearchProvider` trait, with **DuckDuckGo (no key) and Exa (keyed)** behind it (ADR-0021, resolving TBC-0004 and amending ADR-0005's choice of Brave, whose free tier now wants a card). Exa is asked first when a key is stored and **any failure falls through to DuckDuckGo silently** — `!s` is never a dead end, at the cost of a wrong key never announcing itself. Brave is kept behind the trait, selected by nothing
- [x] **The key is DPAPI-wrapped** in `creds\web.key.dpapi`, never in `settings.db`, and never sent back to the webview: Settings shows its last four characters. It is a bearer token for someone else's paid account
- [x] Parallel page fetch + Readability-style extraction — no browser (ADR-0005). **HTTP is WinHTTP** (ADR-0019): OS TLS, the user's own proxy, and nothing added to the installer
- [x] Per-request timeout and a total budget, so one slow page cannot hold the answer. A page that fails is named in the prompt rather than dropped
- [x] Synthesised answer rendered inline with its sources, streaming. **The summariser is whichever Agent `!c` would ask** — tools off, in the Scratch directory — so a Codex-only machine still gets `!s`
- [x] **The shape is Arc Search's**: while it works the Palette names the pages it is reading, by host; then a headline and three to six labelled findings, each ending in the sources behind it, with a line of its own where the sources disagree. Citations are chips that open their source, and the numbered list sits at the bottom
- [x] Enter opens the query in the default browser and default search engine, by passing it as an argument to the browser `AssocQueryStringW` names
- [x] Selecting a source Entry opens that URL. http(s) only, checked in Rust: these URLs come from a remote provider
- [x] **The outbound state is visible**, in colour and in words: the row and the answer header are warm and say the query left the machine (`docs/brand.md`)
- [x] **No debounce, because nothing fires on a keystroke.** Typing `!s` sends nothing; the request happens on Enter (ADR-0002)
- [ ] **Run the manual verification script** ([`docs/verify/v0.9.md`](./docs/verify/v0.9.md)). No longer blocked on a key: `v0_10_a_real_keyless_search_returns_coherent_hits` runs one real DuckDuckGo search and passes, so retrieval is proven end to end. What is still unrun by hand is the script itself, and section 7b in particular — the fallback repainting the outbound header is the one place ADR-0021's silent failure is observable
- [x] **0.9.3: the identity slug is `com.v3sper.takyon`** (ADR-0020, superseding ADR-0011). Data directory, `Run` value, single-instance mutex and UIAccess pipe move with it; `identity::migrate_legacy_data_dir` renames the old directory in place on first start and both DPAPI keys are rewrapped as they are read, so clipboard history survives. The migration moves entry by entry and keeps whatever is already at the destination: guarding on "the new directory is absent" abandoned the real data, because an empty one always exists by the time anything checks

- [x] **0.9.5: the answer surface is Arc-shaped** (ADR-0022). Accent headline, `##` sections, a duotone icon per finding from a closed vocabulary, labels and inline `[Name](n)` links that open their source, a horizontal source-card strip, and real favicons fetched from each host and cached by host — never from a favicon service, which would hand one company every host you read

**Exit criteria:** a question like "Ferrari in F1" returns a readable synthesised
answer with working source links, without opening a browser. *Not yet claimed —
it needs a key on this machine.*

---

## v0.10 — Appearance

**Goal:** it looks like a product someone chose, in either polarity.

- [x] **The Palette is tokenised.** v0.6 converted the Settings window and stopped
  there: everything under `palette/` still named raw colours — `border-white/10`
  for the panel edge, `bg-white/10` for the selected row, `bg-black/40` for the
  action-menu scrim, `amber-*` for the outbound state. White at 10% is a hairline
  on a near-black plate and **nothing at all on a near-white one**, so light mode
  shipped from v0.6 to v0.9 with an invisible panel border and an invisible
  selection. Thirty-one occurrences across seven files, now zero: no file under
  `apps/desktop/src` names a colour, bar Windows' own close-button red
- [x] **Five themes, each carrying both halves** ([ADR-0023](./docs/adr/0023-themes-are-families-with-both-halves.md)):
  Graphite, Vela, Cherenkov, Aurora, Halide. The model is
  [t3code](https://github.com/pingdotgg/t3code)'s `themePalettes.ts` and so is the
  picker — a grid of cards, each a lit sphere of that family's own colours,
  because five near-black rectangles are five identical rectangles. **This closes
  the colour question `docs/brand.md` left open**, and Cherenkov stops being the
  default: a launcher opens over whatever wallpaper you have, and only a neutral
  plate never argues with it. That last reasoning handed the default to Graphite
  and was later overruled — the default is **Vela**
  ([ADR-0034](./docs/adr/0034-vela-is-the-default-family.md))
- [x] **Seven roles per half, everything else derived.** v0.6's two rules survive
  — surfaces raised rather than grey, every separation an alpha of the foreground
  — so `--color-hairline`, `--color-edge`, `--color-seam`, `--color-key`,
  `--color-control` and both row states are `color-mix` over two of the seven.
  Authored in **oklch**, mixed **in oklab**: the discipline a five-family set
  needs is equal lightness across families, which oklch states and hex hides
- [x] **`--color-outbound` and `--color-warning` are separate roles.** Both were
  Tailwind's `amber-*` through v0.9, so `docs/brand.md`'s "warm means it left"
  looked identical to a refused registry write, and no theme could move either
- [x] **Appearance is its own page**: Follow system appearance over a Dark theme
  and a Light theme picker, then window mode, interface size and motion. Both
  pickers stay usable whatever Windows is doing — choosing a dark theme in
  daylight has to work
- [x] **Compact and Expanded window modes, Compact by default.** Compact is
  TBC-0006's content-sized window, unchanged. Expanded is a fixed 520px window
  that never resizes on a keystroke, which is what buys **category headings** over
  the Entry list and a **first view** of Frecency suggestions for the empty line.
  A View still outranks both, or the Chat Surface opens 40px short
- [x] **The Windows key opens the Palette, off by default**
  ([ADR-0024](./docs/adr/0024-the-windows-key-is-a-hook-not-an-accelerator.md)).
  It cannot be an accelerator — it is a modifier, and Start opens on its release —
  so a `WH_KEYBOARD_LL` hook injects an undefined virtual key on the down-stroke
  and the tap stops looking like a tap. **Nothing is ever swallowed**, which is
  what keeps `Win+R` working and what stops the modifier sticking down. Off by
  default because the callback is on every keystroke in the system, and because a
  binding that dies in front of an elevated window is worse as a default than as
  an opt-in. The chord became a dropdown when the switch landed above it
- [x] **Contrast floor.** The foreground opacity ladder was lifted, order
  preserved, so nothing text-bearing sits below `text-fg/46` — at v0.9's values,
  descriptions and placeholders were under 3:1 on a light plate. The ladder is
  still seventeen ad-hoc steps where four named tokens belong, which is
  [`docs/tbd/v0.10.md`](./docs/tbd/v0.10.md) §2
- [x] **File Search rebuilt** to the reference's shape: scopes as a list with an
  add control, ignore patterns as rows, and a Reset to defaults that **removes**
  the stored keys rather than writing today's answer back — the roots are probed
  on every read (TBC-0005), so writing them would turn a reset into a pin
- [ ] **Run the manual verification script** ([`docs/verify/v0.10.md`](./docs/verify/v0.10.md)).
  Section E is the one that blocks: **the Windows-key hook has never been driven
  by a person**, and none of it can be automated — Playwright cannot press a
  modifier and `MockRuntime` has no message queue to install a hook on

**Exit criteria:** light mode is usable on every theme, Expanded opens on a
categorised list of suggestions, and tapping the Windows key opens the Palette
without opening the Start menu. *Not yet claimed — E and the light-wallpaper
half of A are unrun.*

---

## v0.10.1 — What driving the release found

Four defects, all found by running the installed 0.10.0 build rather than by the
suite. Three of the four are outside what the visual layer can see at all, which
is the honest reason it stayed green through them.

- [x] **The panel ghosted whatever was behind it.** `bg-plate/95` with a
  `backdrop-blur-xl` that does nothing: the window is `transparent: true`, so
  there is no backdrop to blur, and 5% of the window underneath read straight
  through as legible text. Measured on a real capture — plate 32,30,42 dropping
  to 20,18,30 wherever a glyph sat behind it. Opaque now, blur dropped
- [x] **A second rectangle around the Palette.** `"shadow": false` in
  `tauri.conf.json`: on an undecorated window Tauri's shadow is drawn by DWM,
  which brings a 1px border with it, and that border sat 8px outside the panel
  because of the root's `p-2`. The CSS `shadow-panel` was already doing the job
- [x] **The hotkey dropdown was clipped and silently lost options.** `Group`
  rounds its rows with `overflow-hidden`, and the popup was `absolute` inside
  it. Portalled to `<body>` and positioned `fixed`. The suite missed it because
  every existing test picked the *second* row; the new one picks the last
- [x] **Favicons never arrived.** Sources are drawn before `cache_all` has
  fetched anything, so the first request misses on every host new to the cache
  and `<img>` never asks again. A `SearchEvent::Icons` after the fetch now bumps
  an epoch the rows key off, and the 404 carries `Cache-Control: no-store` so a
  miss cannot outlive the fetch that fixes it
- [x] **CI and release workflows** ([`.github/workflows/`](./.github/workflows/)).
  Same shape as tesseract's. Written and parsing; **never executed**, because
  there is no GitHub remote yet
- [x] **Two threads of Takyon could hold the clipboard at once.** `OpenClipboard`
  refuses another *process* and admits a second *thread* of this one, so the
  watcher reading while a command wrote put both inside `EmptyClipboard` —
  freeing handles the other was still reading. The retry loop in `launch.rs` was
  written for the cross-process case and cannot see this one. A process-wide
  `clips::os::lock` now spans every open/close. Found by the round-trip test
  added with ADR-0025's seams: the suite died with `STATUS_HEAP_CORRUPTION`
  under the default thread count and passed with `--test-threads=1`
- [ ] **Launch at startup** — verified already on, not a defect. The `Run` value
  `com.v3sper.takyon` is present and General reads it as on. Left unticked only
  because it was checked rather than changed

**Exit criteria:** none of its own. This is v0.10's exit criteria, minus the
four things that made the release unusable before anyone could evaluate them.

---

## v0.11 — PATH hydration

**Goal:** `!c` finds an Agent CLI that was installed after login, on either
platform. Plan: [`docs/plans/v0.11-path-hydration.md`](./docs/plans/v0.11-path-hydration.md).

The one phase here that needs no Mac, fixes a live Windows hole, and is a
prerequisite for v0.12's row 2. Built; the Windows half is proven on this
machine, the unix half compiles and has never run.

- [x] `agents/shellenv.rs`, pure parts first — `merge_path_entries`, sentinel extraction, login-shell candidates. All testable with no process spawn
- [x] **The Unix probe** — `$SHELL -ilc` with a sentinel-delimited `printenv PATH`, then `launchctl getenv PATH` as the macOS fallback. `-i` is load-bearing: nvm, asdf and mise live in rc files a non-interactive shell never sources
- [x] **The Windows probe** — `HKCU\Environment` and the machine `Path`, `ExpandEnvironmentStringsW`, merged user-then-machine-then-inherited. **Not** the PowerShell profile: it can be slow, can prompt, and can print
- [x] Cache with explicit `invalidate()`, hydrated on the **deferred-init thread** — the login-shell probe's 5 s timeout cannot sit inside the 500 ms login budget
- [x] `probe::resolve` rewritten to hydrated → inherited → `extra_dirs()`, the hardcoded list demoted to last resort rather than deleted
- [x] Re-probe on failure, so an Agent installed mid-session is found without a restart
- [x] Settings → Agents reports which shell answered and how many entries were recovered. Without it, "`!c` says Claude isn't installed" is indistinguishable from a probe bug
- [x] `sources/apps/path.rs` gains a macOS arm that checks the exec bit rather than an extension list. Written whole rather than deferred: it compiles under `bun run check:macos` today, and only its runtime verification waits for a Mac
- [x] **Every spawned Agent gets the hydrated `PATH` too**, not only the resolution. A `claude` from `bun add -g` is a shim that re-execs `node`, so a child holding the login `PATH` fails at its own first step on a machine where resolution just succeeded. Not in the plan; added during the build
- [x] **The PowerShell profile pass**, gated on a probe that found nothing at all and run once per process. `fnm` sets `PATH` to a per-session folder from `$PROFILE` and never writes `HKCU\Environment`, so the cheap read cannot see it by construction. Narrower than it first looks: nvm-for-Windows, Volta and scoop each add a fixed folder at install, which the registry already sees. Measured: 1.46 s against the registry's 1.2 ms, which is why it is gated rather than default. Copied from t3code's conditional second pass after reading its source
- [x] **A sole installed Agent leads on a first run** ([ADR-0031](./docs/adr/0031-a-sole-installed-agent-leads-on-a-first-run.md)). With no Agent choice stored and exactly one Agent installed, the probe ranks that Agent first and switches it on, once. Not in the plan; added after the phase merged
- [ ] The unix half run on a real Mac — [`docs/verify/v0.11.md`](./docs/verify/v0.11.md) §B, which needs v0.12 *(needs a Mac)*
- [ ] The profile pass seen to actually recover a folder — [`docs/verify/v0.11.md`](./docs/verify/v0.11.md) §A.6 *(needs `fnm` specifically; the other managers cannot reproduce it)*

**Exit criteria:** on a Mac with `claude` installed through Homebrew or
`bun add -g`, launching Takyon from Finder and typing `!c` finds it. On Windows,
`bun add -g opencode` followed by a re-probe finds it without a reboot.

**Where it stands:** the Windows half is measured — the registry answers in
1.3 ms, and under a deliberately truncated two-entry `PATH` it recovered 52
folders, 50 of them new, with Claude and opencode still resolving. The unix half
is entirely reasoned: it compiles for `aarch64-apple-darwin` and no login shell
has ever been spawned by it.

---

## v0.11.1 — Agents on npm installs

**Goal:** `!c` and `!s` work with an Agent installed as an npm `.cmd` shim, and
every process they start is gone the moment the Palette hides. Plan:
[`docs/plans/v0.11.1-agent-spawning.md`](./docs/plans/v0.11.1-agent-spawning.md).

Found on a test laptop, not by the suite: opencode from `npm i -g` failed every
Turn with `batch file arguments are invalid`, because the prompt travels in argv
and Rust's standard library refuses a line break in a `.cmd`'s arguments
(the CVE-2024-24576 hardening). This machine's Agents are all real executables,
so it never ran here. Auditing the spawn path found the worse defect beside it:
cancelling a Turn kills `cmd.exe` and leaves `node` and the Agent running.
Built.

- [x] **The prompt travels on stdin**, never in argv — `turn_input` on `AgentDriver`, `-p` with no positional for Claude, a trailing `-` for Codex, no message for opencode. Also clears argv's 32,767 and `cmd.exe`'s 8,191-character ceilings, which `!s`'s prompt is past
- [x] **Agent processes die with the Palette** — one Job Object per spawn (suspended, assigned, resumed; `KILL_ON_JOB_CLOSE`), a visibility gate on `Turns`, and `cancel_all` in `window::hide` before `EVENT_HIDE`. Closes the in-flight `agent_ask` race, the late `!s` Turn and the spawn-to-registration window, and makes a Takyon crash take its children with it
- [x] **Failures are facts** — `TurnFailure` (`notFound`, `launcherBroken`, `spawnFailed`, `agentError`, `exited`, `silent`) on the wire, copy in `status.ts`. Exit 9009 from a shim whose `node` is missing reads as that, not as a stderr tail
- [x] **Resolution from `PATHEXT`**, which drops the unspawnable `.ps1`, plus Volta, `Programs\nodejs` and scoop in `extra_dirs` — both from t3code's `shell.ts`
- [x] **Claude streams token by token** — `--include-partial-messages`, without rendering the final `assistant` message a second time
- [x] A `.cmd` fake-Agent integration test that fails today with the reported error, and a job test asserting no process survives a cancel
- [x] **One Agent probe in flight at a time** - found by driving the build: `ask` is a fresh object per keystroke, so a typed question fired one three-spawn probe per character
- [x] ADR-0032 (an Agent's prompt travels on stdin) and ADR-0033 (Agent processes die with the Palette), written with the code

**Exit criteria:** on a machine whose Agents are npm `.cmd` installs, `!c` and
`!s` answer with each of the three, including a multi-line question. Dismissing
the Palette mid-answer — by hotkey, by Escape and by clicking away — leaves no
process Takyon started.

**Where it stands:** the reported error is gone, and the fix is proven against
real Agents here: the ignored live test wraps each installed CLI in a forwarding
`.cmd` and all three answered through it. The npm shape itself has still only
been faked, because every Agent on this machine is a real executable, so
`docs/verify/v0.11.1.md` section A can only be run on the laptop that reported
it. Section C, nothing surviving a dismissal, is driven by
`scripts/verify-drive-v0.11.1.ps1`, which passes all five routes against the
release build: hotkey, Escape, focus loss, `!s`, and killing Takyon outright.

---

## v0.11.2 — Agent fallback and a faster `!s`

**Goal:** an Agent that is out of usage, signed out or missing never decides a
`!c` or `!s` answer while another ranked Agent can still give one. A `!s` answer
starts writing seconds sooner. Reasoning in ADR-0041.

- [x] **A Turn is a chain of Attempts.** An Agent that fails before any text hands over to the next switched-on one with a `fallback` event, which carries that Agent's own model and effort. Text on screen means no fallback, and a follow-up never changes Agent
- [x] **`exhausted`**, when every Agent in a chain of two or more failed: "No Agent could answer", the Agents tried, and to sign in to one with usage left, with the last one's own reason underneath
- [x] **Failed Agents are benched**, moved last until Claude's reported reset time (from its `rate_limit_event` `rejected` frame, the signal t3code reads) or ten minutes. The `!c` row reads the same bench, so it names who will answer. Cleared on success, on a Settings change to that Agent, and on a reorder
- [x] **`!s` pages against a 3.5 s deadline**, returning once every page is in, with 3 s per-request timeouts and a thread per page instead of the shared pool. Previously 12 s, and it waited for the slowest page
- [x] **A keyed `!s` fetches no page**: Exa's page text is asked for at a full prompt share and used directly
- [x] **Favicons off the critical path**, cached on their own thread after the pages instead of before the Turn
- [x] **`!s` has its own model per Agent, fast by default**: `haiku`, `gpt-6-luna`, `opencode/big-pickle`, switchable in Settings → Agents, with "same as `!c`" one choice away. A model other than `!c`'s takes the quick effort (`low` for Claude and Codex), never `!c`'s; the prompt budget goes from 24,000 to 16,000 characters
- [x] **opencode v2 flags**: v2.4.1 refuses `--dir` and `--variant` with `Unrecognized flag`, so every opencode Turn failed. It now runs in the process cwd and the variant rides on `-m provider/model#variant`
- [x] **Tools-off Claude Turns start no MCP servers** (`--strict-mcp-config`)
- [x] **Answers stay open on a click away** (ADR-0042, a user request): a `!c` or `!s` answer survives focus loss so it can be copied from or worked beside. `!c` is on by default, off in Settings → Agents; `!s` has its own switch in Settings → Web Search, off by default (ADR-0042 amendment). The hotkey brings a pinned answer back to the front; the list still closes on a click away. Escape goes back from an answer even with focus on `body`
- [x] **"See what's new" retires after two summons** instead of staying until clicked (`update::WHATS_NEW_SHOWS`), counted in memory and saved off the show path
- [x] **Release notes, t3code's shape.** CHANGELOG.md bullets are `- **Label.** Sentence.`; the GitHub release body is a counted header, those bullets, and every NEW/FIX/UPDATE commit folded under "Full changelog" (`scripts/updater.ts body`). Settings › About › Release notes lists recent versions offline from the bundled CHANGELOG.md
- [x] ADR-0041 and ADR-0042, written with the code
- [ ] [`docs/verify/v0.11.2.md`](./docs/verify/v0.11.2.md): 10 of 21 boxes confirmed by `scripts/verify-drive-v0.11.2.ps1` against the release build, 1 partly. The rest need Settings writes or an Agent that has really hit its limit

**Exit criteria:** with Claude Code out of usage and Codex ranked second, `!c`
and `!s` answer from Codex, and the second `!c` names Codex before Enter. With
every Agent out, the Palette says to sign in to one with usage left.

**Where it stands:** built and covered by unit tests, fake `.cmd` Agent chains in
`tests/agents_cli.rs`, and a visual baseline of the handover. No real usage limit
has been hit during the work, so the exact limit output of each CLI is untested.
Any pre-text failure falls through, which is why that output does not need parsing.

---

## v0.12 — macOS

**Goal:** 1:1 with Windows on Apple Silicon. Plan:
[`docs/plans/v0.12-macos.md`](./docs/plans/v0.12-macos.md), which carries the row
table, the build order and a § Hand-off breaking it into 15 agent units.

The largest single piece of work left in the project. Every architectural
decision is made — **ADR-0026** (`objc2` direct, zero new crates), **ADR-0027**
(Spotlight through `MDQuery`, superseding ADR-0007 on macOS), **ADR-0028** (agent
app + non-activating `NSPanel`), **ADR-0029** (`URLSession`, amending ADR-0019),
**ADR-0030** (the macOS clipboard, amending ADR-0006 and ADR-0008) — plus
TBC-0013 and TBC-0014. **macOS 13 Ventura, Apple Silicon only.**

- [x] The crate compiles for `aarch64-apple-darwin` — `bun run check:macos` clean with `-D warnings` across the library and every test, cross-compiled from Windows through zig
- [x] Row 1, `identity.rs` — `~/Library/Application Support/com.v3sper.takyon`, the slug rather than `<vendor>/<app>`
- [x] Row 9, `sources/system.rs` — 28 `x-apple.systempreferences:` panes. **Ids unverified**: Apple renamed most at Ventura and there is no enumeration API, so a wrong one opens System Settings at its front page rather than erroring
- [x] Row 2 part one — `apps/bundles.rs` walks the three `.app` roots, depth-capped so `Xcode.app`'s helpers stay out
- [ ] **First run on a Mac.** Nothing here has ever executed on macOS. `bun run dev`, then `bun run build`, which links — something `check:macos` never does
- [ ] **`bun run bench` on the Mac**, which needs the harness ported to Rust first. ADR-0028 removes ADR-0003's working-set trim on macOS, so the **150 MB idle-RSS budget is unverified** and must not be quoted as if it held. The three latency budgets port unchanged
- [ ] `tauri.macos.conf.json` — `minimumSystemVersion: "13.0"`, `LSUIElement`, ADR-0020's two literals
- [ ] Row 8, the window — agent app, non-activating panel over all Spaces, and dismiss-on-click-away rebuilt on `NSEvent.addGlobalMonitorForEvents` because a non-activating panel never becomes key
- [ ] Row 7, launch — `NSWorkspace.openApplication` with its completion handler, which **keeps launched-image identity** and gives Frecency a `bundleIdentifier` that survives an app being moved or updated. Replaces the `/usr/bin/open` stopgap
- [ ] Row 3, icons — `NSWorkspace.icon(forFile:)` into the same `icons.bin`, with `ICON_PX` raised 64 → 128 on **both** platforms
- [ ] Row 2 remainder — `NSBundle` display names, exec-bit `PATH` scan
- [ ] Row 4, files — `MDQuery` + `kMDQuerySynchronous` behind `FileIndex`, roots as Spotlight scopes
- [ ] Row 5, `URLSession` — unblocks `!s` retrieval and favicons together
- [ ] Row 6, clipboard — `NSPasteboard`, 500 ms poll suspended while locked, nspasteboard.org markers, Keychain key, `CGEventPost` paste
- [ ] Rows 10, 11, 12 — default browser, `NSStatusItem`, `NSBundle` versions
- [ ] `steam_path()` → `~/Library/Application Support/Steam`. One function; the VDF parser and `steam://` URLs are already portable
- [ ] **Cmd+Space onboarding**, last — Raycast-shaped, blocking, advancing by polling the registration rather than asking the user to confirm
- [ ] Uninstall — a "Remove all Takyon data" button, since dragging to the Trash runs nothing and leaves a Keychain item and an encrypted clipboard database behind
- [ ] `docs/verify/macos.md`, written as rows land rather than batched at the end
- [ ] Visual suite: a **`webkit`** Playwright project with its own baselines, run **locally on the Mac only** — never CI, where `macos-latest` bills at ten times the Linux rate

**Exit criteria:** someone summons Takyon with Cmd+Space over a full-screen app,
launches something, searches a file, copies from history and gets an `!s` answer —
on a Mac, without reading any of this.

---

## v0.13 — The OS index

**Goal:** Windows Search becomes a selectable `FileIndex` backend, mirroring what
ADR-0027 does with Spotlight. Plan:
[`docs/plans/v0.13-os-index.md`](./docs/plans/v0.13-os-index.md).

After v0.12, deliberately: the port builds `SpotlightIndex` behind `FileIndex`
anyway, so the Windows twin is a second implementor of a seam that already exists
and is already proven.

- [ ] Extract `FileIndex` properly — it exists, but `WalkedIndex` is the only implementor and some call sites reach past it
- [ ] `WindowsSearchIndex` — promote `wsearch.rs` from hidden fallback to backend, add scope-clause support for `files_roots` and an `IndexStatus`
- [ ] `files_backend` setting, default per platform (walk on Windows, Spotlight on macOS), applied without a restart
- [ ] Settings → Files rework — a status row naming which index answers, live entry counts hidden under an OS index, deep links to Indexing Options or System Settings
- [ ] Retire `files_fallback`, migrating a stored `true`. **A settings migration that silently drops a user's choice is a bug nobody reports**, so it gets its own test

**Exit criteria:** switching the backend changes which index answers with no
restart, and the Files page says plainly when the service is off.

---

## v0.14 — Clipboard kinds

**Goal:** images and file references alongside text, links classified rather than
stored separately. Plan:
[`docs/plans/v0.14-clipboard-kinds.md`](./docs/plans/v0.14-clipboard-kinds.md).

The Windows image half is built. `verify-drive-v0.14.ps1` passed on
2026-10-17; the hand-run verification steps are unrun. The user lifted
the macOS row 6 gate for Windows on 2026-10-17. macOS image capture and paste,
`Files`, and link classification remain open.

- [ ] `ClipKind` grows `Image` and `Files`. Windows `Image` and the schema migration are built; `Files` remains open. **`Files` stores paths, never contents**
- [x] Windows `clips/blobs.rs` — encrypted full-PNG blobs, capped at 32 MB encoded PNG and 64 MP, with **overwrite-then-unlink** and startup orphan reconciliation; deletion and retention paths shred blobs
- [ ] Capture on both platforms. Windows reads text first, then registered `PNG`, `CF_DIBV5`, `CF_DIB`; `CF_HDROP`, macOS types, and `ClipboardStore::read` remain open
- [ ] Paste-back for both kinds. Windows `Image` writes `CF_DIB` and registered `PNG`; macOS `Image`, `Files`, and link classification remain open
- [x] Palette image rows, `!v` preview, and Settings → Clipboard on-disk size. Rust image serving, `clip_disk_bytes`, and UI integration are built; manual verification remains open
- [x] **ADR-0008 amendment.** Image threat model, exclusion markers, blob destruction, and no-store serving are recorded

**Exit criteria remain open:** copy a screenshot, summon `!v`, paste it into
another application and get the image. Set retention to one day and confirm both
the row and its blob are gone. Copy a password and confirm nothing is recorded
on both platforms. See [`docs/tbd/v0.14.md`](./docs/tbd/v0.14.md).

---

## v0.15 — Agent streaming and permissions

**Goal:** all three Agents stream token by token, and a follow-up Turn can ask
before it touches anything. Plan:
[`docs/plans/v0.15-agent-streaming.md`](./docs/plans/v0.15-agent-streaming.md).

Needs v0.11.1 first. `codex exec --json` and `opencode run --format json` cannot
stream — Codex's JSONL printer maps a message only on completion, opencode's `run`
emits text only once a part has finished — and nothing driven through argv and
stdout can answer a permission prompt. So each Agent moves to a live, two-way
process, t3code's chat path: Claude on stream-json input, Codex on `app-server`,
opencode on `serve`. **This supersedes v0.8's fresh process per Turn**, and keeps
v0.11.1's rule: a live process lasts one summon and dies when the Palette hides.
Planned, not built.

- [ ] Session registry — one live process per conversation inside v0.11.1's jobs, respawn and resume by session id on a crash, each Agent opting in separately with the one-shot path kept as fall-back
- [ ] **Claude** — `--input-format stream-json`, `--include-partial-messages`, `--permission-prompts host`. Promotion replaces the tools-off process with a tools-on one started with `--resume`
- [ ] **Codex** — `codex app-server` over JSON-RPC: `thread/start` or `thread/resume`, `turn/start`, `item/agentMessage/delta`, `turn/interrupt`, both `requestApproval` requests. The used subset pinned against `codex app-server generate-json-schema`, because the protocol is marked `[experimental]`
- [ ] **opencode** — `opencode serve` on `127.0.0.1` with a per-spawn password, `promptAsync`, SSE events, `session.abort`. No idle TTL: t3code keeps its server 30 s, the Palette rule does not
- [ ] Loopback HTTP and SSE over `std::net::TcpStream`, proposed as an ADR-0019 amendment — no TLS, no proxy, portable to macOS without `URLSession`
- [ ] **Permission prompts** — `PermissionRequested` / `PermissionResolved`, `agent_permission_reply`, an approve/deny row in the Chat Surface. Allow means once. Closes [`docs/tbd/v0.8.md`](./docs/tbd/v0.8.md) §1
- [ ] Probes — Codex from `account/read`, opencode from the provider list's `connected` set. Claude's `auth status --json` stays
- [ ] First-token latency measured on a first Turn and a follow-up, before and after. Closes [`docs/tbd/v0.8.md`](./docs/tbd/v0.8.md) §8

**Exit criteria:** in `!c` and `!s`, all three Agents stream token by token. A
follow-up asking for a file edit shows a permission prompt in the Chat Surface;
Approve writes the file and Deny does not. Hiding the Palette at any moment —
mid-answer, or with a prompt pending — leaves no process Takyon started.

---

## v0.16 — Focus

**Goal:** a Focus session blocks the apps and websites you name for as long as
you say, like Raycast Focus, with no elevation, no service, no extension and no
network request. Plan: [`docs/plans/v0.16-focus.md`](./docs/plans/v0.16-focus.md).

Independent of v0.11 to v0.15 and not a v1.0 blocker. Apps are quit through
`WM_CLOSE` and then `TerminateProcess`; websites are caught by reading the active
tab's address bar through UI Automation and sent to a local block page
(**ADR-0035**). Two strictness levels, Soft and Strict, chosen per session;
Locked needs a service and waits for its own ADR (**ADR-0036**). Windows only;
macOS refuses in words. Planned, not built.

- [x] **Spike first:** UI Automation reads and navigates the address bar. **Go** (2026-10-06): Chrome, Edge, Helium, Firefox (Store) and Zen pass every step. ADR-0035 § Spike result. Block page designed: `src-tauri/focus/blocked.html`
- [x] `focus/` module and `focus.db`; a running session resumes at startup, in deferred init behind the hotkey
- [x] App blocking: foreground every 250 ms and the process table every 2 s (polled, not hooked: [`docs/tbd/v0.16.md`](./docs/tbd/v0.16.md) §3); `WM_CLOSE`, grace, terminate; an elevated app is recorded as refused. Naming it on the start form is §6
- [x] Website blocking: supported-browser table, themed `blocked.html` per session, tab restore (lazy on the next visit after an early Complete, §4)
- [x] Snooze, Pause, Complete, Edit (+10 min); Strict friction; sleep pauses the clock
- [x] Strict hurdles: shutdown reason screen and idle-sleep hold, each switchable (never exercised by hand yet, §1)
- [x] Six built-in Focus categories in `categories.json`, Games filled in from Steam and Epic install directories; custom ones with import and export
- [x] Palette Entries (Start, Complete, Pause, Resume Focus Session) and the start form; `!f`, off by default
- [x] Floating bar that never takes focus, collapsible to the tray (no flash in tray mode, §7)
- [x] Settings → Focus with Stats as its own sub-view (Focus / Stats, a line over a gradient); Coming soon rows for Scheduled sessions and Locked
- [x] End of a session: confetti from both bottom corners (Raycast's cannon, without the focus steal), or a toast when Confetti is off or motion is reduced; an amount slider, 40–100 %. Verify §C 5–9, unrun
- [ ] [`docs/verify/v0.16.md`](./docs/verify/v0.16.md) driven against a release build

**Exit criteria:** a Soft session blocks Discord and youtube.com in Chrome and
Firefox, restores the tabs when it completes, and lets Snooze and Pause through.
A Strict session survives Task Manager and a reboot with the right time left,
and holds shutdown behind its reason. Focus stats shows the history. No network
request anywhere.

---

## v0.17 — Time zones

**Goal:** `12 pm utc`, `3:30pm pst to ist` and `time in tokyo` answer in the
calculator, offline, from tzdb data bundled through `jiff` (already in
`Cargo.lock`). Plan: [`docs/plans/v0.17-time-zones.md`](./docs/plans/v0.17-time-zones.md).
Asked for on 2026-10-07; v0.4 never planned it. Not a v1.0 blocker. Built
2026-10-07; the verify script is unrun.

- [x] ADR-0038 (`jiff`) and TBC-0016 for bundled tzdb staleness
- [x] `calc/tz.rs`: time-of-day parser, IANA ids, cities, abbreviations with one fixed reading each (`ist` India, `cst` US Central, `bst` London)
- [x] `answer_at` seam with `now` and the local zone injected; the local zone follows jiff's 5-minute cache rather than a show hook
- [x] The Calc card names both zones in words under its halves, through a new optional `Entry.labels`
- [ ] [`docs/verify/v0.17.md`](./docs/verify/v0.17.md) run against a release build

**Exit criteria:** correct answers on both sides of a DST change, a bare city
still opens whatever is called that, and the first-Entry budget holds.

---

## v0.18 — Date arithmetic

**Goal:** Answer calendar shifts and day countdowns in the calculator, offline. Plan: [`docs/plans/v0.18-date-arithmetic.md`](./docs/plans/v0.18-date-arithmetic.md). Requested 2026-10-28; implementation built, manual verification pending.

- [x] Full-date shifts, signed day counts, local today, month-end and leap-year rules
- [x] Conservative grammar, calculator Policy, Calc card and copy behavior
- [x] Full suite with frontend dependencies installed
- [ ] [`docs/verify/v0.18.md`](./docs/verify/v0.18.md) run against a release build
- [ ] Performance budgets measured

**Exit criteria:** The two requested questions answer correctly, ordinary searches keep their top Entry, and first-Entry latency stays under 30 ms.

---

## v0.19 — Keep Awake and the color picker

**Goal:** Two things PowerToys does, inside the launcher that is already running. Plans: [`docs/plans/v0.19-awake.md`](./docs/plans/v0.19-awake.md), [`docs/plans/v0.19-color-picker.md`](./docs/plans/v0.19-color-picker.md); the picker's decisions are [ADR-0043](./docs/adr/0043-the-color-picker-reads-a-frozen-screen.md). Built and driven live on 2026-12-31; what was not driven is [`docs/tbd/v0.19.md`](./docs/tbd/v0.19.md).

- [x] `Keep Awake` Command and view: until turned off, for a length, until a time
- [x] Keep the screen on too, remembered; a tray line and a Turn off item
- [x] Independent of Focus, tested on real Windows
- [x] `Pick Color` Command, and a `Win+Shift+C` shortcut that fails quietly when taken
- [x] Frozen-screen loupe with click, Enter, arrows, wheel and Esc; Hex, RGB, HSL and OKLCH
- [x] Budgets measured beside v0.13.1 on the same machine: no regression
- [ ] The steps left in [`docs/verify/v0.19-awake.md`](./docs/verify/v0.19-awake.md) and [`docs/verify/v0.19-color-picker.md`](./docs/verify/v0.19-color-picker.md)
- [ ] macOS

**Exit criteria:** A PC set to sleep after 1 minute stays up for the time asked, then sleeps. The copied value matches the pixel on every monitor and scale, and no click reaches the app underneath.

---

## v0.20 — Latency on slow CPUs

**Goal:** Meet every budget in a laptop's Balance and eco modes, not only at full speed. Plan and numbers: [`docs/plans/v0.20-latency.md`](./docs/plans/v0.20-latency.md).

- [x] The page renders while Windows hands over the keyboard, not after
- [x] Compact never resizes its window while typing
- [x] Settings reread only when one was written; memory given back 3 s after hiding
- [x] First pixel and first Entry inside budget in Balance Mode
- [x] ~~Cloak instead of hide~~ — not planned: some 30 ms sooner to type, against a hidden window that can keep the keyboard
- [ ] Register the hotkey before Tauri starts
- [ ] Eco mode measured

**Exit criteria:** Every budget passes in Balance Mode and in Windows' best-efficiency mode.

---

## v1.0 — Ship

- [ ] NSIS installer into `C:\Program Files\Takyon` (UIAccess needs a trusted location), code signing
- [x] `tauri-plugin-updater`: signed installer and `latest.json` from `release.yml`, checked only from Settings › About ([ADR-0040](./docs/adr/0040-updates-are-signed-and-only-on-request.md))
- [ ] Updater key setup and [`docs/verify/updater.md`](./docs/verify/updater.md) run across two real releases
- [ ] **Defender quarantines the installed binary** as `Trojan:Win32/Bearfoos.A!ml`, a behavioural false positive that reads as an installer failure: the install completes and the exe is deleted seconds later. Both installers and the binary scan clean on demand, so it is the running process being scored, not the file. Submit the installer to Microsoft as a false positive, and reconsider writing the `Run` key on the same day as first install — [`docs/tbd/v0.9.md`](./docs/tbd/v0.9.md) §11
- [ ] **Quote the `Run` value.** `auto-launch` writes it unquoted; harmless from `%LOCALAPPDATA%`, a fragility once the path contains a space
- [ ] First-run experience: hotkey introduction, autostart prompt, permissions
- [ ] Full benchmark pass against all four budgets on a cold machine
- [ ] Revisit `docs/tbc/0002` with real numbers and resolve or retire it
- [x] Decide open source vs proprietary, and license accordingly — source-available under CC BY-NC-SA 4.0 ([ADR-0039](./docs/adr/0039-source-available-under-cc-by-nc-sa.md))
- [ ] Lawyer review of `NOTICE`'s work-use permission and `CONTRIBUTING.md`'s contribution terms, before the first outside contribution is merged
- [ ] Register the Takyon name (IP India, Class 9) after a clearance search; switch ™ to ® only once registered

**Exit criteria:** someone who is not you installs it and uses it for a week.

---

## Still undecided

These block nothing today but should be settled before they become expensive:

- **The name.** ~~"Takyon" collides with `claude-task-master`.~~ **Settled.**
  That collision was "Taskmaster", which was dropped for it; "Takyon" swept
  clean where the users are (ADR-0011's own survey). ADR-0020 then folded the
  name into the Windows identity slug, `com.v3sper.takyon`, on the reasoning that
  the cheapest moment to do that is before anything is signed or distributed.
- ~~**Open source vs proprietary.**~~ **Settled** by ADR-0039: source-available
  under CC BY-NC-SA 4.0, with a work-use permission in `NOTICE`. The GPL
  dependency ban stays.
- **Portable / no-installer mode** — in scope or not.
- ~~**macOS.**~~ **Settled and scheduled** — it is v0.12, with ADR-0026 to
  ADR-0030 behind it. What is still open there is *sequencing*: v0.11 to v0.15
  sit before v1.0 in this file, and whether they genuinely ship before the
  code-signing certificate and the updater is a call nobody has made. Whether
  v0.15 should come before macOS rather than after v0.14 is the same open call.
