# Magnet-closed case + IR LED windows (modified from "Macro Keyboard (9keys + 1knob)")

Original design by **Newtle Kim** (MakerWorld, Standard Digital File License). The original files are in `original/`.
These are personal-use modifications: credit the designer, do not resell or re-share the files.

Files in `magnet_version/`: `mainbody_lower_V3_magnets.stl`, `topcover_new_V2_magnets.stl`, `stand_assy_magnets.stl`,
and `macrokeyboard_magnets.3mf` (same project as the original with the three parts replaced; thumbnails are stale).
`make_magnet_version.py` regenerates everything from `original/` (sizes are constants at the top).

## What changed
| Part | Change |
|---|---|
| Top cover | 4 old M2 holes closed. 4 solid corner blocks added in the window corners, each with a 4.2 x 2.2 mm magnet pocket opening on the underside (2.3 mm of skin on top, nothing visible). New 5.2 mm hole for an IR LED pointing up, between the big key and the knob. |
| Main body | 4 old M2 pilot holes closed. 4 solid corner columns added (3.4 mm radius), pockets 4.2 x 2.2 mm in their top faces. the 4 stand-screw holes in the bottom closed, and 5 stand magnet pockets (4.2 x 2.2 mm) added in the bottom face. New 5.2 mm hole (6.2 mm x 1.2 mm recess for the LED rim) through the left end wall at mid height, for the side LED. |
| Stand | The two ears' screw hole and head recess closed; 4.2 x 2.2 mm pocket in the top of each ear, plus one more near the left end. |

## Magnets: 4 mm x 2 mm discs
* Cover <-> body: 8 magnets (4 pairs). Stand <-> body: the stand has 3 pockets (left ear, right ear, one at x=24) and the body has 5 (the stand can be turned 180 degrees). With the stand as designed (original orientation) 2 pairs work: left ear + x=24. Turned 180 degrees, 3 pairs work. The right ear pocket on the stand has no partner in the original orientation (the floor there is the thin board seat), so leave it empty or skip it.
* **Polarity:** stack two magnets, mark the top face of the pair with a marker, then glue them so that facing magnets attract: one pocket gets the marked side out, the mating pocket gets the unmarked side out. Test by holding the parts together before the glue dries. Use a drop of CA glue.
* Pockets are 0.2 mm bigger than the magnet for FDM. If a magnet is loose, add a dot of glue; if too tight, warm it with a hair dryer.
* Each magnet sits 0.2 mm below its surface, so facing magnets are about 0.4 mm apart (no plastic between them): plenty of pull for a lid. Fill the 0.2 mm with glue if you want them flush.

## Please check before a long print
* The new corner columns inside the body intrude up to 3.4 mm into the corners of the cavity. Check them against your ESP32 board, USB-C connector and wiring (the right-bottom column is near the USB-C slot).
* The stand now holds with two magnets (magnets resist pulling off well, sliding sideways less well). If it slides, add a dot of double-sided tape under the ears.
* The side LED window is in the **left end wall** (opposite the USB-C slot), centred, at mid height. Point that end at the appliance.

## Fix log
* v2: removed a floating disc near the USB-C port. The floor there is the 1.5 mm board seat (z=-16.5), not the 3.5 mm floor, so my first hole filler stuck out of it. The USB-side stand hole is now just closed flush; the stand's right-hand magnet moved to x=24. The script now fails if any part has loose pieces.

## Extended version (`extended_version/`, made by `make_extended_version.py`)
Regenerate with `python make_extended_version.py original extended_version` (needs trimesh, numpy, manifold3d; no scipy).
Parts: `mainbody_lower_V3_extended.stl` (160 x 54 x 29 mm), `topcover_new_V2_extended.stl`, `stand_assy_extended.stl`. (The separate `oled_holder.stl` is gone: the OLED now sits in a pocket cut into the cover.)
The 3MF project was NOT regenerated; print from the STLs.

