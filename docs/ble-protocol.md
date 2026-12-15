# BLE protocol (M2)

Device name `remotwa`. **Since firmware 1.3.0 the only settings link is the vendor HID channel** (see the last section); the custom GATT service
(`5d1a0001-7c3b-...`: config, command, events, state, display and animation characteristics) was removed, and so was Web Bluetooth in the web app.
The config, display and animation formats below are unchanged and now travel inside the HID frames. Firmware: `firmware/desk_controller` (NimBLE-Arduino 2.6.0).
The old characteristic descriptions further down are kept as the byte-level reference for the payloads (the channel numbers replace the characteristics).
The firmware still requests MTU 247.

## Config blob (read from `config`, 134 bytes, little-endian)
| Offset | Size | Field |
|---|---|---|
| 0 | 1 | format version (= 1) |
| 1 | 1 | config version (user counter) |
| 2 | 2 | holdMs (long-press threshold, 200-5000) |
| 4 | 2 | swingMs (0-60000) |
| 6 | 3 | AC default / min / max temp (16-30, min <= default <= max) |
| 9 | 2 | display sleep seconds (0 = never, max 3600) |
| 11 | 54 | 9 keys x { press action (3), hold action (3) } |
| 65 | 52 | 4 macros x { n (1), 4 steps x action (3) } |
| 117 | 15 | 3 knob contexts (fan, AC, light) x { turn (1), step (int8, -5..5, not 0), push action (3) } |
| 132 | 2 | CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) over bytes 0..131 |

Action = { type u8, param i16 }.
Types: 0 none, 1 fan power, 2 fan speed (param 1-5), 3 fan boost, 4 fan off if on, 5 AC toggle, 6 AC on (param 0 auto fan / 1 low fan),
7 AC off, 8 AC swing pulse, 9 light power, 10 light colour temp, 11 macro (param 0-3).
Knob turn: 0 none, 1 fan speed, 2 AC temp, 3 light brightness.
Key ids: 0-3 top row left to right, 4-7 bottom row left to right, 8 the big hero key.
A key with a hold action fires its press action on RELEASE (if it was not held) and the hold action once at holdMs.

## Writing a config (chunked)
Write to `config`, each chunk: `[index u8][total u8][payload]`. Index 0 starts a new transfer. Send the full 134-byte blob
split in chunks of at most (MTU - 3 - 2) payload bytes (use 100 to be safe). The device validates when the last chunk arrives
and answers with an event `0x10 [code][config version]`; on code 0 the new config is **live but not saved**.
Result codes: 0 ok, 1 CRC, 2 chunk sequence, 3 too long, 4 invalid value, 5 unknown format version, 6 wrong length.
An invalid config is never applied.

## Commands (write 1 byte to `command`)
1 SAVE (persist the live config to flash), 2 RESET_DEFAULTS (load defaults and save), 3 RELOAD (discard live changes, reload the saved config;
this is "Revert"), 4 VERSION. Each is acknowledged by event `0x11 [opcode][status]` (0 ok, 1 save failed, 2 reload fell back to defaults, 0xFF unknown opcode).
On boot, a stored config that fails CRC or validation is ignored and the defaults are used.

## Events (notify on `events`)
`0x01 [key]` key down, `0x02 [key]` key up, `0x03 [key]` key hold fired, `0x04 [int8]` knob turn (+1 clockwise / -1),
`0x05 [0]` knob push, `0x06 [ascii label]` an IR command was actually transmitted, `0x10` config result, `0x11` command ack,
`0x12 [major][minor][patch]` firmware version (after command 4) on firmware up to 0.8.0. From 0.8.1 the board sends ONE notification instead: the ack `11 04 00 [major][minor][patch]` (two notifications back to back on this characteristic lost the first one). The web app reads both forms.

## State (read / notify, 12 bytes)
`[0]` fan on, `[1]` fan speed 1-5, `[2]` AC on, `[3]` AC temp, `[4]` light on, `[5]` knob target (0 none, 1 fan, 2 AC, 3 light),
`[6]` battery %, `[7..8]` battery mV (u16 LE), `[9]` flags (bit0 display asleep, bit2 test screen), `[10]` config version, `[11]` IR queue length.
Appliance fields are the firmware's ASSUMED state (IR is one-way). Notified on change and at least every 5 s.


