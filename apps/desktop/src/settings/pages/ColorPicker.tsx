/**
 * The color picker's group on the Keyboard page: its shortcut, and what a click
 * copies. On this page rather than its own because the shortcut is the setting
 * people come for, and two rows are not a page.
 */

import { useCallback, useEffect, useState } from "react";
import type { ColorFormat, PickerSettings } from "@takyon/shared";
import * as api from "@/api";
import { Select } from "@/components/Select";
import { Group, ResetAction, Row } from "../controls";
import { DEFAULT_FORMAT, DEFAULT_HOTKEY, FORMATS, hotkeyNote, hotkeyOptions } from "../picker";

/** How long "Applied" stays up. Matches `controls.tsx`'s own. */
const APPLIED_MS = 1400;

type RowName = "hotkey" | "format";

export function ColorPicker() {
  const [settings, setSettings] = useState<PickerSettings | null>(null);
  const [applied, setApplied] = useState<RowName | null>(null);
  const [formatError, setFormatError] = useState<string | null>(null);

  useEffect(() => {
    void api.pickerSettings().then(setSettings);
  }, []);

  const confirm = useCallback((row: RowName) => {
    setApplied(row);
    setTimeout(() => setApplied((now) => (now === row ? null : now)), APPLIED_MS);
  }, []);

  const bind = useCallback(
    async (choice: string) => {
      setApplied(null);
      try {
        // The response is the truth: a refused chord leaves the old one bound.
        const next = await api.setPickerHotkey(choice);
        setSettings(next);
        if (!next.error) confirm("hotkey");
      } catch (e) {
        setSettings((s) => s && { ...s, error: String(e) });
      }
    },
    [confirm],
  );

  const pickFormat = useCallback(
    async (format: ColorFormat) => {
      setApplied(null);
      setFormatError(null);
      try {
        await api.setPickerFormat(format);
        setSettings((s) => s && { ...s, format });
        confirm("format");
      } catch (e) {
        setFormatError(String(e));
      }
    },
    [confirm],
  );

  if (!settings?.supported) return null;

  return (
    <Group title="Color Picker">
      <Row
        id="picker-hotkey"
        label="Pick a color with"
        applied={applied === "hotkey"}
        error={settings.error ?? null}
        description={hotkeyNote(settings)}
        reset={settings.hotkey !== DEFAULT_HOTKEY && (
          <ResetAction
            label="Reset color picker shortcut to default"
            onClick={() => void bind(DEFAULT_HOTKEY)}
          />
        )}
      >
        <Select
          label="Pick a color with"
          value={settings.hotkey}
          options={hotkeyOptions(settings.hotkeys)}
          onChange={(next) => next && void bind(next)}
          className="w-48"
        />
      </Row>
      <Row
        id="picker-format"
        label="Copy colors as"
        applied={applied === "format"}
        error={formatError}
        description="The CSS text a click puts on the clipboard. Every format reads back to the exact pixel."
        reset={settings.format !== DEFAULT_FORMAT && (
          <ResetAction
            label="Reset color format to default"
            onClick={() => void pickFormat(DEFAULT_FORMAT)}
          />
        )}
      >
        <Select
          label="Copy colors as"
          value={settings.format}
          options={FORMATS}
          onChange={(next) => next && void pickFormat(next)}
          className="w-48"
        />
      </Row>
    </Group>
  );
}
