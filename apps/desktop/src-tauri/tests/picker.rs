//! The color picker against real Win32 (v0.19): the captured pixel is the one a
//! window painted, and the overlay ends the way it should.
//!
//! Synthesises no input. The capture tests paint small windows that never take
//! focus. The overlay covers every monitor, so it runs on a desktop of its own,
//! which is never shown, and is sent the window messages input would become.
//! What that leaves is a real mouse over a real screen: `docs/verify/`
//! `v0.19-color-picker.md`.

#![cfg(windows)]

use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use takyon_lib::picker::color::{Format, Rgb};
use takyon_lib::picker::geometry::{Point, Rect};
use takyon_lib::picker::note::{self, Note};
use takyon_lib::picker::overlay::{self, Picked};
use takyon_lib::picker::surface::{settle, Bitmap, PhysicalPixels, Shot};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, GENERIC_ALL, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, CreateSolidBrush, DeleteObject, EndPaint, FillRect, UpdateWindow, PAINTSTRUCT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, CreateDesktopW, SetThreadDesktop, DESKTOP_CONTROL_FLAGS, HDESK,
};
use windows::Win32::System::Threading::{GetCurrentProcess, GetGuiResources, GR_GDIOBJECTS};
use windows::Win32::UI::Input::KeyboardAndMouse::GetActiveWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, FindWindowW, IsWindow,
    IsWindowVisible, PeekMessageW, PostMessageW, RegisterClassW, SetWindowDisplayAffinity,
    SystemParametersInfoW, MSG, PM_REMOVE, SPI_GETWORKAREA, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    WDA_EXCLUDEFROMCAPTURE, WM_ACTIVATE, WM_CAPTURECHANGED, WM_DISPLAYCHANGE, WM_KEYDOWN, WM_KEYUP,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_PAINT, WM_RBUTTONDOWN, WM_RBUTTONUP, WNDCLASSW,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP, WS_VISIBLE,
};

const SIZE: i32 = 48;
const LEFT: Rgb = Rgb {
    r: 0x12,
    g: 0xab,
    b: 0xfe,
};
const RIGHT: Rgb = Rgb {
    r: 0xe1,
    g: 0x07,
    b: 0x5d,
};

/// One at a time: the capture tests share a corner of the screen, and a note
/// closes any other note.
fn alone() -> MutexGuard<'static, ()> {
    static ONE: Mutex<()> = Mutex::new(());
    ONE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Left half one colour, right half another, so an off-by-one shows.
unsafe extern "system" fn two_tone(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if msg != WM_PAINT {
        return unsafe { DefWindowProcW(hwnd, msg, wp, lp) };
    }
    unsafe {
        let mut ps = PAINTSTRUCT::default();
        let dc = BeginPaint(hwnd, &mut ps);
        for (c, left) in [(LEFT, 0), (RIGHT, SIZE / 2)] {
            let bgr = u32::from(c.b) << 16 | u32::from(c.g) << 8 | u32::from(c.r);
            let brush = CreateSolidBrush(COLORREF(bgr));
            let half = RECT {
                left,
                top: 0,
                right: left + SIZE / 2,
                bottom: SIZE,
            };
            FillRect(dc, &half, brush);
            let _ = DeleteObject(brush.into());
        }
        let _ = EndPaint(hwnd, &ps);
    }
    LRESULT(0)
}

/// A painted square, topmost, never active, gone when dropped.
struct Square(HWND);

impl Square {
    fn at(p: Point) -> Square {
        unsafe {
            let instance = GetModuleHandleW(PCWSTR::null()).unwrap();
            let class = w!("TakyonPickerTest");
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(two_tone),
                hInstance: instance.into(),
                lpszClassName: class,
                ..Default::default()
            });
            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                class,
                w!("takyon-picker-test"),
                WS_POPUP | WS_VISIBLE,
                p.x,
                p.y,
                SIZE,
                SIZE,
                None,
                None,
                Some(instance.into()),
                None,
            )
            .unwrap();
            let _ = UpdateWindow(hwnd);
            let square = Square(hwnd);
            pump();
            settle();
            square
        }
    }
}

