# IR captures

Capture setup: TSOP38238 on GPIO4, sketch `firmware/phase2_ir_receive`, IRremoteESP8266 2.9.0.

## Atomberg ceiling fan remote
Protocol: **NEC**, 32 bits, address 0xF300 (as printed by IRremoteESP8266).
Send with `irsend.sendNEC(data, 32)`.

| Button      | Command | data (hex) |
|-------------|---------|------------|
| On/Off      | 0x91    | 0xCF8976   |
| Speed 1     | 0x8B    | 0xCFD12E   |
| Speed 2     | 0x90    | 0xCF09F6   |
| Speed 3     | 0x8A    | 0xCF51AE   |
| Speed 4     | 0x93    | 0xCFC936   |
| Speed 5     | 0x88    | 0xCF11EE   |
| Boost (max) | 0x8F    | 0xCFF10E   |

Labelled from a capture where each button was pressed once in this order. On/Off is a single toggle code.

"NEC (Repeat)" frames are sent while a button is held; they are not separate commands.

## Noise
Many `UNKNOWN` captures with tiny pulses ~every 20 ms are ambient 50 Hz light interference,
not remote signals. Ignore them; real remote signals decode cleanly.

## Samsung AC remote
Protocol: **SAMSUNG_AC**, fully decoded by IRremoteESP8266 (use `IRSamsungAc` / `IRac`).

**Every message carries the complete AC state** (power, mode, temp, fan, swing, ...), not just the button pressed.
So the controller must keep its own copy of the state, change one field per button press, then send the whole state.

Two message sizes:
- **112 bits (14 bytes)**: normal state message (temp, fan, swing, ...).
- **168 bits (21 bytes)**: sent for **power on/off** (extended message). The library's `sendExtended()` handles this.

Observed with the remote in Cool mode, 24C, light on:

| Button | Resulting state | Bytes |
|---|---|---|
| Power off | Power Off, Cool, 24C, Fan Low | 168-bit: `02A21F000000C001D20F0000000001F2FE718015C0` |
| Power on | Power On, Cool, 24C, Fan Low | 168-bit: `02821F000000F001D20F0000000001D2FE718015F0` |
| Temp up | 25C | 112-bit: `02821F000000F001C2FE719015F0` |
| Temp down | 24C | 112-bit: `02821F000000F001D2FE718015F0` |
| Swing V on / off | Swing(V) On / Off | `02821F000000F001F2AE718015F0` / base state |
| Swing H on / off | Swing(H) On / Off | `02821F000000F001E2BE718015F0` / base state |
| Fan cycle | Low, Med, High, Turbo, Auto, Low | fan nibble in byte 12: `15`, `19`, `1B`, `1F`, `11`, `15` |

Notes:
- Fan speed cycles Low -> Med -> High -> Turbo -> Auto -> Low.
- Swing V/H are toggled on/off with separate buttons; each message holds both flags.
- The first few captures (26-31 s) were fan-speed presses before the planned sequence started, not part of the labelled list above.
- Checksums vary per state; let the library compute them, don't hard-code bytes except for testing.
## Recording studio slab light remote
Protocol: **NEC**, 32 bits, address 0x80. Send with `irsend.sendNEC(data, 32)`.

| Button | Command | data (hex) |
|---|---|---|
| On/Off | 0x01 | 0x1FE807F |
| Temperature change | 0xFF | 0x1FEFF00 |
| Brightness up | 0x12 | 0x1FE48B7 |
| Brightness down | 0x1E | 0x1FE7887 |

- Temperature change is **one code** (pressed 5 times, got the same code 5 times). The light itself steps through its colour temperatures, so the controller does not need to track state.
- On/Off is a single toggle code.
- Repeat frames ("NEC (Repeat)") mean the button was held a little; not separate commands.
