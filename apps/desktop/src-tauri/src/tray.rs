//! The tray icon.
//!
//! It is not a nicety here, it is the only visible surface the app has. The
//! Palette is a hidden window with no taskbar button; without a tray icon, an
//! app whose hotkey failed to register is a process you can only end from Task
//! Manager. That is why the tray is built in the same phase as autostart rather
//! than a later one.

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::identity::DISPLAY_NAME;

const TRAY_ID: &str = "main";

/// Both polarities, compiled in: the startup budget has no room for file reads, or a
/// resource path that resolves differently in dev and release.
///
/// Named for the *taskbar*: `tray-dark` is the light glyph for a dark taskbar.
const TRAY_DARK: &[u8] = include_bytes!("../icons/tray-dark.png");
const TRAY_LIGHT: &[u8] = include_bytes!("../icons/tray-light.png");

/// May the tray icon be hidden right now?
///
/// No, when the hotkey is not registered. The Palette has no taskbar button, so
/// with a dead hotkey the tray is the only way in and the only way out — hiding
/// it there strands the user in Task Manager.
pub fn may_hide(hotkey_registered: bool) -> bool {
    hotkey_registered
}

/// Show or hide the tray icon (v0.6's Launcher page).
pub fn set_visible(app: &AppHandle, visible: bool) -> Result<(), String> {
    if !visible && !may_hide(app.state::<crate::hotkey::HotkeyState>().get().registered) {
        return Err(
            "The tray icon is the only way in while the hotkey is unregistered. \
             Rebind the hotkey first."
                .into(),
        );
    }
    let Some(icon) = app.tray_by_id(TRAY_ID) else {
        return Err("there is no tray icon to change".into());
    };
    icon.set_visible(visible).map_err(|e| e.to_string())
}

/// The tooltip, which is where the application walk reports from v0.9.
///
/// The Palette stopped saying it: there it was a row competing with the Bang's
/// own (`docs/tbd/v0.9.md` §10). Here it costs nothing and is where a background
/// job belongs.
pub fn tooltip(indexing: bool) -> String {
    if indexing {
        format!("{DISPLAY_NAME} — indexing applications…")
    } else {
        DISPLAY_NAME.to_string()
    }
}

/// Kept free after a Focus line for " · Awake until turned off", the longest
/// thing `awake::tray_line` says.
const AWAKE_ROOM: usize = 25;

/// A Focus session's tray line: goal, whole minutes left, the last block.
/// None when no session runs. Windows cuts a tooltip at 127 characters, so
/// the goal gives way first.
pub fn focus_status(view: &crate::focus::service::View, block: Option<&str>) -> Option<String> {
    if !view.running {
        return None;
    }
    let tail = match (view.paused, block) {
        (true, _) => " · paused".to_string(),
        (false, Some(label)) => format!(
            " · {} min left · blocked {label}",
            view.remaining_ms.div_ceil(60_000)
        ),
        (false, None) => format!(" · {} min left", view.remaining_ms.div_ceil(60_000)),
    };
    let taken = DISPLAY_NAME.len() + 3 + "Focus: ".len() + units(&tail) + AWAKE_ROOM;
    let goal = cut(&view.goal, 127usize.saturating_sub(taken));
    Some(format!("Focus: {goal}{tail}"))
}

/// UTF-16 units, which is what Windows counts a tooltip in.
fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

/// `text` in at most `room` units, ending in `…` when it lost something.
fn cut(text: &str, room: usize) -> String {
    if units(text) <= room {
        return text.to_string();
    }
    let mut left = room.saturating_sub(1);
    let kept: String = text
        .chars()
        .take_while(|c| match left.checked_sub(c.len_utf16()) {
            Some(rest) => {
                left = rest;
                true
            }
            None => false,
        })
        .collect();
    format!("{kept}…")
}

/// The tray glyph at a third of its opacity: the off beat of a block's flash.
pub fn dimmed(rgba: &[u8]) -> Vec<u8> {
    rgba.chunks_exact(4)
        .flat_map(|p| [p[0], p[1], p[2], p[3] / 3])
        .collect()
}