impl Drop for Square {
    fn drop(&mut self) {
        let _ = unsafe { DestroyWindow(self.0) };
    }
}

fn pump() {
    let mut msg = MSG::default();
    while unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE) }.as_bool() {
        unsafe { DispatchMessageW(&msg) };
    }
}

fn work_area() -> Rect {
    let mut r = RECT::default();
    unsafe {
        SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            Some(&mut r as *mut RECT as *mut _),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .unwrap();
    }
    Rect {
        x: r.left,
        y: r.top,
        w: r.right - r.left,
        h: r.bottom - r.top,
    }
}

fn read(shot: &Shot, p: Point) -> Option<Rgb> {
    shot.pixel(shot.screen.to_shot(p))
}

/// Two opposite corners of the desktop: the edges, and whatever scale the
/// monitor has, because the window and the capture both count real pixels.
#[test]
fn v0_19_a_captured_pixel_is_the_colour_the_window_painted() {
    let _alone = alone();
    let _physical = PhysicalPixels::on_this_thread();
    let area = work_area();
    let corners = [
        Point {
            x: area.x,
            y: area.y,
        },
        Point {
            x: area.x + area.w - SIZE,
            y: area.y + area.h - SIZE,
        },
    ];
    for at in corners {
        let _square = Square::at(at);
        let shot = Shot::take().unwrap();
        let on = |x: i32, y: i32| {
            read(
                &shot,
                Point {
                    x: at.x + x,
                    y: at.y + y,
                },
            )
        };
        for y in [0, SIZE - 1] {
            assert_eq!(on(0, y), Some(LEFT), "{at:?} left edge");
            assert_eq!(on(SIZE / 2 - 1, y), Some(LEFT), "{at:?} last left pixel");
            assert_eq!(on(SIZE / 2, y), Some(RIGHT), "{at:?} first right pixel");
            assert_eq!(on(SIZE - 1, y), Some(RIGHT), "{at:?} right edge");
        }
    }
}

/// What keeps the Palette out of the picture even while Windows fades it.
#[test]
fn v0_19_a_window_excluded_from_capture_is_not_in_the_picture() {
    let _alone = alone();
    let _physical = PhysicalPixels::on_this_thread();
    let area = work_area();
    let at = Point {
        x: area.x,
        y: area.y,
    };
    let below = Square::at(at);
    // Shifted by half: its left colour covers the lower one's right.
    let above = Square::at(Point {
        x: at.x + SIZE / 2,
        y: at.y,
    });
    let seam = Point {
        x: at.x + SIZE / 2,
        y: at.y + 5,
    };
    assert_eq!(read(&Shot::take().unwrap(), seam), Some(LEFT), "control");

    unsafe { SetWindowDisplayAffinity(above.0, WDA_EXCLUDEFROMCAPTURE) }.unwrap();
    settle();
    assert_eq!(read(&Shot::take().unwrap(), seam), Some(RIGHT));
    drop((above, below));
}

/// Shown without activation, closed by the next pick, and gone from the screen
/// before that pick could photograph it.
#[test]
fn v0_19_the_note_takes_no_focus_and_the_next_pick_closes_it() {
    let _alone = alone();
    let (tx, rx) = std::sync::mpsc::channel();
    let shown = std::thread::spawn(move || {
        let _physical = PhysicalPixels::on_this_thread();
        let before = unsafe { GetActiveWindow() };
        let note = Note::new().unwrap();
        assert!(note.show("Copied #12abfe", Some(LEFT), Point { x: 0, y: 0 }));
        assert_eq!(unsafe { GetActiveWindow() }, before, "the note took focus");
        tx.send(note.hwnd()).unwrap();
        note.wait();
    });
    let hwnd = HWND(rx.recv().unwrap() as *mut _);
    assert!(unsafe { IsWindowVisible(hwnd) }.as_bool());
    note::dismiss();
    assert!(!unsafe { IsWindow(Some(hwnd)) }.as_bool());
    shown.join().unwrap();
}

