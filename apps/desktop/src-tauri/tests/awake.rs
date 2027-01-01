//! Awake against real Windows (v0.19): the request is held, changed and let
//! go; the deadline ends it unasked; Focus's thread and Awake's never touch
//! each other's.
//!
//! What a thread holds is read from the flags `SetThreadExecutionState`
//! returns, as in `focus_power.rs`. The machine-wide sum includes every other
//! app, so it is used only where it can prove something. Nothing here sleeps
//! the PC; that is a hand run (`docs/verify/v0.19-awake.md`).

#![cfg(windows)]

use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use takyon_lib::awake::worker::{self, set_state};
use takyon_lib::awake::{Awake, Hold, Os, Poke, Status, Woke};
use takyon_lib::focus::power::keep_awake;
use takyon_lib::focus::runtime::now_ms;
use windows::Win32::System::Power::{
    CallNtPowerInformation, SystemExecutionState, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
};

const PC: u32 = ES_SYSTEM_REQUIRED.0;
const SCREEN: u32 = ES_DISPLAY_REQUIRED.0;

/// One at a time: the machine-wide sum would see a neighbour's request.
static ALONE: Mutex<()> = Mutex::new(());

fn alone() -> MutexGuard<'static, ()> {
    ALONE.lock().unwrap_or_else(|p| p.into_inner())
}

/// Everything any thread on this PC holds.
fn machine() -> u32 {
    let mut state = 0u32;
    let status = unsafe {
        CallNtPowerInformation(
            SystemExecutionState,
            None,
            0,
            Some((&raw mut state).cast()),
            size_of::<u32>() as u32,
        )
    };
    assert!(status.is_ok(), "{status:?}");
    state
}

fn until(what: &str, mut done: impl FnMut() -> bool) {
    let start = Instant::now();
    while !done() {
        assert!(start.elapsed() < Duration::from_secs(5), "{what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// The real thing, reporting what the thread held before each request.
struct Recorder {
    real: Box<dyn Os>,
    before: Arc<Mutex<Vec<u32>>>,
}

impl Os for Recorder {
    fn request(&mut self, hold: Option<Hold>) -> bool {
        let before = set_state(hold);
        self.before.lock().unwrap().extend(before);
        before.is_some()
    }
    fn arm(&mut self, ends_at: Option<u64>) -> bool {
        self.real.arm(ends_at)
    }
    fn wait(&mut self) -> Woke {
        self.real.wait()
    }
}

fn recorded() -> (Awake, Arc<Mutex<Vec<u32>>>, Receiver<Status>) {
    let before = Arc::new(Mutex::new(Vec::new()));
    let log = before.clone();
    let (tx, changes) = channel();
    let tx = Mutex::new(tx);
    let awake = Awake::with_os(
        Box::new(move || {
            let (real, poke) = worker::make()?;
            let before = log.clone();
            Some((
                Box::new(Recorder { real, before }) as Box<dyn Os>,
                poke as Poke,
            ))
        }),
        Arc::new(move |s| {
            let _ = tx.lock().unwrap().send(s);
        }),
    );
    (awake, before, changes)
}

/// The PC or screen half of what the thread held before its last request.
fn last(before: &Mutex<Vec<u32>>) -> u32 {
    before.lock().unwrap().last().copied().unwrap() & (PC | SCREEN)
}

#[test]
fn v0_19_windows_holds_what_awake_says_and_lets_go() {
    let _alone = alone();
    let (awake, before, _changes) = recorded();
    assert!(awake.start(None, false).unwrap().on);
    assert_eq!(last(&before), 0, "a new thread holds nothing");
    assert_eq!(machine() & PC, PC);

    assert!(awake.set_screen(true).unwrap().screen);
    assert_eq!(last(&before), PC);
    assert_eq!(machine() & SCREEN, SCREEN);

    assert!(!awake.stop().unwrap().on);
    assert_eq!(last(&before), PC | SCREEN);
    awake.start(None, false).unwrap();
    assert_eq!(last(&before), 0, "stop let go of both");
    awake.stop().unwrap();
}

/// Nobody asks: the timer alone ends it, and every surface is told.
#[test]
fn v0_19_the_deadline_turns_it_off_unasked() {
    let _alone = alone();
    let (awake, before, changes) = recorded();
    let ends_at = now_ms() + 400;
    awake.start(Some(ends_at), true).unwrap();
    let seen = |s: Status| (s.on, s.ends_at);
    let next = || changes.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(seen(next()), (true, Some(ends_at)));
    assert_eq!(seen(next()), (false, None));
    assert!(now_ms() >= ends_at, "early");
    assert!(!awake.status().on);
    assert_eq!(last(&before), PC | SCREEN, "released from held");
}

/// What a PC slept past its deadline looks like on resume.
#[test]
fn v0_19_a_deadline_already_past_ends_at_once() {
    let _alone = alone();
    let (awake, _before, changes) = recorded();
    awake.start(Some(now_ms() - 60_000), false).unwrap();
    changes.recv_timeout(Duration::from_secs(5)).unwrap();
    until("still on", || !awake.status().on);
}

/// The brief's rule, both ways round. `keep_awake` is the call Focus's thread
/// makes when a session starts, pauses its hurdle or ends.
#[test]
fn v0_19_focus_and_awake_never_drop_each_other() {
    let _alone = alone();
    let (awake, before, _changes) = recorded();
    keep_awake(true);
    awake.start(None, false).unwrap();

    keep_awake(false);
    awake.set_screen(true).unwrap();
    assert_eq!(last(&before), PC, "Focus ending dropped Awake");

    keep_awake(true);
    awake.stop().unwrap();
    assert!(keep_awake(false), "Awake ending dropped Focus's hold");
}

/// Quit and crash are off: Windows counts per thread, and the page does not
/// say what a thread's end does. Provable only while nobody else holds the
/// screen, so a video playing skips it aloud.
#[test]
fn v0_19_a_threads_end_drops_its_request() {
    let _alone = alone();
    if machine() & SCREEN != 0 {
        eprintln!("skipped: another app holds the screen on");
        return;
    }
    std::thread::spawn(|| {
        set_state(Some(Hold { screen: true })).unwrap();
        assert_eq!(machine() & SCREEN, SCREEN);
    })
    .join()
    .unwrap();
    until("the request outlived its thread", || {
        machine() & SCREEN == 0
    });
}
