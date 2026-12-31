/**
 * The pages this build has, and every control the search box can find.
 *
 * **This is the only file a new Source or Mode edits.** Appending an entry puts
 * it in the sidebar, in the right tier, in the right alphabetical position, and
 * makes its controls searchable — `nav.ts` does the rest and a test in
 * `nav.test.ts` holds that promise.
 *
 * Pages for features that do not exist yet are absent, and every page here
 * does something today. A disabled control for an unbuilt feature would be a
 * dead control. Amended at v0.16: a static "Coming soon" line inside a page
 * that otherwise works is allowed (Focus); a disabled control still is not.
 */

import { About } from "./pages/About";
import { Advanced } from "./pages/Advanced";
import { Agents } from "./pages/Agents";
import { Appearance } from "./pages/Appearance";
import { Applications } from "./pages/Applications";
import { Calculator } from "./pages/Calculator";
import { ClipboardHistory } from "./pages/ClipboardHistory";
import { FileSearch } from "./pages/FileSearch";
import { Focus } from "./pages/Focus";
import { General } from "./pages/General";
import { Keyboard } from "./pages/Keyboard";
import { Launcher } from "./pages/Launcher";
import { WebSearch } from "./pages/WebSearch";
import type { SettingsPage } from "./nav";

export const PAGES: SettingsPage[] = [
  {
    id: "general",
    title: "General",
    tier: "app",
    Component: General,
    controls: [
      {
        id: "autostart",
        label: "Start Takyon when I log in",
        keywords: ["autostart", "startup", "login", "boot"],
      },
      {
        id: "awake-screen",
        label: "Keep the screen on too",
        keywords: ["keep awake", "sleep", "display", "monitor", "caffeine"],
      },
    ],
  },
  {
    id: "appearance",
    title: "Appearance",
    tier: "app",
    Component: Appearance,
    controls: [
      {
        id: "appearance",
        label: "Follow system appearance",
        keywords: ["theme", "dark", "light", "colour", "color", "system", "follow"],
      },
      {
        id: "theme-dark",
        label: "Dark theme",
        keywords: ["theme", "dark", "graphite", "vela", "cherenkov", "aurora", "halide"],
      },
      {
        id: "theme-light",
        label: "Light theme",
        keywords: ["theme", "light", "graphite", "vela", "cherenkov", "aurora", "halide"],
      },
      {
        id: "window-mode",
        label: "Window mode",
        keywords: ["compact", "expanded", "size", "shape", "tall", "categories"],
      },
      {
        id: "ui-size",
        label: "Interface size",
        keywords: ["zoom", "scale", "bigger", "smaller", "text size"],
      },
      {
        id: "motion",
        label: "Turn off animations",
        keywords: ["appearance", "motion", "reduce motion", "idle beat"],
      },
    ],
  },
  {
    id: "launcher",
    title: "Launcher",
    tier: "app",
    Component: Launcher,
    controls: [
      {
        id: "placement",
        label: "Open the Palette on",
        keywords: ["monitor", "screen", "placement", "multi-monitor"],
      },
      { id: "tray", label: "Show the tray icon", keywords: ["tray", "notification area"] },
      {
        id: "recents",
        label: "Include recent files",
        keywords: ["recents", "documents", "sources"],
      },
    ],
  },
  {
    id: "keyboard",
    title: "Keyboard",
    tier: "app",
    Component: Keyboard,
    controls: [
      {
        id: "hotkey",
        label: "Open Takyon with",
        keywords: ["hotkey", "shortcut", "alt space", "rebind", "chord"],
      },
      {
        id: "super-hotkey",
        label: "Open Takyon with the Windows key",
        keywords: ["windows key", "super", "win", "start menu", "meta", "hook"],
      },
      {
        id: "picker-hotkey",
        label: "Pick a color with",
        keywords: ["color picker", "colour", "eyedropper", "hotkey", "shortcut", "powertoys"],
      },
      {
        id: "picker-format",
        label: "Copy colors as",
        keywords: ["color picker", "colour", "hex", "rgb", "hsl", "oklch", "format"],
      },
    ],
  },
  {
    id: "advanced",
    title: "Advanced",
    tier: "app",
    Component: Advanced,
    controls: [
      {
        id: "crash-logs",
        label: "Crash logs",
        keywords: ["diagnostics", "panic", "logs", "telemetry"],
      },
    ],
  },
  {
    id: "about",
    title: "About",
    tier: "app",
    Component: About,
    controls: [
      {
        id: "updates",
        label: "Software update",
        keywords: ["update", "upgrade", "new version", "check for updates", "install"],
      },
      {
        id: "update-auto",
        label: "Check for updates automatically",
        keywords: ["update", "daily", "background", "automatic", "privacy", "network"],
      },
      { id: "hotkey-status", label: "Global hotkey", keywords: ["alt space", "shortcut"] },
      { id: "identity", label: "Package identity", keywords: ["version", "slug", "data folder"] },
      {
        id: "release-notes",
        label: "Release notes",
        keywords: ["what's new", "changelog", "changes", "version", "release", "update"],
      },
      {
        id: "licences",
        label: "Third-party licences",
        keywords: ["licence", "license", "licenses", "notices", "attribution", "credits", "dependencies", "legal", "copyright", "open source"],
      },
    ],
  },
  {
    id: "applications",
    title: "Applications",
    tier: "feature",
    Component: Applications,
    controls: [
      {
        id: "aliases",
        label: "Type a short name, get the application",
        keywords: ["alias", "aliases", "shorthand", "rename"],
      },
    ],
  },
  {
    id: "clipboard",
    title: "Clipboard History",
    tier: "feature",
    Component: ClipboardHistory,
    controls: [
      {
        id: "retention",
        label: "Keep history for",
        keywords: ["retention", "delete", "expiry", "how long"],
      },
      {
        id: "clip-disk",
        label: "On disk",
        keywords: ["size", "disk", "space", "storage", "images", "screenshots"],
      },
      { id: "clip-bang", label: "Reach history with !v", keywords: ["bang", "!v"] },
      {
        id: "blocklist",
        label: "Excluded applications",
        keywords: ["blocklist", "password manager", "never record", "exclude"],
      },
    ],
  },
  {
    id: "files",
    title: "File Search",
    tier: "feature",
    Component: FileSearch,
    controls: [
      {
        id: "index-roots",
        label: "Folders to index",
        keywords: ["roots", "folders", "index", "where", "scope", "scopes", "add folder"],
      },
      {
        id: "files-bangless",
        label: "Show files without typing !e",
        keywords: ["bang", "!e", "bangless", "results"],
      },
      {
        id: "files-fallback",
        label: "Also ask Windows Search",
        keywords: ["windows search", "fallback", "outside", "everywhere"],
      },
      {
        id: "clear-opened",
        label: "Files you opened through Takyon",
        keywords: ["history", "recents", "clear", "forget", "privacy"],
      },
      {
        id: "files-reset",
        label: "Reset to defaults",
        keywords: ["reset", "defaults", "start over", "restore"],
      },
      {
        id: "index-excludes",
        label: "Folder names to skip",
        keywords: ["exclude", "skip", "node_modules", "ignore", "target", "pattern"],
      },
    ],
  },
  {
    id: "agents",
    title: "Agents",
    tier: "feature",
    Component: Agents,
    controls: [
      {
        id: "ask-agent",
        label: "Ask !c with",
        keywords: ["agent", "claude", "codex", "opencode", "ai", "bang", "!c"],
      },
      {
        id: "ask-cwd",
        label: "Run agents in",
        keywords: ["working directory", "folder", "scratch", "project", "cwd"],
      },
      {
        id: "pin-answers",
        label: "Keep answers open when you click away",
        keywords: ["pin", "persistent", "stay open", "click away", "focus", "copy", "dismiss"],
      },
      {
        id: "agent-claude",
        label: "Claude Code",
        keywords: ["claude", "anthropic", "sign in", "model", "effort", "subscription", "search model", "!s", "haiku"],
      },
      {
        id: "agent-codex",
        label: "Codex",
        keywords: ["codex", "openai", "chatgpt", "sign in", "model", "effort", "reasoning", "search model", "!s"],
      },
      {
        id: "agent-opencode",
        label: "opencode",
        keywords: ["opencode", "providers", "sign in", "model", "effort", "variant", "search model", "!s"],
      },
    ],
  },
  {
    id: "calculator",
    title: "Calculator",
    tier: "feature",
    Component: Calculator,
    controls: [
      {
        id: "calc-policy",
        label: "Answer arithmetic",
        keywords: ["calculator", "maths", "equals", "convert"],
      },
    ],
  },
  {
    id: "web-search",
    title: "Web Search",
    tier: "feature",
    Component: WebSearch,
    controls: [
      {
        id: "exa-key",
        label: "Exa key",
        keywords: ["exa", "api key", "token", "search", "!s", "web", "duckduckgo"],
      },
      {
        id: "exa-key-clear",
        label: "Remove the key",
        keywords: ["exa", "delete key", "revoke", "clear"],
      },
      {
        id: "web-fallback",
        label: "DuckDuckGo answers when Exa cannot",
        keywords: ["duckduckgo", "ddg", "fallback", "no key", "keyless"],
      },
      {
        id: "web-outbound",
        label: "Only the question, and only on Enter",
        keywords: ["network", "privacy", "outbound", "adr-0002", "offline"],
      },
      {
        id: "pin-search",
        label: "Keep search answers open when you click away",
        keywords: ["pin", "persistent", "stay open", "click away", "focus", "!s", "dismiss"],
      },
    ],
  },
  {
    id: "focus",
    title: "Focus",
    tier: "feature",
    Component: Focus,
    controls: [
      { id: "focus-snooze", label: "Snooze duration", keywords: ["focus", "snooze", "block", "distraction"] },
      { id: "focus-restore", label: "Restore terminated apps", keywords: ["focus", "restore", "relaunch"] },
      { id: "focus-surface", label: "Running session", keywords: ["focus", "bar", "tray", "floating"] },
      { id: "focus-bar-place", label: "Floating bar position", keywords: ["focus", "bar", "pill", "top", "bottom"] },
      { id: "focus-bar-opacity", label: "Floating bar opacity", keywords: ["focus", "bar", "pill", "transparency", "opacity"] },
      { id: "focus-bang", label: "Start with !f", keywords: ["focus", "bang", "!f"] },
      { id: "focus-hurdle-shutdown", label: "Hold shutdown", keywords: ["focus", "strict", "shutdown", "restart"] },
      { id: "focus-hurdle-idle", label: "Keep the PC awake", keywords: ["focus", "strict", "sleep", "awake"] },
      { id: "focus-scheduled", label: "Scheduled sessions", keywords: ["focus", "schedule", "coming soon"] },
      { id: "focus-locked", label: "Locked sessions", keywords: ["focus", "locked", "strict", "coming soon"] },
      {
        id: "focus-stats",
        label: "Focus stats",
        keywords: ["focus", "stats", "history", "usage", "time", "clear history"],
      },
    ],
  },
];
