//! The picker's window: the frozen screen, full size, with the loupe on top.
//!
//! One native window over every monitor, on the picker's own thread. It covers
//! everything, so no click reaches an app, and the cross cursor belongs to it,
//! so the cursor is restored by the window going away: there is no state to
//! undo, and none to leak if the process dies.
//!
//! It closes itself when anything takes over: another window, a display change,
//! lock, sleep, or [`IDLE`] without input. Reasoning in ADR-0043.

use std::cell::{Cell, RefCell};
use std::time::{Duration, Instant};

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, EndPaint, ExcludeClipRect, GetMonitorInfoW, InvalidateRect,
    MonitorFromPoint, UpdateWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST, PAINTSTRUCT, SRCCOPY,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::{
    WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
};
use windows::Win32::System::SystemServices::{MK_LBUTTON, MK_RBUTTON};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::Ime::ImmDisableIME;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    ReleaseCapture, SetCapture, VK_DOWN, VK_ESCAPE, VK_LEFT, VK_RETURN, VK_RIGHT, VK_UP,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetCursorPos,
    GetForegroundWindow, GetMessageW, GetWindowLongPtrW, IsWindowVisible, LoadCursorW,
    PostMessageW, RegisterClassW, SetCursor, SetCursorPos, SetForegroundWindow, SetTimer,
    SetWindowLongPtrW, SetWindowPos, GWLP_USERDATA, HWND_TOPMOST, IDC_CROSS, MSG, PBT_APMSUSPEND,
    SC_KEYMENU, SWP_SHOWWINDOW, WA_INACTIVE, WM_ACTIVATE, WM_CAPTURECHANGED, WM_CLOSE,
    WM_DISPLAYCHANGE, WM_DPICHANGED, WM_ENDSESSION, WM_ERASEBKGND, WM_KEYDOWN, WM_KEYUP,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_NULL, WM_PAINT,
    WM_POWERBROADCAST, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SETCURSOR, WM_SYSCOMMAND, WM_TIMER,
    WM_WTSSESSION_CHANGE, WNDCLASSW, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

use super::color::{Format, Rgb};
use super::geometry::{beside, Grid, Point, Rect};
use super::panel;
use super::session::{Button, Effect, Input, Key, Session};
use super::surface::{Bitmap, Shot};

/// With no mouse or key for this long the picker closes: nobody is picking, and
/// it is holding a picture of every monitor.
const IDLE: Duration = Duration::from_secs(60);
const TICK_MS: u32 = 150;
/// And this long after opening whatever happens: a jittering mouse resets
/// [`IDLE`] for ever, and nothing may cover the screen for ever.
const LIFE: Duration = Duration::from_secs(300);

/// What was picked, and where, in screen space.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Picked {
    pub colour: Rgb,
    pub at: Point,
}

/// The monitor under a screen point: its rectangle and its scale.
pub fn monitor_at(p: Point) -> (Rect, f64) {
    unsafe {
        let monitor = MonitorFromPoint(POINT { x: p.x, y: p.y }, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let _ = GetMonitorInfoW(monitor, &mut info);
        let (mut dpi, mut dpi_y) = (96, 96);
        let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y);
        let r = info.rcMonitor;
        let rect = Rect {
            x: r.left,
            y: r.top,
            w: r.right - r.left,
            h: r.bottom - r.top,
        };
        (rect, f64::from(dpi) / 96.0)
    }
}

pub fn cursor() -> Point {
    let mut p = POINT::default();
    let _ = unsafe { GetCursorPos(&mut p) };
    Point { x: p.x, y: p.y }
}

/// The loupe as last drawn, and where it sits in the window.
struct Loupe {
    bitmap: Bitmap,
    at: Rect,
}

struct Open {
    shot: Shot,
    session: Session,
    loupe: Option<Loupe>,
}

/// Everything the window procedure reaches. Cells: Win32 re-enters it, so no
/// borrow is held across a call that can send a message.
struct State {
    format: Format,
    open: RefCell<Option<Open>>,
    /// Shown and settled: from here a lost foreground is a cancel.
    live: Cell<bool>,
    /// Set once. `Some(None)` is a cancel.
    done: Cell<Option<Option<Picked>>>,
    /// The foreground window the picker expects: itself, or whichever elevated
    /// window refused to give way.
    front: Cell<isize>,
    strays: Cell<u8>,
    last_input: Cell<Instant>,
    opened: Instant,
}

struct Window {
    hwnd: HWND,
    state: Box<State>,
}

