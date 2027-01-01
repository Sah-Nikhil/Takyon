//! Pixels: a GDI bitmap this process can also read directly, and the frozen
//! picture of the screen the picker works from.
//!
//! The picture lives in memory while the picker is open and is freed with it.
//! Nothing here writes it anywhere.

use windows::Win32::Graphics::Dwm::DwmFlush;
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS,
    HBITMAP, HDC, HGDIOBJ, SRCCOPY,
};
use windows::Win32::UI::HiDpi::{
    SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
};

use super::color::Rgb;
use super::geometry::{Point, Rect};

/// This thread counts in physical pixels on every monitor, until dropped.
///
/// Without it Windows hands a scaled monitor's coordinates and pixels to the
/// thread already resampled, and a picked colour is a blend.
pub struct PhysicalPixels(DPI_AWARENESS_CONTEXT);

impl PhysicalPixels {
    pub fn on_this_thread() -> PhysicalPixels {
        PhysicalPixels(unsafe {
            SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)
        })
    }
}

impl Drop for PhysicalPixels {
    fn drop(&mut self) {
        // Null if the change was refused: nothing to put back.
        if !self.0 .0.is_null() {
            unsafe { SetThreadDpiAwarenessContext(self.0) };
        }
    }
}

/// A 32-bit top-down bitmap selected into its own DC. One `u32` a pixel,
/// `0x??RRGGBB`; the top byte is undefined.
pub struct Bitmap {
    dc: HDC,
    handle: HBITMAP,
    before: HGDIOBJ,
    bits: *mut u32,
    w: i32,
    h: i32,
}

impl Bitmap {
    pub fn new(w: i32, h: i32) -> Result<Bitmap, String> {
        if w <= 0 || h <= 0 {
            return Err("there is no screen to read".into());
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // Negative: top row first.
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return Err("Windows has no drawing surfaces left".into());
            }
            let mut bits = std::ptr::null_mut();
            let handle = match CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(handle) => handle,
                Err(e) => {
                    let _ = DeleteDC(dc);
                    return Err(format!(
                        "there was no memory for a picture of the screen: {e}"
                    ));
                }
            };
            Ok(Bitmap {
                dc,
                handle,
                before: SelectObject(dc, handle.into()),
                bits: bits.cast(),
                w,
                h,
            })
        }
    }

    pub fn dc(&self) -> HDC {
        self.dc
    }

    pub fn size(&self) -> (i32, i32) {
        (self.w, self.h)
    }

    pub fn pixels(&self) -> &[u32] {
        unsafe {
            // GDI batches: without this a read can precede the drawing.
            let _ = GdiFlush();
            std::slice::from_raw_parts(self.bits, (self.w * self.h) as usize)
        }
    }

    pub fn pixels_mut(&mut self) -> &mut [u32] {
        unsafe {
            let _ = GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, (self.w * self.h) as usize)
        }
    }

    /// Fill `r`, cut to the bitmap.
    pub fn fill(&mut self, r: Rect, colour: u32) {
        let (w, h) = (self.w, self.h);
        let (x0, x1) = (r.x.clamp(0, w), (r.x + r.w).clamp(0, w));
        let (y0, y1) = (r.y.clamp(0, h), (r.y + r.h).clamp(0, h));
        if x0 >= x1 {
            return;
        }
        let pixels = self.pixels_mut();
        for y in y0..y1 {
            pixels[(y * w + x0) as usize..(y * w + x1) as usize].fill(colour);
        }
    }
}

impl Drop for Bitmap {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.before);
            let _ = DeleteObject(self.handle.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

/// Every monitor, as one picture, taken once.
pub struct Shot {
    /// The virtual screen this covers, in screen space.
    pub screen: Rect,
    bitmap: Bitmap,
}

impl Shot {
    /// Capture now. The thread must hold [`PhysicalPixels`].
    pub fn take() -> Result<Shot, String> {
        let screen = unsafe {
            Rect {
                x: GetSystemMetrics(SM_XVIRTUALSCREEN),
                y: GetSystemMetrics(SM_YVIRTUALSCREEN),
                w: GetSystemMetrics(SM_CXVIRTUALSCREEN),
                h: GetSystemMetrics(SM_CYVIRTUALSCREEN),
            }
        };
        let bitmap = Bitmap::new(screen.w, screen.h)?;
        unsafe {
            let desktop = GetDC(None);
            if desktop.is_invalid() {
                return Err("Windows would not share the screen".into());
            }
            let copied = BitBlt(
                bitmap.dc,
                0,
                0,
                screen.w,
                screen.h,
                Some(desktop),
                screen.x,
                screen.y,
                // CAPTUREBLT: layered windows too, whatever the compositor.
                SRCCOPY | CAPTUREBLT,
            );
            ReleaseDC(None, desktop);
            copied.map_err(|e| format!("Windows would not share the screen: {e}"))?;
        }
        Ok(Shot { screen, bitmap })
    }

    /// A made-up screen. The tests' way in; [`Shot::take`] is the product's.
    pub fn of(screen: Rect, bitmap: Bitmap) -> Shot {
        assert_eq!((screen.w, screen.h), bitmap.size());
        Shot { screen, bitmap }
    }

    pub fn bitmap(&self) -> &Bitmap {
        &self.bitmap
    }

    /// The whole picture, in its own space.
    pub fn bounds(&self) -> Rect {
        Rect {
            x: 0,
            y: 0,
            w: self.screen.w,
            h: self.screen.h,
        }
    }

    /// The pixel at a point in shot space, `None` past its edge.
    pub fn pixel(&self, p: Point) -> Option<Rgb> {
        if !self.bounds().contains(p) {
            return None;
        }
        Some(unpack(
            self.bitmap.pixels()[(p.y * self.screen.w + p.x) as usize],
        ))
    }
}

pub fn pack(c: Rgb) -> u32 {
    u32::from(c.r) << 16 | u32::from(c.g) << 8 | u32::from(c.b)
}

fn unpack(v: u32) -> Rgb {
    Rgb {
        r: (v >> 16) as u8,
        g: (v >> 8) as u8,
        b: v as u8,
    }
}

/// Wait until what is on screen now reflects windows just shown or hidden. Two
/// frames: the first may already have been composed before the change.
pub fn settle() {
    unsafe {
        let _ = DwmFlush();
        let _ = DwmFlush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v0_19_a_pixel_survives_packing() {
        let c = Rgb { r: 1, g: 2, b: 3 };
        assert_eq!(pack(c), 0x01_02_03);
        assert_eq!(unpack(0xff_01_02_03), c);
    }

    #[test]
    fn v0_19_a_fill_is_cut_to_the_bitmap() {
        let mut b = Bitmap::new(4, 3).unwrap();
        b.fill(
            Rect {
                x: 2,
                y: -5,
                w: 99,
                h: 6,
            },
            7,
        );
        assert_eq!(b.pixels(), [0, 0, 7, 7, 0, 0, 0, 0, 0, 0, 0, 0]);
    }

    #[test]
    fn v0_19_no_screen_is_refused_in_words() {
        assert!(Bitmap::new(0, 10).is_err());
    }
}
