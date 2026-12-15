"""Turn the screw-together macro keyboard case into a magnet-closed case with two IR LED windows.

Original design: "Macro Keyboard (9keys + 1knob)" by Newtle Kim (MakerWorld). Personal-use modification.
All numbers are millimetres, in the original files' own coordinate system.
Run:  python make_magnet_version.py <original_dir> <output_dir>
"""
import sys, numpy as np, trimesh

SRC, OUT = sys.argv[1], sys.argv[2]

# ---- magnet: 4 mm x 2 mm disc ----
MAG_D, MAG_H = 4.0, 2.0
POCKET_D = MAG_D + 0.2          # press-fit clearance
POCKET_H = MAG_H + 0.2
# ---- IR LED: 5 mm ----
LED_HOLE_D = 5.2
LED_FLANGE_D = 6.2              # recess so the LED's rim seats against the wall
LED_FLANGE_DEPTH = 1.2

def cyl(x, y, z0, z1, r, axis="z", seg=96):
    """Cylinder from z0 to z1 (or along x/y when axis says so) centred on (x, y)."""
    c = trimesh.creation.cylinder(radius=r, height=abs(z1 - z0), sections=seg)
    c.apply_translation([0, 0, (z0 + z1) / 2.0])      # now spans z0..z1 around the origin
    if axis == "z":
        c.apply_translation([x, y, 0])
    return c

def cyl_x(x0, x1, y, z, r, seg=96):
    """Cylinder along the X axis from x0 to x1 at (y, z)."""
    c = trimesh.creation.cylinder(radius=r, height=abs(x1 - x0), sections=seg)
    c.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [0, 1, 0]))
    c.apply_translation([(x0 + x1) / 2.0, y, z])
    return c

def union(m, parts):   return trimesh.boolean.union([m] + parts, engine="manifold")
def subtract(m, parts): return trimesh.boolean.difference([m] + parts, engine="manifold")

# Magnet centres between cover and body: moved inward from the old screw posts so there is room for a 4.2 mm pocket
CX = [-3.2, 101.3]
CY = [-3.2, 37.2]
CORNERS = [(x, y) for x in CX for y in CY]
OLD_SCREWS = [(-5.0, -5.0), (-5.0, 39.0), (103.1, -5.0), (103.1, 39.0)]
BOSS_R = 3.4

# ================= MAIN BODY =================
body = trimesh.load(f"{SRC}/mainbody_lower_V3.stl")
fill = [cyl(x, y, -10.3, -1.0, 1.15) for x, y in OLD_SCREWS]                        # close old M2 pilot holes
bosses = [cyl(x, y, -14.7, -1.0, BOSS_R) for x, y in CORNERS]                      # solid corner columns for the magnets
old_stand_holes = [(-3.3, 5.6), (-3.3, 28.4), (101.4, 28.4)]                        # floor top is at z=-14.5 here
fill += [cyl(x, y, -18.0, -14.6, 1.7) for x, y in old_stand_holes]                  # close old stand screw holes
# The 4th old hole (101.4, 5.6) is inside the lowered board seat (floor top z=-16.5, only 1.5 mm thick):
# close it flush with that floor. No magnet fits there.
fill.append(cyl(101.4, 5.6, -18.0, -16.5, 1.7))
body = union(body, fill + bosses)
# Stand magnets in the body floor (pockets open at the bottom). The board seat runs from x~54 to the USB end
# (floor too thin), so the interior pair sits at x=24. The stand can be turned 180 degrees about (49.05, 17),
# which moves (24, 5.6) to (74.1, 28.4): both are pockets here.
body_stand_magnets = [(-3.3, 5.6), (-3.3, 28.4), (101.4, 28.4), (24.0, 5.6), (74.1, 28.4)]
pockets = [cyl(x, y, -1.0 - POCKET_H, -0.5, POCKET_D / 2) for x, y in CORNERS]      # magnet pockets, open at the top (shelf)
pockets += [cyl(x, y, -18.5, -18.0 + POCKET_H, POCKET_D / 2) for x, y in body_stand_magnets]
# IR LED window in the left end wall (short side opposite the USB-C slot), at mid height of the cavity
LED_Y, LED_Z = 17.0, -8.0
pockets.append(cyl_x(-10.5, -3.5, LED_Y, LED_Z, LED_HOLE_D / 2))
pockets.append(cyl_x(-4.0 - LED_FLANGE_DEPTH, -3.0, LED_Y, LED_Z, LED_FLANGE_D / 2))
body = subtract(body, pockets)

# ================= TOP COVER =================
cover = trimesh.load(f"{SRC}/topcover_new_V2.stl")
fill = [cyl(x, y, -1.0, 3.5, 1.15) for x, y in OLD_SCREWS]                          # close old M2 holes
bosses = [cyl(x, y, -1.0, 3.5, BOSS_R) for x, y in CORNERS]                         # solid corner blocks for the magnets
cover = union(cover, fill + bosses)
pockets = [cyl(x, y, -1.5, -1.0 + POCKET_H, POCKET_D / 2) for x, y in CORNERS]      # pockets open at the underside
pockets.append(cyl(90.6, 19.6, -1.5, 0.5, LED_HOLE_D / 2))                          # IR LED window, points up (between big key and knob)
cover = subtract(cover, pockets)

# ================= STAND =================
stand = trimesh.load(f"{SRC}/stand_assy.stl")
ears = [(-3.3, 5.6), (101.4, 5.6)]
fill = [cyl(x, y, -26.0, -18.0, 3.05) for x, y in ears]                             # close d3 hole + d6 head recess
stand = union(stand, fill)
pockets = [cyl(x, y, -18.0 - POCKET_H, -17.5, POCKET_D / 2) for x, y in ears + [(24.0, 5.6)]]  # magnet pockets, open at the top face
stand = subtract(stand, pockets)

# ================= SAVE + REPORT =================
for name, m in (("mainbody_lower_V3_magnets", body), ("topcover_new_V2_magnets", cover), ("stand_assy_magnets", stand)):
    m.export(f"{OUT}/{name}.stl")
    n_parts = len(m.split(only_watertight=False))
    print(f"{name}: watertight={m.is_watertight} one piece={n_parts == 1} volume={m.volume:.0f} mm3 bounds={np.round(m.bounds,1).tolist()}")
    assert n_parts == 1, "floating geometry found"
