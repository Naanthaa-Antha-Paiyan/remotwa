"""Extended magnet case: 42 mm left extension (flat display block with OLED window and top IR LED under it, rocker, charger
USB-C, side IR LED), 6 mm deeper body (battery room). Both USB-C openings are 13 x 8 mm with the same 45 degree outer chamfer.

Original design: "Macro Keyboard (9keys + 1knob)" by Newtle Kim (MakerWorld). Personal-use modification.
All numbers are millimetres in the original files' coordinate system (x to the right, y to the back, z up).
Run:  python make_extended_version.py <original_dir> <output_dir>
Needs: trimesh, numpy, manifold3d.

How it works: the original meshes are constant-section along x near the left end (and along z low in the body), so
the extension and the extra depth are made by moving the vertices on one side of a cut plane. The faces that cross the
cut stretch to fill the gap, which keeps wall thickness, rim, chamfers and the cover shelf identical to the original.
"""
import sys, numpy as np, trimesh

SRC, OUT = sys.argv[1], sys.argv[2]

# ---------------- main dimensions ----------------
EXT = 42.0              # left extension length (x)
DEEP = 6.0              # extra cavity depth for the battery (z)
X_CUT_BODY, X_CUT_COVER = 1.0, -2.0
Z_CUT_BODY = -6.0       # must stay ABOVE the USB-C opening in the right wall (top at z=-6.58) so that opening is only moved, never stretched
CY = 17.0               # side IR LED / charger row (left end wall)

# ---------------- magnets 4 x 2 mm ----------------
MAG_D, MAG_H = 4.0, 2.0
POCKET_D, POCKET_H = MAG_D + 0.2, MAG_H + 0.2
BOSS_R = 3.4
CX = [-3.2 - EXT, -3.2, 101.3]          # three columns of cover magnets (extension end, old left end, right end)
CY_ = [-3.2, 37.2]
CORNERS = [(x, y) for x in CX for y in CY_]
OLD_SCREWS_RIGHT = [(103.1, -5.0), (103.1, 39.0)]
OLD_SCREWS_LEFT = [(-5.0 - EXT, -5.0), (-5.0 - EXT, 39.0)]   # the left screw posts moved with the left end

# ---------------- IR LEDs 5 mm ----------------
LED_HOLE_D, LED_FLANGE_D, LED_FLANGE_DEPTH = 5.2, 6.2, 1.2
SIDE_LED_Z = -10.75                      # mid height of the deeper cavity

# ---------------- OLED 0.96" (27.3 x 27.8 PCB, active area 21.74 x 10.86) ----------------
OLED_WIN = (24.0, 12.6)                  # straight part of the window (bottom, next to the glass)
WIN_CHAMFER = 0.3                        # small 45 degree edge ease on the front of the window (the front skin is only about 1 mm thick)
PCB = (27.3 + 0.3, 27.8 + 0.3)           # pocket for the PCB
PCB_DY = -1.6                            # PCB centre sits this far toward the front of the active area (header at the back)
# The module sits in a pocket cut into the cover itself, open at the underside (the module is pushed in from below and taped/glued).
# Only a thin front skin is left, with the window cut through it, so the glass is about 1 mm behind the front face.
MODULE_T = 3.2                           # PCB back to glass front. MEASURE YOUR MODULE and change this; the skin gets thinner/thicker with it
MODULE_CLEAR = 0.2
SKIN_MIN = 0.8                           # thinnest front skin allowed

# ---------------- flat display block (cover over the extension, no well) ----------------
# The cover over the extension is filled up to the cover's rim height, so the display section is one flat surface like the
# render, not a recessed well. The keyboard section keeps its well. The block ends where the original left rim's inner face was.
COVER_X0, COVER_Y0, COVER_Y1 = -7.0 - EXT, -7.0, 41.0           # cover outline over the extension
DISPLAY_RIGHT_X = -4.0
DISPLAY_TOP = None                       # None = same height as the cover rim (3.5). 5.0 would be flush with the body wall top.
OPEN = (OLED_WIN[0] + 2 * WIN_CHAMFER, OLED_WIN[1] + 2 * WIN_CHAMFER)    # visible opening on the top surface
# Equal padding left, right and top between the visible opening and the edges of the flat surface; the spare space goes below it.
PAD = ((DISPLAY_RIGHT_X - COVER_X0) - OPEN[0]) / 2.0
OLED_CX = COVER_X0 + PAD + OPEN[0] / 2.0
OLED_CY = COVER_Y1 - PAD - OPEN[1] / 2.0
EXT_CX = OLED_CX                         # the rocker sits on the same x
# top IR LED: under the display, its left edge in line with the left edge of the visible opening
TOP_LED = (OLED_CX - OPEN[0] / 2.0 + LED_HOLE_D / 2.0, 4.5)      # y: leaves a 1.4 mm wall to the OLED pocket (front edge at y=8.55)