## M5c additions (firmware 0.3.0)
- **Config format 2** (234 bytes): format 1 plus four text slots `[len u8][24 bytes ASCII, unused bytes zero]` before the CRC. Firmware and web app still read format 1 (134 bytes) and always write format 2.
- **New action types:** 12 `KEY_COMBO` (param = `(modifiers<<8)|HID key`, modifiers Ctrl 1/Shift 2/Alt 4/Win 8, key 0x04-0x73), 13 `MEDIA` (1 play/pause, 2 next, 3 prev, 4 stop, 5 vol up, 6 vol down, 7 mute), 14 `OPEN_APP` (param = text slot 0-3), 15 `TYPE_TEXT` (param = text slot).
- **State byte 9:** bit 1 (value 2) = PC keyboard subscribed (paired and connected).
- **Also exposed:** a standard HID-over-GATT keyboard service (0x1812, report 1 keyboard, report 2 consumer control) with bonding (Just Works).

## Config format 3 (firmware 0.3.1)
Eight text slots instead of four: 334 bytes. Formats 1 (134 bytes) and 2 (234 bytes) are still read (missing slots are empty) and only format 3 is written. `OPEN_APP` / `TYPE_TEXT` params are slot 0-7; the web editor hides the slots and assigns a separate one to every text action.

