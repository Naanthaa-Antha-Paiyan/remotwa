# Milestones and build log

Moved here from the old README. Release files named `remotwa-0.x.y.bin` below were removed in 1.0.0 (they were superseded builds); only the latest is kept in `firmware/releases/`. Where an entry says "owner", it means the person who built this device.

## Toolchain
- Windows: no standalone arduino-cli, use the copy bundled with Arduino IDE 2: `C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe` (v1.6.0), esp32 core 4.0.0.
- Board target: `esp32:esp32:esp32s3` (ESP32S3 Dev Module), option `CDCOnBoot=cdc`.
- The board shows up as a COM port (VID 303A PID 1001); check with `arduino-cli board list` since the number can change.
- Libraries: U8g2 2.36.19, IRremoteESP8266 2.9.0, NimBLE-Arduino 2.6.0.
- If an upload fails: enter download mode (hold BOOT, tap RST, release BOOT).
- The original factory firmware caused USB drop/reconnect cycles (about every 5 s). The cable, port and USB hardware were fine: stable in download mode and after flashing our sketch.
- On-board LED is on GPIO 48.

## Early phases
- [x] Phase 1: toolchain, board detection, USB stability, upload, LED blink, serial output.
- [x] Phase 2: IR receive (TSOP38238). Fan (NEC), Samsung AC (SAMSUNG_AC, full state) and slab light (NEC) captured: `docs/ir-captures.md`.
- [~] Phase 3: transmitter works, fan boost confirmed on the real fan (`docs/phase3-transmitter.md`).
- [x] Phase 5: nine keys. Diode matrix (rows GPIO 6 = top, 7 = bottom; columns GPIO 1, 2, 8, 9) + hero key GPIO 13 + knob 10/11/12. All 9 keys and the knob were pressed against `firmware/m0_keymap_test`. Pin tables in older docs are obsolete: see `docs/key-map.md` (measured) and `docs/nine-key-wiring.md`.
- [x] OLED SSD1306 128x64 on SDA 43 / SCL 44. Battery gauge on GPIO 3 (reads about 3.3 V, still to be checked against a multimeter).

