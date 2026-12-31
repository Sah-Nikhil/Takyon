//! Where things go, in physical pixels. Pure.
//!
//! Two spaces. **Screen** is Windows' virtual screen: the primary monitor's
//! top-left is (0, 0), so a monitor left of or above it is negative. **Shot** is
//! the capture and the overlay window, which cover the virtual screen exactly:
//! same pixels, (0, 0) at its top-left. Only [`Rect::to_shot`] converts, so an
//! origin is applied once.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    /// `self` (the virtual screen) maps a screen point into the shot.
    pub fn to_shot(self, p: Point) -> Point {
        Point {
            x: p.x - self.x,
            y: p.y - self.y,
        }
    }

    /// A monitor's rectangle in shot space.
    pub fn rect_to_shot(self, r: Rect) -> Rect {
        let at = self.to_shot(Point { x: r.x, y: r.y });
        Rect {
            x: at.x,
            y: at.y,
            ..r
        }
    }

    pub fn contains(self, p: Point) -> bool {
        p.x >= self.x && p.y >= self.y && p.x < self.x + self.w && p.y < self.y + self.h
    }

    /// The nearest point inside. `self` must not be empty.
    pub fn clamp(self, p: Point) -> Point {
        Point {
            x: p.x.min(self.x + self.w - 1).max(self.x),
            y: p.y.min(self.y + self.h - 1).max(self.y),
        }
    }
}

/// Logical pixels to physical, never below one.
pub fn px(logical: f64, scale: f64) -> i32 {
    ((logical * scale).round() as i32).max(1)
}

/// Cells across the loupe, each step of the wheel. Odd, so one is the centre.
pub const ZOOMS: [i32; 6] = [31, 23, 17, 13, 9, 7];
/// The step the picker opens at: 13 cells, 16 logical pixels each.
pub const DEFAULT_ZOOM: usize = 3;
/// Width the grid aims for, logical pixels.
const GRID: f64 = 210.0;

/// The magnified grid: `cells` across, each `cell` physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Grid {
    pub cells: i32,
    pub cell: i32,
}

impl Grid {
    pub fn new(zoom: usize, scale: f64) -> Grid {
        let cells = ZOOMS[zoom.min(ZOOMS.len() - 1)];
        Grid {
            cells,
            // Whole pixels per cell: a fractional cell would blend neighbours.
            cell: (px(GRID, scale) / cells).max(1),
        }
    }

    pub fn side(self) -> i32 {
        self.cells * self.cell
    }

    /// The screen pixel cell (`col`, `row`) magnifies, with `at` in the centre.
    pub fn source(self, at: Point, col: i32, row: i32) -> Point {
        Point {
            x: at.x + col - self.cells / 2,
            y: at.y + row - self.cells / 2,
        }
    }
}

/// Gap between the cursor and the panel, logical pixels.
const GAP: f64 = 22.0;

