//! What the picker draws: the loupe, and the note that follows a pick.
//!
//! Square and unthemed on purpose. The loupe is an instrument held over
//! someone else's pixels: one near-black frame, so nothing beside the colour
//! being read has a hue of its own. Themes stay in the webview, which owns them
//! (ADR-0023).

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, RECT, SIZE};
use windows::Win32::Graphics::Gdi::{
    CreateFontW, DeleteObject, DrawTextW, GetTextExtentPoint32W, SelectObject, SetBkMode,
    SetTextColor, ANTIALIASED_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DRAW_TEXT_FORMAT,
    DT_CALCRECT, DT_LEFT, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, DT_WORDBREAK, HDC, HFONT,
    HGDIOBJ, OUT_DEFAULT_PRECIS, TRANSPARENT,
};

use super::color::{Format, Rgb};
use super::geometry::{px, Grid, Point, Rect};
use super::surface::{pack, Bitmap, Shot};

const FRAME: u32 = 0x3a3a40;
const PLATE: u32 = 0x17171a;
/// Past the edge of every monitor: no pixel there to pick.
const NOTHING: u32 = 0x26262b;
const INK: u32 = 0xf4f4f6;
const FAINT: u32 = 0x9d9da6;
const MARK_LIGHT: u32 = 0xffffff;
const MARK_DARK: u32 = 0x000000;

const BAND: f64 = 24.0;
const PAD: f64 = 10.0;
const VALUE_ROW: f64 = 20.0;
const HINT_ROW: f64 = 16.0;

/// A GDI font, selected for as long as this lives.
struct Font {
    dc: HDC,
    font: HFONT,
    before: HGDIOBJ,
}

impl Font {
    fn select(dc: HDC, face: PCWSTR, height: i32) -> Font {
        unsafe {
            let font = CreateFontW(
                -height,
                0,
                0,
                0,
                400,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                // Not ClearType: coloured fringes beside a colour being read.
                ANTIALIASED_QUALITY,
                0,
                face,
            );
            Font {
                dc,
                font,
                before: SelectObject(dc, font.into()),
            }
        }
    }

    fn width(&self, text: &[u16]) -> i32 {
        let mut size = SIZE::default();
        unsafe {
            let _ = GetTextExtentPoint32W(self.dc, text, &mut size);
        }
        size.cx
    }

    /// Draw, or with `DT_CALCRECT` measure into `rect`.
    fn draw(&self, text: &[u16], rect: &mut RECT, colour: u32, how: DRAW_TEXT_FORMAT) {
        // COLORREF is 0x00BBGGRR.
        let ink = COLORREF(colour.swap_bytes() >> 8);
        let mut text = text.to_vec();
        unsafe {
            SetBkMode(self.dc, TRANSPARENT);
            SetTextColor(self.dc, ink);
            DrawTextW(self.dc, &mut text, rect, how | DT_NOPREFIX);
        }
    }
}

impl Drop for Font {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.before);
            let _ = DeleteObject(self.font.into());
        }
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn row(x: i32, y: i32, w: i32, h: i32) -> RECT {
    RECT {
        left: x,
        top: y,
        right: x + w,
        bottom: y + h,
    }
}

/// The loupe's size for a monitor's scale, before anything is drawn.
pub fn loupe_size(grid: Grid, scale: f64) -> (i32, i32) {
    let line = px(1.0, scale);
    let text = 2 * px(PAD, scale) + px(VALUE_ROW, scale) + px(HINT_ROW, scale);
    (
        grid.side() + 2 * line,
        grid.side() + px(BAND, scale) + text + 3 * line,
    )
}

