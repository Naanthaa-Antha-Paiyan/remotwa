# Plan: one Bluetooth link, WebHID vendor channel, Windows startup app

Replaces the custom GATT service (Web Bluetooth) with a **vendor-defined HID collection** on the keyboard link Windows already holds.
Result: one Bluetooth connection, no second pairing, automatic detection, and a channel a Windows app can use too
(clock sync, later PC stats for an OLED widget).

## Why HID
- Windows keeps the paired HID-over-GATT link up by itself. A user-mode app or Chrome (WebHID) opens the board's vendor collection through the normal Windows HID API, so no extra Bluetooth connection is needed.
- `navigator.hid.getDevices()` and the `connect` event give automatic detection without a chooser after the first grant. Electron can grant it with no prompt.
- Vendor usage pages (0xFF00 and up) are allowed by WebHID, unlike keyboard and mouse collections.

## The vendor collection (firmware 1.1.0)
Usage page `0xFF42`, usage 1. Report id 3 = board to PC (input), report id 4 = PC to board (output), each 63 bytes (fixed size, zero padded).
- PC to board: `[channel][length][payload]`. Channel 2 = command: payload `[opcode][args...]`, the same opcodes as `docs/ble-protocol.md`.
- Board to PC: `[type][length][payload]`. Type 1 = event (the same bytes as the GATT events characteristic, for example `11 04 00 major minor patch` = version ack), type 3 = state (12 bytes).
- Encrypted and bonded like the keyboard (the same passkey pairing).

## Phases
1. **Phase A (done, tested on the real board: firmware 1.1.1 + `web/public/hid-test.html`)**: vendor collection with commands, events and state. Proves the link, report size, automatic detection and the clock command on the real board. The GATT service is still there.
2. **Phase B (done: firmware 1.2.0 and the web app, tested on the real board)**: move config, display scene, animation and firmware update onto the vendor channel (chunk framing over 63-byte reports, read requests with chunked replies, capture); web app `DeckClient` gets a WebHID transport; Web Bluetooth removed.
3. **Phase C (done, `desktop/`)**: Electron tray app that hosts the built web UI in its own window, opens the board by itself with no chooser, sets the clock on connect, after sleep and every 30 minutes, shows a status dot on the tray icon, optional start with Windows (hidden).
4. **Phase D (done: 1.3.0 removed the GATT service; 1.4.0 added the PC stats and YouTube widgets)**.

## Known risks (check on the real PC)
- Windows caches the HID report descriptor: after the firmware with the new collection is flashed, remove remotwa in Windows Bluetooth settings and pair it again.
- Notifications longer than the ATT MTU minus 3 are cut. 63-byte reports need MTU 66 or more; the firmware logs `BLE: MTU n` when the PC negotiates it.
- Firmware update speed over 63-byte reports is slower than over GATT (about 800 KB / 61 bytes per report). Measure before relying on it; USB flashing stays as the fallback.

## Done in firmware 1.4.0: key action "switch current target" (see widgets.md)
(Original plan text:)
A new key action type that changes which appliance the knob controls (fan, AC, light; cycle or pick one), so a key can do what pressing an appliance key does today without turning that appliance on or off. Goes into the key action list in the web editor, the config codec (new action type, firmware and web tests) and `docs/ble-protocol.md`. Not started.

## Known cosmetic issue
Chrome's device chooser shows "Unknown Device (303A:8001)": Windows gives a Bluetooth HID device no product string (a model-number characteristic did not change that). The tray app picks the board by vendor and product id, so it is not affected.

## Done: the supplied icon is used everywhere
(Details of what was planned, kept for reference.)
`assets/icon-source.webp` (white keypad-and-knob outline on dark). Make a transparent-background version and use it as: the tray icon (replacing the drawn dot, with a small status badge or tint for connected / waiting / error), the Electron app/window icon, the web app favicon and tab icon (`web/index.html`, plus a PNG/ICO set), the app manifest icon, and the README header. Needs: a transparent PNG at 16/32/48/256 px and an .ico, generated from the source.

## Test results (firmware 1.2.0, real board)
Connect, config read 102 ms, config write, scene read and write (254 bytes), animation info, screen capture (1024 bytes, 435 ms), firmware-update start and abort. A 60 KB upload took 611 ms (about 98 KB/s, so a full firmware image takes roughly 8 seconds). After flashing a board that Windows already knows, the vendor notifications may stay off until you remove remotwa in Windows Bluetooth settings and pair again (seen once; close any browser tab that has the board open first).

## Power-cycle recovery (firmware 1.3.1, web app)
Found on the real board: after the remote was switched off and on, Windows re-enabled the keyboard and media notifications but NOT the vendor report's, so the board's replies never arrived and the app sat on "Reconnecting". Firmware 1.3.1 now notifies the connected peer directly (independent of that subscription); the web app also keeps retrying to open the board by itself (every 4 s) until it answers, instead of giving up with an error. Checked on the board: after a reboot the replies came straight away with no re-pairing.
