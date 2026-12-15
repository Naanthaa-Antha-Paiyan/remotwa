# Wiring of the nine keys + knob (CURRENT: diode matrix)

The old direct-wiring table (one GPIO per key) is obsolete. The measured, current map is in `docs/key-map.md`.

| Part | Pins |
|---|---|
| Matrix rows (TOP = GPIO 6, BOTTOM = GPIO 7) | 6, 7 |
| Matrix columns, left to right | 1, 2, 8, 9 |
| Hero key (the big key) | 13 (other leg to GND) |
| Knob CLK / DT / SW | 10 / 11 / 12; bare EC11H: middle pin and one push-switch leg to GND, no 3V3 (internal pull-ups). A KY-040 module needs its `+` on 3V3 |
| IR LED driver (GPIO -> 2.2k -> 2N2222A base) | 5 |
| OLED SSD1306 128x64 I2C: SDA / SCL | 43 / 44 |
| Battery gauge divider midpoint (2 x 100k, high impedance; 220k also works) | 3 |
| Reserved: IR receiver or TP4056 CHRG charge-detect | 4 |

Each white key: one leg to its column wire, other leg to a 1N4148 anode; the diode's black band goes to the row wire.
Buses: one wire from the board 3V3 pin to a 3V3 bar, one from the board GND pin to a GND bar (OLED and the IR LED resistors on 3V3; OLED, knob, red key, transistor emitter, gauge divider, TP4056 OUT- on GND).
Power: battery -> TP4056 B+/B-; OUT+ -> rocker -> 1N5819 (stripe toward the board) -> 5V pin; OUT- -> GND. OUT+ is battery voltage: never connect it to 3V3.
Gauge: battery side of the rocker (before the diode) -> 100k -> GPIO 3 -> 100k -> GND. GPIO 3 is a strapping pin, so the divider must stay high impedance.
