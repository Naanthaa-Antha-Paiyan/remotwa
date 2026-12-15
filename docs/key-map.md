# Key map (measured, M0)

Measured on the real board with `firmware/m0_keymap_test` (guided test: press each key by physical position).
Status: **pending confirmation by the owner**.

## Physical position -> hardware input

| Physical key | Matrix row GPIO | Matrix column GPIO |
|---|---|---|
| TOP row, key 1 (leftmost) | 6 | 1 |
| TOP row, key 2 | 6 | 2 |
| TOP row, key 3 | 6 | 8 |
| TOP row, key 4 (rightmost) | 6 | 9 |
| BOTTOM row, key 1 (leftmost) | 7 | 1 |
| BOTTOM row, key 2 | 7 | 2 |
| BOTTOM row, key 3 | 7 | 8 |
| BOTTOM row, key 4 | 7 | 9 |
| Hero key (the big key, right end of bottom row) | GPIO 13 direct to GND | |
| Knob push | GPIO 12 direct to GND | |
| Knob turn | CLK GPIO 10, DT GPIO 11 (see note) | |

So: **GPIO 6 = TOP row, GPIO 7 = BOTTOM row.** Columns left to right: GPIO 1, 2, 8, 9.
Earlier tests and notes that called the GPIO 7 row "Row 1" meant the physical BOTTOM row.

## How the matrix is wired and scanned
- 8 white keys, one 1N4148 diode per key, black band (cathode) toward the row wire.
- Firmware drives one ROW pin LOW at a time (others high-impedance) and reads the four COLUMN pins with pull-ups; a pressed key pulls its column LOW.
  (The first firmware assumed the opposite diode direction and saw nothing; the diagnostic in `firmware/phase5_matrix_diag` showed the working direction.)

## Notes / open points
- Knob direction (owner confirmed twice): with CLK/DT on GPIO 10/11 a physical clockwise turn decoded as anticlockwise. The desk_controller firmware uses GPIO 11 as CLK, GPIO 10 as DT and `kKnobInvert = true`, so clockwise = +1 (the BLE event `04 01` and fan speed up). Verify by turning the knob and watching the web app log.
- GPIO 4 (planned IR receiver input) reads LOW at idle; a TSOP38238 idles HIGH. Treated as not installed until confirmed.
- Default assignment (from the owner): bottom row left to right = fan On/Off, AC On/Off, light On/Off, room macro. Top row and the hero key unassigned.
