//! Awake's rules, with no OS and no clock: when a typed line ends, and what a
//! start, a stop, a resume or a deadline does to the request being held.
//!
//! [`Os`] is the seam. `worker.rs` implements it over Win32 and drives this
//! from one thread; tests implement it over a list and pass their own time.

use jiff::tz::{AmbiguousOffset, TimeZone};
use jiff::Timestamp;

use crate::focus::duration::{self, DurationError};

/// When a typed line ends, ms since the epoch. Empty line = None: no end.
///
/// Lengths and `until …` are Focus's grammar; a bare `4:30pm` also reads as
/// `until`. Clock times resolve in `local`, so a DST change in between keeps
/// the time asked for, not the ms counted.
pub fn deadline(text: &str, now: u64, local: &TimeZone) -> Result<Option<u64>, DurationError> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    let zoned = i64::try_from(now)
        .ok()
        .and_then(|ms| Timestamp::from_millisecond(ms).ok())
        .ok_or(DurationError::Unrecognised)?
        .to_zoned(local.clone());
    let time = zoned.time();
    let of_day = ((i32::from(time.hour()) * 60 + i32::from(time.minute())) * 60
        + i32::from(time.second())) as u32
        * 1000
        + time.millisecond() as u32;

    let (ms, clock_time) = match duration::parse(text, of_day) {
        Ok(ms) => (ms, duration::is_until(text)),
        Err(DurationError::Unrecognised) => {
            (duration::parse(&format!("until {text}"), of_day)?, true)
        }
        Err(e) => return Err(e),
    };
    let counted = now.saturating_add(ms);
    if !clock_time {
        return Ok(Some(counted));
    }
    let wall = zoned
        .datetime()
        .checked_add(jiff::SignedDuration::from_millis(ms as i64));
    let Ok(wall) = wall else {
        return Ok(Some(counted));
    };
    // A repeated hour reads as its first pass, unless that one is behind us.
    // `parse` counts by the clock face, so today's second pass looks a day off.
    let at = local.to_ambiguous_timestamp(wall);
    let today = wall
        .checked_sub(jiff::Span::new().days(1))
        .map(|w| local.to_ambiguous_timestamp(w))
        .ok()
        .filter(|a| matches!(a.offset(), AmbiguousOffset::Fold { .. }));
    let ahead = [
        today.map(|a| a.later()),
        Some(at.compatible()),
        Some(at.later()),
    ]
    .into_iter()
    .filter_map(|t| u64::try_from(t?.ok()?.as_millisecond()).ok())
    .find(|&t| t > now);
    Ok(Some(ahead.unwrap_or(counted)))
}

/// What is being held awake.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Status {
    pub on: bool,
    /// Wall clock, ms since the epoch. None = until turned off.
    pub ends_at: Option<u64>,
    /// The screen is held on too.
    pub screen: bool,
}

/// One request to the OS: the PC, or the PC and its screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Hold {
    pub screen: bool,
}

/// Why the worker thread woke.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Woke {
    /// The user is back after a sleep.
    UserBack,
    /// A message, the deadline, or a wake nobody attended.
    Other,
}

/// What Awake needs from the machine. Called from one thread only: Windows
/// keeps the request per thread.
pub trait Os: Send {
    /// Replace this thread's request; None lets go. False = refused.
    fn request(&mut self, hold: Option<Hold>) -> bool;
    /// Wake [`wait`](Self::wait) at this wall-clock ms; None disarms. False = refused.
    fn arm(&mut self, ends_at: Option<u64>) -> bool;
    /// Block until there is something to do.
    fn wait(&mut self) -> Woke;
}

/// The OS said no. Whatever was held before still is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Refused;

pub struct Machine {
    os: Box<dyn Os>,
    status: Status,
    spent: bool,
}

impl Machine {
    pub fn new(os: Box<dyn Os>) -> Self {
        Machine {
            os,
            status: Status::default(),
            spent: false,
        }
    }

    pub fn status(&self) -> Status {
        self.status
    }

    /// Windows would not let go. Only this thread's exit drops the request.
    pub fn spent(&self) -> bool {
        self.spent
    }

    pub fn wait(&mut self) -> Woke {
        self.os.wait()
    }

    /// Hold from now, replacing any session. The timer is armed first: a hold
    /// with no way to end is worse than none.
    pub fn start(&mut self, ends_at: Option<u64>, screen: bool) -> Result<(), Refused> {
        let before = self.status;
        if self.os.arm(ends_at) && self.os.request(Some(Hold { screen })) {
            self.status = Status {
                on: true,
                ends_at,
                screen,
            };
            return Ok(());
        }
        if !self.os.arm(before.ends_at) && before.ends_at.is_some() {
            self.stop();
        }
        Err(Refused)
    }

    /// Change the screen half of a running session. Nothing runs = nothing to do.
    pub fn set_screen(&mut self, screen: bool) -> Result<(), Refused> {
        if self.status.on && self.status.screen != screen {
            if !self.os.request(Some(Hold { screen })) {
                return Err(Refused);
            }
            self.status.screen = screen;
        }
        Ok(())
    }