# ---------------- rocker KCD11 (panel cut-out 19 x 13) ----------------
# Measured on the real switch: body 12.26 x 8.22 mm (without the snap clips), lip 15.48 x 10.78 mm, 16.44 mm from lip to the end of the terminals.
ROCK_BODY = (12.26, 8.22)
ROCK_W, ROCK_H = 13.8, 9.2               # panel cut-out (body is 12.26 x 8.22, so about 0.8 mm of play); the lip (15.48 x 10.78) sits on the outer wall face
ROCK_Z = -15.0                           # low in the wall so the rocker body stays clear of the OLED header pins / wires behind the display
ROCK_SKIN = 1.5                          # wall left in front of the snap clips (they catch on its back face). MEASURE lip underside to clip shoulder.

# ---------------- charger USB-C (left end wall) ----------------
FLOOR_TOP = -14.5 - DEEP
# Both USB-C openings (charger in the left end wall, ESP32 in the right end wall): 13 wide x 8 tall, 45 degree chamfer on the outside.
# The outer wall face is flat down to z=-22 (then the bottom edge rounds off), so the hole centre is z=-16.4: the chamfer ends at -21.9.
PORT_W, PORT_H, PORT_CHAMFER, PORT_Z = 13.0, 8.0, 1.5, -16.4
CHG_Y, CHG_Z = 5.0, PORT_Z              # charger port centre
WALL_CY = 17.0                          # middle of the end walls (y -10 .. 44); the ESP32 port is centred here

# ---------------- ESP32-S3 SuperMini seat (replaces the long Arduino Micro seat) ----------------
# The original seat is a 2 mm deep trench from x=55.5 to the end wall, y -2.45..16.33, sized for an Arduino Micro (48 mm).
# SuperMini: 22.5 x 18 mm. The board front (USB-C) sits at the step where the end-wall opening starts (x=104.3).
# Depth: the USB-C centre must stay level with the opening (z=-10.74 in the original, -16.74 here). The USB-C centre is
# about 2.8 mm above the underside of the board, and 2.54 mm header strips under the board need pocket depth, so
# pocket bottom = -16.74 - 2.8 - 2.54 - 0.2 = about -22.3, i.e. 1.8 mm below the floor top.
BOARD_FRONT_X, BOARD_LEN = 104.3, 22.5
SEAT_CLEAR = 0.5
OLD_TRENCH_Y0, OLD_TRENCH_Y1 = -2.45, 16.33      # the original Arduino Micro trench (refilled below)
SEAT_Y0, SEAT_Y1 = WALL_CY - 9.4, WALL_CY + 9.4   # SuperMini pocket, centred on the end wall so its USB-C is centred horizontally
SEAT_DEPTH = 1.8
WALL_INNER_X = 102.14                   # inner face of the right wall where the original had no Arduino trench (y > 16.4)
BOARD_TOP_Z = -14.0                     # head room above the board where the wall is cut back for it


def box(x0, x1, y0, y1, z0, z1):
    b = trimesh.creation.box(extents=[x1 - x0, y1 - y0, z1 - z0])
    b.apply_translation([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2])
    return b

def cyl(x, y, z0, z1, r, seg=96):
    c = trimesh.creation.cylinder(radius=r, height=abs(z1 - z0), sections=seg)
    c.apply_translation([x, y, (z0 + z1) / 2.0])
    return c

def cyl_x(x0, x1, y, z, r, seg=96):
    c = trimesh.creation.cylinder(radius=r, height=abs(x1 - x0), sections=seg)
    c.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [0, 1, 0]))
    c.apply_translation([(x0 + x1) / 2.0, y, z])
    return c

