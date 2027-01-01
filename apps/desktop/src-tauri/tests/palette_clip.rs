//! `window::clip` against a real Win32 window (v0.20): the cut part is not
//! there to click, and lifting the cut brings it back.

#![cfg(windows)]

use takyon_lib::window::clip;
use windows::core::w;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Gdi::{GetWindowRgnBox, GDI_REGION_TYPE, RGN_ERROR, SIMPLEREGION};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, WINDOW_EX_STYLE, WS_POPUP,
};

fn region(hwnd: HWND) -> (GDI_REGION_TYPE, i32) {
    let mut r = RECT::default();
    let kind = unsafe { GetWindowRgnBox(hwnd, &mut r) };
    (kind, r.bottom)
}

#[test]
fn v0_20_a_clip_cuts_the_height_and_can_be_moved_and_lifted() {
    // Never shown.
    let hwnd = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            w!("takyon-clip-test"),
            WS_POPUP,
            0,
            0,
            640,
            601,
            None,
            None,
            None,
            None,
        )
    }
    .unwrap();

    assert!(clip(hwnd, Some(68)));
    assert_eq!(region(hwnd), (SIMPLEREGION, 68));
    assert!(clip(hwnd, Some(155)), "a longer list");
    assert_eq!(region(hwnd), (SIMPLEREGION, 155));
    assert!(clip(hwnd, None));
    assert_eq!(region(hwnd).0, RGN_ERROR, "no region left = all of it");

    unsafe { DestroyWindow(hwnd) }.unwrap();
    assert!(!clip(hwnd, Some(68)), "a window that is gone refuses");
}
