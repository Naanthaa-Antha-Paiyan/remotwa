# Hardware verification checklist (what has not been tried on the real board)

Work through this once after flashing firmware 0.7.0. Tick each line; note anything odd.

## Pairing and name (new in 0.7.0)
- [ ] Open the serial monitor at boot: expect `BLE name: remotwa, pairing lock ON (passkey on screen)`.
- [ ] In Windows Settings > Bluetooth & devices, remove any old **remotwa** (both the keyboard entry and the Chrome one). Switch the board off and on.
- [ ] Web app: Connect, pick remotwa. Windows asks for a code; the board's screen shows a 6-digit code. Type it. The app finishes connecting and reads the config.
- [ ] Reload the page and connect again: no code is asked this time.
- [ ] The Windows keyboard still works (type with a key set to a shortcut or text).
- [ ] Settings > Bluetooth name: set "Desk 2", switch the board off and on, reconnect. Header shows the new name. Reset to "remotwa".
- [ ] (Optional) Try another phone/computer: it cannot read or change the config without the code.

## Things never tried on hardware
- [ ] Animation upload over Bluetooth (the 222-frame file), playback speed, idle trigger, "Play stored animation" key.
- [ ] Knob override modes (locked to fan/AC/light, fixed actions).
- [ ] Widgets on the OLED: text fits on Connection and System info; timer set, start, pause, finish (blink + wake); clock sync; prayer times.
- [ ] Cycle widgets key with and without a hold action.
- [ ] Config survives power-off: Apply, switch off/on, reconnect, same settings.
- [ ] Battery gauge: measure the battery with a multimeter and compare with the header percentage. (The divider reads ~0%; this has never been multimetered.)
- [ ] Connection lost banner: switch the board off while connected; Reconnect works after switching it on.

## Known limits
- IR is one-way: the board's idea of fan/AC/light state can drift from reality.
- The key/knob event notifications are not behind the pairing lock (see `ble-protocol.md`).
- Windows may cache an old Bluetooth name or service table; removing the device and pairing again fixes it.

## Firmware 0.9.0 (password key, clock)
- [ ] Bluetooth update from 0.8.1 to the newest file in `firmware/releases/` (Device tab) completes and the card then shows the new version.
- [ ] Keys tab: set a key's short press to "Type password (hidden)", type a password, Apply. Press the key with a text box focused on the PC: the password is typed; the OLED banner says "password sent" (never the password).
- [ ] Clock: connect the web app; the Log shows "clock set from this computer" every time. Show the Clock widget: correct time, no "~ approx." mark.
- [ ] Clock through a restart: restart the board (button or update): the time stays correct without reconnecting the web app.
- [ ] Clock after a power loss: switch the board off for a minute, switch it on: the Clock widget shows the old time with "~ approx. time"; connecting the web app corrects it and the mark goes away.

## Firmware 1.0.0 (rename to remotwa)
- [ ] Serial monitor at boot: `config: ... BLE advertising as remotwa (fw 1.0.0)`.
- [ ] Windows Settings > Bluetooth & devices: remove any old entry for the board (it may still be listed under its previous Bluetooth name), switch the board off and on, pair **remotwa** again (keyboard and the web app).
- [ ] The OLED System info widget shows "remotwa fw 1.0.0".
- [ ] Web app header and Connect list show "remotwa".
- [ ] If a custom Bluetooth name was saved earlier on the board it is kept: reset it to "remotwa" on the Device tab if you want the default back.
