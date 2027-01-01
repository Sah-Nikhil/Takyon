//! One pixel and the text it is copied as. Pure: no Win32, no Tauri.
//!
//! Input is the 8-bit sRGB pixel the screen capture holds, and no colour profile
//! is applied (ADR-0043). Every format is rounded to the fewest digits that still
//! read back to the same 8-bit pixel, so no copy silently moves a colour:
//! `hsl` to one decimal; `oklch` lightness to four, chroma to five, hue to two.
//! Trailing zeros are dropped.

/// An sRGB pixel, 8 bits a channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rgb {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

/// How a picked colour is written to the clipboard. Stored by `as_str`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Format {
    #[default]
    Hex,
    Rgb,
    Hsl,
    Oklch,
}

impl Format {
    pub const ALL: [Format; 4] = [Format::Hex, Format::Rgb, Format::Hsl, Format::Oklch];

    pub fn as_str(self) -> &'static str {
        match self {
            Format::Hex => "hex",
            Format::Rgb => "rgb",
            Format::Hsl => "hsl",
            Format::Oklch => "oklch",
        }
    }

    /// `None` for anything else, so Settings can refuse it.
    pub fn parse(value: &str) -> Option<Format> {
        Format::ALL.into_iter().find(|f| f.as_str() == value)
    }

    /// The CSS text for one pixel: what the loupe shows and what is copied.
    pub fn write(self, c: Rgb) -> String {
        match self {
            Format::Hex => format!("#{:02x}{:02x}{:02x}", c.r, c.g, c.b),
            Format::Rgb => format!("rgb({}, {}, {})", c.r, c.g, c.b),
            Format::Hsl => {
                let (h, s, l) = hsl(c);
                format!(
                    "hsl({}, {}%, {}%)",
                    hue(h, 1),
                    digits(s * 100.0, 1),
                    digits(l * 100.0, 1)
                )
            }
            Format::Oklch => {
                let (l, chroma, h) = oklch(c);
                format!(
                    "oklch({} {} {})",
                    digits(l, 4),
                    digits(chroma, 5),
                    hue(h, 2)
                )
            }
        }
    }
}

/// `v` to at most `places` decimals, trailing zeros dropped, never `-0`.
fn digits(v: f64, places: usize) -> String {
    let text = format!("{v:.places$}");
    let text = match text.contains('.') {
        true => text.trim_end_matches('0').trim_end_matches('.'),
        false => &text,
    };
    match text {
        "-0" => "0".into(),
        _ => text.into(),
    }
}

/// A hue in degrees. One that rounds up to a full turn is written `0`.
fn hue(h: f64, places: usize) -> String {
    match digits(h, places) {
        full if full == "360" => "0".into(),
        text => text,
    }
}