def frustum(cx, cy, z0, z1, w0, h0, grow):
    """Rectangular tapered cutter: w0 x h0 at z0, growing by `grow` on every side at z1 (45 degrees when grow == z1 - z0)."""
    a, b = w0 / 2.0, h0 / 2.0
    A, B = a + grow, b + grow
    v = np.array([[-a, -b, z0], [a, -b, z0], [a, b, z0], [-a, b, z0], [-A, -B, z1], [A, -B, z1], [A, B, z1], [-A, B, z1]], float)
    v[:, 0] += cx; v[:, 1] += cy
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    m = trimesh.Trimesh(v, np.array(f), process=False)
    assert m.is_watertight and m.volume > 0
    return m

def frustum_x(x_small, x_large, cy, cz, w, h, grow):
    """Tapered cutter along x: w x h at x_small, bigger by `grow` on every side at x_large (the large end may be on either side)."""
    a, b = w / 2.0, h / 2.0
    A, B = a + grow, b + grow
    v = np.array([[x_small, cy - a, cz - b], [x_small, cy + a, cz - b], [x_small, cy + a, cz + b], [x_small, cy - a, cz + b],
                  [x_large, cy - A, cz - B], [x_large, cy + A, cz - B], [x_large, cy + A, cz + B], [x_large, cy - A, cz + B]], float)
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    m = trimesh.Trimesh(v, np.array(f), process=False)
    if m.volume < 0: m.invert()
    assert m.is_watertight and m.volume > 0
    return m

def usb_port(cy, cz, x_out, direction):
    """Cutter for a 13 x 8 mm USB-C opening through an end wall whose outer face is at x_out (direction +1: wall on the right, -1: on the left),
    with a 45 degree chamfer of PORT_CHAMFER on the outside."""
    c = PORT_CHAMFER
    x_in = x_out - direction * 6.3                                    # wall is 6 mm: just through it, so the cutter does not nick the pillar beside the charger
    x_start = x_out - direction * c                                   # where the chamfer starts
    through = box(min(x_in, x_start), max(x_in, x_start), cy - PORT_W / 2, cy + PORT_W / 2, cz - PORT_H / 2, cz + PORT_H / 2)
    cone = frustum_x(x_start, x_out + direction * 0.5, cy, cz, PORT_W, PORT_H, c + 0.5)    # 45 degrees: grow equals the length
    return [through, cone]

def wedge_x(x0, x1, tri):
    """Triangular prism along x: `tri` is three (y, z) points."""
    v = np.array([[x0, y, z] for y, z in tri] + [[x1, y, z] for y, z in tri], float)
    f = [(0, 1, 2), (3, 5, 4), (0, 3, 4), (0, 4, 1), (1, 4, 5), (1, 5, 2), (2, 5, 3), (2, 3, 0)]
    m = trimesh.Trimesh(v, np.array(f), process=False)
    if m.volume < 0: m.invert()
    assert m.is_watertight and m.volume > 0
    return m

def union(m, parts):    return trimesh.boolean.union([m] + parts, engine="manifold")
def subtract(m, parts): return trimesh.boolean.difference([m] + parts, engine="manifold")

def stretch(m, axis, cut, delta):
    """Move every vertex below `cut` along `axis` by `delta` (negative = grow the part toward -axis)."""
    v = m.vertices.copy()
    v[v[:, axis] < cut, axis] += delta
    return trimesh.Trimesh(v, m.faces.copy(), process=False)   # face order is kept, so winding / normals stay valid

def pieces(m):
    """Number of loose pieces (union-find on shared vertices; no scipy needed)."""
    parent = list(range(len(m.vertices)))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    for f in m.faces:
        ra, rb, rc = find(f[0]), find(f[1]), find(f[2]); parent[rb] = ra; parent[find(rc)] = ra
    return len({find(i) for i in set(m.faces.ravel().tolist())})


