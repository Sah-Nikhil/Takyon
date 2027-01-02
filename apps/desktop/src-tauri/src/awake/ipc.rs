//! Awake IPC: four commands and one event, `takyon://awake`, sent on every
//! change. Errors cross as the sentence to show.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use super::{session, tray_line, Awake, Status};
use crate::focus::duration::DurationError;
use crate::focus::runtime::now_ms;
use crate::prefs::{self, Prefs};
use crate::sources::calc::Clock;

pub const EVENT_AWAKE: &str = "takyon://awake";

/// `interface AwakeView` in `packages/shared/src/ipc.ts`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    on: bool,
    /// Absent while on = until turned off.
    #[serde(skip_serializing_if = "Option::is_none")]
    ends_at: Option<u64>,
    /// The screen half: what is held while on, the remembered choice while off.
    screen: bool,
}

impl View {
    fn of(status: Status, prefs: &Prefs) -> Self {
        View {
            on: status.on,
            ends_at: status.ends_at,
            screen: if status.on {
                status.screen
            } else {
                screen(prefs)
            },
        }
    }
}

fn screen(prefs: &Prefs) -> bool {
    prefs::flag(prefs, prefs::AWAKE_SCREEN, false)
}

fn deadline(text: &str) -> Result<Option<u64>, String> {
    session::deadline(text, now_ms(), &Clock::system().local)
        .map_err(|e| match e {
            DurationError::OverDay => "Longer than a day. Clear it to stay awake until turned off.",
            DurationError::Zero => "Too short",
            DurationError::Unrecognised => "Not a length or a time",
        })
        .map_err(Into::into)
}

/// Make Awake and hand it to every surface. Its thread waits for a first start.
pub fn manage(app: &AppHandle, prefs: Arc<Prefs>) {
    let handle = app.clone();
    app.manage(Arc::new(Awake::new(Arc::new(move |status| {
        super::remember(&prefs, status);
        let clock = Clock::system();
        let line = tray_line(status, &clock.local, clock.hour24);
        crate::tray::set_awake(&handle, line.as_deref());
        let _ = handle.emit(EVENT_AWAKE, View::of(status, &prefs));
    }))));
}

/// Take up what the last run left on. After the tray exists, and never on the
/// main thread: starting waits on Awake's own.
pub fn resume(app: &AppHandle) {
    let awake = app.state::<Arc<Awake>>();
    super::resume(&awake, &app.state::<Arc<Prefs>>(), now_ms());
}

#[tauri::command]
pub fn awake_view(awake: State<'_, Arc<Awake>>, prefs: State<'_, Arc<Prefs>>) -> View {
    View::of(awake.status(), &prefs)
}

/// When a typed line would end, ms since the epoch; null = until turned off.
#[tauri::command]
pub fn awake_deadline(text: String) -> Result<Option<u64>, String> {
    deadline(&text)
}

/// Start, or replace what runs. Reads `text` again: a clock time typed a
/// minute ago still means that time. Async, like all three below: never the
/// main thread, which Awake's own thread waits on to redraw the tray.
#[tauri::command(async)]
pub fn awake_start(
    text: String,
    awake: State<'_, Arc<Awake>>,
    prefs: State<'_, Arc<Prefs>>,
) -> Result<View, String> {
    awake.start(deadline(&text)?, screen(&prefs))?;
    Ok(View::of(awake.status(), &prefs))
}

#[tauri::command(async)]
pub fn awake_stop(
    awake: State<'_, Arc<Awake>>,
    prefs: State<'_, Arc<Prefs>>,
) -> Result<View, String> {
    Ok(View::of(awake.stop()?, &prefs))
}

/// Keep the screen on too: remembered, then applied to a running session. A
/// refusal on either side changes neither. Emits while off too, since Awake's
/// thread speaks only for a session and Settings may be open beside the view.
#[tauri::command(async)]
pub fn awake_set_screen<R: tauri::Runtime>(
    app: AppHandle<R>,
    on: bool,
    awake: State<'_, Arc<Awake>>,
    prefs: State<'_, Arc<Prefs>>,
) -> Result<View, String> {
    let remember = |on: bool| prefs.set(prefs::AWAKE_SCREEN, if on { "1" } else { "0" });
    let before = screen(&prefs);
    remember(on).map_err(|e| e.to_string())?;
    if let Err(why) = awake.set_screen(on) {
        let _ = remember(before);
        return Err(why.into());
    }
    // Read last: the deadline may have passed meanwhile.
    let view = View::of(awake.status(), &prefs);
    let _ = app.emit(EVENT_AWAKE, view.clone());
    Ok(view)
}

/// The tray item. Its handler runs on the main thread, so this leaves it.
pub fn stop_from_tray(app: &AppHandle) {
    let awake = app.state::<Arc<Awake>>().inner().clone();
    std::thread::spawn(move || {
        let _ = awake.stop();
    });
}
