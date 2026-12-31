/**
 * General: the switches that are about Takyon rather than about one feature.
 *
 * Two controls, and that is not an oversight: starting with Windows, and what
 * Keep Awake does to the screen, which is one switch and so no page of its own
 * (v0.19). Everything else belongs to a feature and lives on that feature's
 * page. A General page that collected things because they had nowhere else to go
 * is exactly what the two-tier navigation exists to prevent.
 */

import { useCallback, useEffect, useState } from "react";
import * as api from "@/api";
import { Group, Row, Switch, useApplied } from "../controls";

/**
 * Dev builds must never register autostart: a debug registration writes a `Run`
 * key pointing at `target\debug\` that survives uninstalling the real app.
 *
 * `inTauri` tightens this rather than loosening it — outside Tauri the write
 * goes to the mock and can reach no registry at all.
 */
const DEV = import.meta.env.DEV && api.inTauri;

export function General() {
  const [autostart, setAutostart] = useState<boolean | null>(null);

  // Read the OS on mount, every mount. Autostart state lives in the OS and is
  // never mirrored into `settings.db`: Task Manager flips it behind the app's
  // back with no event to observe, so a cached copy would be confidently wrong
  // (ADR-0015).
  useEffect(() => {
    void api.autostartIsEnabled().then(setAutostart);
  }, []);

  // Not in the preferences snapshot: the Awake view changes it too, and a
  // running session is what answers for it then.
  const [screen, setScreen] = useState<boolean | null>(null);
  useEffect(() => {
    const off = api.onAwake((v) => setScreen(v.screen));
    void api.awakeView().then((v) => setScreen(v.screen));
    return off;
  }, []);
  const screenApplied = useApplied(
    async (on: boolean) => void (await api.awakeSetScreen(on)),
    async () => (await api.awakeView()).screen,
  );

  const startup = useApplied(api.autostartSetEnabled, api.autostartIsEnabled);

  const toggleAutostart = useCallback(
    (on: boolean) => {
      if (DEV) return;
      void startup.apply(on, (next) => setAutostart(next));
    },
    [startup],
  );

  return (
    <>
      <Group>
        <Row
          id="autostart"
          label="Start Takyon when I log in"
          applied={startup.applied}
          error={startup.error}
          description={
            DEV
              ? "Unavailable in a development build. Registering here would write a startup entry pointing at target\\debug\\, which would survive uninstalling the real app."
              : "The launcher needs to already be running for the hotkey to answer."
          }
        >
          <Switch
            label="Start Takyon when I log in"
            checked={autostart ?? false}
            disabled={DEV || autostart === null}
            onChange={toggleAutostart}
          />
        </Row>
      </Group>
      <Group title="Keep Awake">
        <Row
          id="awake-screen"
          label="Keep the screen on too"
          applied={screenApplied.applied}
          error={screenApplied.error}
          description="While Keep Awake is on. Off, the screen turns off as usual and the PC stays awake behind it. Windows still turns it off once you lock."
        >
          <Switch
            label="Keep the screen on too"
            checked={screen ?? false}
            disabled={screen === null}
            onChange={(on) => void screenApplied.apply(on, setScreen)}
          />
        </Row>
      </Group>
    </>
  );
}
