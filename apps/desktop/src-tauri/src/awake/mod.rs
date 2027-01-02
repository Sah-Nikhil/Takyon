//! Awake (v0.19): keep this PC from sleeping, with or without its screen,
//! until turned off or until a set time. No Focus session involved.
//!
//! Windows keeps the request per thread, so Awake owns one thread and Focus
//! keeps its own (`focus::power::keep_awake`): neither can end the other's.
//! The thread starts on first use, sleeps on kernel objects and never polls.
//! A session outlives the process in `settings.db` ([`resume`]), so an update
//! or a reboot cannot let the PC sleep. Plan and the limits Windows sets:
//! `docs/plans/v0.19-awake.md`.

pub mod ipc;
pub mod session;
#[cfg(windows)]
pub mod worker;

use std::sync::mpsc::{channel, Receiver, Sender, TryRecvError};
use std::sync::{Arc, Mutex};

use jiff::tz::TimeZone;
use jiff::Timestamp;

use crate::focus::runtime::now_ms;
use crate::prefs::{self, Prefs};
pub use session::{Hold, Machine, Os, Status, Woke};

/// Told of every change, from Awake's thread.
pub type Emit = Arc<dyn Fn(Status) + Send + Sync>;
/// Ends the thread's [`Os::wait`] early.
pub type Poke = Arc<dyn Fn() + Send + Sync>;
/// Makes the machine half of one thread. None = it could not be set up.
pub type MakeOs = Box<dyn Fn() -> Option<(Box<dyn Os>, Poke)> + Send + Sync>;

pub const REFUSED: &str = "Windows refused to keep this PC awake.";
pub const REFUSED_SCREEN: &str = "Windows refused to change the screen setting.";
pub const UNSUPPORTED: &str = "Keep Awake works on Windows only, for now.";

enum Ask {
    Start { ends_at: Option<u64>, screen: bool },
    Screen(bool),
    Stop,
}

struct Message {
    ask: Ask,
    reply: Sender<Result<Status, &'static str>>,
}

struct Link {
    tx: Sender<Message>,
    poke: Poke,
}

/// A dropped link retires its thread, and its request with it: a hold nobody
/// can reach must not outlive the way to end it.
impl Drop for Link {
    fn drop(&mut self) {
        self.tx = channel().0;
        (self.poke)();
    }
}

/// The handle every surface holds. One session at most.
pub struct Awake {
    make: Option<MakeOs>,
    link: Mutex<Option<Link>>,
    status: Arc<Mutex<Status>>,
    emit: Emit,
}

impl Awake {
    /// Over the real machine. Costs nothing until the first start.
    pub fn new(emit: Emit) -> Self {
        #[cfg(windows)]
        return Self::with_os(Box::new(worker::make), emit);
        #[cfg(not(windows))]
        Awake {
            make: None,
            link: Mutex::new(None),
            status: Arc::default(),
            emit,
        }
    }

    pub fn with_os(make: MakeOs, emit: Emit) -> Self {
        Awake {
            make: Some(make),
            link: Mutex::new(None),
            status: Arc::default(),
            emit,
        }
    }

    pub fn status(&self) -> Status {
        *lock(&self.status)
    }