impl Drop for Window {
    fn drop(&mut self) {
        unsafe {
            SetWindowLongPtrW(self.hwnd, GWLP_USERDATA, 0);
            let _ = WTSUnRegisterSessionNotification(self.hwnd);
            let _ = DestroyWindow(self.hwnd);
        }
    }
}

/// Pick one pixel, or `None` if cancelled. Blocks this thread, which must hold
/// [`super::surface::PhysicalPixels`] and must not be the main thread.
///
/// `leave` runs once the picker owns the foreground and before the screen is
/// read: the Command's way to hide the Palette without losing the foreground.
pub fn run(format: Format, leave: Option<impl FnOnce()>) -> Result<Option<Picked>, String> {
    run_over(format, leave, Shot::take)
}

/// [`run`] over a picture from `take`, so a test can supply the screen.
pub fn run_over(
    format: Format,
    leave: Option<impl FnOnce()>,
    take: impl FnOnce() -> Result<Shot, String>,
) -> Result<Option<Picked>, String> {
    // An input method composing text would swallow Enter and the arrows. This
    // thread only, and only before it has a window.
    let _ = unsafe { ImmDisableIME(0) };
    let before = unsafe { GetForegroundWindow() };
    let window = Window::new(format)?;
    if let Some(leave) = leave {
        // Off every monitor, so its one pixel is not in the picture.
        window.show(Rect {
            x: -32_000,
            y: -32_000,
            w: 1,
            h: 1,
        });
        take_foreground(window.hwnd);
        leave();
    }
    // Hotkey: read before the window shows, so menus and hovers are still there.
    let shot = take()?;
    let screen = shot.screen;
    let start = screen.to_shot(cursor());
    let session = Session::new(start, shot.bounds());
    *window.state.open.borrow_mut() = Some(Open {
        shot,
        session,
        loupe: None,
    });
    redraw(window.hwnd, &window.state);
    // A picture in the wrong place would name the wrong pixel.
    if !window.show(screen) {
        return Err("Windows would not open the color picker over the screen".into());
    }
    take_foreground(window.hwnd);
    unsafe {
        window.state.front.set(GetForegroundWindow().0 as isize);
        window.state.last_input.set(Instant::now());
        window.state.live.set(true);
        redraw(window.hwnd, &window.state);
        let _ = UpdateWindow(window.hwnd);
        if let Ok(cross) = LoadCursorW(None, IDC_CROSS) {
            SetCursor(Some(cross));
        }
        // Closing itself is the timer's job, so no timer means no picker.
        if SetTimer(Some(window.hwnd), 1, TICK_MS, None) == 0 {
            return Err("Windows would not start the color picker".into());
        }
        let mut msg = MSG::default();
        while window.state.done.get().is_none() && GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            DispatchMessageW(&msg);
        }
        // Hand the foreground back rather than leave Windows to choose, while
        // this is still the window with the right to give it.
        if GetForegroundWindow() == window.hwnd && IsWindowVisible(before).as_bool() {
            let _ = SetForegroundWindow(before);
        }
    }
    Ok(window.state.done.get().flatten())
}

fn take_foreground(hwnd: HWND) {
    unsafe {
        let _ = SetForegroundWindow(hwnd);
        if GetForegroundWindow() != hwnd {
            crate::uiaccess::request_foreground_raw(hwnd.0 as isize);
        }
    }
}

impl Window {
    fn new(format: Format) -> Result<Window, String> {
        let failed = |e: windows::core::Error| format!("the color picker could not open: {e}");
        unsafe {
            let instance = GetModuleHandleW(PCWSTR::null()).map_err(failed)?;
            let class = w!("TakyonColorPicker");
            // Fails harmlessly once the class exists: every pick after the first.
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: instance.into(),
                lpszClassName: class,
                ..Default::default()
            });
            let hwnd = CreateWindowExW(
                // Tool window: no taskbar button, no Alt+Tab entry.
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class,
                w!("Takyon Color Picker"),
                WS_POPUP,
                0,
                0,
                0,
                0,
                None,
                None,
                Some(instance.into()),
                None,
            )
            .map_err(failed)?;
            let state = Box::new(State {
                format,
                open: RefCell::new(None),
                live: Cell::new(false),
                done: Cell::new(None),
                front: Cell::new(0),
                strays: Cell::new(0),
                last_input: Cell::new(Instant::now()),
                opened: Instant::now(),
            });
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, &*state as *const State as isize);
            // Lock and session switch. The timer is the backstop if refused.
            let _ = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION);
            Ok(Window { hwnd, state })
        }
    }

    fn show(&self, r: Rect) -> bool {
        unsafe {
            SetWindowPos(
                self.hwnd,
                Some(HWND_TOPMOST),
                r.x,
                r.y,
                r.w,
                r.h,
                SWP_SHOWWINDOW,
            )
        }
        .is_ok()
    }
}

