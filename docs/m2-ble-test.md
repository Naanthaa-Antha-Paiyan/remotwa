# M2 test with nRF Connect (phone app, free from the app store)

Hardware/phone steps only; no web app needed. Protocol: `docs/ble-protocol.md`. In nRF Connect, write values as hex (BYTE ARRAY / HEX), no `0x`.
UUIDs end with `-7c3b-4e1f-9a2d-3b6f8c4e1a10`. Characteristics: config `5d1a0002`, command `5d1a0003`, events `5d1a0004`, state `5d1a0005`.
Close any other app that is connected to the board over BLE first (the board accepts one connection).

1. Scan: the board appears as **remotwa**. Connect, open the service `5d1a0001-...`.
2. Read `state` (5d1a0005): 12 bytes, e.g. `00 02 00 1B 00 00 NN MM MM 00 01 00` (fan off, speed 2, AC off, 27 C = 0x1B, light off, no target, battery %, mV, flags, config version 1).
3. Read `config` (5d1a0002): 134 bytes starting `01 01 20 03 70 17 1B 10 1E`.
4. Enable notifications on `events` (5d1a0004), then press a key and turn the knob on the device:
   key down/up `01 <id>` / `02 <id>` (bottom row = ids 4-7), knob `04 01` (clockwise) / `04 FF` (anticlockwise), knob push `05 00`,
   and `06 ...` (ASCII label) each time an IR command is really sent.
5. Write `command` (5d1a0003) = `04`: events show `12 00 02 00` (firmware 0.2.0) and `11 04 00`.
6. Write a valid config in two chunks to `config`, in order (this sets config version 2 and makes the TOP-LEFT key a fan power key):
   - chunk 0: `00 02 01 02 20 03 70 17 1B 10 1E 1E 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 00 00 00 00 05 00 00 00 00 00 09 00 00 00 00 00 0B 00 00 0B 01 00 00 00 00 00 00 00 02 02 02 00 06 01 00 00 00 00 00 00 00 02 04 00 00 07 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00`
   - chunk 1: `01 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 01 03 00 00 02 01 08 00 00 03 01 0A 00 00 7C ED`
   Expected event: `10 00 02` (result OK, config version 2). Press the top-left key: it now toggles the fan (IR sent event `06 ... fan ON`). Read `config`: byte 1 is now `02`.
7. Write the same two chunks but with one byte changed (chunk 0, the 41st byte `00` changed to `01`, i.e. the "BAD" copy): expected event `10 01 ..` (CRC error) and nothing changes.
8. Revert: write `command` = `03`; expect `11 03 00`; read `config`: byte 1 is back to `01`, and the top-left key does nothing again.
9. Save/persist: apply step 6 again, write `command` = `01` (expect `11 01 00`), then unplug and replug the board and read `config`: byte 1 is still `02`. Finish with `command` = `02` (reset to defaults, expect `11 02 00`).
10. Disconnect in the app: the board must start advertising again and reconnect cleanly.