/// Top-left for a panel of `size` beside `at`: below-right, flipped to the
/// other side of the cursor where that would leave the monitor.
pub fn beside(at: Point, size: (i32, i32), monitor: Rect, scale: f64) -> Point {
    let gap = px(GAP, scale);
    let axis = |at: i32, size: i32, lo: i32, len: i32| {
        let after = at + gap;
        let wanted = if after + size <= lo + len {
            after
        } else {
            at - gap - size
        };
        // Last resort, for a monitor smaller than two panels.
        wanted.min(lo + len - size).max(lo)
    };
    Point {
        x: axis(at.x, size.0, monitor.x, monitor.w),
        y: axis(at.y, size.1, monitor.y, monitor.h),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn p(x: i32, y: i32) -> Point {
        Point { x, y }
    }

    /// A 1920x1080 monitor left of and above a 2560x1440 primary.
    const VIRTUAL: Rect = Rect {
        x: -1920,
        y: -200,
        w: 4480,
        h: 1640,
    };
    const PRIMARY: Rect = Rect {
        x: 0,
        y: 0,
        w: 2560,
        h: 1440,
    };

    #[test]
    fn v0_19_a_negative_origin_maps_to_the_shots_corner() {
        assert_eq!(VIRTUAL.to_shot(p(-1920, -200)), p(0, 0));
        assert_eq!(VIRTUAL.to_shot(p(0, 0)), p(1920, 200));
        assert_eq!(VIRTUAL.to_shot(p(2559, 1439)), p(4479, 1639));
        let primary = VIRTUAL.rect_to_shot(PRIMARY);
        assert_eq!((primary.x, primary.y), (1920, 200));
        assert_eq!((primary.w, primary.h), (2560, 1440));
    }

    #[test]
    fn v0_19_a_point_outside_is_pulled_to_the_nearest_edge_pixel() {
        assert!(VIRTUAL.contains(p(-1920, -200)));
        assert!(!VIRTUAL.contains(p(2560, 0)));
        assert_eq!(VIRTUAL.clamp(p(9999, -9999)), p(2559, -200));
        assert_eq!(VIRTUAL.clamp(p(5, 5)), p(5, 5));
    }

    /// The marked cell has to be the pixel under the cursor, at every zoom.
    #[test]
    fn v0_19_the_middle_cell_is_the_pixel_under_the_cursor() {
        for zoom in 0..ZOOMS.len() {
            let g = Grid::new(zoom, 1.5);
            assert_eq!(g.cells % 2, 1, "no centre at zoom {zoom}");
            assert_eq!(g.source(p(40, 50), g.cells / 2, g.cells / 2), p(40, 50));
            assert_eq!(g.source(p(40, 50), 0, 0).x, 40 - g.cells / 2);
        }
    }

    #[test]
    fn v0_19_each_wheel_step_magnifies_more_and_the_grid_scales_with_the_monitor() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let cells: Vec<i32> = (0..ZOOMS.len()).map(|z| Grid::new(z, scale).cell).collect();
            assert!(cells.windows(2).all(|w| w[0] < w[1]), "{cells:?}");
        }
        assert_eq!(Grid::new(DEFAULT_ZOOM, 1.0).side(), 208);
        assert_eq!(Grid::new(DEFAULT_ZOOM, 1.5).side(), 312);
        assert_eq!(Grid::new(99, 1.0).cells, 7);
    }

    #[test]
    fn v0_19_the_loupe_flips_at_the_right_and_bottom_edges() {
        let size = (210, 260);
        assert_eq!(beside(p(100, 100), size, PRIMARY, 1.0), p(122, 122));
        assert_eq!(
            beside(p(2559, 1439), size, PRIMARY, 1.0),
            p(2559 - 22 - 210, 1439 - 22 - 260)
        );
    }

    /// Everywhere on a monitor, at 100 and 150 %: wholly visible, and never over
    /// the cursor.
    #[test]
    fn v0_19_the_loupe_stays_on_its_monitor_and_off_the_cursor() {
        let left = Rect {
            x: -1920,
            y: -200,
            w: 1920,
            h: 1080,
        };
        for (monitor, scale, size) in [(PRIMARY, 1.5, (320, 400)), (left, 1.0, (210, 260))] {
            for x in (monitor.x..monitor.x + monitor.w).step_by(37) {
                for y in (monitor.y..monitor.y + monitor.h).step_by(29) {
                    let at = beside(p(x, y), size, monitor, scale);
                    let panel = Rect {
                        x: at.x,
                        y: at.y,
                        w: size.0,
                        h: size.1,
                    };
                    assert!(monitor.contains(at), "{x},{y}");
                    assert!(monitor.contains(p(at.x + size.0 - 1, at.y + size.1 - 1)));
                    assert!(!panel.contains(p(x, y)), "covers the cursor at {x},{y}");
                }
            }
        }
    }

    #[test]
    fn v0_19_a_monitor_smaller_than_the_loupe_pins_it_to_the_corner() {
        let tiny = Rect {
            x: 10,
            y: 10,
            w: 100,
            h: 100,
        };
        assert_eq!(beside(p(50, 50), (200, 200), tiny, 1.0), p(10, 10));
    }
}
