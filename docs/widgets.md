# Widgets (M6d)

Widgets are full-screen info views a key can bring up on the OLED. Any other key press or knob turn on the board returns to the normal screen. The display sleep timer still applies.

| Id | Widget | Shows |
|---|---|---|
| 1 | Clock & date | HH:MM (24 h or 12 h, optional seconds) and `Mon 14 Dec 2026` |
| 2 | Countdown timer | MM:SS (or H:MM:SS), a progress bar and the state (ready / running / paused / finished) |
| 3 | Next prayer | The prayer time and the time left, big in the middle (for example `4:45 PM` and `in 2h 18m`); the prayer name is on the right of the title line |
| 4 | Connection | Uptime, how long the deck has been linked over Bluetooth, number of links and whether the PC keyboard link is up |
| 5 | System info | Firmware version, build date and time, free heap and its low-water mark, app size, free file space, uptime |
| 6 | PC stats | CPU, RAM and disk load of the PC as bars with percentages (GPU row appears when a value is sent) |
| 7 | YouTube | Subscribers, and the views and likes of the latest upload with its title |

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

## PC stats and YouTube (firmware 1.4.0, Windows tray app)
The numbers come from the remotwa tray app over the vendor HID channel (channel 6, see `ble-protocol.md`), so the board needs no Wi-Fi and the PC must be on and the app running. The board keeps the last values in RAM only.
- **PC stats (widget 6):** the app sends CPU (all cores), memory in use and the system drive's used space every 3 seconds. No setup. Without data the widget says "Waiting for PC"; if the app stops it says "PC not sending" after 15 s. GPU is not sent (no vendor-neutral source without extra tools), the row appears only if a value is sent.
- **YouTube (widget 7):** subscribers (the whole number up to 999999, then short: 1.2M, 25M), then, then the views (eye icon) and likes (thumbs-up icon) of the latest upload and its title. Set it in Display > Widgets (inside the tray app only): the channel handle (@name) or channel ID and a free **YouTube Data API v3 key** (Google Cloud console: create a project, enable the API, create an API key). The app asks YouTube for the public numbers every 10 minutes (about 3 quota units each, far below the free 10 000 a day) and again when the board connects. The key is stored on the PC only, encrypted with Windows' per-user protection (`%APPDATA%\remotwa-desktop\youtube.json`). Shows "(old)" if the numbers are over an hour old. Hidden subscriber counts show "hidden"; hidden likes show "-".
- **Not done: Instagram.** It has no public API for personal accounts (needs a Business or Creator account with the Instagram Graph API and an expiring token); left out of this first version.
- Both can be used like any widget: **Show a widget**, in **My widgets** for the cycle key, or the **Try one on the board** buttons (a preview now also wakes the screen).

## Key action: switch the knob target (firmware 1.4.0)
Action **Knob target > Switch what the knob controls** (action type 24): *next* (fan, AC, light, fan ...), or pick the fan, the AC or the light. It sets which appliance the knob turns, without sending any IR. It only matters when Settings > Knob is "Follows the last key I pressed"; with the knob locked to one appliance or to its own actions the banner says "knob is locked" and nothing changes. The banner shows `knob: AC`. Works from a key, a hold, a macro step or the knob override.

## Snake game (widget 8, firmware 1.5.5)
- Show it like any widget (**Show a widget** > Snake game, or put it in one of the 3 cycle slots).
- **Controls:** Top 3 = up, Bottom 2 = left, Bottom 3 = down, Bottom 4 = right (W A S D). The **hero key closes** the game. **Knob push** starts a new game after Game over. While the game shows, no other key does anything, so nothing is sent to the fan, AC or PC by accident.
- The snake starts as one block and waits for the first direction key (any of the four starts it in that direction), speeds up as the score grows, and shows the score and the best score since power-up. It closes by itself after a minute without a key press.
- Playfield 30 x 12 cells of 4 px. The rules are in `firmware/desk_controller/snake.h` and are checked by the on-board self-test.

## Still planned
- Social: Instagram followers and last-post numbers (see above), and the layout for it.
- A GPU load row, if there is a simple source that works without extra programs.