/// A desktop nobody sees, on which full-screen windows bother no one.
struct Offstage(HDESK);

impl Offstage {
    fn new() -> Offstage {
        let name = format!("takyon-picker-{}\0", std::process::id());
        let name: Vec<u16> = name.encode_utf16().collect();
        let desktop = unsafe {
            CreateDesktopW(
                PCWSTR(name.as_ptr()),
                PCWSTR::null(),
                None,
                DESKTOP_CONTROL_FLAGS(0),
                GENERIC_ALL.0,
                None,
            )
        };
        Offstage(desktop.unwrap())
    }

    /// For a new thread: move onto this desktop.
    fn join(&self) -> impl Fn() + Copy + Send {
        let desktop = self.0 .0 as isize;
        move || unsafe { SetThreadDesktop(HDESK(desktop as *mut _)) }.unwrap()
    }

    /// Run the picker there while `act` posts messages to its window.
    fn pick(&self, act: impl FnOnce(HWND) + Send) -> Option<Picked> {
        let join = self.join();
        std::thread::scope(|s| {
            let picker = s.spawn(move || {
                join();
                let _physical = PhysicalPixels::on_this_thread();
                overlay::run_over(Format::Hex, None::<fn()>, || Ok(screen()))
            });
            let hand = s.spawn(move || {
                join();
                // Else Windows scales the posted coordinates for this thread.
                let _physical = PhysicalPixels::on_this_thread();
                let hwnd = opened();
                act(hwnd);
                hwnd.0 as isize
            });
            let picked = picker.join().unwrap().unwrap();
            let hwnd = HWND(hand.join().unwrap() as *mut _);
            // Left over, it would sit on top of everything.
            let left = unsafe { IsWindow(Some(hwnd)) }.as_bool();
            assert!(!left, "the overlay outlived the pick");
            picked
        })
    }
}

impl Drop for Offstage {
    fn drop(&mut self) {
        let _ = unsafe { CloseDesktop(self.0) };
    }
}

/// Monitors to the left of and above the primary, so both origins are negative.
/// Red and green name the pixel's own place in the picture.
fn screen() -> Shot {
    let (w, h) = (200, 150);
    let mut b = Bitmap::new(w, h).unwrap();
    for (i, p) in b.pixels_mut().iter_mut().enumerate() {
        *p = (i as u32 % 200) << 16 | (i as u32 / 200) << 8 | 0x55;
    }
    let at = Rect {
        x: -120,
        y: -70,
        w,
        h,
    };
    Shot::of(at, b)
}

