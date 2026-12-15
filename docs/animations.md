# Animations (M6c)

A stored animation is one file, `/anim.bin`, on the board's flash (LittleFS, in the default `spiffs` partition, about 1.4 MB total; the app limits one animation to 600 KB). It is separate from the 2 KB display scene.

## Using it
Display tab, **Simple** view, **Animation** card:
1. Choose a GIF (or animated WebP/PNG), or pick several still pictures: they become frames in name order.
2. Adjust the brightness cut-off, dither, fit, speed and number of frames. The preview plays as the board will.
3. **Send to the board.** It is stored on the board and survives restarts. A failed or interrupted send keeps the previous animation.
4. Choose when it plays: **never**, **screensaver** (after N seconds without a key press or knob turn) or **always** (instead of the normal screen, except while a key message shows).

Any key press or knob turn brings the normal screen back. The display sleep timer from Settings still turns the screen off.

Conversion happens in the browser. Nothing is uploaded to the internet.

## File format
```
header  DA 01 | frames u16 LE | fps u8 (1..20) | 00
frames  [len u16 LE][payload] x frames
trailer CRC-16/CCITT-FALSE of everything before it (u16 LE)
```
A frame is the OLED frame buffer, 8 pages x 128 columns (bit 0 = top pixel of the page), 1024 bytes. A payload is the XOR-difference to the previous frame (blank for the first frame, and again after the loop restarts), run-length coded: byte `00` followed by `n` means "n unchanged bytes" (n = 1..255), any other byte is XORed into the next screen byte. A payload must cover exactly 1024 bytes.
Limits: 1..600 frames, file at most 614,400 bytes, a payload at most 2200 bytes. TypeScript reference: `web/src/display/anim.ts`; firmware: `firmware/desk_controller/anim.h`.

## BLE
Characteristic `5d1a0007-...` (read: info, write: upload chunks). Commands go on the command characteristic (0003) and are acknowledged with event `0x11 [op][status]`.

| Command | Bytes | Meaning |
|---|---|---|
| 9 ANIM_SETTINGS | `09 mode idleLo idleHi` | mode 0 off, 1 idle, 2 always; idle 3..3600 s. Saved in NVS. |
| 10 ANIM_BEGIN | `0A len(u32 LE)` | opens `/anim.tmp`; refused if the file would not fit |
| (write 0007) | `seqLo seqHi data...` | up to 244 data bytes per write, sequence from 0 |
| 11 ANIM_END | `0B` | validates CRC and every frame, then replaces `/anim.bin` |
| 12 ANIM_DELETE | `0C` or `0C 01` | delete the stored animation; with argument 1 only cancel an upload in progress |

Status codes: 0 ok, 1 CRC, 2 sequence, 3 too big, 4 invalid, 5 flash error.
Info record (read 0007, 11 bytes): `present, frames u16, fps, mode, idleSec u16, bytes u32`, little-endian.

The board checks the whole file before it replaces the old animation, and re-checks the stored file at every boot (an invalid one is removed).

## Not testable without the board
The flash writes, playback timing and the idle trigger run on the board. The file format, delta coding, conversion and the upload message sequence are covered by `anim.test.ts`, `animImport.test.ts` and `DeckClient.test.ts`.

## Play it from a key
Keys tab, any key (or the knob's own actions), action dropdown: **Screen: Play stored animation**. Choose how long: until the next key press or knob turn, or 5/10/30/60 seconds. This works whatever the "when should it play" setting is. If no animation is stored the screen briefly says "no animation". Action type 17, parameter = seconds (0 = until input); format unchanged. Needs firmware 0.5.0 built after the knob-override change.

## Animation from code (.h file)

Animation card → **Or use code**: paste an Arduino header (or choose the `.h` file) that holds the frames as `0x..` byte tables, for example the output of a GIF-to-array converter or image2cpp.

- The text is only searched for `{ … }` groups of hex bytes; nothing is compiled or run.
- Picture size comes from `#define …WIDTH` / `…HEIGHT` (default 128×64). Smaller pictures are centred, larger ones cropped (no scaling).
- Frame delays come from an array named like `…delays`; the speed is the average (the board plays one speed, 1–20 frames/s).
- **Byte order:** *rows of 8 pixels* (default, image2cpp "horizontal") or *columns of 8 pixels* (SSD1306 pages, image2cpp "vertical"). If the preview is garbled, switch it; if it looks inverted, tick "Swap lit and dark".
- Same limits as any animation: up to 600 frames, 600 KB stored (a 222-frame text animation is about 30 KB).
