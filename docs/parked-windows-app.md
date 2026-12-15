# Parked idea: remotwa Windows app (helper + built-in configurator)

**Status: parked. Nothing here is built, tested or scheduled.** This page records the thinking so it is not lost. Everything below is reasoning from how the pieces work, not from tests on the owner's devices.

## The idea

One Windows app that does two jobs:

1. **Helper:** listens for commands from the controller and runs them on the PC or on the owner's smart devices (Tapo plugs and bulb, possibly the Samsung Smart AC through SmartThings, scripts, apps).
2. **Configurator:** contains the existing web app (`web/`), so customising keys, knob, display, animations and firmware updates is done inside this one Windows app, with no browser and no `npm run dev` / preview server.

The ESP32 keeps using Bluetooth and IR only. It does not join Wi-Fi.

## Why not Wi-Fi on the board

| | Wi-Fi on the ESP32 | Windows app |
|---|---|---|
| Works with the PC off | Yes | No |
| Battery | Much heavier drain | Unchanged |
| Tapo login (TP-Link email and password) | Stored on the board | Stored on the PC |
| Protocol changes (TP-Link firmware updates) | Need a board re-flash | Fix the app |
| Firmware work | New milestone, more flash used | None, or very little |

The owner uses the controller mostly while the PC is on, so the Windows app fits. Wi-Fi stays a possible later option.

## Devices in scope (owner's setup)

- **Tapo plugs:** one powers the PC, one powers the 3D printer. **Tapo bulb.**
- **Samsung Smart AC:** already controlled by IR (one-way, can drift out of sync). Wi-Fi control would normally mean the SmartThings cloud with a personal token. Keep IR unless the drift is annoying.
- **Google Home:** no simple way for a small device to command it. Would need IFTTT-style web triggers (cloud, third-party account) or Home Assistant as a bridge. Not planned.
- **Home Assistant:** not run today. Only worth it if wanted for other reasons.

## How the controller would talk to the app

- **Option A: hotkeys over the existing Bluetooth keyboard.** The board already acts as a keyboard. It would send an unused combination (for example Ctrl+Alt+F13 to F24) and the app maps each to an action. No new protocol, no second Bluetooth connection.
- **Option B: the app connects to the board's GATT service directly.** Richer (results can go back to the OLED) but the firmware may allow only one connection at a time, so this could compete with the configurator. Not checked.

The configurator inside the app also needs Bluetooth to the board (Web Bluetooth today). If both parts are in one app, they can share one connection.

## Packaging: how the web app lives inside it

Open questions, none verified:

- An **Electron** or **Tauri** wrapper around the existing `web/` build. Electron is Chromium, which supports Web Bluetooth; it needs its own device-picker handling and pairing flow. Tauri uses the system WebView2, and whether Web Bluetooth works there has to be tested before choosing it.
- Or replace Web Bluetooth with native Windows Bluetooth (WinRT) code behind the same `DeckClient` interface, so the React UI is unchanged.
- The app must start with Windows, live in the tray, restart after a crash, and keep working through Windows updates.
- Keep the Bluetooth pairing lock (passkey on the OLED) working through the app.

## Tapo notes (to verify before building)

- Tapo devices can be controlled on the local network, but the encrypted login needs the TP-Link account email and password.
- TP-Link has changed the login protocol between firmware versions before. Mature Python and Node libraries exist; use one instead of writing the protocol.
- Credentials must be stored securely on the PC (Windows Credential Manager), never in the config that is synced to the board and never sent to outside services.

## Safety rules for power control

- **Parked for now: controlling the PC's power.** The owner decided to park this. Notes kept for later:
  - Cutting the PC's plug is a hard power-off. A normal Windows shutdown should come first.
  - After Windows shuts down the helper is gone, so it cannot send a plug-off afterwards. Options: set the plug's own countdown timer before shutting down (to be confirmed for the owner's plug model), or leave the plug on, or later add Wi-Fi to the board.
  - A hold (long press) is the intended way to avoid accidental power-offs. Turning the PC back on is done from the app or by hand at the plug.
- **3D printer plug:** only switch it when the printer is not printing, if the plug or printer can report that. Never offer a remote power-on as a one-press action while unattended.
- Destructive actions (power off) use a long press and show a confirmation on the OLED.

## Known weaknesses

- The PC must be on: the plug and bulb keys do nothing when it is off, asleep or hibernating.
- Another program to install, start, update and maintain.
- The board gets no result unless Option B (or a result channel) is built.
- Hotkey combinations can clash with other software.

## Not decided

- Electron vs Tauri vs native Bluetooth.
- Hotkeys vs direct GATT.
- Which actions the first version supports (likely: Tapo plug on/off, bulb on/off and brightness, run a script, open an app).
- Whether to add SmartThings for the AC.

## Before this is ever started

1. ~~Settle the board's power/display fault (red LED drops, OLED goes blank when the board is moved).~~ Resolved by the owner: a ground wire was touching 3V3; rewired correctly.
2. Hand-test fan toggle, Bluetooth firmware update and the rest of `docs/hardware-checklist.md`.
3. Decide Electron/Tauri after a quick Web Bluetooth test.