# ================= MAIN BODY =================
body = trimesh.load(f"{SRC}/mainbody_lower_V3.stl")
body = stretch(body, 2, Z_CUT_BODY, -DEEP)          # deeper: floor, board seat, bottom chamfer move down
body = stretch(body, 0, X_CUT_BODY, -EXT)           # longer: left end wall + its screw posts move left
fill = [cyl(x, y, -16.5, -1.0, 1.15) for x, y in OLD_SCREWS_LEFT + OLD_SCREWS_RIGHT]          # close old M2 pilot holes
bosses = [cyl(x, y, FLOOR_TOP - 0.2, -1.0, BOSS_R) for x, y in CORNERS]                       # cover magnet columns
old_stand_holes = [(-3.3 - EXT, 5.6), (-3.3 - EXT, 28.4), (101.4, 28.4)]                      # floor top is FLOOR_TOP here
fill += [cyl(x, y, -18.0 - DEEP, FLOOR_TOP + 0.1, 1.7) for x, y in old_stand_holes]
fill.append(cyl(101.4, 5.6, -18.0 - DEEP, -16.5 - DEEP, 1.7))                                 # hole in the lowered board seat
# fill the long Arduino Micro trench back up to the normal floor (x 54 .. just past the wall step); the SuperMini pocket is cut below
fill.append(box(52.0, BOARD_FRONT_X + 0.15, OLD_TRENCH_Y0 - 0.6, OLD_TRENCH_Y1 + 1.6, -16.5 - DEEP - 0.2, FLOOR_TOP))   # also covers the thin groove beside the trench (y up to 17.3)
# plug the old ESP32 opening (12.5 x 6.2 mm, y 0.69..13.19, z -19.84..-13.64, outer chamfer 1.5 mm) flush with the flat outer face
fill.append(box(104.3, 108.14, -1.2, 15.2, -21.6, -11.9))
body = union(body, fill + bosses)

# stand magnets in the floor (pockets open at the bottom face, z = -18 - DEEP)
zb = -18.0 - DEEP
stand_magnets = [(-3.3, 5.6), (-3.3, 28.4), (24.0, 5.6), (74.1, 28.4)]      # (101.4, 28.4) dropped: the moved SuperMini pocket now reaches that spot
cuts = [cyl(x, y, zb - 0.5, zb + POCKET_H, POCKET_D / 2) for x, y in stand_magnets]
cuts += [cyl(x, y, -1.0 - POCKET_H, -0.5, POCKET_D / 2) for x, y in CORNERS]                  # cover magnet pockets (top of columns)
cuts.append(box(BOARD_FRONT_X - BOARD_LEN - SEAT_CLEAR, BOARD_FRONT_X, SEAT_Y0, SEAT_Y1, FLOOR_TOP - SEAT_DEPTH, FLOOR_TOP + 0.6))   # SuperMini pocket
# where the wall is thicker than the old trench (y > 16.4) cut it back to the board front so the board can reach the wall
cuts.append(box(WALL_INNER_X - 0.5, BOARD_FRONT_X, SEAT_Y0, SEAT_Y1, FLOOR_TOP - SEAT_DEPTH, BOARD_TOP_Z))
# side IR LED window in the new left end wall (outer face x = -10 - EXT, inner face x = -4 - EXT)
xo, xi = -10.0 - EXT, -4.0 - EXT
cuts.append(cyl_x(xo - 0.5, xi + 0.5, CY, SIDE_LED_Z, LED_HOLE_D / 2))
cuts.append(cyl_x(xi - LED_FLANGE_DEPTH, xi + 1.0, CY, SIDE_LED_Z, LED_FLANGE_D / 2))
# charger USB-C: 13 x 8 mm through the wall with a chamfered outside (same as the ESP32 opening)
cuts += usb_port(CHG_Y, CHG_Z, xo, -1)
# charger board room: the cover-magnet pillar next to the charger opening (x=-45.2, y=-3.2, radius 3.4) would hit the board's edge.
# A 45 degree slope cut into the bottom of its +y side: board edge (y=-3.5) plus clearance at floor level, full pillar again CHG_SLOPE_H higher.
CHG_SLOPE_Y, CHG_SLOPE_H = CHG_Y - 8.5 - 0.4, 4.5
cuts.append(wedge_x(xi, xi + 6.0, [(CHG_SLOPE_Y, FLOOR_TOP), (CHG_SLOPE_Y + CHG_SLOPE_H, FLOOR_TOP + CHG_SLOPE_H), (CHG_SLOPE_Y + CHG_SLOPE_H, FLOOR_TOP)]))
# ESP32 USB-C in the right end wall (outer face x = 108.14), centred on the wall
cuts += usb_port(WALL_CY, PORT_Z, 108.14, +1)
# rocker switch in the back wall (outer face y = 44, inner face y = 38), centred on the extension
cuts.append(box(EXT_CX - ROCK_W / 2, EXT_CX + ROCK_W / 2, 37.5, 44.5, ROCK_Z - ROCK_H / 2, ROCK_Z + ROCK_H / 2))
cuts.append(box(EXT_CX - 9.0, EXT_CX + 9.0, 37.5, 44.0 - ROCK_SKIN, max(ROCK_Z - 6.5, FLOOR_TOP), ROCK_Z + 6.5))   # room behind the skin for the clips to spring out
body = subtract(body, cuts)

