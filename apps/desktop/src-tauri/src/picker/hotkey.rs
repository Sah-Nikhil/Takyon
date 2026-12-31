//! The picker's own shortcut, beside the one that opens the Palette.
//!
//! Registered through the same plugin but after it, on another thread, and
//! never reported in a dialog: PowerToys Color Picker holds the default on many
//! machines, and the Command works without it. Settings says why inline.

use std::sync::Mutex;

use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::prefs::{self, Prefs};

/// PowerToys Color Picker's own default, on purpose: it is the chord people
/// already know for this.
pub const DEFAULT: &str = "Win+Shift+C";
/// Stored when the user wants no shortcut.
pub const OFF: &str = "off";
/// What Settings offers, in order, before Off.
pub const CHOICES: [&str; 4] = [DEFAULT, "Win+Alt+C", "Ctrl+Alt+C", "Ctrl+Alt+Shift+C"];

/// The chord chosen, and whether Windows gave it to us.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Status {
    /// One of [`CHOICES`], or [`OFF`].
    pub choice: String,
    pub registered: bool,
    pub error: Option<String>,
}

pub struct State(Mutex<Status>);

/// One change of binding at a time: two that both read the same old chord would
/// leave one bound that Settings cannot name. Never taken on the main thread,
/// which registering waits for.
static BINDING: Mutex<()> = Mutex::new(());

impl State {
    pub fn new(prefs: &Prefs) -> State {
        State(Mutex::new(Status {
            choice: stored(prefs.get(prefs::PICKER_HOTKEY).as_deref()),
            registered: false,
            error: None,
        }))
    }

    pub fn get(&self) -> Status {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn set(&self, status: Status) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = status;
    }
}

/// The stored choice. Anything not offered falls back to the default.
pub fn stored(value: Option<&str>) -> String {
    match value {
        Some(OFF) => OFF.into(),
        Some(v) if CHOICES.contains(&v) => v.into(),
        _ => DEFAULT.into(),
    }
}

/// The plugin spells the Windows key `Super`; Windows users call it Win.
fn shortcut(choice: &str) -> Option<Shortcut> {
    choice.replace("Win+", "Super+").parse().ok()
}

/// Register the stored choice, on its own thread: the plugin hands the call to
/// the main thread, which is still starting. `State` must be managed already.
pub fn start(app: &AppHandle) {
    if !super::SUPPORTED {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let _one = BINDING.lock().unwrap_or_else(|e| e.into_inner());
        let state = app.state::<State>();
        let choice = state.get().choice;
        // Settings may have been quicker.
        if state.get().registered {
            return;
        }
        if choice == OFF {
            return;
        }
        let error = register(&app, &choice).err();
        state.set(Status {
            choice,
            registered: error.is_none(),
            error,
        });
    });
}

fn register(app: &AppHandle, choice: &str) -> Result<(), String> {
    let shortcut = shortcut(choice).ok_or_else(|| format!("{choice} is not a valid shortcut"))?;
    app.global_shortcut()
        .on_shortcut(shortcut, |app, _, event| {
            // Fires on the way up as well.
            if event.state() == ShortcutState::Pressed {
                super::start(app, super::Origin::Hotkey);
            }
        })
        .map_err(|e| explain(choice, &e.to_string()))
}

/// Why a chord was refused. Unknown errors pass through, quotable.
pub fn explain(choice: &str, err: &str) -> String {
    if !err.to_lowercase().contains("already registered") {
        return format!("{choice} could not be bound: {err}.");
    }
    let usual = if choice == DEFAULT {
        " PowerToys Color Picker uses it by default."
    } else {
        ""
    };
    format!("Another application is already holding {choice}.{usual}")
}

/// Switch to `choice` and remember it. A refused chord changes nothing: the
/// answer is the old choice, with the reason.
pub fn rebind(app: &AppHandle, choice: &str, prefs: &Prefs) -> Result<Status, String> {
    if choice != OFF && !CHOICES.contains(&choice) {
        return Err(format!("{choice} is not one of the offered shortcuts"));
    }
    let _one = BINDING.lock().unwrap_or_else(|e| e.into_inner());
    let state = app.state::<State>();
    let old = state.get();
    if choice == old.choice && old.registered {
        return Ok(old);
    }
    // New first, old second: nothing is given up until the new one is held.
    if choice != OFF {
        if let Err(e) = register(app, choice) {
            return Ok(refused(old, choice, e));
        }
    }
    if old.registered {
        if let Some(chord) = shortcut(&old.choice) {
            let _ = app.global_shortcut().unregister(chord);
        }
    }
    let status = Status {
        choice: choice.into(),
        registered: choice != OFF,
        error: None,
    };
    state.set(status.clone());
    prefs
        .set(prefs::PICKER_HOTKEY, choice)
        .map_err(|e| format!("the shortcut could not be saved: {e}"))?;
    Ok(status)
}

/// What stands after `choice` was refused: `old`, saying what is still bound.
fn refused(old: Status, choice: &str, why: String) -> Status {
    let tail = match (old.registered, old.choice.as_str()) {
        (true, kept) => format!(" Kept {kept}."),
        // Refused again on the chord already chosen: the reason is enough.
        (false, same) if same == choice => String::new(),
        (false, _) => " No shortcut is bound.".into(),
    };
    Status {
        error: Some(format!("{why}{tail}")),
        ..old
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v0_19_every_offered_chord_parses_and_none_opens_the_palette() {
        for choice in CHOICES {
            let chord = shortcut(choice).unwrap_or_else(|| panic!("{choice} does not parse"));
            for palette in crate::hotkey::CHOICES {
                assert_ne!(chord, palette.parse().unwrap(), "{choice} is taken by us");
            }
        }
        assert!(shortcut(OFF).is_none());
    }

    #[test]
    fn v0_19_an_unknown_stored_choice_is_the_default_and_off_stays_off() {
        assert_eq!(stored(None), DEFAULT);
        assert_eq!(stored(Some("Ctrl+Alt+C")), "Ctrl+Alt+C");
        assert_eq!(stored(Some("Ctrl+Nonsense")), DEFAULT);
        assert_eq!(stored(Some(OFF)), OFF);
    }

    /// The plugin's real wording, so a change there turns this red.
    #[test]
    fn v0_19_a_taken_default_names_powertoys() {
        let chord = shortcut(DEFAULT).unwrap();
        let raw = format!("HotKey already registered: {chord:?}");
        let said = explain(DEFAULT, &raw);
        assert!(said.contains("already holding Win+Shift+C"), "{said}");
        assert!(said.contains("PowerToys"));
        assert!(!explain("Ctrl+Alt+C", &raw).contains("PowerToys"));
        assert!(explain(DEFAULT, "Access denied").contains("Access denied"));
    }

    #[test]
    fn v0_19_a_refused_chord_says_what_is_still_bound() {
        let old = |registered| Status {
            choice: DEFAULT.into(),
            registered,
            error: None,
        };
        let kept = refused(old(true), "Ctrl+Alt+C", "Taken.".into());
        assert_eq!(kept.error.as_deref(), Some("Taken. Kept Win+Shift+C."));
        assert!(kept.registered);
        let none = refused(old(false), "Ctrl+Alt+C", "Taken.".into());
        assert_eq!(none.error.as_deref(), Some("Taken. No shortcut is bound."));
        let same = refused(old(false), DEFAULT, "Taken.".into());
        assert_eq!(same.error.as_deref(), Some("Taken."));
    }
}