/// Blink the tray glyph three times: a block, with the bar collapsed to the
/// tray (`docs/verify/v0.16.md` §E.4). Off the calling thread.
pub fn flash(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let (Some(tray), Ok(icon)) = (app.tray_by_id(TRAY_ID), current_icon()) else {
            return;
        };
        let (w, h) = (icon.width(), icon.height());
        let faint = Image::new_owned(dimmed(icon.rgba()), w, h);
        for _ in 0..3 {
            let _ = tray.set_icon(Some(faint.clone()));
            std::thread::sleep(std::time::Duration::from_millis(220));
            let _ = tray.set_icon(Some(icon.clone()));
            std::thread::sleep(std::time::Duration::from_millis(220));
        }
    });
}

/// What the tooltip can say. Three writers on three threads, one line: each
/// sets its own part, so none erases another's (v0.19).
struct Parts {
    indexing: bool,
    focus: Option<String>,
    awake: Option<String>,
}

static PARTS: std::sync::Mutex<Parts> = std::sync::Mutex::new(Parts {
    // The walk is running when the tray is built.
    indexing: true,
    focus: None,
    awake: None,
});

fn text_of(parts: &Parts) -> String {
    let lines: Vec<&str> = [&parts.focus, &parts.awake]
        .into_iter()
        .filter_map(|p| p.as_deref())
        .collect();
    if lines.is_empty() {
        tooltip(parts.indexing)
    } else {
        format!("{DISPLAY_NAME} — {}", lines.join(" · "))
    }
}

/// Change one part and redraw. Two writers can finish out of order, so the
/// text is read again until it stopped changing. The lock is never held over
/// `set_tooltip`, which waits on the main thread. Silent when there is no tray.
fn retell(app: &AppHandle, change: impl FnOnce(&mut Parts)) {
    let read = || text_of(&PARTS.lock().unwrap_or_else(|p| p.into_inner()));
    change(&mut PARTS.lock().unwrap_or_else(|p| p.into_inner()));
    let Some(icon) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let mut text = read();
    loop {
        let _ = icon.set_tooltip(Some(&text));
        let now = read();
        if now == text {
            return;
        }
        text = now;
    }
}

/// A Focus session's line in the tooltip, or none when none runs.
pub fn set_status(app: &AppHandle, status: Option<&str>) {
    retell(app, |p| p.focus = status.map(str::to_string));
}

/// Update the tooltip to match the walk.
pub fn set_indexing(app: &AppHandle, indexing: bool) {
    retell(app, |p| p.indexing = indexing);
}

/// The menu, and the item that is in it only while Awake is on.
struct AwakeItem {
    menu: Menu<tauri::Wry>,
    item: MenuItem<tauri::Wry>,
    shown: std::sync::atomic::AtomicBool,
}

/// Awake's line in the tooltip and its way off in the menu; None = neither.
/// Called from Awake's thread only.
pub fn set_awake(app: &AppHandle, line: Option<&str>) {
    use std::sync::atomic::Ordering::Relaxed;
    retell(app, |p| p.awake = line.map(str::to_string));
    let Some(awake) = app.try_state::<AwakeItem>() else {
        return;
    };
    let changed = match (line.is_some(), awake.shown.load(Relaxed)) {
        // After Open and Settings, above the separator and Quit.
        (true, false) => awake.menu.insert(&awake.item, 2),
        (false, true) => awake.menu.remove(&awake.item),
        _ => return,
    };
    if changed.is_ok() {
        awake.shown.store(line.is_some(), Relaxed);
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(
        app,
        "tray_open",
        format!("Open {DISPLAY_NAME}"),
        true,
        None::<&str>,
    )?;
    let settings = MenuItem::with_id(app, "tray_settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(
        app,
        "tray_quit",
        format!("Quit {DISPLAY_NAME}"),
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &settings,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    app.manage(AwakeItem {
        menu: menu.clone(),
        item: MenuItem::with_id(app, "tray_awake", "Turn off Keep Awake", true, None::<&str>)?,
        shown: false.into(),
    });

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        // The walk is running at this point: the tray says so until it lands.
        .tooltip(tooltip(true))
        .menu(&menu)
        // Windows convention: left-click acts, right-click opens the menu. Left
        // opening the menu instead would leave no cheap way into the Palette when
        // the hotkey is the thing that is broken.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_open" => {
                let bench = app.state::<crate::bench::Bench>();
                crate::window::show(app, &bench);
            }
            "tray_settings" => crate::settings::open(app),
            "tray_awake" => crate::awake::ipc::stop_from_tray(app),
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                let bench = app.state::<crate::bench::Bench>();
                crate::window::show(app, &bench);
            }
        });

    if let Ok(icon) = current_icon() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;

    #[cfg(windows)]
    watch_taskbar_theme(app.clone());

    Ok(())
}