fn finish(hwnd: HWND, state: &State, outcome: Option<Picked>) {
    if state.done.get().is_none() {
        state.done.set(Some(outcome));
        // Wakes the loop when this came from a sent message. Not WM_QUIT: that
        // would outlive the loop and close the note before it is read.
        let _ = unsafe { PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0)) };
    }
}

fn as_rect(r: Rect) -> RECT {
    RECT {
        left: r.x,
        top: r.y,
        right: r.x + r.w,
        bottom: r.y + r.h,
    }
}

/// Draw the loupe for where the session is now, and mark both spots for paint.
fn redraw(hwnd: HWND, state: &State) {
    let mut dirty = Vec::with_capacity(2);
    if let Some(open) = state.open.borrow_mut().as_mut() {
        let at = open.session.at();
        let screen = open.shot.screen;
        let (monitor, scale) = monitor_at(Point {
            x: at.x + screen.x,
            y: at.y + screen.y,
        });
        let grid = Grid::new(open.session.zoom(), scale);
        let size = panel::loupe_size(grid, scale);
        let spot = beside(at, size, screen.rect_to_shot(monitor), scale);
        let keys = state.front.get() == 0 || state.front.get() == hwnd.0 as isize;
        dirty.extend(open.loupe.take().map(|old| old.at));
        // No memory for a loupe: still a picker, still cancellable.
        if let Ok(bitmap) = panel::loupe(&open.shot, at, grid, scale, state.format, keys) {
            let at = Rect {
                x: spot.x,
                y: spot.y,
                w: size.0,
                h: size.1,
            };
            open.loupe = Some(Loupe { bitmap, at });
            dirty.push(at);
        }
    }
    for r in dirty {
        let _ = unsafe { InvalidateRect(Some(hwnd), Some(&as_rect(r)), false) };
    }
}

fn paint(hwnd: HWND, state: &State) {
    let mut ps = PAINTSTRUCT::default();
    unsafe {
        let dc = BeginPaint(hwnd, &mut ps);
        if let Some(open) = state.open.borrow().as_ref() {
            // Loupe first, then the screen everywhere else: each pixel is
            // written once, so nothing flickers.
            if let Some(Loupe { bitmap, at }) = &open.loupe {
                let _ = BitBlt(dc, at.x, at.y, at.w, at.h, Some(bitmap.dc()), 0, 0, SRCCOPY);
                let r = as_rect(*at);
                ExcludeClipRect(dc, r.left, r.top, r.right, r.bottom);
            }
            let r = ps.rcPaint;
            let _ = BitBlt(
                dc,
                r.left,
                r.top,
                r.right - r.left,
                r.bottom - r.top,
                Some(open.shot.bitmap().dc()),
                r.left,
                r.top,
                SRCCOPY,
            );
        }
        let _ = EndPaint(hwnd, &ps);
    }
}

fn input(hwnd: HWND, state: &State, input: Input) {
    // Here too: a timer message waits until the queue is empty of input.
    if state.opened.elapsed() > LIFE {
        return finish(hwnd, state, None);
    }
    state.last_input.set(Instant::now());
    // The borrow ends here: every arm below can re-enter the procedure.
    let (effect, screen) = match state.open.borrow_mut().as_mut() {
        Some(open) => (open.session.on(input), open.shot.screen),
        None => return,
    };
    let on_screen = |p: Point| Point {
        x: p.x + screen.x,
        y: p.y + screen.y,
    };
    match effect {
        Effect::None => {}
        Effect::Redraw => {
            redraw(hwnd, state);
            let _ = unsafe { UpdateWindow(hwnd) };
        }
        Effect::Warp(p) => {
            let to = on_screen(p);
            let _ = unsafe { SetCursorPos(to.x, to.y) };
        }
        Effect::Pick(p) => {
            let colour = state.open.borrow().as_ref().and_then(|o| o.shot.pixel(p));
            finish(
                hwnd,
                state,
                colour.map(|colour| Picked {
                    colour,
                    at: on_screen(p),
                }),
            );
        }
        Effect::Cancel => finish(hwnd, state, None),
    }
}