## Advertising layout
Main packet (31 bytes): flags, the remotwa 128-bit service id (Chrome's chooser filters on it, so it must stay in this packet) and the name (cut to 8 characters if longer). Scan response: keyboard appearance, complete name and the HID service 0x1812.

## M6a additions (firmware 0.4.0): display scenes
- **Config format 4** (336 bytes): format 3 plus `[contrast u8][rotate180 u8]` before the CRC (defaults 207 and 0). Formats 1-3 are still read. New action type 16 `SHOW_MESSAGE` (param = `(seconds<<8)|text slot`, seconds 1-30).
- **Display characteristic** `5d1a0006-7c3b-4e1f-9a2d-3b6f8c4e1a10`: read = the scene program currently shown; write = the same chunk framing as the config (`[index][total][payload]`, up to 2048 bytes). A valid program is shown at once but NOT saved. Result event `0x13 [code]` (same codes as the config result).
- **Commands:** 5 save scene to flash, 6 reset (delete the saved scene, back to the built-in default), 7 reload the saved scene, 8 capture screen. Commands 5-7 answer with the usual ack (7: status 2 = nothing valid saved, default loaded).
- **Capture:** command 8 makes the board send eight notifications `0x14 [index][8][128 bytes]` on the events characteristic: the OLED frame buffer, 8 pages of 128 columns, bit 0 = top pixel of the page.
- Program format and the expression language: [display-format.md](display-format.md).

## Config format 5 (firmware 0.5.0): knob override
The config grows from 336 to **346 bytes**. After `contrast` and `rotate180` (and before the CRC) come:

| Field | Size | Meaning |
|---|---|---|
| knobMode | u8 | 0 = follows the last-pressed appliance (as before), 1 = always the fan, 2 = always the AC, 3 = always the light, 4 = fixed actions |
| knobCw | action (3) | mode 4: run once per click clockwise |
| knobCcw | action (3) | mode 4: run once per click counter-clockwise |
| knobPush | action (3) | mode 4: run when the knob is pushed |

Modes 1-3 use that appliance's existing turn/step/push settings instead of the last-pressed one. In mode 4 a fast spin runs at most 4 actions per reading. Formats 1-4 still load (mode 0, actions none); the board re-saves as format 5. Old firmware (before this change) rejects a 346-byte config with result 6 (length).

## Security and device name (firmware 0.7.0)

**Pairing lock.** The board uses LE Secure Connections with a passkey it *displays* (IO capability "display only", MITM required). The settings characteristics (config, command, state, display, animation) require an authenticated, encrypted link; reading or writing them from an unpaired central fails with "insufficient authentication". On the first access Windows shows a pairing dialog and the board shows a fresh random 6-digit code on its OLED for 60 s; type it on the PC. The bond is stored on both sides, so this happens once per computer.
- The events characteristic (0004, notify only) is not gated: a nearby unpaired device could subscribe and see key/knob/IR notifications, but cannot read or change anything. It carries no configuration.
- The HID keyboard service is unchanged by this setting, but new pairings (including as a keyboard) now use the passkey too.
- To turn the lock off, set `kRequirePairing = false` in `ble_deck.h` and re-flash.
- If a computer was paired before 0.7.0 (code-less bond), remove remotwa in the OS Bluetooth settings, restart the board, and pair again.

**Command 15, SET_NAME `[ascii name 1-16 bytes]`.** Saves the advertised name in NVS key `devname`; no argument resets it to `remotwa`. Printable ASCII only, no leading/trailing space (otherwise ack status 4). Takes effect after the board restarts. The web app finds the board by service id, not by name. Command arguments may now be up to 24 bytes (was 8). Older firmware acks 0xFF.

## Firmware update over Bluetooth (firmware 0.8.0)

Uses the **animation characteristic (0007) as the data channel**, so no new GATT characteristic exists (Windows keeps its cached service table). All commands need the paired link described above.

| Command | Arguments | What it does |
|---|---|---|
| 16 FW_BEGIN | `[u32 LE image length][u32 LE CRC-32 of the image]` | Starts an update into the *other* app partition. Any animation upload is cancelled. The screen shows "Updating firmware NN%". |
| 17 FW_END | none | Waits for the queue, checks length and CRC-32, asks the bootloader to validate the image (`Update.end`), and on success restarts about 1 s after the ack. |
| 18 FW_ABORT | none | Cancels; the running firmware is untouched. |

Chunks are written to characteristic 0007 as `[seq u16 LE][data <= 244 bytes]` (same framing and flow control as the animation upload). Ack status: 0 ok, 1 CRC mismatch, 2 sequence error, 3 image too big (> 0x140000 bytes) , 4 image rejected / bad arguments, 5 flash write failed, 0xFF unknown command (firmware older than 0.8.0). If no chunk arrives for 20 s the board cancels the update by itself.

The running image is never modified: the new image goes to the other OTA slot and the boot partition only switches after validation. There is no automatic roll-back if a validated image later crashes at start-up; in that case flash by USB. The image file is `desk_controller.ino.bin` (an app image, not the "merged" file). It contains the text `REMOTWA-FW:x.y.z`, which the web app reads to show the version and to refuse other files.


## Vendor HID channel (firmware 1.1.0 and 1.2.0) - the settings link used by the web app and the tray app
Usage page `0xFF42`, usage 1, inside the keyboard's HID service. Input report 3 (board to PC) and output report 4 (PC to board), 63 bytes each, zero padded. Details and plan: [webhid-plan.md](webhid-plan.md).
- **PC to board:** `[channel][length][payload]`. Channel 1 config chunk `[idx][total][data]`, 2 command `[op][args]`, 3 display chunk (same framing as config), 4 upload chunk `[seq u16 LE][data]` (animation and firmware update, up to 59 data bytes), 5 read request `[what]` (1 config, 2 scene, 3 animation info, 4 state), 6 data for the widgets `[type][data]` (firmware 1.4.0, no answer): type 1 PC stats `[cpu%][ram%][disk%][gpu%]` (255 = not available), type 2 YouTube `[flags][subs u32 LE][views u32 LE][likes u32 LE][title length][title, up to 32 ASCII]` (flags: 1 subscribers hidden, 2 no video yet, 4 likes hidden).
- **Board to PC:** `[type][length][payload]`. Type 1 event (the same bytes as the events characteristic), 2 event fragment `[idx][total][bytes]` (events longer than 61 bytes, such as screen capture, are split and joined by the PC), 3 state (12 bytes, sent on change and at least every 5 s, battery millivolts excluded from the change test), 4 read reply `[what][idx][total][data up to 57 bytes]`.
- Pairing: the bonded, encrypted keyboard link (passkey on the OLED). The old GATT service was removed in 1.3.0.
