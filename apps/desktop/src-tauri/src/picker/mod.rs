//! The color picker (v0.19): a hotkey or the **Pick Color** Command freezes the
//! screen, a loupe follows the cursor, and a click copies the pixel under it.
//!
//! Windows only. `color`, `geometry` and `session` are pure and hold every
//! decision; `surface`, `panel`, `overlay` and `note` are the Win32 half. One
//! pick is one thread, which owns both of its windows and the picture of the
//! screen, and frees all three before it ends. Nothing runs between picks.
//! Design and limits: ADR-0043.

pub mod color;
pub mod geometry;
pub mod hotkey;
pub mod ipc;
#[cfg(windows)]
pub mod note;
#[cfg(windows)]
pub mod overlay;
#[cfg(windows)]
pub mod panel;
pub mod session;
#[cfg(windows)]
pub mod surface;

#[cfg(windows)]
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

use tauri::AppHandle;

use crate::sources::commands::CommandId;

/// Whether this target can pick at all. Gates the Command, the hotkey and the
/// Settings rows, so nothing is offered that can only refuse.
pub const SUPPORTED: bool = cfg!(windows);

/// `Ok` where picking works, else why not, in words.
pub fn available() -> Result<(), String> {
    if SUPPORTED {
        Ok(())
    } else {
        Err("Picking a color is only available on Windows for now.".into())
    }
}

/// Is this activation the Pick Color Command?
pub fn claims(entry_id: &str, action_id: &str) -> bool {
    SUPPORTED
        && action_id == crate::actions::OPEN_COMMAND.as_str()
        && CommandId::from_entry(&crate::entry::EntryId(entry_id.into()))
            == Some(CommandId::PickColor)
}

/// Whether a pick is under way. One at a time: a second would photograph the
/// first one's loupe.
#[cfg(windows)]
static OPEN: AtomicBool = AtomicBool::new(false);

/// Held for one pick. Released on every way out, a panic included.
#[cfg(windows)]
struct Slot;

#[cfg(windows)]
impl Slot {
    fn take() -> Option<Slot> {
        (!OPEN.swap(true, SeqCst)).then_some(Slot)
    }
}

#[cfg(windows)]
impl Drop for Slot {
    fn drop(&mut self) {
        OPEN.store(false, SeqCst);
    }
}

/// What asked for the pick.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Origin {
    Hotkey,
    /// The Palette is up and in front. It has to be gone from the picture.
    Command,
}

/// Start a pick on its own thread and return. A second while one is open does
/// nothing.
#[cfg(windows)]
pub fn start(app: &AppHandle, origin: Origin) {
    let Some(slot) = Slot::take() else { return };
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("color-picker".into())
        .spawn(move || pick(&app, origin, slot));
    if let Err(e) = spawned {
        eprintln!("[takyon] the color picker could not start: {e}");
    }
}

#[cfg(not(windows))]
pub fn start(_app: &AppHandle, _origin: Origin) {}

#[cfg(windows)]
fn pick(app: &AppHandle, origin: Origin, slot: Slot) {
    use std::sync::Arc;
    use tauri::Manager;

    let _physical = surface::PhysicalPixels::on_this_thread();
    note::dismiss();
    let format = ipc::format(&app.state::<Arc<crate::prefs::Prefs>>());

    let outcome = {
        let palette = (origin == Origin::Command).then(|| imp::Unseen::new(app));
        let leave = palette.as_ref().map(|p| || p.leave(app));
        overlay::run(format, leave)
        // `palette` ends here, after the picture is taken.
    };
    let (text, swatch, at) = match outcome {
        Ok(None) => return,
        Ok(Some(picked)) => {
            let text = format.write(picked.colour);
            return imp::copy(&text, picked, slot);
        }
        Err(e) => (
            format!("No color was picked: {e}."),
            None,
            overlay::cursor(),
        ),
    };
    imp::tell(note::Note::new(), &text, swatch, at, slot);
}

#[cfg(windows)]
mod imp {
    use super::{color, geometry, note, overlay, surface, Slot};
    use tauri::AppHandle;
    use windows::core::BOOL;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
    use windows::Win32::UI::WindowsAndMessaging::{
        IsWindowVisible, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
    };

