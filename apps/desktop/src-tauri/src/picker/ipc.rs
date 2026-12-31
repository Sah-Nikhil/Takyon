//! The color picker's Settings commands.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, State};

use super::color::Format;
use super::hotkey::{self, Status};
use crate::prefs::{self, Prefs};

/// `PickerSettings` in `packages/shared/src/ipc.ts`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickerSettings {
    /// False hides the whole group: there is nothing here to set.
    pub supported: bool,
    /// One of `hotkeys`, or `"off"`.
    pub hotkey: String,
    pub hotkeys: Vec<&'static str>,
    pub registered: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub format: &'static str,
}

fn settings(prefs: &Prefs, status: Status) -> PickerSettings {
    PickerSettings {
        supported: super::SUPPORTED,
        hotkey: status.choice,
        hotkeys: hotkey::CHOICES.to_vec(),
        registered: status.registered,
        error: status.error,
        format: format(prefs).as_str(),
    }
}

/// The stored format. Anything unrecognised is the default, hex.
pub fn format(prefs: &Prefs) -> Format {
    prefs
        .get(prefs::PICKER_FORMAT)
        .and_then(|v| Format::parse(&v))
        .unwrap_or_default()
}

#[tauri::command]
pub fn picker_settings(
    prefs: State<'_, Arc<Prefs>>,
    status: State<'_, hotkey::State>,
) -> PickerSettings {
    settings(&prefs, status.get())
}

/// Which format the next pick copies.
#[tauri::command]
pub fn set_picker_format(value: String, prefs: State<'_, Arc<Prefs>>) -> Result<(), String> {
    let format = Format::parse(&value).ok_or_else(|| format!("{value} is not a color format"))?;
    prefs
        .set(prefs::PICKER_FORMAT, format.as_str())
        .map_err(|e| e.to_string())
}

/// Rebind or switch off the shortcut. Returns what is true afterwards.
///
/// `async`: registering waits on the main thread, where a plain command runs.
#[tauri::command(async)]
pub fn set_picker_hotkey(
    app: AppHandle,
    choice: String,
    prefs: State<'_, Arc<Prefs>>,
) -> Result<PickerSettings, String> {
    let status = hotkey::rebind(&app, &choice, &prefs)?;
    Ok(settings(&prefs, status))
}
