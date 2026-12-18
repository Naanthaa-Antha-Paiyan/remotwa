---
name: remotwa-firmware-release
description: >-
  Use this skill whenever modifying, compiling, flashing, or packaging new
  firmware for the remotwa ESP32-S3 controller (firmware/desk_controller).
  Enforces incrementing the firmware version, syncing all packages via
  scripts/version.mjs, updating firmware/releases/, and running verification.
---

# remotwa Firmware Build & Release

Whenever generating a new firmware build for `remotwa`, **always increment the version number** before compiling or releasing. Never overwrite an existing version number with changed firmware code.

## Steps

1. **Increment the version in `VERSION`:**
   - Read `VERSION` at the repository root and bump at least the patch number (`x.y.z` -> `x.y.(z+1)`), or minor/major as appropriate.
2. **Update the firmware version constants in `firmware/desk_controller/desk_controller.ino`:**
   - Update `kFwMajor`, `kFwMinor`, and `kFwPatch` to match `VERSION`.
   - Update `kFwMarker` (`"REMOTWA-FW:x.y.z"`) to match `VERSION` (the on-board self-test and WebHID OTA uploader enforce this).
3. **Sync versions across the repository:**
   - Run `node scripts/version.mjs` from the repository root.
   - Confirm it prints `remotwa <version>: firmware, web app and Windows app agree.` and updates `web/package.json`, `web/package-lock.json`, `desktop/package.json`, and `desktop/package-lock.json`.
4. **If display assets changed, regenerate header first:**
   - Run `cd web && npm run gen:display` if `FACTORY_SCENE`, `SELF_TEST_SCENE`, or icons changed.
5. **Compile the firmware (`esp32:esp32:esp32s3:CDCOnBoot=cdc`):**
   - Use Arduino IDE 2's bundled `arduino-cli.exe` (`C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe`).
   - Save the compiled `desk_controller.ino.bin` to `firmware/releases/remotwa-<version>.bin` (removing the superseded `remotwa-*.bin` in `firmware/releases/` so only the latest release binary is kept).
6. **Verify before finishing:**
   - Flash to the connected ESP32-S3 over USB (`arduino-cli upload`) or OTA, and run the serial self-test (`x` at 115200 baud) to confirm 0 failures, plus `s` to confirm status.
   - Run `npm test` and `npm run typecheck` in `web/` (and `npm test` in `desktop/` if desktop files changed).
