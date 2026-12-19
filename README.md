# remotwa

<p align="center"><img src="assets/icon-tile-256.png" width="128" alt="remotwa"></p>

One small desk remote for everything: a **9-key + knob wireless controller** built on an **ESP32-S3 SuperMini**. It sends **infrared** commands (ceiling fan, air conditioner, light) and acts as a **Bluetooth keyboard** for your PC. You set up the keys, the knob and the OLED screen from a web page in Chrome or Edge. No cloud, no account, works offline.

This is the follow-up to the Part 1 breadboard prototype (`guide/`). The Part 2 build guide is in [`guide-part2/`](guide-part2/).

## What it does
- **8 mechanical keys + 1 big hero key + a rotary knob**, each key with a short-press and a hold action.
- **IR transmitter** (IR LED through a 2N2222A transistor): fan, Samsung AC, slab light. The board tracks the assumed state because IR is one-way.
- **Bluetooth keyboard**: PC shortcuts, media keys, open an app, type text, type a hidden password.
- **0.96" OLED (128x64)** with a layout editor, looks, clock, timer, prayer times, animations.
- **Web configurator** (WebHID, over the keyboard's own Bluetooth connection; also hosted by the Windows tray app): edit keys and knob, change the screen, rename the device, update the firmware over Bluetooth, see live key presses.
- **Battery powered** (single Li-ion cell through a TP4056 charger board) with a battery gauge on the screen.
- **Pairing lock**: a passkey is shown on the OLED when a new device connects.

## Repository layout
| Folder | What is in it |
|---|---|
| `firmware/desk_controller/` | The main firmware (Arduino, ESP32-S3, NimBLE-Arduino). |
| `desktop/` | Windows tray app: finds the remote by itself and keeps its clock right (see `desktop/README.md`). |
| `firmware/releases/` | Ready-to-install firmware file for the Bluetooth update. |
| `firmware/` (other folders) | Small test sketches used while building (pin scans, IR tests, matrix tests). |
| `web/` | The configurator: Vite + React + TypeScript + Zustand, with automated tests. |
| `docs/` | Wiring, key map, Bluetooth protocol, display editor, widgets, checklists, build log. |
| `guide/` | Part 1 guide (IR receiver and sender on a breadboard). |
| `guide-part2/` | Part 2 guide (the finished console), as HTML and PDF. |
| `enclosure/` | Notes and scripts for the 3D-printed case (see the note below). |
| `start-remotwa.bat` | Windows launcher for the configurator. |

## Quick start (Windows)
1. **Build the hardware**: see [`guide-part2/`](guide-part2/) and [`docs/nine-key-wiring.md`](docs/nine-key-wiring.md).
2. **Flash the firmware once over USB** (needs Arduino IDE 2 and these libraries: `U8g2`, `IRremoteESP8266`, `NimBLE-Arduino` 2.6.0, and the ESP32 board package). Open `firmware/desk_controller/desk_controller.ino`, choose **ESP32S3 Dev Module** with **USB CDC On Boot: Enabled**, and upload. Command line, from `firmware/desk_controller`:

       arduino-cli compile --fqbn esp32:esp32:esp32s3:CDCOnBoot=cdc .
       arduino-cli upload -p COM9 --fqbn esp32:esp32:esp32s3:CDCOnBoot=cdc .

   Change `COM9` to your port. Later updates can be done over Bluetooth from the web app (Device tab > Firmware update, using the file in `firmware/releases/`).
3. **Start the configurator**: install Node.js 20+, then double-click `start-remotwa.bat` (it builds the app the first time), or:

       cd web
       npm install
       npm run dev

   Open the address shown (http://localhost:5173) in **Chrome or Edge**, press **Connect** and pick **remotwa**.
4. **Pair the PC keyboard** (optional): Windows Settings > Bluetooth & devices > Add device > pick **remotwa**.

## Your own IR codes
The codes in `docs/ir-captures.md` are from the builder's own fan (NEC), slab light (NEC) and Samsung AC. Yours will differ. Capture your own with the receiver sketch from the Part 1 guide, then replace the constants at the top of `firmware/desk_controller/engine.h` (`kFanPower`, `kFanSpeedCode`, `kFanBoost`, `kLightPower`, ...) and upload again. The AC uses the `IRSamsungAc` class; for another AC brand, use the matching class from the IRremoteESP8266 library.

## Hardware notes
- ESP32-S3 SuperMini, 8 keys in a 2x4 diode matrix (1N4148), a big key and an EC11H knob direct on GPIOs, SSD1306 OLED on I2C (SDA 43, SCL 44), IR LED on GPIO 5, battery gauge divider on GPIO 3. Full table: [`docs/key-map.md`](docs/key-map.md) and [`docs/nine-key-wiring.md`](docs/nine-key-wiring.md).
- Things not yet confirmed on real hardware are listed in [`docs/hardware-checklist.md`](docs/hardware-checklist.md).
- The IR link is one-way, so the displayed fan/AC/light state is the controller's best guess.

## Development
    cd web
    npm test            # automated tests (vitest)
    npm run build       # production build in web/dist
    npm run gen:display # regenerate firmware/desk_controller/display_assets.h from the default screen

The firmware has an on-board self-test: open the serial monitor at 115200 and send `x`.

## Status
Version **1.5.14** (firmware, web app and Windows app share one number). Milestones and what has been tested on real hardware: [`docs/milestones.md`](docs/milestones.md).
Parked ideas (Windows helper app, Wi-Fi smart devices): [`docs/parked-windows-app.md`](docs/parked-windows-app.md).

## 3D-printed case
The case is a modification of **"Macro Keyboard (9keys + 1knob)" by Newtle Kim** (MakerWorld). Its license allows personal use only and does not allow re-sharing, so the original and modified model files are **not** included in this repository. `enclosure/README.md` and the two Python scripts describe the changes; download the original model yourself and put it in `enclosure/original/` to regenerate the modified parts.

## License
Firmware, web app and documentation: see `LICENSE` (MIT). The enclosure model files belong to their designer.