fn current_icon() -> tauri::Result<Image<'static>> {
    let bytes = if taskbar_is_light() {
        TRAY_LIGHT
    } else {
        TRAY_DARK
    };
    Image::from_bytes(bytes)
}

/// Is the *taskbar* light?
///
/// `SystemUsesLightTheme`, not `AppsUseLightTheme` or Tauri's window theme: "Custom"
/// mode lets them disagree, and the notification area follows the system one.
#[cfg(windows)]
fn taskbar_is_light() -> bool {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        RRF_RT_REG_DWORD,
    };

    unsafe {
        let mut key = HKEY::default();
        let opened = RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            None,
            KEY_READ,
            &mut key,
        );
        if opened != ERROR_SUCCESS {
            // The key is absent on Windows Server SKUs with no theme service.
            // Dark is the safer guess: the default taskbar is dark.
            return false;
        }

        let mut value: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        let read = RegGetValueW(
            key,
            PCWSTR::null(),
            w!("SystemUsesLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut std::ffi::c_void),
            Some(&mut size),
        );
        let _ = RegCloseKey(key);

        read == ERROR_SUCCESS && value == 1
    }
}

#[cfg(not(windows))]
fn taskbar_is_light() -> bool {
    false
}

/// Swap the glyph when the system theme changes, without polling.
///
/// Synchronous `RegNotifyChangeKeyValue` blocks this dedicated thread until the key
/// changes; a timer would wake forever, on an app that must cost nothing idle.
/// One-shot notification, so re-armed each iteration.
#[cfg(windows)]
fn watch_taskbar_theme(app: AppHandle) {
    use windows::core::w;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegNotifyChangeKeyValue, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_NOTIFY,
        REG_NOTIFY_CHANGE_LAST_SET,
    };

    std::thread::spawn(move || unsafe {
        let mut key = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            None,
            KEY_NOTIFY,
            &mut key,
        ) != ERROR_SUCCESS
        {
            return;
        }

        loop {
            if RegNotifyChangeKeyValue(key, false, REG_NOTIFY_CHANGE_LAST_SET, None, false)
                != ERROR_SUCCESS
            {
                break;
            }
            if let (Some(tray), Ok(icon)) = (app.tray_by_id(TRAY_ID), current_icon()) {
                let _ = tray.set_icon(Some(icon));
            }
        }

        let _ = RegCloseKey(key);
    });
}

/// Re-register the login entry against the *current* executable path.
///
/// An update can strand `Run` at a dead path, failing silently at boot (tesseract).
/// No getter for the stored target, so idempotent `enable()` is the comparison.
/// Only when `is_enabled()`, which honours `StartupApproved`: never re-enables.
#[cfg(not(debug_assertions))]
pub fn self_heal_autostart(app: &AppHandle) {
    use tauri_plugin_autostart::ManagerExt;

    let manager = app.autolaunch();
    match manager.is_enabled() {
        Ok(true) => {
            if let Err(e) = manager.enable() {
                eprintln!("[takyon] could not refresh the autostart entry: {e}");
            }
        }
        Ok(false) => {}
        Err(e) => eprintln!("[takyon] could not read the autostart entry: {e}"),
    }
}

