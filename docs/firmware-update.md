# Updating the firmware

## Over Bluetooth (firmware 0.8.0 or newer)
1. Open the web app, connect, go to the **Device** tab, **Firmware update**.
2. Choose the firmware file: `firmware/releases/remotwa-x.y.z.bin` (or `desk_controller.ino.bin` from your own build).
3. The app checks the file (right chip, remotwa marker, size) and shows its version. Press **Install** and confirm.
4. Keep the board powered and in range and keep the page open (about a minute). The board shows the progress and restarts. Press **Connect** again afterwards.

Your keys, display, animation, name and pairing are kept. If the transfer breaks off, the board keeps its current firmware (it also cancels by itself after 20 s without data).

## With the USB cable (needed once to get to 0.8.0, and for recovery)
From `firmware/desk_controller`:

    arduino-cli compile --fqbn esp32:esp32:esp32s3:CDCOnBoot=cdc <build folder options> .
    arduino-cli upload -p COM9 --fqbn esp32:esp32:esp32s3:CDCOnBoot=cdc --input-dir <build folder> .

(See the README for the exact flags used on this machine.)

## Making a release file
After a successful compile, copy `<build folder>/desk_controller.ino.bin` to `firmware/releases/remotwa-<version>.bin`.