/// The magnified pixels round `at`, the centre one marked, its colour as a band
/// under them, and the text a click will copy.
pub fn loupe(
    shot: &Shot,
    at: Point,
    grid: Grid,
    scale: f64,
    format: Format,
    keys: bool,
) -> Result<Bitmap, String> {
    let (w, h) = loupe_size(grid, scale);
    let line = px(1.0, scale);
    let mut b = Bitmap::new(w, h)?;
    let rect = |x, y, w, h| Rect { x, y, w, h };
    b.fill(rect(0, 0, w, h), FRAME);

    for r in 0..grid.cells {
        for c in 0..grid.cells {
            let colour = shot.pixel(grid.source(at, c, r)).map_or(NOTHING, pack);
            let (x, y) = (line + c * grid.cell, line + r * grid.cell);
            b.fill(rect(x, y, grid.cell, grid.cell), colour);
        }
    }

    // Two rings outside the centre cell, light then dark: one of them shows on
    // any background, and the cell itself is never drawn over.
    let start = line + (grid.cells / 2) * grid.cell;
    let ring = |b: &mut Bitmap, out: i32, colour: u32| {
        let side = grid.cell + 2 * out;
        let (x, y) = (start - out, start - out);
        b.fill(rect(x, y, side, line), colour);
        b.fill(rect(x, y + side - line, side, line), colour);
        b.fill(rect(x, y, line, side), colour);
        b.fill(rect(x + side - line, y, line, side), colour);
    };
    ring(&mut b, line, MARK_LIGHT);
    ring(&mut b, 2 * line, MARK_DARK);

    let Some(colour) = shot.pixel(at) else {
        return Ok(b);
    };
    let inner = grid.side();
    let band = 2 * line + inner;
    b.fill(rect(line, band, inner, px(BAND, scale)), pack(colour));
    let foot = band + px(BAND, scale);
    b.fill(rect(line, foot, inner, h - foot - line), PLATE);

    let pad = px(PAD, scale);
    let room = inner - 2 * pad;
    let value = wide(&format.write(colour));
    // The largest size that fits: a hex code is a third of an `oklch()`.
    for size in [16.0, 15.0, 14.0, 13.0, 12.0, 11.0, 10.0] {
        let font = Font::select(b.dc(), w!("Consolas"), px(size, scale));
        if font.width(&value) <= room || size == 10.0 {
            let mut at = row(line + pad, foot + pad, room, px(VALUE_ROW, scale));
            font.draw(&value, &mut at, INK, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
            break;
        }
    }
    let hint = wide(if keys {
        "Click to copy, Esc to cancel"
    } else {
        // No keyboard over an elevated window, so do not offer Esc.
        "Right-click to cancel"
    });
    let font = Font::select(b.dc(), w!("Segoe UI"), px(11.0, scale));
    let top = foot + pad + px(VALUE_ROW, scale);
    let mut at = row(line + pad, top, room, px(HINT_ROW, scale));
    font.draw(&hint, &mut at, FAINT, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    drop(font);
    Ok(b)
}

/// The note: a swatch and one line for a copy, plain wrapped text for a failure.
pub fn note(text: &str, swatch: Option<Rgb>, scale: f64) -> Result<Bitmap, String> {
    let (line, pad) = (px(1.0, scale), px(12.0, scale));
    let chip = swatch.map_or(0, |_| px(20.0, scale));
    let lead = pad + if chip > 0 { chip + pad } else { 0 };
    let text = wide(text);

    // Measured on a scratch surface: the size is not known until the text is.
    let scratch = Bitmap::new(1, 1)?;
    let mut need = row(0, 0, px(320.0, scale), 0);
    Font::select(scratch.dc(), w!("Segoe UI"), px(13.0, scale)).draw(
        &text,
        &mut need,
        INK,
        DT_CALCRECT | DT_WORDBREAK,
    );
    let inside = need.bottom.max(chip);
    let (w, h) = (lead + need.right + pad, inside + 2 * pad);

    let mut b = Bitmap::new(w, h)?;
    let rect = |x, y, w, h| Rect { x, y, w, h };
    b.fill(rect(0, 0, w, h), FRAME);
    b.fill(rect(line, line, w - 2 * line, h - 2 * line), PLATE);
    if let Some(colour) = swatch {
        b.fill(rect(pad, pad, chip, chip), FRAME);
        let side = chip - 2 * line;
        b.fill(rect(pad + line, pad + line, side, side), pack(colour));
    }
    let top = pad + (inside - need.bottom) / 2;
    let mut at = row(lead, top, need.right, need.bottom);
    Font::select(b.dc(), w!("Segoe UI"), px(13.0, scale)).draw(&text, &mut at, INK, DT_WORDBREAK);
    Ok(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::picker::geometry::{DEFAULT_ZOOM, ZOOMS};

    const SIDE: i32 = 64;

    /// 64x64, every pixel a different colour that names its own position.
    fn screen() -> Shot {
        let mut b = Bitmap::new(SIDE, SIDE).unwrap();
        for (i, p) in b.pixels_mut().iter_mut().enumerate() {
            let (x, y) = (i as u32 % 64, i as u32 / 64);
            *p = (x * 4) << 16 | (y * 4) << 8 | 0x55;
        }
        let at = Rect {
            x: -10,
            y: -20,
            w: SIDE,
            h: SIDE,
        };
        Shot::of(at, b)
    }

    fn named(x: i32, y: i32) -> u32 {
        (x as u32 * 4) << 16 | (y as u32 * 4) << 8 | 0x55
    }

    fn read(b: &Bitmap, x: i32, y: i32) -> u32 {
        b.pixels()[(y * b.size().0 + x) as usize] & 0xff_ffff
    }

    /// Accuracy, end to end short of the glass: the marked cell, the band under
    /// the grid and the pixel a click would copy are one colour.
    #[test]
    fn v0_19_the_marked_cell_and_the_band_are_the_pixel_that_is_copied() {
        let shot = screen();
        for scale in [1.0, 1.25, 1.5, 2.0] {
            for zoom in 0..ZOOMS.len() {
                for (x, y) in [(0, 0), (63, 63), (63, 0), (31, 7)] {
                    let g = Grid::new(zoom, scale);
                    let b = loupe(&shot, Point { x, y }, g, scale, Format::Hex, true).unwrap();
                    let line = px(1.0, scale);
                    let mid = line + g.side() / 2;
                    assert_eq!(read(&b, mid, mid), named(x, y), "cell {x},{y} zoom {zoom}");
                    let band = 2 * line + g.side() + px(BAND, scale) / 2;
                    assert_eq!(read(&b, mid, band), named(x, y), "band {x},{y}");
                    let copied = shot.pixel(Point { x, y }).unwrap();
                    assert_eq!(pack(copied), named(x, y));
                }
            }
        }
    }

    /// The marker frames the cell and never covers any of it.
    #[test]
    fn v0_19_the_marker_sits_outside_the_whole_centre_cell() {
        let g = Grid::new(DEFAULT_ZOOM, 1.0);
        let b = loupe(&screen(), Point { x: 20, y: 30 }, g, 1.0, Format::Hex, true).unwrap();
        let start = 1 + (g.cells / 2) * g.cell;
        for y in start..start + g.cell {
            for x in start..start + g.cell {
                assert_eq!(read(&b, x, y), named(20, 30));
            }
        }
        assert_eq!(read(&b, start - 1, start + 3), MARK_LIGHT);
        assert_eq!(read(&b, start - 2, start + 3), MARK_DARK);
    }

    /// Neighbours are the real neighbours, and past the edge is not a pixel.
    #[test]
    fn v0_19_cells_past_the_edge_of_the_screen_are_drawn_as_nothing() {
        let g = Grid::new(DEFAULT_ZOOM, 1.0);
        let b = loupe(&screen(), Point { x: 0, y: 0 }, g, 1.0, Format::Hex, true).unwrap();
        let cell = |c: i32| 1 + c * g.cell + g.cell / 2;
        let half = g.cells / 2;
        assert_eq!(read(&b, cell(0), cell(0)), NOTHING);
        assert_eq!(read(&b, cell(half - 2), cell(half)), NOTHING);
        assert_eq!(read(&b, cell(half + 3), cell(half + 2)), named(3, 2));
    }

    #[test]
    fn v0_19_the_loupe_is_drawn_at_the_size_it_was_placed_by() {
        for scale in [1.0, 1.5, 2.25] {
            let g = Grid::new(0, scale);
            let b = loupe(
                &screen(),
                Point { x: 5, y: 5 },
                g,
                scale,
                Format::Oklch,
                false,
            );
            assert_eq!(b.unwrap().size(), loupe_size(g, scale));
        }
    }

    #[test]
    fn v0_19_the_note_shows_the_swatch_it_copied_and_wraps_a_long_reason() {
        let c = Rgb {
            r: 255,
            g: 136,
            b: 0,
        };
        let copied = note("Copied #ff8800", Some(c), 1.0).unwrap();
        assert_eq!(read(&copied, 22, 22), pack(c));
        let failed = note(&"the clipboard is busy ".repeat(12), None, 1.0).unwrap();
        assert!(failed.size().0 <= 320 + 24);
        assert!(failed.size().1 > copied.size().1);
    }
}