    /// The Palette, kept out of screen captures and hidden without a fade until
    /// dropped. Hiding alone is not enough: Windows can still be fading it when
    /// the picture is taken, and a ghost would be picked as a colour.
    pub struct Unseen(Option<isize>);

    impl Unseen {
        pub fn new(app: &AppHandle) -> Unseen {
            let hwnd = crate::window::palette(app)
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0 as isize);
            if let Some(hwnd) = hwnd {
                set(hwnd, true);
            }
            Unseen(hwnd)
        }

        /// Hide it, and return once the screen no longer shows it.
        pub fn leave(&self, app: &AppHandle) {
            crate::window::hide(app, "color picker");
            if let Some(hwnd) = self.0 {
                // `hide` is a message to the main thread. Half a second is a
                // main thread that is stuck; the capture exclusion still holds.
                for _ in 0..50 {
                    if !unsafe { IsWindowVisible(HWND(hwnd as *mut _)) }.as_bool() {
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            }
            surface::settle();
        }
    }

    impl Drop for Unseen {
        fn drop(&mut self) {
            if let Some(hwnd) = self.0 {
                set(hwnd, false);
            }
        }
    }

    fn set(hwnd: isize, unseen: bool) {
        let hwnd = HWND(hwnd as *mut _);
        let still = BOOL::from(unseen);
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_TRANSITIONS_FORCEDISABLED,
                &still as *const BOOL as *const _,
                std::mem::size_of::<BOOL>() as u32,
            );
            let affinity = if unseen {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            let _ = SetWindowDisplayAffinity(hwnd, affinity);
        }
    }

    /// Copy, then say what happened. The note owns the clipboard write, so it is
    /// made first and shown second.
    pub fn copy(text: &str, picked: overlay::Picked, slot: Slot) {
        let clipboard = crate::clips::os::host();
        let note = note::Note::new();
        let written = match &note {
            Ok(note) => clipboard.write_text_as(note.hwnd(), text),
            Err(_) => clipboard.write_text(text),
        };
        let (words, swatch) = said(text, picked.colour, written);
        tell(note, &words, swatch, picked.at, slot);
    }

    /// What the note says about a write, and its swatch when it worked.
    pub fn said(
        text: &str,
        colour: color::Rgb,
        written: Result<(), String>,
    ) -> (String, Option<color::Rgb>) {
        match written {
            Ok(()) => (format!("Copied {text}"), Some(colour)),
            Err(e) => (format!("{text} was not copied: {e}."), None),
        }
    }

    pub fn tell(
        note: Result<note::Note, String>,
        words: &str,
        swatch: Option<color::Rgb>,
        at: geometry::Point,
        slot: Slot,
    ) {
        let note = match note {
            Ok(note) => note,
            Err(e) => return eprintln!("[takyon] {words} ({e})"),
        };
        let shown = note.show(words, swatch, at);
        // The next pick may start while this one's note is up, and closes it.
        drop(slot);
        if shown {
            note.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn v0_19_a_second_pick_waits_for_the_first_to_end() {
        let first = Slot::take().expect("nothing open");
        assert!(Slot::take().is_none(), "two pickers at once");
        drop(first);
        assert!(Slot::take().is_some());
    }

    #[test]
    fn v0_19_only_the_pick_color_command_is_claimed() {
        let open = crate::actions::OPEN_COMMAND.as_str();
        assert_eq!(claims("command:pick-color", open), SUPPORTED);
        assert!(!claims("command:pick-color", "open"));
        assert!(!claims("command:clipboard-history", open));
        assert_eq!(available().is_ok(), SUPPORTED);
    }

    #[cfg(windows)]
    #[test]
    fn v0_19_a_failed_write_names_the_colour_and_the_reason() {
        let c = color::Rgb {
            r: 255,
            g: 136,
            b: 0,
        };
        assert_eq!(
            imp::said("#ff8800", c, Ok(())),
            ("Copied #ff8800".into(), Some(c))
        );
        let (words, swatch) = imp::said("#ff8800", c, Err("the clipboard is busy".into()));
        assert_eq!(words, "#ff8800 was not copied: the clipboard is busy.");
        assert_eq!(swatch, None, "a failure must not look like a copy");
    }
}
