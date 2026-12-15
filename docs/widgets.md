# Widgets (M6d)

Widgets are full-screen info views a key can bring up on the OLED. Any other key press or knob turn on the board returns to the normal screen. The display sleep timer still applies.

| Id | Widget | Shows |
|---|---|---|
| 1 | Clock & date | HH:MM (24 h or 12 h, optional seconds) and `Mon 14 Dec 2026` |
| 2 | Countdown timer | MM:SS (or H:MM:SS), a progress bar and the state (ready / running / paused / finished) |
| 3 | Next prayer | Prayer name, its time and the time left (for example `15:42  in 1h 23m`) |
| 4 | Connection | Uptime, how long the deck has been linked over Bluetooth, number of links and whether the PC keyboard link is up |
| 5 | System info | Firmware version, build date and time, free heap and its low-water mark, app size, free file space, uptime |

## Key actions (Keys & knob → action → Widgets (OLED))
- **Show a widget**: pick the widget and how long (until I press something, or 5-60 s).
- **Cycle my widgets**: each press shows the next of the 3 slots set in Display → Widgets, then goes back to the normal screen. Empty slots are skipped.
- **Countdown timer** (the widget itself is interactive): while the timer widget is showing, **turn the knob** to set the length (1-9 min by 1, then by 5 up to 60, then by 15 up to 180; not while it is running) and **push the knob** to start, pause or resume. Keys can also do it: *start / pause* with a duration (1-120 min; first press starts, second pauses, third resumes; after it finishes a press starts a new run), or *reset it*. A good layout is short press = start / pause, hold = reset. Starting also shows the timer for 15 s. When it reaches zero the screen wakes, shows the timer inverted and blinking, and stays until you press something (or 60 s). There is no buzzer.

## What closes a widget
Any key press or knob turn that is not about a widget returns to the normal screen, and so does the time running out. A key whose action is a widget action (show, cycle, countdown, play animation) keeps the current overlay so it can change it; this also holds for keys that have a hold action, whose short press only fires on release. While the timer widget is showing the knob belongs to the timer, and each knob action gives you 30 more seconds.

## Clock
The board has no time source. The web app sends your computer's local time every time it connects (command 13), and **Display → Widgets → Set the board's clock now** does it on demand. It does not know about daylight saving changes; it is corrected at the next connection.

**Keeping the time (firmware 0.9.0).** The ESP32 has no battery-backed clock. The time is kept in the chip's system clock, which runs from the RTC:
- **Restart, update or crash (power stays on):** the clock keeps running and is exact. Tested on the board by setting a time, forcing a chip reset and reading it back.
- **Power loss (switch off, battery out):** the clock is lost. The board saves the last accurate time to flash every 10 minutes and after each sync. On the next power-up it shows that saved time marked `~ approx. time` (clock widget) or `~ approx.` (prayer widget). It is behind by however long the board was off. The next time the web app connects it sends the exact time and the mark disappears. Not tested on the board yet (needs a real power loss).
- **The only way to keep exact time through power loss** is a hardware RTC module (for example a DS3231 on the same I2C wires as the OLED, SDA 43 / SCL 44, address 0x68, with its own coin cell). Not built.

When the web app connects it asks for the version first and then sends the time, one after the other. Before 0.9.0 the board kept only one pending command, so a command sent right after another could be lost; it now queues up to 7.

## Prayer times
Five times (Fajr, Dhuhr, Asr, Maghrib, Isha) are set per prayer in Display → Widgets, each with an on/off tick. They are fixed clock times repeated daily; update them when the timetable shifts. A prayer that is exactly now counts as passed, so the next one is shown. After the last one of the day, tomorrow's first enabled prayer is shown. With none enabled the widget says so. The app does not calculate times from a location or fetch anything from the internet.

## Config format 6 (361 bytes)
After the format-5 fields: `widget[3]` (u8, 0 = empty, 1-5), `clock24` (u8), `clockSeconds` (u8), `prayer[5]` (u16 LE minutes after midnight, 0xFFFF = off). Formats 1-5 load with the defaults: slots Clock, Connection, System; 24-hour; no seconds; no prayer times.
Action types: 17 play animation, 18 show widget `(seconds<<8)|id`, 19 cycle widgets `seconds`, 20 countdown `minutes` (0 = reset).
Commands: 13 SET_TIME `[u32 LE local seconds]`, 14 PREVIEW_WIDGET `[id]` (shows it for 20 s). Status codes: 0 ok, 4 invalid, 0xFF unknown command (older firmware).

## Tests
Config encoding, date conversion (including 2024-02-29), duration and clock formatting, next-prayer selection and the timer state machine run on the board (`x` over serial). The web side is covered by `codec.test.ts`, `library.test.ts` and `DeckClient.test.ts`. How the screens look, the blink and real timing need the board.