    /// Let go. Always ends off: a refusal marks the thread [`spent`](Self::spent).
    pub fn stop(&mut self) {
        if !self.status.on {
            return;
        }
        self.os.arm(None);
        self.spent = !self.os.request(None);
        self.status = Status::default();
    }

    /// End a session whose time has come; else re-arm, since a clock change
    /// can fire the timer early. No timer = no end, so that stops too.
    pub fn tick(&mut self, now: u64) {
        let Some(ends_at) = self.status.ends_at else {
            return;
        };
        if now >= ends_at || !self.os.arm(Some(ends_at)) {
            self.stop();
        }
    }

    /// Ask again: Windows ends power requests when the user sleeps the PC.
    /// Refused = off, never a session that holds nothing.
    pub fn user_back(&mut self) {
        let hold = Hold {
            screen: self.status.screen,
        };
        if self.status.on && !self.os.request(Some(hold)) {
            self.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;

    const MIN: u64 = 60_000;

    fn utc() -> TimeZone {
        TimeZone::UTC
    }

    fn at(text: &str) -> u64 {
        text.parse::<Timestamp>().unwrap().as_millisecond() as u64
    }

    #[test]
    fn v0_19_an_empty_line_has_no_end() {
        assert_eq!(deadline("", 5, &utc()), Ok(None));
        assert_eq!(deadline("  ", 5, &utc()), Ok(None));
    }

    #[test]
    fn v0_19_a_length_ends_that_long_from_now() {
        let now = at("2026-01-15T14:30:00Z");
        assert_eq!(deadline("45m", now, &utc()), Ok(Some(now + 45 * MIN)));
        assert_eq!(deadline("2h", now, &utc()), Ok(Some(now + 120 * MIN)));
    }

    #[test]
    fn v0_19_a_time_ends_then_with_or_without_until() {
        let now = at("2026-01-15T14:30:20.500Z");
        let half_four = Ok(Some(at("2026-01-15T16:30:00Z")));
        assert_eq!(deadline("until 4:30pm", now, &utc()), half_four);
        assert_eq!(deadline("4:30pm", now, &utc()), half_four);
        assert_eq!(
            deadline("until 8am", now, &utc()),
            Ok(Some(at("2026-01-16T08:00:00Z")))
        );
    }

    #[test]
    fn v0_19_what_is_not_a_length_says_why() {
        let now = at("2026-01-15T14:30:00Z");
        for (text, why) in [
            ("soon", DurationError::Unrecognised),
            ("0m", DurationError::Zero),
            ("2 days", DurationError::OverDay),
        ] {
            assert_eq!(deadline(text, now, &utc()), Err(why), "{text}");
        }
    }

    /// New York, 2026: an hour back on 1 Nov, forward on 8 Mar. "Until 8 am" is
    /// 8 am, not a count of ms.
    #[test]
    fn v0_19_a_clock_time_survives_a_dst_change_and_a_length_ignores_it() {
        let ny = TimeZone::get("America/New_York").unwrap();
        let evening = at("2026-10-31T22:00:00-04:00");
        assert_eq!(
            deadline("until 8am", evening, &ny),
            Ok(Some(at("2026-11-01T08:00:00-05:00")))
        );
        assert_eq!(deadline("10h", evening, &ny), Ok(Some(evening + 600 * MIN)));
        let spring = at("2026-03-07T22:00:00-05:00");
        assert_eq!(
            deadline("until 8am", spring, &ny),
            Ok(Some(at("2026-03-08T08:00:00-04:00")))
        );
    }

    /// 1:45 happens twice that night; from the second 1:30, the first is past.
    #[test]
    fn v0_19_a_repeated_hour_never_ends_in_the_past() {
        let ny = TimeZone::get("America/New_York").unwrap();
        let second = at("2026-11-01T01:30:00-05:00");
        assert_eq!(
            deadline("until 1:45am", second, &ny),
            Ok(Some(second + 15 * MIN))
        );
        // 1:45 has gone once and comes again in 55 minutes, not tomorrow.
        let between = at("2026-11-01T01:50:00-04:00");
        assert_eq!(
            deadline("until 1:45am", between, &ny),
            Ok(Some(between + 55 * MIN))
        );
        // The hour spring skips: tomorrow's 2:30, never a shifted today.
        let after_gap = at("2026-03-08T03:10:00-04:00");
        assert_eq!(
            deadline("until 2:30am", after_gap, &ny),
            Ok(Some(at("2026-03-09T02:30:00-04:00")))
        );
    }

    #[test]
    fn v0_19_a_clock_out_of_range_refuses_rather_than_panics() {
        assert_eq!(
            deadline("45m", u64::MAX, &utc()),
            Err(DurationError::Unrecognised)
        );
    }

    /// What the machine asked for, in order, and which answers to refuse.
    #[derive(Default)]
    struct Log {
        requests: Vec<Option<Hold>>,
        armed: Option<u64>,
        refuse_request: bool,
        refuse_arm: bool,
    }

    struct Fake(Arc<Mutex<Log>>);

    impl Os for Fake {
        fn request(&mut self, hold: Option<Hold>) -> bool {
            let mut log = self.0.lock().unwrap();
            if !log.refuse_request {
                log.requests.push(hold);
            }
            !log.refuse_request
        }
        fn arm(&mut self, ends_at: Option<u64>) -> bool {
            let mut log = self.0.lock().unwrap();
            if !log.refuse_arm {
                log.armed = ends_at;
            }
            !log.refuse_arm
        }
        fn wait(&mut self) -> Woke {
            Woke::Other
        }
    }

    fn machine() -> (Machine, Arc<Mutex<Log>>) {
        let log = Arc::new(Mutex::new(Log::default()));
        (Machine::new(Box::new(Fake(log.clone()))), log)
    }

    const PC: Option<Hold> = Some(Hold { screen: false });
    const SCREEN: Option<Hold> = Some(Hold { screen: true });

    #[test]
    fn v0_19_on_until_turned_off_arms_no_timer() {
        let (mut m, log) = machine();
        m.start(None, false).unwrap();
        m.tick(u64::MAX);
        assert!(m.status().on);
        assert_eq!(log.lock().unwrap().armed, None);
        m.stop();
        assert_eq!(m.status(), Status::default());
        assert_eq!(log.lock().unwrap().requests, [PC, None]);
    }

    /// The deadline is wall clock: a PC slept past it is off on the first tick
    /// after, however late.
    #[test]
    fn v0_19_the_deadline_ends_it_on_time_or_after_a_sleep_past_it() {
        for resumed_at in [1_000, 9_000_000] {
            let (mut m, log) = machine();
            m.start(Some(1_000), true).unwrap();
            m.tick(999);
            assert!(m.status().on, "a millisecond early");
            m.tick(resumed_at);
            assert!(!m.status().on);
            assert_eq!(log.lock().unwrap().armed, None);
            assert_eq!(log.lock().unwrap().requests, [SCREEN, None]);
        }
    }

    #[test]
    fn v0_19_a_second_start_replaces_the_first() {
        let (mut m, log) = machine();
        m.start(Some(1_000), false).unwrap();
        m.start(None, true).unwrap();
        m.tick(5_000);
        assert!(m.status().on, "the old deadline is gone");
        assert_eq!(log.lock().unwrap().requests, [PC, SCREEN]);
    }

    #[test]
    fn v0_19_a_refused_start_is_never_on() {
        for (refuse_request, refuse_arm) in [(true, false), (false, true)] {
            let (mut m, log) = machine();
            log.lock().unwrap().refuse_request = refuse_request;
            log.lock().unwrap().refuse_arm = refuse_arm;
            assert_eq!(m.start(Some(1_000), false), Err(Refused));
            assert_eq!(m.status(), Status::default());
            assert!(log.lock().unwrap().requests.is_empty());
            assert_eq!(log.lock().unwrap().armed, None);
        }
    }

    /// The first request is still in force, and so is its deadline.
    #[test]
    fn v0_19_a_refused_replacement_leaves_the_running_session_whole() {
        let (mut m, log) = machine();
        m.start(Some(1_000), false).unwrap();
        log.lock().unwrap().refuse_request = true;
        assert_eq!(m.start(Some(9_000), true), Err(Refused));
        assert_eq!(m.set_screen(true), Err(Refused));
        let kept = Status {
            on: true,
            ends_at: Some(1_000),
            screen: false,
        };
        assert_eq!(m.status(), kept);
        assert_eq!(log.lock().unwrap().armed, Some(1_000));
    }

    /// Off is off even when Windows will not let go: the thread has to end.
    #[test]
    fn v0_19_a_refused_release_spends_the_thread() {
        let (mut m, log) = machine();
        m.start(None, false).unwrap();
        assert!(!m.spent());
        log.lock().unwrap().refuse_request = true;
        m.stop();
        assert!(!m.status().on);
        assert!(m.spent());
    }

    #[test]
    fn v0_19_the_screen_switch_changes_a_running_session_only() {
        let (mut m, log) = machine();
        m.set_screen(true).unwrap();
        assert_eq!(m.status(), Status::default());
        m.start(Some(1_000), false).unwrap();
        m.set_screen(true).unwrap();
        assert!(m.status().screen);
        assert_eq!(m.status().ends_at, Some(1_000));
        assert_eq!(log.lock().unwrap().requests, [PC, SCREEN]);
    }

    #[test]
    fn v0_19_the_users_return_asks_again_and_a_refusal_turns_it_off() {
        let (mut m, log) = machine();
        m.user_back();
        assert!(log.lock().unwrap().requests.is_empty(), "nothing was on");
        m.start(None, true).unwrap();
        m.user_back();
        assert_eq!(log.lock().unwrap().requests, [SCREEN, SCREEN]);
        log.lock().unwrap().refuse_request = true;
        m.user_back();
        assert!(!m.status().on);
    }

    /// A deadline nothing will wake for would hold the PC for good.
    #[test]
    fn v0_19_a_timer_that_cannot_be_rearmed_ends_the_session() {
        let (mut m, log) = machine();
        m.start(Some(1_000), false).unwrap();
        log.lock().unwrap().refuse_arm = true;
        m.tick(10);
        assert!(!m.status().on);
    }
}
