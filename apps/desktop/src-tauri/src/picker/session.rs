//! What each input does while the picker is open. Pure: `overlay.rs` turns
//! window messages into [`Input`] and carries out the [`Effect`].
//!
//! A press only arms; its release acts. Closing on the way down would hand the
//! release, or a held key's auto-repeat, to whatever is under the overlay.

use super::geometry::{Point, Rect, DEFAULT_ZOOM, ZOOMS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Button {
    Left,
    Right,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    Enter,
    Escape,
    /// One pixel this way.
    Arrow(i32, i32),
}

#[derive(Clone, Copy, Debug)]
pub enum Input {
    Move(Point),
    Down(Button, Point),
    Up(Button),
    /// `repeat`: the key was already down, so this is auto-repeat.
    KeyDown {
        key: Key,
        repeat: bool,
    },
    KeyUp(Key),
    /// Raw wheel delta. 120 is one notch; a touchpad sends less, more often.
    Wheel(i32),
    /// Another window took the mouse, so a pressed button's release went there.
    MouseLost,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    None,
    Redraw,
    /// Move the real cursor here. The move it causes redraws.
    Warp(Point),
    Pick(Point),
    Cancel,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Armed {
    Mouse(Button),
    Key(Key),
}

const NOTCH: i32 = 120;

/// The picker's state, in shot space.
pub struct Session {
    at: Point,
    zoom: usize,
    armed: Option<Armed>,
    wheel: i32,
    bounds: Rect,
}

impl Session {
    /// `bounds` is the whole shot; `at` is where the cursor is now.
    pub fn new(at: Point, bounds: Rect) -> Session {
        Session {
            at: bounds.clamp(at),
            zoom: DEFAULT_ZOOM,
            armed: None,
            wheel: 0,
            bounds,
        }
    }

    pub fn at(&self) -> Point {
        self.at
    }

    pub fn zoom(&self) -> usize {
        self.zoom
    }

    pub fn on(&mut self, input: Input) -> Effect {
        match input {
            // Frozen while armed: what was on show at the press is what is
            // copied, even if the hand slips before the release.
            Input::Move(p) if self.armed.is_none() => self.move_to(p),
            Input::Move(_) => Effect::None,
            Input::Down(button, p) if self.armed.is_none() => {
                self.armed = Some(Armed::Mouse(button));
                self.move_to(p)
            }
            Input::Down(..) => Effect::None,
            Input::Up(button) => self.release(Armed::Mouse(button)),
            // A key held since before the overlay opened, such as the Enter that
            // ran the Command, arrives only as a repeat. It never arms.
            Input::KeyDown {
                key: Key::Arrow(dx, dy),
                ..
            } if self.armed.is_none() => {
                let to = self.bounds.clamp(Point {
                    x: self.at.x + dx,
                    y: self.at.y + dy,
                });
                if to == self.at {
                    Effect::None
                } else {
                    Effect::Warp(to)
                }
            }
            // Escape arms over anything: the way out never waits on a release
            // that may not come.
            Input::KeyDown { key, repeat: false }
                if key == Key::Escape || (key == Key::Enter && self.armed.is_none()) =>
            {
                self.armed = Some(Armed::Key(key));
                Effect::None
            }
            Input::KeyDown { .. } => Effect::None,
            Input::KeyUp(key) => self.release(Armed::Key(key)),
            Input::Wheel(delta) => self.scroll(delta),
            Input::MouseLost if matches!(self.armed, Some(Armed::Mouse(_))) => Effect::Cancel,
            Input::MouseLost => Effect::None,
        }
    }

    fn move_to(&mut self, p: Point) -> Effect {
        let to = self.bounds.clamp(p);
        if to == self.at {
            return Effect::None;
        }
        self.at = to;
        Effect::Redraw
    }

    fn release(&mut self, what: Armed) -> Effect {
        if self.armed != Some(what) {
            return Effect::None;
        }
        self.armed = None;
        match what {
            Armed::Mouse(Button::Left) | Armed::Key(Key::Enter) => Effect::Pick(self.at),
            _ => Effect::Cancel,
        }
    }

    fn scroll(&mut self, delta: i32) -> Effect {
        self.wheel += delta;
        let steps = self.wheel / NOTCH;
        self.wheel %= NOTCH;
        let last = ZOOMS.len() as i32 - 1;
        let zoom = (self.zoom as i32 + steps).clamp(0, last) as usize;
        if zoom == self.zoom {
            return Effect::None;
        }
        self.zoom = zoom;
        Effect::Redraw
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn p(x: i32, y: i32) -> Point {
        Point { x, y }
    }

    fn session() -> Session {
        let bounds = Rect {
            x: 0,
            y: 0,
            w: 1000,
            h: 800,
        };
        Session::new(p(500, 400), bounds)
    }

    fn down(key: Key) -> Input {
        Input::KeyDown { key, repeat: false }
    }

    /// The overlay must still be there for the release, or the app underneath
    /// gets it.
    #[test]
    fn v0_19_a_click_picks_on_release_at_the_pressed_pixel() {
        let mut s = session();
        assert_eq!(s.on(Input::Down(Button::Left, p(10, 20))), Effect::Redraw);
        assert_eq!(s.on(Input::Move(p(12, 25))), Effect::None, "hand slipped");
        assert_eq!(s.at(), p(10, 20));
        assert_eq!(s.on(Input::Up(Button::Left)), Effect::Pick(p(10, 20)));
    }

    #[test]
    fn v0_19_right_click_and_escape_cancel_on_release() {
        let mut s = session();
        s.on(Input::Down(Button::Right, p(10, 20)));
        assert_eq!(s.on(Input::Up(Button::Right)), Effect::Cancel);

        let mut s = session();
        assert_eq!(s.on(down(Key::Escape)), Effect::None);
        assert_eq!(s.on(Input::KeyUp(Key::Escape)), Effect::Cancel);
    }

    /// The Enter that ran the Command is still down when the overlay opens.
    #[test]
    fn v0_19_a_key_held_since_before_the_picker_opened_does_nothing() {
        let mut s = session();
        let held = Input::KeyDown {
            key: Key::Enter,
            repeat: true,
        };
        assert_eq!(s.on(held), Effect::None);
        assert_eq!(s.on(Input::KeyUp(Key::Enter)), Effect::None);
        // A fresh press then works.
        s.on(down(Key::Enter));
        assert_eq!(s.on(Input::KeyUp(Key::Enter)), Effect::Pick(p(500, 400)));
    }

    #[test]
    fn v0_19_a_button_pressed_before_the_picker_opened_does_nothing_on_release() {
        assert_eq!(session().on(Input::Up(Button::Left)), Effect::None);
        assert_eq!(session().on(Input::Up(Button::Right)), Effect::None);
    }

    /// Two buttons at once: the first press owns the gesture.
    #[test]
    fn v0_19_a_second_press_does_not_change_what_the_first_will_do() {
        let mut s = session();
        s.on(Input::Down(Button::Left, p(10, 20)));
        assert_eq!(s.on(Input::Down(Button::Right, p(50, 60))), Effect::None);
        assert_eq!(s.on(Input::Up(Button::Right)), Effect::None);
        assert_eq!(s.on(Input::Up(Button::Left)), Effect::Pick(p(10, 20)));
    }

    /// A release that went to another window must not leave a picker nothing
    /// can close.
    #[test]
    fn v0_19_a_lost_release_never_blocks_the_way_out() {
        let mut s = session();
        s.on(Input::Down(Button::Left, p(10, 20)));
        assert_eq!(s.on(Input::MouseLost), Effect::Cancel);

        let mut s = session();
        s.on(Input::Down(Button::Left, p(10, 20)));
        s.on(down(Key::Escape));
        assert_eq!(s.on(Input::Up(Button::Left)), Effect::None, "no pick");
        assert_eq!(s.on(Input::KeyUp(Key::Escape)), Effect::Cancel);

        // The mouse going elsewhere with nothing pressed means nothing.
        assert_eq!(session().on(Input::MouseLost), Effect::None);
    }

    #[test]
    fn v0_19_arrows_move_the_cursor_one_pixel_and_repeat_when_held() {
        let mut s = session();
        assert_eq!(s.on(down(Key::Arrow(1, 0))), Effect::Warp(p(501, 400)));
        // The real cursor moves, and its message is what moves the session.
        assert_eq!(s.at(), p(500, 400));
        s.on(Input::Move(p(501, 400)));
        let held = Input::KeyDown {
            key: Key::Arrow(0, -1),
            repeat: true,
        };
        assert_eq!(s.on(held), Effect::Warp(p(501, 399)));
    }

    #[test]
    fn v0_19_an_arrow_at_the_edge_of_the_screen_stays_put() {
        let mut s = session();
        s.on(Input::Move(p(999, 0)));
        assert_eq!(s.on(down(Key::Arrow(1, 0))), Effect::None);
        assert_eq!(s.on(down(Key::Arrow(0, -1))), Effect::None);
    }

    #[test]
    fn v0_19_the_wheel_zooms_by_notches_and_stops_at_both_ends() {
        let mut s = session();
        assert_eq!(s.on(Input::Wheel(120)), Effect::Redraw);
        assert_eq!(s.zoom(), DEFAULT_ZOOM + 1);
        // A touchpad's small deltas add up to a notch.
        assert_eq!(s.on(Input::Wheel(-60)), Effect::None);
        assert_eq!(s.on(Input::Wheel(-60)), Effect::Redraw);
        assert_eq!(s.zoom(), DEFAULT_ZOOM);
        s.on(Input::Wheel(120 * 50));
        assert_eq!(s.zoom(), ZOOMS.len() - 1);
        s.on(Input::Wheel(-120 * 50));
        assert_eq!(s.zoom(), 0);
    }

    #[test]
    fn v0_19_the_picker_opens_inside_the_shot_wherever_the_cursor_was() {
        let bounds = Rect {
            x: 0,
            y: 0,
            w: 100,
            h: 100,
        };
        assert_eq!(Session::new(p(-5, 400), bounds).at(), p(0, 99));
    }
}