    /// Hold from now until `ends_at` (wall clock ms), or until turned off.
    /// Replaces a running session. Err is the sentence to show.
    pub fn start(&self, ends_at: Option<u64>, screen: bool) -> Result<Status, &'static str> {
        self.ask(|| Ask::Start { ends_at, screen })
    }

    /// Hold the screen too, or let it go. No session = nothing to change.
    pub fn set_screen(&self, screen: bool) -> Result<Status, &'static str> {
        if !self.status().on {
            return Ok(self.status());
        }
        self.ask(|| Ask::Screen(screen))
    }

    pub fn stop(&self) -> Result<Status, &'static str> {
        if !self.status().on {
            return Ok(self.status());
        }
        self.ask(|| Ask::Stop)
    }

    /// Twice at most: a thread that ended after a refused release takes its
    /// unread messages with it, and the next one answers.
    fn ask(&self, ask: impl Fn() -> Ask) -> Result<Status, &'static str> {
        for _ in 0..2 {
            let (reply, answer) = channel();
            let asked: Poke;
            {
                let mut link = lock(&self.link);
                if link.is_none() {
                    *link = Some(self.spawn()?);
                }
                let Some(l) = link.as_ref() else { break };
                if l.tx.send(Message { ask: ask(), reply }).is_err() {
                    *link = None;
                    continue;
                }
                asked = l.poke.clone();
                asked();
            }
            match answer.recv() {
                Ok(result) => return result,
                // Only the thread that failed: another caller may have
                // replaced it already.
                Err(_) => {
                    let mut link = lock(&self.link);
                    if link.as_ref().is_some_and(|l| Arc::ptr_eq(&l.poke, &asked)) {
                        *link = None;
                    }
                }
            }
        }
        Err(REFUSED)
    }

    fn spawn(&self) -> Result<Link, &'static str> {
        let make = self.make.as_ref().ok_or(UNSUPPORTED)?;
        let (os, poke) = make().ok_or(REFUSED)?;
        let (tx, rx) = channel();
        let (status, emit) = (self.status.clone(), self.emit.clone());
        std::thread::Builder::new()
            .name("awake".into())
            .spawn(move || run(Machine::new(os), &rx, &status, &emit))
            .map_err(|_| REFUSED)?;
        Ok(Link { tx, poke })
    }
}

