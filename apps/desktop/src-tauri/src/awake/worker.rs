//! Awake's thread over Win32: the power request, the deadline, the way back
//! from sleep.
//!
//! An absolute waitable timer carries the deadline: it is wall clock, moves
//! with a clock change and counts time asleep, where a relative wait does not.
//! It never wakes the PC. Resume comes through a callback, so no window.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::Power::{
    PowerRegisterSuspendResumeNotification, PowerUnregisterSuspendResumeNotification,
    SetThreadExecutionState, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, ES_CONTINUOUS,
    ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, HPOWERNOTIFY,
};
use windows::Win32::System::Threading::{
    CancelWaitableTimer, CreateEventW, CreateWaitableTimerW, SetEvent, SetWaitableTimer,
    WaitForMultipleObjects, INFINITE,
};
use windows::Win32::UI::WindowsAndMessaging::{DEVICE_NOTIFY_CALLBACK, PBT_APMRESUMESUSPEND};

use super::{Hold, Os, Poke, Woke};

/// Replace this thread's power request. The flags held before, or None when
/// Windows refused.
pub fn set_state(hold: Option<Hold>) -> Option<u32> {
    let flags = match hold {
        Some(Hold { screen: true }) => ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
        Some(Hold { screen: false }) => ES_CONTINUOUS | ES_SYSTEM_REQUIRED,
        None => ES_CONTINUOUS,
    };
    // SAFETY: no pointers; affects the calling thread only.
    let before = unsafe { SetThreadExecutionState(flags) }.0;
    (before != 0).then_some(before)
}

/// Epoch ms as an absolute FILETIME: 100 ns ticks since 1601, UTC.
fn filetime(ms: u64) -> i64 {
    const EPOCH_MS: i64 = 11_644_473_600_000;
    i64::try_from(ms)
        .ok()
        .and_then(|ms| ms.checked_add(EPOCH_MS)?.checked_mul(10_000))
        .unwrap_or(i64::MAX)
}

/// Set from any thread, waited on by Awake's.
struct Signal {
    event: HANDLE,
    user_back: AtomicBool,
}

// SAFETY: an event handle is usable from any thread.
unsafe impl Send for Signal {}
unsafe impl Sync for Signal {}

impl Signal {
    fn set(&self) {
        // SAFETY: open until the last reference drops.
        let _ = unsafe { SetEvent(self.event) };
    }
}

impl Drop for Signal {
    fn drop(&mut self) {
        // SAFETY: last reference, so nobody waits on or sets it.
        let _ = unsafe { CloseHandle(self.event) };
    }
}

/// Any resume wakes the thread, so a deadline slept past ends it at once. Only
/// the user's return asks Windows again: a 3 am update must not pin the PC up.
unsafe extern "system" fn on_power(context: *const c_void, kind: u32, _: *const c_void) -> u32 {
    // SAFETY: `make` leaked one reference for this registration.
    let signal = unsafe { &*context.cast::<Signal>() };
    if kind == PBT_APMRESUMESUSPEND {
        signal.user_back.store(true, Ordering::Release);
    }
    signal.set();
    0
}

struct Win32 {
    signal: Arc<Signal>,
    timer: HANDLE,
    resume: Option<HPOWERNOTIFY>,
}

// SAFETY: made on the caller's thread, then owned by Awake's alone.
unsafe impl Send for Win32 {}

impl Drop for Win32 {
    fn drop(&mut self) {
        // SAFETY: ours, and nothing else holds them.
        unsafe {
            if let Some(resume) = self.resume.take() {
                let _ = PowerUnregisterSuspendResumeNotification(resume);
            }
            let _ = CloseHandle(self.timer);
        }
    }
}

/// One thread's worth of Windows, and the poke that wakes it.
pub fn make() -> Option<(Box<dyn Os>, Poke)> {
    // SAFETY: unnamed auto-reset objects, closed by their owners' `Drop`.
    let signal = Arc::new(Signal {
        event: unsafe { CreateEventW(None, false, false, PCWSTR::null()) }.ok()?,
        user_back: AtomicBool::new(false),
    });
    let mut os = Win32 {
        signal: signal.clone(),
        timer: unsafe { CreateWaitableTimerW(None, false, PCWSTR::null()) }.ok()?,
        resume: None,
    };

    // One reference leaked on purpose: Windows does not say a callback has
    // returned once unregistered. One per thread, so rarely two ever.
    let context = Arc::into_raw(signal.clone());
    let mut params = DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
        Callback: Some(on_power),
        Context: context as *mut c_void,
    };
    let mut registration = std::ptr::null_mut();
    let registered = unsafe {
        PowerRegisterSuspendResumeNotification(
            DEVICE_NOTIFY_CALLBACK,
            HANDLE(&raw mut params as *mut c_void),
            &mut registration,
        )
    };
    // Without it a session would claim to be on after a sleep dropped it.
    if registered.is_err() {
        return None;
    }
    os.resume = Some(HPOWERNOTIFY(registration as isize));
    Some((Box::new(os), Arc::new(move || signal.set())))
}

impl Os for Win32 {
    fn request(&mut self, hold: Option<Hold>) -> bool {
        set_state(hold).is_some()
    }

    fn arm(&mut self, ends_at: Option<u64>) -> bool {
        // SAFETY: our timer; the due time is copied before the call returns.
        unsafe {
            match ends_at {
                Some(ms) => SetWaitableTimer(self.timer, &filetime(ms), 0, None, None, false),
                None => CancelWaitableTimer(self.timer),
            }
        }
        .is_ok()
    }

    fn wait(&mut self) -> Woke {
        // SAFETY: both handles outlive the call.
        unsafe { WaitForMultipleObjects(&[self.signal.event, self.timer], false, INFINITE) };
        if self.signal.user_back.swap(false, Ordering::AcqRel) {
            Woke::UserBack
        } else {
            Woke::Other
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What Windows sends on a resume, and what the thread makes of it. An
    /// unattended wake must not read as the user's return.
    #[test]
    fn v0_19_only_the_users_return_reads_as_one() {
        use windows::Win32::UI::WindowsAndMessaging::PBT_APMRESUMEAUTOMATIC;
        let signal = Arc::new(Signal {
            event: unsafe { CreateEventW(None, false, false, PCWSTR::null()) }.unwrap(),
            user_back: AtomicBool::new(false),
        });
        let mut os = Win32 {
            signal: signal.clone(),
            timer: unsafe { CreateWaitableTimerW(None, false, PCWSTR::null()) }.unwrap(),
            resume: None,
        };
        let context = Arc::as_ptr(&signal).cast();
        for (kind, woke) in [
            (PBT_APMRESUMEAUTOMATIC, Woke::Other),
            (PBT_APMRESUMESUSPEND, Woke::UserBack),
            (PBT_APMRESUMEAUTOMATIC, Woke::Other),
        ] {
            // SAFETY: `signal` outlives the call.
            unsafe { on_power(context, kind, std::ptr::null()) };
            assert_eq!(os.wait(), woke);
        }
    }

    /// 1601-01-01 to 1970-01-01 is 116444736000000000 ticks (Microsoft's
    /// documented constant for this conversion).
    #[test]
    fn v0_19_epoch_ms_become_filetime_ticks_without_overflow() {
        assert_eq!(filetime(0), 116_444_736_000_000_000);
        assert_eq!(filetime(1), 116_444_736_000_010_000);
        assert_eq!(filetime(u64::MAX), i64::MAX);
        assert_eq!(filetime(i64::MAX as u64), i64::MAX);
    }
}
