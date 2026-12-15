# Phase 3: IR transmitter (working)

Confirmed: board sends the Atomberg fan **boost** code and the real fan changed speed (2 -> boost).

## Circuit (breadboard, verified)
    GPIO5 --[2.2k]--> 2N2222A base
    2N2222A emitter --> GND
    2N2222A collector --> IR LED cathode (short leg)
    IR LED anode (long leg) --[100R]--> 3V3 (tested at 3.3V; 5V gives more range, not yet tried)
2N2222A (TO-92, flat face toward you, legs down): E, B, C left to right. Confirmed by test.
Only the SECOND IR LED works; the first one is faulty/dead. Label them.

## Test sketches (firmware/)
- phase3_glow: steady 1 s on / 1 s off, camera check
- phase3_loopback: board sends NEC frame, TSOP reports it (11/12 heard at 10 cm)
- phase3_ir_send: serial commands send real codes (f,1-5,b = fan; l,t,u,d = light)

## Lessons
- Unsoldered pin strips never made contact; wires pushed straight into the board's holes work, but slip easily. Solder before Phase 4.
- Do NOT clip dupont connectors onto LED/TSOP legs; legs go straight into the breadboard.
- diag_pin_scan uses INPUT_PULLDOWN, which fights the TSOP's own pull-up: not a valid test for the TSOP. Use phase2_ir_receive.
- Keep the LED >= ~10 cm from the TSOP (1 cm saturates it). Only one program may read the serial port at a time.
- Phone camera: remote flicker is visible; our LED only shows clearly in the steady blink test.

## Confirmed on real devices
- Fan boost
- Slab light On/Off (`scripts/send.sh l`, needed ~10-15 cm and good aim)

## Still to verify
Fan on/off and speeds 1-5, slab light t/u/d, Samsung AC (needs IRSamsungAc, full state), 5V feed for range.

## Sending commands from the terminal
`scripts/send.sh <key> [count]`  (keys listed in the script header)