/// Awake's thread. Every request to Windows is made here, and lapses with it.
fn run(mut machine: Machine, rx: &Receiver<Message>, status: &Mutex<Status>, emit: &Emit) {
    // Publish before replying, so a caller that reads next sees its own change;
    // emit after, since the listener may wait on the main thread.
    let publish = |now: Status| std::mem::replace(&mut *lock(status), now) != now;
    while !machine.spent() {
        let woke = machine.wait();
        loop {
            let message = match rx.try_recv() {
                Ok(message) => message,
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => return,
            };
            let result = match message.ask {
                Ask::Start { ends_at, screen } => {
                    machine.start(ends_at, screen).map_err(|_| REFUSED)
                }
                Ask::Screen(on) => machine.set_screen(on).map_err(|_| REFUSED_SCREEN),
                Ask::Stop => {
                    machine.stop();
                    Ok(())
                }
            };
            let changed = publish(machine.status());
            let _ = message.reply.send(result.map(|()| machine.status()));
            if changed {
                emit(machine.status());
            }
            if machine.spent() {
                return;
            }
        }
        // Deadline first: a session slept past must not hold again.
        machine.tick(now_ms());
        if woke == Woke::UserBack {
            machine.user_back();
        }
        if publish(machine.status()) {
            emit(machine.status());
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

const UNTIL_OFF: &str = "until-off";

/// Keep what is running for the next start, or forget it once it is off.
pub fn remember(prefs: &Prefs, status: Status) {
    let kept = match (status.on, status.ends_at) {
        (false, _) => prefs.remove(prefs::AWAKE_SESSION),
        (true, None) => prefs.set(prefs::AWAKE_SESSION, UNTIL_OFF),
        (true, Some(ms)) => prefs.set(prefs::AWAKE_SESSION, &ms.to_string()),
    };
    if let Err(e) = kept {
        eprintln!("[takyon] Keep Awake will not survive a restart: {e}");
    }
}

/// Take up the session the last run left, unless its end has passed or the user
/// was quicker. A refusal keeps it stored, for the next start to try again.
pub fn resume(awake: &Awake, prefs: &Prefs, now: u64) {
    let Some(stored) = prefs.get(prefs::AWAKE_SESSION) else {
        return;
    };
    if awake.status().on {
        return;
    }
    let ends_at = match stored.parse::<u64>() {
        Ok(ms) if ms > now => Some(ms),
        Err(_) if stored == UNTIL_OFF => None,
        _ => {
            let _ = prefs.remove(prefs::AWAKE_SESSION);
            return;
        }
    };
    if let Err(e) = awake.start(ends_at, prefs::flag(prefs, prefs::AWAKE_SCREEN, false)) {
        eprintln!("[takyon] Keep Awake was not taken up again: {e}");
    }
}

/// The tray's line while on. An end time, not a countdown: nothing to redraw.
pub fn tray_line(status: Status, local: &TimeZone, hour24: bool) -> Option<String> {
    if !status.on {
        return None;
    }
    let end = status
        .ends_at
        .and_then(|ms| Timestamp::from_millisecond(i64::try_from(ms).ok()?).ok())
        .map(|t| {
            let face = if hour24 { "%H:%M" } else { "%-I:%M %p" };
            t.to_zoned(local.clone()).strftime(face).to_string()
        });
    Some(match end {
        Some(end) => format!("Awake until {end}"),
        None => "Awake until turned off".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(ends_at: Option<u64>) -> Status {
        Status {
            on: true,
            ends_at,
            screen: false,
        }
    }

    #[test]
    fn v0_19_the_tray_line_names_the_end() {
        let half_four = "2026-01-15T16:30:00Z"
            .parse::<Timestamp>()
            .unwrap()
            .as_millisecond() as u64;
        let utc = TimeZone::UTC;
        let line = |s, h24| tray_line(s, &utc, h24);
        assert_eq!(
            line(on(Some(half_four)), false).as_deref(),
            Some("Awake until 4:30 PM")
        );
        assert_eq!(
            line(on(Some(half_four)), true).as_deref(),
            Some("Awake until 16:30")
        );
        assert_eq!(
            line(on(None), false).as_deref(),
            Some("Awake until turned off")
        );
        assert_eq!(line(Status::default(), false), None);
    }

    /// Answers over a channel, like Windows' event: `wait` blocks for a poke.
    struct Scripted {
        pokes: Receiver<()>,
        lets_go: bool,
    }

    impl Os for Scripted {
        fn request(&mut self, hold: Option<Hold>) -> bool {
            hold.is_some() || self.lets_go
        }
        fn arm(&mut self, _: Option<u64>) -> bool {
            true
        }
        fn wait(&mut self) -> Woke {
            let _ = self.pokes.recv();
            Woke::Other
        }
    }

    /// Windows refuses to let go: off anyway, and the next start works, on a
    /// new thread.
    #[test]
    fn v0_19_a_refused_release_ends_the_thread_and_the_next_start_gets_another() {
        let threads = Arc::new(Mutex::new(0));
        let count = threads.clone();
        let awake = Awake::with_os(
            Box::new(move || {
                *count.lock().unwrap() += 1;
                let (tx, pokes) = channel();
                let os = Scripted {
                    pokes,
                    lets_go: false,
                };
                Some((
                    Box::new(os) as Box<dyn Os>,
                    Arc::new(move || {
                        let _ = tx.send(());
                    }) as Poke,
                ))
            }),
            Arc::new(|_| {}),
        );
        assert!(awake.start(None, false).unwrap().on);
        assert!(!awake.stop().unwrap().on);
        assert!(awake.start(None, false).unwrap().on);
        assert_eq!(*threads.lock().unwrap(), 2);
    }

    /// Every thread refuses to let go, and callers pile onto the one ending.
    /// None may drop a link another caller just made: off must mean every
    /// thread but the reachable one is gone.
    #[test]
    fn v0_19_callers_racing_a_dying_thread_never_strand_the_next_one() {
        let alive = Arc::new(Mutex::new(0i32));
        /// Keeps a sender, like Windows' event: losing the link wakes nothing.
        struct Counted(Scripted, Arc<Mutex<i32>>, #[allow(dead_code)] Sender<()>);
        impl Drop for Counted {
            fn drop(&mut self) {
                *self.1.lock().unwrap() -= 1;
            }
        }
        impl Os for Counted {
            fn request(&mut self, hold: Option<Hold>) -> bool {
                self.0.request(hold)
            }
            fn arm(&mut self, ends_at: Option<u64>) -> bool {
                self.0.arm(ends_at)
            }
            fn wait(&mut self) -> Woke {
                self.0.wait()
            }
        }
        let count = alive.clone();
        let awake = Arc::new(Awake::with_os(
            Box::new(move || {
                *count.lock().unwrap() += 1;
                let (tx, pokes) = channel();
                let os = Scripted {
                    pokes,
                    lets_go: false,
                };
                Some((
                    Box::new(Counted(os, count.clone(), tx.clone())) as Box<dyn Os>,
                    Arc::new(move || {
                        let _ = tx.send(());
                    }) as Poke,
                ))
            }),
            Arc::new(|_| {}),
        ));
        for _ in 0..200 {
            awake.start(None, false).unwrap();
            let racers: Vec<_> = (0..4)
                .map(|n| {
                    let awake = awake.clone();
                    std::thread::spawn(move || match n {
                        0 => awake.stop().map(|_| ()),
                        // Four at once can exhaust both tries; a refusal is fine.
                        _ => awake.start(None, false).map(|_| ()),
                    })
                })
                .collect();
            for r in racers {
                let _ = r.join().unwrap();
            }
        }
        drop(awake);
        let start = std::time::Instant::now();
        while *alive.lock().unwrap() != 0 {
            assert!(start.elapsed().as_secs() < 5, "a thread was stranded");
            std::thread::yield_now();
        }
    }

    /// An Awake over a machine that always agrees, storing what it does, as the
    /// real one does. A second over the same settings is the next start.
    fn stored_in(prefs: &Arc<Prefs>) -> Awake {
        let prefs = prefs.clone();
        Awake::with_os(
            Box::new(|| {
                let (tx, pokes) = channel();
                let os = Scripted {
                    pokes,
                    lets_go: true,
                };
                Some((
                    Box::new(os) as Box<dyn Os>,
                    Arc::new(move || {
                        let _ = tx.send(());
                    }) as Poke,
                ))
            }),
            Arc::new(move |status| remember(&prefs, status)),
        )
    }

    /// The change is stored after the caller is answered, so a test waits.
    fn stored(prefs: &Prefs, want: Option<&str>) {
        for _ in 0..500 {
            if prefs.get(prefs::AWAKE_SESSION).as_deref() == want {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert_eq!(prefs.get(prefs::AWAKE_SESSION).as_deref(), want);
    }

    #[test]
    fn v0_20_a_session_is_taken_up_again_by_the_next_start() {
        let prefs = Arc::new(Prefs::open(None).unwrap());
        prefs.set(prefs::AWAKE_SCREEN, "1").unwrap();
        for ends_at in [None, Some(now_ms() + 3_600_000)] {
            let first = stored_in(&prefs);
            first.start(ends_at, true).unwrap();
            stored(
                &prefs,
                Some(&ends_at.map_or(UNTIL_OFF.into(), |ms: u64| ms.to_string())),
            );
            // Quit, crash or update: nobody says stop.
            drop(first);

            let next = stored_in(&prefs);
            resume(&next, &prefs, now_ms());
            let status = next.status();
            assert!(status.on && status.screen, "{ends_at:?}");
            assert_eq!(status.ends_at, ends_at);
            next.stop().unwrap();
            stored(&prefs, None);
        }
    }

    #[test]
    fn v0_20_nothing_is_taken_up_once_it_ended_or_was_turned_off() {
        let prefs = Arc::new(Prefs::open(None).unwrap());
        let awake = stored_in(&prefs);
        resume(&awake, &prefs, 1_000);
        assert!(!awake.status().on, "never started");

        for (kept, why) in [("1000", "ended while closed"), ("soon", "unreadable")] {
            prefs.set(prefs::AWAKE_SESSION, kept).unwrap();
            resume(&awake, &prefs, 1_000);
            assert!(!awake.status().on, "{why}");
            assert_eq!(prefs.get(prefs::AWAKE_SESSION), None, "{why}");
        }
    }

    /// Someone who starts a new one in the first moments keeps theirs.
    #[test]
    fn v0_20_a_session_started_first_is_not_replaced() {
        let prefs = Arc::new(Prefs::open(None).unwrap());
        let awake = stored_in(&prefs);
        let ends_at = now_ms() + 60_000;
        awake.start(Some(ends_at), false).unwrap();
        stored(&prefs, Some(&ends_at.to_string()));
        prefs.set(prefs::AWAKE_SESSION, UNTIL_OFF).unwrap();
        resume(&awake, &prefs, now_ms());
        assert_eq!(awake.status().ends_at, Some(ends_at));
    }

    #[test]
    fn v0_19_a_machine_that_cannot_be_set_up_says_so_and_stays_off() {
        let awake = Awake::with_os(Box::new(|| None), Arc::new(|_| {}));
        assert_eq!(awake.start(None, false), Err(REFUSED));
        assert!(!awake.status().on);
    }
}
