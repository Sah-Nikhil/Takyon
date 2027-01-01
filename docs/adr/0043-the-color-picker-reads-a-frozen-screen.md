---
status: accepted
---

# The color picker reads a frozen screen in a native window

The color picker (v0.19) photographs every monitor once, shows that photograph
full size in one native Win32 window, and lets the user pick from it. It does
not use a webview, and it does not sample the live screen.

## The problem

A color picker makes one promise: the value it copies is the value of the pixel
that was on show. It also has to swallow the click that picks, follow the cursor
without lag, work across monitors of different scale, and never be left on top
of the user's screen.

## The decision

**One frozen picture.** The picker copies the whole virtual screen into a
bitmap, and from then on everything reads that bitmap: the picture behind the
loupe, the magnified cells, the marked cell, and the copied text. A pick is a
lookup in memory, so what is seen is what is copied. Nothing can move between
looking and clicking. The loupe cannot sample itself, because it is only ever
drawn over the picture and never into it.

With the shortcut, the picture is taken before the picker's window is shown.
Hover states, tooltips and open menus are therefore still in it, which is often
the reason somebody wants a picker at all.

**One native window over every monitor**, on a thread of its own that is aware
of each monitor's scale. All coordinates are physical pixels. The window starts
at the virtual screen's top-left corner, so a client coordinate is already a
position in the bitmap, and the origin (negative when a monitor sits left of or
above the primary) is applied in exactly one place, `geometry::Rect::to_shot`.

**A press arms, its release acts.** Closing on the way down would hand the
release to the application underneath, and a held key's auto-repeat with it. The
same rule stops the Enter that ran the Command from picking at once.

**The cross cursor belongs to the window.** Windows restores the previous cursor
when the window goes, so there is nothing to undo and nothing left wrong after a
crash. The picker never calls `ShowCursor`, `ClipCursor` or `SetSystemCursor`.

**It closes itself.** Another window coming forward, a display change, a session
change such as lock, sleep, and 60 seconds without input all cancel. A 150 ms
timer checks the foreground as well, for the cases that send no message, such as
a UAC prompt. If the timer cannot be created the picker does not open.

**No input can keep it open.** It closes five minutes after opening even while the
mouse is moving. It captures the mouse from press to release and cancels if the
capture is lost, and Esc works over a half-finished click, so a release that goes
to another window cannot leave a picker nothing closes.

**Pick Color hides the Palette first, and proves it.** Hiding a window is not
the same as its being gone from the screen: Windows may still be fading it. So
for that moment the Palette is excluded from screen capture and its transitions
are off, the picker waits until it is hidden and two frames have been composed,
and only then takes the picture. The picker's window takes the foreground, one
pixel in size and off every monitor, before the Palette goes, while Takyon still
has the right to it.

**The note owns the clipboard write.** After a pick a small window says "Copied
#ff8800". It never takes focus and clicks pass through it. It is also named as
the clipboard's owner. Clipboard history attributes a copy with no owner to the
application in front, so a color picked over a password manager on the exclusion
list would have been dropped, and any other would have been filed under the
wrong application.

**Every format reads back to the same pixel.** `hsl()` is written to one decimal
and `oklch()` to four decimals of lightness, five of chroma and two of hue,
trailing zeros dropped. These are the shortest forms that lose nothing: whole
numbers in `hsl()` shift colors by several levels, and four decimals of chroma
gets 13,627 of the 16.7 million colors wrong by one level.

**The default shortcut is `Win+Shift+C`, and losing it is quiet.** That is
PowerToys Color Picker's default, chosen because it is the chord people know. It
is therefore often taken. The picker registers after the hotkey that opens the
Palette, on another thread, and never shows a dialog. Settings gives the reason
beside the shortcut, and the Pick Color Command works regardless.

## Considered and rejected

- **A Tauri window with a canvas.** A cold WebView2 window took about 1.2 s to
  paint when the Focus celebration was measured, by which time the menu being
  picked from has closed. Keeping one warm costs idle memory all day for a tool
  used occasionally. The picture would also cross IPC, tens of megabytes of it,
  and pass through the browser's colour management and `devicePixelRatio`
  scaling, both of which can change a pixel.
- **Sampling the live screen under a click-through loupe.** This is closest to
  PowerToys, whose documentation describes `CopyFromScreen`. The pixel can change
  between the last sample and the click, the loupe has to avoid its own pixels,
  and swallowing the click needs a low-level mouse hook. A hook that stalls slows
  the pointer for the whole desktop.
- **Windows Graphics Capture or desktop duplication.** Both can deliver HDR
  frames. Both need a Direct3D device, one session per monitor, and code to
  stitch the monitors together, and an HDR frame would still need a decision
  about how to turn it into 8-bit sRGB. Worth revisiting if HDR picking is asked
  for.
- **`GetPixel` at the click.** No magnifier, and the same race.

## Limits

- **HDR and wide gamut.** The picture is 8-bit, as GDI delivers it. On a monitor
  in HDR mode, the value for HDR content is whatever Windows converts it to and
  may not match what the eye sees. PowerToys documents the same limit: "Wide
  Color Gamut (WCG) and High Dynamic Range (HDR) color formats are currently not
  supported." This has not been tested on an HDR monitor.
- **Colour management.** No profile is applied. The value is the one sent to the
  display, which is the one an application or a stylesheet asked for, and is what
  a designer wants. A colour-managed application shows an image already converted
  for the monitor, and it is that converted value which is read. Night light is
  applied after composition and should not appear in the value.
- **Protected windows.** DRM video and windows that set `WDA_MONITOR` are black
  in the picture. Windows that set `WDA_EXCLUDEFROMCAPTURE` are missing, and what
  is behind them shows. The user sees this before picking, because the picture is
  what they are looking at.
- **Elevated windows.** Their pixels can be read, but Windows refuses to give the
  foreground to an unelevated process, so Esc, Enter and the arrow keys would go
  to the elevated window. The mouse still works, and the loupe then says
  "Right-click to cancel" instead of offering Esc. With the signed UIAccess
  helper installed, the picker asks it for the foreground, as the Palette does.
- **Secure desktops.** The UAC prompt and the lock screen cannot be read. Windows
  refuses the copy and the picker says so.
- **Motion.** Frozen means a video or animation is one frame.

## Consequences

- While the picker is open it holds one bitmap: four bytes a pixel over every
  monitor, about 33 MB for a 4K display. Taking the picture took about 35 ms on
  the development machine's 2560x1600 display. It is freed before the clipboard is
  written, and `tests/picker.rs` checks that repeated picks leave no bitmap
  behind. It is never written to disk and never logged.
- Between picks there is no thread, window, timer or bitmap. Startup gains one
  shortcut registration.
- The loupe does not follow the theme. Themes live in TypeScript (ADR-0023), and
  a neutral frame is right around a color being judged.
- The picker is Windows only. On macOS the Command and the Settings rows are
  absent. A macOS version would use `NSColorSampler`, which the system provides,
  and share nothing but `color.rs`.
