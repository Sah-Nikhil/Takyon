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
#[cfg(windows)]
pub mod note;
#[cfg(windows)]
pub mod overlay;
#[cfg(windows)]
pub mod panel;
pub mod session;
#[cfg(windows)]
pub mod surface;
