# remotwa tray app (Windows)

Background app with a window. It serves the built web app (`../web/dist`) on `127.0.0.1` and shows it in its own window, so you need no browser and no dev server.
The page opens the remote over its Bluetooth HID link by itself (WebHID, no chooser, no second Bluetooth connection), sets the remote's clock to this PC's time
on every connect, after the PC wakes from sleep and every 30 minutes, and tells the tray what is going on. Closing the window hides it; the app keeps running in the tray.

Tray icon: the remotwa icon with a status dot (green connected, amber waiting for the remote, red error). Click it to show or hide the window.
Tray menu: status, **Open settings**, **Sync clock now**, **Start with Windows** (a per-user startup entry that starts the app hidden), **Quit**.

Setup (once): `npm install` in `desktop/`, then `npm run build:web` (builds `../web/dist`). Run with `npm start` or double-click `start-tray.vbs` (no console window, tray only).
Pair the remote in Windows first (Settings > Bluetooth & devices, passkey shown on the board). Tick **Start with Windows** once in the tray menu;
the startup entry points at `desktop\node_modules\electron\dist\electron.exe`, so keep the folder where it is. After changing the web app run `npm run build:web` again.
Do not keep the settings page open in a browser at the same time: two programs would both set the clock and show the same events.

Icons: `npm run icons` rebuilds `../assets/*.png` from `../assets/icon-source.webp`.

## Numbers for the OLED widgets
While the board is connected the app sends **PC stats** (CPU, memory, system drive; every 3 s) and **YouTube** numbers (every 10 min) to it. YouTube needs a free API key and your channel: enter them in the settings window under Display > Widgets (the key is stored encrypted by Windows, only on this PC). Details: `../docs/widgets.md`.
Tests for the collectors and the YouTube parser: `npm test` (Node's built-in runner, no extra packages).

## Installer
`npm run dist` builds the web app and then `dist-installer/remotwa-Setup-<version>.exe` (about 100 MB, a one-click per-user installer: no admin rights, Start Menu entry, uninstaller, starts the tray app after install, no console window). It is unsigned, so Windows SmartScreen shows "Windows protected your PC" once: More info, then Run anyway. A code-signing certificate (paid) removes that.
Installed copy: tick **Start with Windows** in the tray menu once (it starts hidden, tray only). To upload for others, attach the .exe to a GitHub Release (do not commit it; `dist-installer/` is git-ignored).
Not needed to use it yourself from source (`start-tray.vbs`) or to share the source.