/// Is this still the front window? Catches what sends no message here: a
/// secure desktop, or a switch away from the elevated window that kept the
/// foreground. Two strays, because a handover passes through "none".
fn tick(hwnd: HWND, state: &State) {
    if state.last_input.get().elapsed() > IDLE || state.opened.elapsed() > LIFE {
        return finish(hwnd, state, None);
    }
    let front = unsafe { GetForegroundWindow() }.0 as isize;
    if front == state.front.get() {
        state.strays.set(0);
    } else if front == hwnd.0 as isize {
        // The UIAccess helper brought it forward, so the keyboard works now.
        state.front.set(front);
        redraw(hwnd, state);
    } else {
        state.strays.set(state.strays.get() + 1);
        if state.strays.get() >= 2 {
            finish(hwnd, state, None);
        }
    }
}

fn key(wparam: WPARAM) -> Option<Key> {
    let vk = wparam.0 as u16;
    Some(match vk {
        _ if vk == VK_RETURN.0 => Key::Enter,
        _ if vk == VK_ESCAPE.0 => Key::Escape,
        _ if vk == VK_LEFT.0 => Key::Arrow(-1, 0),
        _ if vk == VK_RIGHT.0 => Key::Arrow(1, 0),
        _ if vk == VK_UP.0 => Key::Arrow(0, -1),
        _ if vk == VK_DOWN.0 => Key::Arrow(0, 1),
        _ => return None,
    })
}

/// Client coordinates, signed. The window starts at the shot's corner, so they
/// are already shot space.
fn point(lparam: LPARAM) -> Point {
    Point {
        x: i32::from(lparam.0 as i16),
        y: i32::from((lparam.0 >> 16) as i16),
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let state = unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) } as *const State;
    let pass = || unsafe { DefWindowProcW(hwnd, msg, wp, lp) };
    // Null while the window is being made and after it is dropped.
    let Some(state) = (unsafe { state.as_ref() }) else {
        return pass();
    };
    match msg {
        WM_PAINT => paint(hwnd, state),
        WM_ERASEBKGND => return LRESULT(1),
        WM_SETCURSOR => {
            if let Ok(cross) = unsafe { LoadCursorW(None, IDC_CROSS) } {
                unsafe { SetCursor(Some(cross)) };
            }
            return LRESULT(1);
        }
        WM_MOUSEMOVE => input(hwnd, state, Input::Move(point(lp))),
        // Captured until the release, so it arrives here or its loss is told.
        WM_LBUTTONDOWN | WM_RBUTTONDOWN => {
            unsafe { SetCapture(hwnd) };
            let button = if msg == WM_LBUTTONDOWN {
                Button::Left
            } else {
                Button::Right
            };
            input(hwnd, state, Input::Down(button, point(lp)));
        }
        WM_LBUTTONUP | WM_RBUTTONUP => {
            let button = if msg == WM_LBUTTONUP {
                Button::Left
            } else {
                Button::Right
            };
            input(hwnd, state, Input::Up(button));
            // Still held: a second button came and went.
            if wp.0 & (MK_LBUTTON.0 | MK_RBUTTON.0) as usize == 0 {
                let _ = unsafe { ReleaseCapture() };
            }
        }
        WM_CAPTURECHANGED => input(hwnd, state, Input::MouseLost),
        WM_MOUSEWHEEL => {
            let delta = i32::from((wp.0 >> 16) as u16 as i16);
            input(hwnd, state, Input::Wheel(delta));
        }
        WM_KEYDOWN => {
            if let Some(key) = key(wp) {
                // Bit 30: the key was already down.
                let repeat = lp.0 & (1 << 30) != 0;
                input(hwnd, state, Input::KeyDown { key, repeat });
            }
        }
        WM_KEYUP => {
            if let Some(key) = key(wp) {
                input(hwnd, state, Input::KeyUp(key));
            }
        }
        WM_TIMER => tick(hwnd, state),
        WM_ACTIVATE if state.live.get() && (wp.0 & 0xffff) as u32 == WA_INACTIVE => {
            finish(hwnd, state, None)
        }
        // The picture no longer matches the screen. From the capture on, not
        // from `live`: this can arrive while the window is still opening.
        WM_DISPLAYCHANGE if state.open.try_borrow().map_or(true, |o| o.is_some()) => {
            finish(hwnd, state, None)
        }
        // Sent on opening across monitors of mixed scale. The window is already
        // in physical pixels, so the suggested resize would be wrong.
        WM_DPICHANGED => {}
        WM_POWERBROADCAST if wp.0 as u32 == PBT_APMSUSPEND => {
            finish(hwnd, state, None);
            return LRESULT(1);
        }
        WM_WTSSESSION_CHANGE | WM_CLOSE | WM_ENDSESSION => finish(hwnd, state, None),
        // Alt alone would open a menu this window does not have.
        WM_SYSCOMMAND if (wp.0 & 0xfff0) as u32 == SC_KEYMENU => {}
        _ => return pass(),
    }
    LRESULT(0)
}