/// Hue in degrees, saturation and lightness in 0..=1 (CSS Color 4). Grey: hue 0.
fn hsl(c: Rgb) -> (f64, f64, f64) {
    let [r, g, b] = [c.r, c.g, c.b].map(|v| f64::from(v) / 255.0);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let (l, d) = ((max + min) / 2.0, max - min);
    if d == 0.0 {
        return (0.0, 0.0, l);
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs());
    let turn = if max == r {
        ((g - b) / d).rem_euclid(6.0)
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    (turn * 60.0, s, l)
}

/// Below this a colour is a grey: the matrices leave rounding noise in `a` and
/// `b`, and a hue read off noise is meaningless.
const GREY_CHROMA: f64 = 0.000_05;

/// Lightness 0..=1, chroma, hue in degrees. Björn Ottosson's sRGB → Oklab
/// matrices (bottosson.github.io/posts/oklab). Grey: chroma 0, hue 0.
fn oklch(c: Rgb) -> (f64, f64, f64) {
    let [r, g, b] = [c.r, c.g, c.b].map(|v| linear(f64::from(v) / 255.0));
    let l = (0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_994_5 * b).cbrt();
    let m = (0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b).cbrt();
    let s = (0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b).cbrt();
    let lightness = 0.210_454_255_3 * l + 0.793_617_785_0 * m - 0.004_072_046_8 * s;
    let a = 1.977_998_495_1 * l - 2.428_592_205_0 * m + 0.450_593_709_9 * s;
    let b = 0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766_0 * s;
    let chroma = a.hypot(b);
    if chroma < GREY_CHROMA {
        return (lightness, 0.0, 0.0);
    }
    (lightness, chroma, b.atan2(a).to_degrees().rem_euclid(360.0))
}

/// The sRGB transfer function, encoded to linear light.
fn linear(v: f64) -> f64 {
    if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn rgb(r: u8, g: u8, b: u8) -> Rgb {
        Rgb { r, g, b }
    }

    #[test]
    fn v0_19_hex_and_rgb_carry_every_channel_exactly() {
        assert_eq!(Format::Hex.write(rgb(255, 136, 0)), "#ff8800");
        assert_eq!(Format::Hex.write(rgb(0, 10, 9)), "#000a09");
        assert_eq!(Format::Rgb.write(rgb(255, 136, 0)), "rgb(255, 136, 0)");
    }

    #[test]
    fn v0_19_one_orange_pixel_in_every_format() {
        let written = Format::ALL.map(|f| f.write(rgb(255, 136, 0)));
        assert_eq!(
            written,
            [
                "#ff8800",
                "rgb(255, 136, 0)",
                "hsl(32, 100%, 50%)",
                "oklch(0.7442 0.18117 56.46)"
            ]
        );
    }

    /// Published values: the CSS named colours and their documented HSL.
    #[test]
    fn v0_19_hsl_matches_the_documented_css_colours() {
        let cases = [
            (rgb(255, 0, 0), "hsl(0, 100%, 50%)"),
            (rgb(0, 255, 0), "hsl(120, 100%, 50%)"),
            (rgb(0, 0, 255), "hsl(240, 100%, 50%)"),
            (rgb(255, 165, 0), "hsl(38.8, 100%, 50%)"), // orange
            (rgb(102, 51, 153), "hsl(270, 50%, 40%)"),  // rebeccapurple
            (rgb(255, 255, 255), "hsl(0, 0%, 100%)"),
            (rgb(0, 0, 0), "hsl(0, 0%, 0%)"),
            (rgb(128, 128, 128), "hsl(0, 0%, 50.2%)"),
        ];
        for (c, want) in cases {
            assert_eq!(Format::Hsl.write(c), want);
        }
    }

    /// Reference values for the sRGB primaries, as browsers and the CSS Color 4
    /// sample code report them.
    #[test]
    fn v0_19_oklch_matches_the_reference_primaries() {
        let cases = [
            (rgb(255, 0, 0), (0.627_96, 0.257_68, 29.234)),
            (rgb(0, 255, 0), (0.866_44, 0.294_83, 142.495)),
            (rgb(0, 0, 255), (0.452_01, 0.313_21, 264.052)),
            (rgb(255, 255, 255), (1.0, 0.0, 0.0)),
            (rgb(0, 0, 0), (0.0, 0.0, 0.0)),
        ];
        for (c, (l, chroma, h)) in cases {
            let got = oklch(c);
            assert!((got.0 - l).abs() < 1e-4, "{c:?} L {}", got.0);
            assert!((got.1 - chroma).abs() < 1e-4, "{c:?} C {}", got.1);
            assert!((got.2 - h).abs() < 1e-2, "{c:?} H {}", got.2);
        }
        assert_eq!(
            Format::Oklch.write(rgb(255, 0, 0)),
            "oklch(0.628 0.25768 29.23)"
        );
        assert_eq!(Format::Oklch.write(rgb(255, 255, 255)), "oklch(1 0 0)");
    }

    /// Every grey must say so: a hue on a neutral is rounding noise.
    #[test]
    fn v0_19_a_grey_has_no_hue_and_no_chroma_in_either_format() {
        for v in 0..=255u8 {
            assert!(Format::Hsl.write(rgb(v, v, v)).starts_with("hsl(0, 0%, "));
            assert!(Format::Oklch.write(rgb(v, v, v)).ends_with(" 0 0)"), "{v}");
        }
    }

    #[test]
    fn v0_19_a_hue_that_rounds_to_a_full_turn_is_written_as_zero() {
        assert_eq!(hue(359.96, 1), "0");
        assert_eq!(hue(359.94, 1), "359.9");
        assert_eq!(digits(-0.000_01, 2), "0");
        assert_eq!(digits(100.0, 1), "100");
        assert_eq!(digits(0.0, 0), "0");
    }

    #[test]
    fn v0_19_a_format_round_trips_through_its_stored_name() {
        for f in Format::ALL {
            assert_eq!(Format::parse(f.as_str()), Some(f));
        }
        assert_eq!(Format::parse("cmyk"), None);
        assert_eq!(Format::default(), Format::Hex);
    }

    /// The numbers in a CSS colour function, units ignored.
    fn numbers(text: &str) -> Vec<f64> {
        text.split(|c: char| !(c.is_ascii_digit() || c == '.'))
            .filter_map(|n| n.parse().ok())
            .collect()
    }

    fn byte(v: f64) -> u8 {
        (v * 255.0).round().clamp(0.0, 255.0) as u8
    }

    /// CSS Color 4's `hslToRgb`, independent of the code under test.
    fn from_hsl(text: &str) -> Rgb {
        let n = numbers(text);
        let (h, s, l) = (n[0], n[1] / 100.0, n[2] / 100.0);
        let f = |k: f64| {
            let k = (k + h / 30.0) % 12.0;
            l - s * l.min(1.0 - l) * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)
        };
        rgb(byte(f(0.0)), byte(f(8.0)), byte(f(4.0)))
    }

    /// Ottosson's published inverse.
    fn from_oklch(text: &str) -> Rgb {
        let n = numbers(text);
        let (a, b) = (
            n[1] * n[2].to_radians().cos(),
            n[1] * n[2].to_radians().sin(),
        );
        let l = (n[0] + 0.396_337_777_4 * a + 0.215_803_757_3 * b).powi(3);
        let m = (n[0] - 0.105_561_345_8 * a - 0.063_854_172_8 * b).powi(3);
        let s = (n[0] - 0.089_484_177_5 * a - 1.291_485_548_0 * b).powi(3);
        let gamma = |v: f64| {
            if v <= 0.003_130_8 {
                12.92 * v
            } else {
                1.055 * v.powf(1.0 / 2.4) - 0.055
            }
        };
        rgb(
            byte(gamma(
                4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s,
            )),
            byte(gamma(
                -1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s,
            )),
            byte(gamma(
                -0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701_0 * s,
            )),
        )
    }

    fn reads_back(step: usize) {
        for r in (0..=255u8).step_by(step) {
            for g in (0..=255u8).step_by(step) {
                for b in (0..=255u8).step_by(step) {
                    let c = rgb(r, g, b);
                    assert_eq!(from_hsl(&Format::Hsl.write(c)), c, "hsl");
                    assert_eq!(from_oklch(&Format::Oklch.write(c)), c, "oklch");
                }
            }
        }
    }

    /// The rounding claim in the module doc: the copied text is this pixel.
    #[test]
    fn v0_19_the_copied_text_reads_back_to_the_same_pixel() {
        reads_back(11);
    }

    /// All 16.7 million. Minutes in a debug build, so by hand.
    #[test]
    #[ignore = "exhaustive: cargo test --release v0_19_every -- --ignored"]
    fn v0_19_every_pixel_reads_back() {
        reads_back(1);
    }
}