# ================= TOP COVER =================
cover = trimesh.load(f"{SRC}/topcover_new_V2.stl")
cover = stretch(cover, 0, X_CUT_COVER, -EXT)
fill = [cyl(x, y, -1.0, 3.5, 1.15) for x, y in OLD_SCREWS_LEFT + OLD_SCREWS_RIGHT]
bosses = [cyl(x, y, -1.0, 3.5, BOSS_R) for x, y in CORNERS]
assert abs(cover.bounds[0][0] - COVER_X0) < 0.2 and abs(cover.bounds[0][1] - COVER_Y0) < 0.2 and abs(cover.bounds[1][1] - COVER_Y1) < 0.2, cover.bounds
top = cover.bounds[1][2] if DISPLAY_TOP is None else DISPLAY_TOP
block = box(COVER_X0 + 0.5, DISPLAY_RIGHT_X, COVER_Y0 + 0.5, COVER_Y1 - 0.5, -0.5, top)        # flat display block, overlaps the rim so the union is clean
cover = union(cover, fill + bosses + [block])       # the cover underside stays flat: printed plate-down, no overhangs, no bridges over a pocket
cuts = [cyl(x, y, -1.5, -1.0 + POCKET_H, POCKET_D / 2) for x, y in CORNERS]                  # magnet pockets, open at the underside
pcb_cy = OLED_CY + PCB_DY
pocket_top = -1.0 + MODULE_T + MODULE_CLEAR                       # ceiling of the pocket = back of the front skin
skin = top - pocket_top
assert skin >= SKIN_MIN, f"front skin only {skin:.2f} mm: module too thick for a {top + 1.0:.1f} mm cover (raise DISPLAY_TOP)"
print(f"OLED pocket {PCB[0]:.1f} x {PCB[1]:.1f} x {pocket_top + 1.0:.1f} mm deep, front skin {skin:.2f} mm, window {OLED_WIN[0]} x {OLED_WIN[1]} at x={OLED_CX:.1f} y={OLED_CY:.1f}")
cuts.append(box(OLED_CX - PCB[0] / 2, OLED_CX + PCB[0] / 2, pcb_cy - PCB[1] / 2, pcb_cy + PCB[1] / 2, -1.5, pocket_top))          # module pocket, open at the underside
cuts.append(box(OLED_CX - OLED_WIN[0] / 2, OLED_CX + OLED_WIN[0] / 2, OLED_CY - OLED_WIN[1] / 2, OLED_CY + OLED_WIN[1] / 2, pocket_top - 0.2, top - WIN_CHAMFER + 0.2))   # OLED window through the skin
cuts.append(frustum(OLED_CX, OLED_CY, top - WIN_CHAMFER, top + 0.5, OLED_WIN[0], OLED_WIN[1], WIN_CHAMFER + 0.5))                          # 45 degree bevel to the top
cuts.append(cyl(TOP_LED[0], TOP_LED[1], -1.5, top + 0.1, LED_HOLE_D / 2))                    # top IR LED hole under the display
cover = subtract(cover, cuts)

# ================= STAND (unchanged, moved down with the floor) =================
stand = trimesh.load(f"{SRC}/stand_assy.stl")
ears = [(-3.3, 5.6), (101.4, 5.6)]
fill = [cyl(x, y, -26.0, -18.0, 3.05) for x, y in ears]
stand = union(stand, fill)
cuts = [cyl(x, y, -18.0 - POCKET_H, -17.5, POCKET_D / 2) for x, y in ears + [(24.0, 5.6)]]
stand = subtract(stand, cuts)
stand.apply_translation([0, 0, -DEEP])

# ================= SAVE + REPORT =================
for name, m in (("mainbody_lower_V3_extended", body), ("topcover_new_V2_extended", cover), ("stand_assy_extended", stand)):
    m.export(f"{OUT}/{name}.stl")
    n = pieces(m)
    print(f"{name}: watertight={m.is_watertight} pieces={n} volume={m.volume:.0f} mm3 bounds={np.round(m.bounds, 1).tolist()}")
    assert n == 1, "floating geometry found"
    assert m.is_watertight and m.volume > 0