| Change | Detail |
|---|---|
| Left extension, 42 mm | Body and cover are stretched at a cut plane, so wall thickness, rim and cover shelf match the original. The cavity is open through to the main case. |
| 6 mm deeper body | Replaces the separate riser ring: cavity is 19.5 mm deep (floor top z=-20.5), the stand moved down 6 mm with it. Battery (52 x 34 x 6.5) lies on the floor under the keys with about 4-5 mm to spare below the key switches. |
| Flat display block | The cover over the extension is filled up to the rim height (z=3.5), so the display section is one flat surface with no well, like the render; the keyboard section keeps its well. The block ends at x=-4, where the original left rim's inner face was. Set `DISPLAY_TOP = 5.0` in the script to make it flush with the body wall top instead of 1.5 mm below it. |
| OLED | The module sits in a 27.6 x 28.1 x 3.4 mm pocket cut into the cover, open at the underside; the module is pushed in from below and taped or glued to the back of the front skin. The skin is 1.1 mm thick with a 24.0 x 12.6 mm window (0.3 mm edge ease), so the glass is about 1 mm behind the front face. Padding to the flat surface's edge is the same 10.2 mm on the left, right and top, so it is centred horizontally (x=-26.5) and sits high (y=24.2); the spare space is below it. `MODULE_T` (3.2 mm, PCB back to glass front) sets the pocket depth; measure your module. Header pins point down into the cavity: trim them short or solder wires straight to the pads. |
| Rocker KCD11 | Measured switch: body 12.26 x 8.22 mm (without the snap clips), lip 15.48 x 10.78 mm, 16.44 mm from lip to the end of the terminals. The panel cut-out in the back wall is 13.8 x 9.2 mm, at the same x as the OLED (-26.5), z=-15, so the lip (bigger than the hole) rests on the outer wall face. Behind it an 18 x 13 mm recess leaves a 1.5 mm skin for the clips to catch on; the switch body reaches in to about y=27.6. |
| ESP32 USB-C opening (right wall) | 13 x 8 mm through opening with a 1.5 mm 45 degree chamfer on the outside (15.9 x 10.9 mm at the face), centred horizontally on the wall (y=17) at z=-16.4. The original opening is plugged and recut. |
| ESP32-S3 SuperMini seat | The 50 mm Arduino Micro trench is filled back to the normal floor. A 23.0 x 18.8 mm pocket, 1.8 mm deep, sits at the USB end (x 81.3 to 104.3, y 7.6 to 26.4, centred on the wall so the USB-C is centred) with room for 2.54 mm header strips under the board. The wall is cut back to x=104.3 over the pocket so the board reaches the opening. If the pins are not soldered on the underside, put a 2.5 mm spacer under the board. |
| Charger USB-C | Left end wall, y=5, z=-16.4: 13 x 8 mm through opening with the same 1.5 mm 45 degree outer chamfer as the ESP32 opening. The cover-magnet pillar beside it has a 45 degree slope cut into its bottom (+y side, 4.5 mm high, from y=-4.4 at the floor) so the charger board's edge fits. |
| Side IR LED | Still in the left end wall, now at the new left end (x=-52), mid height z=-10.75. |
| Top IR LED | In the flat display block, under the display: 5.2 mm hole at x=-36.2, y=4.5, its left edge in line with the left edge of the display window (x=-38.8). It is no longer near the knob or red key, and the right-edge hole is gone (that rim is solid again). Push the LED up from below until the lens is flush and glue it; a 5 mm LED lens is roughly 7-8 mm tall above its flange, so the flange hangs below the plate. y=4.5 leaves a 1.4 mm wall to the OLED pocket. |
| Magnets | Cover magnets: 6 pairs (new pair at the extension end), 12 magnets 4 x 2 mm. Stand magnets: the pocket at (101.4, 28.4) was dropped because the moved SuperMini pocket reaches it, so the body has 4 stand pockets (2 pairs in either orientation). |

### Please check before printing
* OLED pocket: it assumes the active area sits 1.6 mm toward the header from the PCB centre (estimated from the product photo) and that the module is 3.2 mm thick. Check your module; change `PCB_DY` / `MODULE_T` in the script if they are off.
* Print the cover plate-down (underside on the bed), with supports only inside the OLED pocket (the 28 x 28 mm skin is the only real overhang; the pocket opens onto the bed side, so the support is easy to pull out).
* Rocker: the hole is sized for your measured switch. Measure from the underside of the lip to the shoulder of the snap clips; the front skin is 1.5 mm (`ROCK_SKIN`), change it if the clips catch at a different distance. The switch spans z=-19.2 to -10.8 inside the case, so keep the OLED header pins trimmed short and above it.
* Top IR LED: measure your LED's lens height; the hole is 4.5 mm deep, so the LED is held by friction/glue, not by its flange.
* Charger board: the opening is 8 mm tall, centred at z=-16.4 (bottom edge at -20.4, just above the floor top). Confirm the port lines up and adjust `PORT_Z` if not.
* The extension hangs 42 mm past the stand. It is light, but add tape under the left end if it rocks.