/// The overlay, once it is on screen.
fn opened() -> HWND {
    for _ in 0..500 {
        if let Ok(hwnd) = unsafe { FindWindowW(w!("TakyonColorPicker"), None) } {
            if unsafe { IsWindowVisible(hwnd) }.as_bool() {
                // Past the last step before its loop.
                std::thread::sleep(Duration::from_millis(50));
                return hwnd;
            }
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("the overlay never opened");
}

fn post(hwnd: HWND, msg: u32, wp: usize, lp: isize) {
    unsafe { PostMessageW(Some(hwnd), msg, WPARAM(wp), LPARAM(lp)) }.unwrap();
}

/// A key press's lParam, fresh or auto-repeated.
const FRESH: isize = 1;
const HELD: isize = 1 | 1 << 30;
const ENTER: usize = 0x0d;
const ESCAPE: usize = 0x1b;

#[test]
fn v0_19_a_click_picks_the_clicked_pixel_once_the_button_is_up() {
    let _alone = alone();
    let (x, y) = (40, 30);
    let picked = Offstage::new().pick(|hwnd| {
        post(hwnd, WM_LBUTTONDOWN, 1, (y << 16 | x) as isize);
        std::thread::sleep(Duration::from_millis(100));
        let still_there = unsafe { IsWindowVisible(hwnd) }.as_bool();
        post(hwnd, WM_LBUTTONUP, 0, (y << 16 | x) as isize);
        assert!(
            still_there,
            "closed on the press: the release leaks through"
        );
    });
    // The clicked pixel's own colour, and shot space back in screen space.
    let want = Picked {
        colour: Rgb {
            r: 40,
            g: 30,
            b: 0x55,
        },
        at: Point { x: -80, y: -40 },
    };
    assert_eq!(picked, Some(want));
}

/// A desktop that is not the one in use, which is what a UAC prompt or the lock
/// screen makes of ours: refused in words, and no overlay left behind.
#[test]
fn v0_19_a_screen_windows_will_not_share_is_an_error_not_a_black_picture() {
    let _alone = alone();
    let stage = Offstage::new();
    let join = stage.join();
    std::thread::scope(|s| {
        s.spawn(move || {
            join();
            let _physical = PhysicalPixels::on_this_thread();
            let refused = overlay::run(Format::Hex, None::<fn()>).unwrap_err();
            assert!(refused.contains("would not share the screen"), "{refused}");
            assert!(unsafe { FindWindowW(w!("TakyonColorPicker"), None) }.is_err());
        });
    });
}

#[test]
fn v0_19_every_way_out_closes_the_overlay_without_a_pick() {
    let _alone = alone();
    let stage = Offstage::new();
    type Act = fn(HWND);
    let ways: [(&str, Act); 5] = [
        ("Esc", |h| {
            post(h, WM_KEYDOWN, ESCAPE, FRESH);
            post(h, WM_KEYUP, ESCAPE, HELD);
        }),
        ("right click", |h| {
            post(h, WM_RBUTTONDOWN, 2, 0);
            post(h, WM_RBUTTONUP, 0, 0);
        }),
        ("a press whose release went elsewhere", |h| {
            post(h, WM_LBUTTONDOWN, 1, 0);
            post(h, WM_CAPTURECHANGED, 0, 0);
        }),
        ("a display change", |h| post(h, WM_DISPLAYCHANGE, 32, 0)),
        ("another window in front", |h| post(h, WM_ACTIVATE, 0, 0)),
    ];
    for (how, act) in ways {
        let start = std::time::Instant::now();
        assert_eq!(stage.pick(act), None, "{how}");
        // The idle timeout closes it too, a minute later, and proves nothing.
        assert!(start.elapsed() < Duration::from_secs(20), "{how}");
    }
}

/// The picture is a bitmap of every monitor. None may survive its pick.
#[test]
fn v0_19_picks_leave_no_bitmap_behind() {
    let _alone = alone();
    let stage = Offstage::new();
    let bitmaps = || unsafe { GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS) };
    let cancel = |h: HWND| post(h, WM_ACTIVATE, 0, 0);
    // The first pick loads what Windows then keeps: fonts, a cursor.
    stage.pick(cancel);
    let before = bitmaps();
    for _ in 0..5 {
        stage.pick(cancel);
    }
    assert!(bitmaps() <= before, "{before} then {}", bitmaps());
}

/// The Enter that ran the Command: repeats, then its release. Then a real one.
#[test]
fn v0_19_the_enter_that_opened_the_picker_does_not_pick() {
    let _alone = alone();
    let picked = Offstage::new().pick(|hwnd| {
        post(hwnd, WM_KEYDOWN, ENTER, HELD);
        post(hwnd, WM_KEYUP, ENTER, HELD);
        std::thread::sleep(Duration::from_millis(150));
        assert!(unsafe { IsWindowVisible(hwnd) }.as_bool(), "picked early");
        post(hwnd, WM_KEYDOWN, ENTER, FRESH);
        post(hwnd, WM_KEYUP, ENTER, HELD);
    });
    assert!(picked.is_some());
}
