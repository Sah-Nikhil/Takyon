//! The note after a pick: "Copied #ff8800", or why nothing was. Never takes
//! focus and never takes a click.
//!
//! It is also the clipboard's owner while the colour is written, so Clipboard
//! History records the copy as Takyon's. With no owner the watcher blames the
//! app in front, and one on its blocklist would drop the colour.

use std::cell::RefCell;
use std::sync::atomic::{AtomicIsize, Ordering::SeqCst};

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{BeginPaint, BitBlt, EndPaint, PAINTSTRUCT, SRCCOPY};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, PostQuitMessage,
    RegisterClassW, SendMessageTimeoutW, SetLayeredWindowAttributes, SetTimer, SetWindowPos,
    HWND_TOPMOST, LWA_ALPHA, MSG, SMTO_ABORTIFHUNG, SWP_NOACTIVATE, SWP_SHOWWINDOW, WM_CLOSE,
    WM_DESTROY, WM_ERASEBKGND, WM_PAINT, WM_TIMER, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

use super::color::Rgb;
use super::geometry::{beside, Point};
use super::overlay::monitor_at;
use super::panel;
use super::surface::{settle, Bitmap};

const COPIED_MS: u32 = 1_400;
/// A failure is a sentence to read, not a tick to notice.
const FAILED_MS: u32 = 5_000;

/// The note on screen, 0 when there is none.
static LIVE: AtomicIsize = AtomicIsize::new(0);

thread_local! {
    /// The picture this thread's note paints. A note never outlives its thread.
    static FACE: RefCell<Option<Bitmap>> = const { RefCell::new(None) };
}

/// Close any note still up, so the next pick does not capture it.
pub fn dismiss() {
    let hwnd = LIVE.swap(0, SeqCst);
    if hwnd == 0 {
        return;
    }
    unsafe {
        SendMessageTimeoutW(
            HWND(hwnd as *mut _),
            WM_CLOSE,
            WPARAM(0),
            LPARAM(0),
            SMTO_ABORTIFHUNG,
            200,
            None,
        );
    }
    settle();
}

pub struct Note {
    hwnd: HWND,
}

impl Note {
    /// Made hidden, on the thread that will pump it.
    pub fn new() -> Result<Note, String> {
        let failed = |e: windows::core::Error| format!("the note could not be made: {e}");
        unsafe {
            let instance = GetModuleHandleW(PCWSTR::null()).map_err(failed)?;
            let class = w!("TakyonColorNote");
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: instance.into(),
                lpszClassName: class,
                ..Default::default()
            });
            let hwnd = CreateWindowExW(
                // Layered plus transparent is what lets a click through to
                // another process's window.
                WS_EX_TOPMOST
                    | WS_EX_TOOLWINDOW
                    | WS_EX_NOACTIVATE
                    | WS_EX_LAYERED
                    | WS_EX_TRANSPARENT,
                class,
                w!("Takyon"),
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
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
            LIVE.store(hwnd.0 as isize, SeqCst);
            Ok(Note { hwnd })
        }
    }

    pub fn hwnd(&self) -> isize {
        self.hwnd.0 as isize
    }

    /// Show beside `at`, in screen space. `swatch` marks a copy that worked.
    /// False when there is nothing on screen to wait for.
    pub fn show(&self, text: &str, swatch: Option<Rgb>, at: Point) -> bool {
        let (monitor, scale) = monitor_at(at);
        let Ok(face) = panel::note(text, swatch, scale) else {
            return false;
        };
        let size = face.size();
        let spot = beside(at, size, monitor, scale);
        FACE.with(|f| *f.borrow_mut() = Some(face));
        let ms = if swatch.is_some() {
            COPIED_MS
        } else {
            FAILED_MS
        };
        unsafe {
            // Timer before showing: a note that could not close must not open.
            if SetTimer(Some(self.hwnd), 1, ms, None) == 0 {
                return false;
            }
            SetWindowPos(
                self.hwnd,
                Some(HWND_TOPMOST),
                spot.x,
                spot.y,
                size.0,
                size.1,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
            .is_ok()
        }
    }

    /// Until its time is up or [`dismiss`] closes it.
    pub fn wait(self) {
        let mut msg = MSG::default();
        unsafe {
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                DispatchMessageW(&msg);
            }
        }
    }
}

impl Drop for Note {
    fn drop(&mut self) {
        let _ = LIVE.compare_exchange(self.hwnd(), 0, SeqCst, SeqCst);
        FACE.with(|f| *f.borrow_mut() = None);
        // Already gone when it closed itself; the refusal is expected.
        let _ = unsafe { DestroyWindow(self.hwnd) };
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_PAINT => {
                let mut ps = PAINTSTRUCT::default();
                let dc = BeginPaint(hwnd, &mut ps);
                FACE.with(|f| {
                    if let Some(face) = f.borrow().as_ref() {
                        let (w, h) = face.size();
                        let _ = BitBlt(dc, 0, 0, w, h, Some(face.dc()), 0, 0, SRCCOPY);
                    }
                });
                let _ = EndPaint(hwnd, &ps);
            }
            WM_ERASEBKGND => return LRESULT(1),
            WM_TIMER | WM_CLOSE => {
                let _ = DestroyWindow(hwnd);
            }
            WM_DESTROY => PostQuitMessage(0),
            _ => return DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
    LRESULT(0)
}