/// Never in a dev build. A debug binary that registers itself points the `Run` key
/// at `target\debug\`, which then launches a dev build every login and survives
/// uninstalling the real app.
#[cfg(debug_assertions)]
pub fn self_heal_autostart(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    /// The tooltip names the product first: it is what a person hovers to find
    /// out what this icon is, and the walk is the second half of the sentence.
    #[test]
    fn v0_9_the_tooltip_says_when_the_walk_is_running() {
        let busy = super::tooltip(true);
        assert!(busy.starts_with(super::DISPLAY_NAME));
        assert!(busy.contains("indexing applications"));
        assert_eq!(super::tooltip(false), super::DISPLAY_NAME);
    }

    use super::*;

    fn view(goal: &str, remaining_ms: u64, paused: bool) -> crate::focus::service::View {
        crate::focus::service::View {
            running: true,
            goal: goal.into(),
            remaining_ms,
            paused,
            ..Default::default()
        }
    }

    #[test]
    fn v0_16_the_tray_line_counts_down_and_names_the_last_block() {
        assert_eq!(
            focus_status(&view("Write report", 22 * 60_000 + 5, false), None).as_deref(),
            Some("Focus: Write report · 23 min left")
        );
        assert_eq!(
            focus_status(&view("Write report", 60_000, false), Some("Discord")).as_deref(),
            Some("Focus: Write report · 1 min left · blocked Discord")
        );
        assert_eq!(
            focus_status(&view("Write report", 60_000, true), Some("Discord")).as_deref(),
            Some("Focus: Write report · paused")
        );
        assert_eq!(focus_status(&Default::default(), None), None);
    }

    /// Windows cuts a tooltip at 127 characters; the goal shortens, the
    /// countdown and block line stay whole.
    #[test]
    fn v0_16_a_long_goal_gives_way_to_the_countdown() {
        let line = focus_status(&view(&"a".repeat(300), 60_000, false), Some("Discord")).unwrap();
        assert!(line.ends_with("· 1 min left · blocked Discord"), "{line}");
        assert!(
            DISPLAY_NAME.len() + 3 + line.chars().count() <= 127,
            "{}",
            line.len()
        );
    }

    /// Neither Focus's line nor the walk's end may erase Awake's, and all of it
    /// fits Windows' 127 characters.
    #[test]
    fn v0_19_the_tooltip_carries_focus_and_awake_together() {
        let mut parts = Parts {
            indexing: true,
            focus: focus_status(&view(&"🎯".repeat(300), 60_000, false), Some("Discord")),
            awake: Some("Awake until turned off".into()),
        };
        let both = text_of(&parts);
        assert!(
            both.ends_with("blocked Discord · Awake until turned off"),
            "{both}"
        );
        assert!(units(&both) <= 127, "{}", units(&both));
        parts.focus = None;
        assert_eq!(text_of(&parts), "Takyon — Awake until turned off");
        parts.awake = None;
        assert_eq!(text_of(&parts), tooltip(true));
    }

    #[test]
    fn v0_16_the_flash_dims_alpha_and_keeps_colour() {
        assert_eq!(
            dimmed(&[10, 20, 30, 255, 1, 2, 3, 0]),
            [10, 20, 30, 85, 1, 2, 3, 0]
        );
    }

    /// Both polarities have to exist and be real PNGs. They are generated by
    /// `bun run --cwd brand build`, so the failure this catches is someone running
    /// `tauri icon`, which overwrites the generated set with Tauri's default
    /// artwork and drops the tray pair entirely.
    #[test]
    fn v0_1_both_tray_polarities_are_embedded_pngs() {
        const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G'];
        assert!(
            TRAY_DARK.starts_with(PNG_MAGIC),
            "tray-dark.png is not a PNG"
        );
        assert!(
            TRAY_LIGHT.starts_with(PNG_MAGIC),
            "tray-light.png is not a PNG"
        );
        assert_ne!(
            TRAY_DARK, TRAY_LIGHT,
            "the two polarities are identical; one taskbar theme will show nothing"
        );
    }

    /// Reading the theme must not panic or hang, whatever the machine's registry
    /// looks like. It runs during startup, inside the 500 ms budget.
    #[test]
    fn v0_1_reading_the_taskbar_theme_always_answers() {
        let _ = taskbar_is_light();
    }
}