## Web-app project milestones
- [~] M0: repo audit, key map (`docs/key-map.md`).
- [~] M1: `firmware/desk_controller` (config.h data model, engine.h actions + IR queue, matrix keys, knob, room macro, 30 s display timeout). Flashed; serial-simulated test passed.
- [~] M2: BLE GATT service (NimBLE-Arduino 2.6.0), versioned + CRC config codec, NVS persistence with safe fallback. Flashed; codec + NVS self-test passes on the board (serial `x`). Protocol in `docs/ble-protocol.md`, test in `docs/m2-ble-test.md`.
- [~] M3: web app skeleton in `web/` (Vite 8 + React 19 + TypeScript + Zustand 5; vitest). `DeckClient` wraps GATT (connect via user gesture, reconnect with backoff, chunked config write, commands, events). Shows connection state, config, device state, live event log. Codec checked against the real firmware bytes; client tested against a fake GATT device.
- [~] M4: key + knob editor (visual layout, per-key short/hold actions, macros, knob contexts, settings), device library (fan / AC / light / macro), diff view, Apply (write + save) / Revert, JSON import/export, reset to defaults.
- [~] M5: live view. Keys light up while held on the device (amber once a long-press fires), the knob shows direction + net clicks, the last IR command sent is shown, optional "select the key I press" mode in the editor.
- [~] M5b: UI/UX redesign. Minimal modern look with plain CSS variables (no UI library), automatic light/dark theme, sticky header with connection chip, tabs (Keys & knob, Macros, Settings, Device, Log), a sticky "unapplied changes" bar with Review / Revert / Apply, overflow menu for export/import/reset, empty state, responsive down to phone width, keyboard focus styles.
- [~] M5c: Bluetooth keyboard (HID-over-GATT). Keys/macros/knob push can send PC shortcuts, media keys, "open app" (Win, type, Enter) and typed text. Config format 3 (8 text slots), firmware 0.3.1, web key editor with a shortcut builder. See `docs/pc-keyboard.md`. Pairing and typing on a real PC still to be tried by the owner.
- [~] M6a: display engine. Scene JSON -> compact program, expression language, firmware renderer + validator, display characteristic (try / save / reset / capture), display settings (brightness, rotate 180) and a "Show message" key action. Config format 4, firmware 0.4.0. See `docs/display-format.md`.
- [~] M6b: display editor in the Display tab. Simple mode (default): pick a look, change a few options. Advanced mode: canvas with drag / resize / nudge / undo / align / copy between pages, text with live-value chips, condition builder, page order and active-page badge, 5 starter templates, size meter and plain-language errors, try vs save vs revert, sample-value scenarios, real-screen capture, pixel drawings and image import, JSON view. See `docs/display-editor.md`.
- [x] Knob override (config format 5): the knob can follow the last key, be locked to fan/AC/light, or run its own actions (e.g. volume). Keys are square, the knob is round.
- [~] M6d: widgets (clock & date, countdown timer, next prayer, connection, system info) on a key. Firmware 0.6.0. See `docs/widgets.md`.
- [~] M6c: animations (GIF or pictures -> 1-bit frames, stored on the board, play as screensaver or always). Firmware 0.5.0. See `docs/animations.md`.
- [x] Fan on/off key (press = speed N, press again = off): confirmed on the real fan by the owner.
- [x] Bluetooth firmware update (fw 0.8.0): confirmed working by the owner (percentage on the OLED, board restarted). Fw 0.8.1 fixed the firmware card not showing the version (the version and the ack were sent as two notifications and the first was lost). Details: `docs/firmware-update.md`.
- [~] Safety (fw 0.7.0): pairing lock with a passkey on the OLED, configurable Bluetooth name. Hardware checklist for everything still untried: `docs/hardware-checklist.md`.
- [~] M8 UI/UX pass: audit, undo/redo, confirmations, searchable pickers, theme toggle, accessibility, touch targets. Audit + manual test checklist: `docs/ui-audit.md`.
- [~] Fw 0.9.0: "Type password" key action (hidden in the web app, never logged or exported), the board keeps its clock through restarts and shows an approximate saved time after a power loss, and Bluetooth commands are queued so the version + clock requests sent at connect no longer collide. Self-test 99 PASS, restart test passed. See `docs/widgets.md` and `docs/pc-keyboard.md`. Power-loss behaviour and typing a password on the PC are not yet tried by the owner.
- [~] Fw 0.9.2: Factory look (and the board's built-in default screen): the "ready" / last-action status line on top, the fan/AC/light rows in the middle, the battery along the bottom. Overview look: the fan/AC/light rows on top, the battery at the bottom.
- [~] Fw 0.9.3: "Show a message when a key is pressed" (the big banner flash) is off by default in every look, and the board's built-in screen has no banner pages (the status line on top still shows the last action). A scene already saved on the board is kept: pick the look again and Save on device, or reset the display, to use the new default.
- [ ] M7 community packs (import Flipper animation packs, XBM, our own preset file). The Monaco code editor was dropped.
- [ ] Parked, not planned yet: a Windows app that runs the Tapo plug/bulb actions and contains this web app as its configurator, with PC power control parked: `docs/parked-windows-app.md`.

## Rename and 1.0.0
- [x] Fw 1.0.0: the project is now called **remotwa** everywhere: Bluetooth name, OLED text, keyboard manufacturer string, firmware marker (`REMOTWA-FW:`), web app, file names, docs. The old name no longer appears in the repository or in the firmware binary. Config export files use the format name `remotwa-config` (files exported by older builds are not accepted). Windows may still list the board under its old Bluetooth name: remove that entry in Settings > Bluetooth & devices and pair again.

## Serial test commands (115200)
`k<0-8>` tap key, `h<0-8>` hold key (0-3 top row, 4-7 bottom row, 8 hero key), `l`/`r` knob left/right, `p` knob push, `s` status, `w` wake, `t` test screen, `x` self-test, `c` print the clock. Hold the red key at power-on for the hardware test screen.

## Firmware 1.0.1
- [x] The Chrome pairing list showed the old short name "Desk" (it came from the advertising packet). The packet now carries the real name; the keyboard appearance moved to the scan response.

## Firmware 1.1.0 to 1.3.0 and the tray app: settings over WebHID
- 1.1.0/1.1.1: vendor HID collection (usage page 0xFF42) added; 1.2.0: the whole settings link (config, scene, commands, screen capture, animation and firmware upload, state, events) moves onto it; 1.3.0: the old GATT service is removed (the board advertises only the keyboard service plus its name).
- Web app: WebHID client with automatic detection (no chooser after the first grant), one Bluetooth connection shared with the keyboard. Windows tray app (`desktop/`, installer via `npm run dist`) hosts the web UI, sets the clock on connect, after sleep and every 30 minutes.
- Checked on the real board with 1.3.0: connect, config read 104 ms and write, scene read and write, animation info, screen capture 450 ms, firmware-update start and abort, 60 KB upload in 0.6 s, self-test 99 PASS / 0 failed.
- After a reflash, Windows may keep the old Bluetooth subscription: remove the device in Windows Bluetooth settings and pair again.

## Firmware 1.4.0: PC stats and YouTube widgets, knob target key
- Widgets 6 (PC stats) and 7 (YouTube) on the OLED, fed by the tray app over vendor channel 6; YouTube settings (channel + API key, key encrypted by Windows) in the web UI when it runs inside the tray app. Instagram is not included.
- New key action "Switch what the knob controls" (next / fan / AC / light).
- A widget preview now wakes the screen. Self-test: 106 PASS (new checks for the action, widget ids, data frames and number formatting). Desktop: `npm test` (6 tests).

- **1.4.3**: one press is enough. When the display is asleep, the key or knob that wakes it now also does its action (before, the first press only woke the screen). Self-test: 107 PASS, 0 failed. Not yet tested by hand on a sleeping board.

- **1.5.0**: Snake game (widget 8). Top 3 / Bottom 2 / Bottom 3 / Bottom 4 = up / left / down / right, hero key closes, knob push = new game. Self-test: 113 PASS, 0 failed; the game was played on the real board (keys sent over serial) and the ready, playing and game-over screens were captured from the OLED. Web app: Snake game in the widget lists (202 tests pass). Confirmed on the real keys by the owner (D, W, A, S and the hero key respond).

- **One version number (1.5.0).** The `VERSION` file at the repository root is the release version. `node scripts/version.mjs` copies it into the web app and the Windows app and checks that the firmware has the same major.minor (the firmware keeps its own patch number for test builds). The web app header and the tray menu now show it, and `npm run dist` runs the check first. Installer: `remotwa-Setup-1.5.4.exe`.

- **1.5.1**: Snake fix. The game did not start when the first key pressed was the way the snake already faced (D) or straight back (A), so it looked stuck. Now the snake starts as one block and any of W A S D starts it in that direction. A key that shows or cycles widgets still works while the game is open. Self-test: 113 PASS, 0 failed; checked on the real board (D starts it, hero key closes it and the normal screen returns, using simulated key presses).

- **1.5.2**: the System info widget shows why the board last started ("last start: power on / restart / CRASH / WATCHDOG / BROWNOUT / USB"). Added to find out why the board restarted while the Snake game was shown: the battery reads 3.3 V (0%), and a low supply can make the chip reset itself. Self-test: 113 PASS, 0 failed.

- **1.5.3**: key presses are no longer missed while the screen redraws. Drawing a frame takes about 40 ms, and the game redrew every 50 ms, so the board looked at the keys only about 25 times a second and a quick tap could fall between two looks (my simulated presses never did). Now the game redraws only when the picture changes, and a key counts after 2 looks at least 15 ms apart (before: 4 looks). The earlier theory that the battery caused restarts was wrong: "last start" showed power on with a short up time, which only meant the board had been switched on again. Self-test: 113 PASS, 0 failed. Confirmed on the real keys by the owner (D, W, A, S and the hero key respond).

- **1.5.4**: the Next prayer widget now shows the prayer time and the time left big in the middle; the prayer name moved to the right edge of the title line ("~" before it when the clock is approximate). Self-test: 113 PASS, 0 failed.

- **Web app layout.** Every tab now has the same width (1200 px), so the page no longer jumps when you open Display. The unapplied-changes controls (Review, Revert, Apply to device) moved into the tab row at the right edge, next to undo and redo, so they stay in view while you scroll; the Review list opens as a solid panel under the tab row and no longer shows through the header. The installer was rebuilt with this.

- **Display tab simplified.** The Advanced layout editor and the JSON view are gone, together with the card that switched between them. The Display tab is now only the looks (Simple), the Save / Revert / Capture bar and the widgets. The captured real screen now appears under that bar.

- **One exact version (1.5.4).** The rule is simpler now: the firmware, the web app, the Windows app and the installer all carry exactly the same number, taken from the `VERSION` file. `node scripts/version.mjs` copies it into the apps and fails if the firmware (kFwMajor / kFwMinor / kFwPatch and the REMOTWA-FW marker) differs. To release a change: bump VERSION and the firmware numbers together, run the script, rebuild. Installer: `remotwa-Setup-1.5.4.exe`.

- **Snake confirmed on real keys (1.5.4).** The owner played it with the physical keys: W A S D steer and the hero key closes it.

- **1.5.5: YouTube subscriber count no longer shows a wrong "1M".** The tray app always sent the right number (4,880 in its log), so the board now guards itself: a damaged data frame (wrong length or flags) is thrown away, and a sudden jump in subscribers (more than 5x plus 1000) is not shown until a second frame says the same. The board also prints every YouTube frame it accepts or ignores on the serial port, so a repeat can be traced. Self-test: 114 PASS. Version 1.5.5 everywhere, installer remotwa-Setup-1.5.5.exe.

- **1.5.9: Battery life & gauge fixes + hardware RMT IR boost.**
  - **Battery gauge:** trimmed-mean ADC sampling (16 samples), ~20 s smoothing + 15 mV percentage hysteresis to eliminate flickering; USB detection (`> 4.24 V`) and `kBatDiodeDropV` (`0.28 V`) compensation for the `1N5819` drop when the divider is on the `5V` side, calibrated to `4.15 V = 100%` under load.
  - **Power optimizations:** 80 MHz CPU clock, BLE advertising stopped once connected (`links >= 1`), +3 dBm TX power, relaxed BLE connection latency (`latency 6`), dirty-flag OLED rendering, and deep sleep after 5 min idle (`ext1` wake on any key or knob push with `RTC_DATA_ATTR` state retention).
  - **Hardware RMT IR (all appliances):** switched Fan, AC, and Light IR output from software bit-banging to ESP32-S3 hardware RMT at crystal-locked 38 kHz / 50% duty cycle (zero BLE interrupt jitter), with 1 safe repeat on Samsung AC and idempotent Fan speed/boost codes.
  - **Skill & self-test:** added `.agents/skills/remotwa-firmware-release/SKILL.md` to enforce firmware version bumps; moved `selfTest()` buffers to `static` storage so all 114 checks pass cleanly. Installer `remotwa-Setup-1.5.9.exe`, firmware `remotwa-1.5.9.bin`.

- **1.5.14: Bento Grid default OLED UI + rounded display primitives + responsive Snake scanning.**
  - **Display engine & preview (`FORMAT = 1` compatible):** added optional corner radius `r` (`Flag.Round` / `F_ROUND`) to `rect` and `bar` widgets (`drawRFrame` / `drawRBox` on hardware + midpoint-circle previewer, slimmer centered terminal nub for rounded battery bars) and raised `widgetsPerPage` / `kMaxWidgets` from `24` to `32`.
  - **Bento default look:** made the four-card Bento Grid (Fan/AC/Light rounded tiles with status text, rounded battery indicator/percentage at matching baseline, bold 2px crossed-out Bluetooth bitmap when disconnected, and centered status readout) the `Factory` default across firmware (`kDefaultScene`) and web/Windows desktop apps (`PRESETS[0]`, `TEMPLATES[0]`), keeping the legacy row list available as `Classic`.
  - **Snake input responsiveness:** added a 3 ms `esp_timer` key matrix scanner queue (`sampleKeysTick`) so button presses are never dropped while I2C `oled.sendBuffer()` runs, boosted CPU to 240 MHz while Snake is active, and scoped `oledDirty` triggers so idle key ups/Snake turns don't force extra blocking redraws. Verified with `web` tests (206 passed), `desktop` tests (6 passed), USB self-test (`selftest PASSED (0 failed)`), and Windows installer `remotwa-Setup-1.5.14.exe`.
