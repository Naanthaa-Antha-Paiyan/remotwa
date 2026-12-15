# Phase 4: tactile switch -> IR command (in progress)

Confirmed on real devices: one tactile switch (GPIO6 -> GND, internal pull-up, 25 ms debounce) toggles the slab light
and the fan via the IR LED. Sketch: `firmware/phase4_button_ir`. Change `kButtonCode` / `kButtonLabel` to send another code.

## Wiring
- Switch: two DIAGONAL legs; one to GPIO6 (board hole), other to the shared GND column.
- No external resistor needed (INPUT_PULLUP).

## Latency
- Measured: press -> IR frame sent within ~1 ms; the frame itself takes ~108 ms. 10/10 presses reacted instantly.
- An earlier run showed 3-4 s delays. Likely cause: Serial prints blocking when no program was reading the USB port.
  Fixed with `Serial.setTxTimeoutMs(0)`. Re-test with NO serial reader attached to confirm.

## Next
Several buttons, long-press, encoder; Samsung AC needs state tracking (IRSamsungAc).

## Four-button controller (firmware/phase4_multi_button)
| Switch | GPIO | Action |
|---|---|---|
| 1 | 6 | Fan On/Off |
| 2 | 7 | Fan speed up (steps speed 1..5, assumes start at speed 2) |
| 3 | 8 | Fan speed down |
| 4 | 9 | Samsung AC On/Off, Cool, 27C, fan auto (assumes AC off at boot) |

Buttons are a table in the sketch: add a line to add a button.

## Gotcha: split power rails
Switches 3 and 4 never registered on GPIO 8-13. Cause: the breadboard's ground rail is **split in the middle**
(common on full-size breadboards), so half the rail was not connected to GND. Moving to the working half fixed all four.
Test a rail with a wire/LED before trusting it. GPIO holes 8/9 were NOT the problem: confirmed, all four buttons work on GPIO 6, 7, 8, 9.
