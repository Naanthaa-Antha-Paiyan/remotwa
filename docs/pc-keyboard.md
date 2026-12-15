# M5c: PC shortcuts, media keys and opening apps

remotwa is also a **Bluetooth keyboard**. Keys (and macros, and the knob push) can send a keyboard shortcut, a media key, open an app, or type text on your PC.
The web app is still only the configurator; the board does the typing.

## One-time pairing (Windows 11)
1. Power the board on (it advertises as **remotwa**).
2. Windows **Settings > Bluetooth & devices > Add device > Bluetooth**, pick **remotwa**. It shows as a keyboard. No code is asked.
3. If pairing fails or the keyboard never types: remove remotwa from that list, power-cycle the board and pair again.
The web app keeps connecting the same way as before (Chrome/Edge > Connect). Both connections can be active at once.

## Configure (web app > Keys & knob > pick a key)
Action list, group **PC (Bluetooth keyboard)**:
| Action | What it does |
|---|---|
| Keyboard shortcut | Tick Ctrl / Shift / Alt / Win, choose the key (A-Z, 0-9, F1-F12, arrows, Enter, Esc, ...). Example: Ctrl+Shift+M. |
| Media key | Play/pause, next, previous, stop, volume up/down, mute. |
| Open app (Start search) | Presses the Win key, types the text (e.g. `Spotify`), presses Enter. Works for anything Windows Start search finds. |
| Type text | Types up to 24 characters, no Enter. |
| Type password (hidden) | Same as Type text, but for a password: the field is hidden in the web app (Show / Hide button), and the text is never printed to the serial log, never shown on the OLED (the banner says "password sent"), never listed in the change list, and left out of exported JSON files (re-enter it after importing). It is stored on the board in plain form and sent over the paired (encrypted) Bluetooth link. Anyone with the board and a USB cable can read it (the serial `d` command dumps the config). Use it for convenience passwords, not for anything critical. Firmware 0.9.0+ (action type 22). |
Open app / Type text show a plain text field under the action (printable US-keyboard characters, up to 24). There can be up to **8** such actions in total; the board's text slots are assigned automatically, one per action. If an older config has two actions sharing one text, the editor offers "Make this one separate".
Then **Apply to device**. Works as short press, hold, macro step and knob push.

## Limits and notes
- Assumes the PC uses a **US keyboard layout** for typing text.
- Open app waits 0.5 s after the Win key and 0.45 s before Enter, so a slow PC may need a retry. A short, unique app name works best.
- If the PC is not paired/connected, the key does nothing and the OLED shows "no PC paired".
- The config link itself is still unauthenticated (anyone in range can edit the config); pairing only protects the keyboard link. Planned for M8.
- Windows media keys and Win-key shortcuts depend on the OS; Win+L locks the PC.
