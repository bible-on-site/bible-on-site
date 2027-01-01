"""Renders the staves (עצי חיים) of the tiqqun's bare scroll, and its pointer."""

#     tik/bin/python scripts/tik/render_rollers.py OUT_DIR [--part yad] [--samples 96]
#
# See render.py for the setup and the units. The heights are repeated in
# src/app/tiqqun/[unit]/tiqqun.module.css.

import argparse
import math
from pathlib import Path

import bpy
from mathutils import Matrix, Vector
from render import (
    ball,
    crown,
    fresh,
    inscription,
    lathe,
    material,
    render,
    ring_point,
    smooth_profile,
    torus,
    tube,
)

# משלי ג יח, in the order of reading: the right stave, then the left one.
WORDS = {
    "top-right": "עץ חיים היא",
    "top-left": "למחזיקים בה",
    "bottom-right": "ותמכיה",
    "bottom-left": "מאשר",
}
# The width of the disc in pixels, and how far down the camera looks.
DISCS = {"wide": 132, "narrow": 50}
SCALES = {"wide": 2, "narrow": 3}
TILT = 0.17
# Heights of the pictures, in radii of the disc.
ABOVE, BELOW = 2.82, 2.45


def disc(r, up, words, mats):
    """A turned wooden disc in a silver hoop, growing away from the roll."""

    def wood(name, profile, steps=6):
        points = smooth_profile(profile, steps) if steps else profile
        lathe(name, [(a * r, up * z * r) for a, z in points], mats["wood"], 240)

    wood(
        "near lip",
        [(0.3, 0), (0.9, 0), (0.98, 0.03), (1, 0.08), (0.97, 0.13), (0.94, 0.14)],
    )
    lathe(
        "hoop",
        [(0.95 * r, up * 0.13 * r), (0.95 * r, up * 0.63 * r)],
        mats["silver"],
        240,
    )
    wood(
        "far lip",
        [
            (0.94, 0.62),
            (0.97, 0.63),
            (1, 0.68),
            (0.98, 0.73),
            (0.88, 0.76),
            (0.6, 0.77),
            (0.3, 0.79),
            (0.12, 0.79),
        ],
    )
    for height in (0.155, 0.605):
        torus(
            0.965 * r, up * height * r, 0.028 * r, mats["gold"], segments=720, twist=90
        )
    if words:
        low, high = sorted((up * 0.17 * r, up * 0.59 * r))
        letters = {"plaque": 0.98, "spacing": 1.16}
        inscription(words, letters, mats, 0.95 * r, low, high)
        # Rosettes on the rest of the hoop.
        for side in (-1, 1):
            turn = side * 1.38
            ball(
                ring_point(turn, 0.95 * r, up * 0.38 * r),
                0.08 * r,
                mats["gold"],
                (1, 0.5, 1),
                turn,
            )
    else:
        for k in range(24):
            turn = 2 * math.pi * k / 24
            ball(
                ring_point(turn, 0.95 * r, up * 0.38 * r),
                0.075 * r,
                mats["gold" if k % 2 else "silver"],
                (1, 0.6, 1),
                turn,
            )
    # Mother of pearl let into the face of the disc.
    for k in range(28):
        turn = 2 * math.pi * k / 28
        ball(
            ring_point(turn, 0.72 * r, up * 0.765 * r),
            0.045 * r,
            mats["pearl"],
            (1, 1, 0.3),
            turn,
        )


def handle(r, up, mats):
    """The turned grip beyond the disc."""
    grip = [
        (0.3, 0.76),
        (0.32, 0.8),
        (0.24, 0.86),
        (0.17, 0.92),
        (0.17, 0.98),
        (0.24, 1.06),
        (0.31, 1.2),
        (0.325, 1.35),
        (0.28, 1.52),
        (0.2, 1.66),
        (0.16, 1.76),
        (0.16, 1.82),
    ]
    lathe(
        "grip",
        [(a * r, up * z * r) for a, z in smooth_profile(grip, 10)],
        mats["wood"],
        160,
    )
    torus(0.185 * r, up * 0.95 * r, 0.045 * r, mats["gold"], segments=240, twist=26)
    cup = [
        (0.16, 1.76),
        (0.23, 1.78),
        (0.24, 1.83),
        (0.19, 1.87),
        (0.2, 1.93),
        (0.27, 2.0),
        (0.28, 2.05),
        (0.2, 2.09),
        (0.02, 2.11),
    ]
    lathe(
        "cup",
        [(a * r, up * z * r) for a, z in smooth_profile(cup, 8)],
        mats["silver"],
        160,
    )
    torus(0.275 * r, up * 2.03 * r, 0.03 * r, mats["gold"], segments=240, twist=36)
    for k in range(3):
        height = 1.3 + (k - 1) * 0.07
        torus(
            (0.322 - 0.006 * abs(k - 1)) * r,
            up * height * r,
            0.012 * r,
            mats["gold"],
            segments=160,
        )


def build_top(r, words, mats):
    disc(r, 1, words, mats)
    handle(r, 1, mats)
    crown(Vector((0, 0, 0)), 3.1 * r, 2.08 / 3.1, mats)
    # The velvet cap inside the crown, and its finial.
    cap = [
        (0.24 * math.cos(a) * r, (2.1 + 0.36 * math.sin(a)) * r)
        for a in (i * math.pi / 32 for i in range(17))
    ]
    lathe("cap", cap, mats["velvet"], 120)
    ball((0, 0, 2.5 * r), 0.075 * r, mats["gold"])


def build_bottom(r, words, mats):
    disc(r, -1, words, mats)
    handle(r, -1, mats)
    ball((0, 0, -2.13 * r), 0.15 * r, mats["silver"])


def build_yad(mats):
    """A silver pointer 420 pixels long, its finger to the right."""
    rows = [
        (0.004, 0),
        (0.1, 0.03),
        (0.14, 0.12),
        (0.1, 0.21),
        (0.05, 0.25),
        (0.07, 0.29),
        (0.05, 0.33),
    ]
    lathe("pommel", smooth_profile(rows, 10), mats["silver"], 120)
    torus(0.14, 0.12, 0.014, mats["gold"], segments=200, twist=24)
    # The shaft, twisted.
    turns = []
    for i in range(181):
        z = 0.33 + 1.35 * i / 180
        turns.append((0.052, z))
    lathe(
        "shaft",
        turns,
        mats["silver"],
        160,
        shape=lambda q, turn, t: q * (1 + 0.16 * math.cos(6 * (turn + 9 * t))),
    )
    knob = [
        (0.05, 1.66),
        (0.075, 1.69),
        (0.055, 1.74),
        (0.1, 1.82),
        (0.135, 1.92),
        (0.1, 2.02),
        (0.055, 2.1),
        (0.08, 2.15),
        (0.055, 2.2),
    ]
    lathe(
        "knob",
        smooth_profile(knob, 10),
        mats["silver"],
        144,
        shape=lambda q, turn, _: q * (0.96 + 0.04 * abs(math.cos(6 * turn))),
    )
    torus(0.137, 1.92, 0.013, mats["gold"], segments=200, twist=24)
    sleeve = [
        (0.055, 2.18),
        (0.06, 2.4),
        (0.075, 2.7),
        (0.1, 2.95),
        (0.125, 3.12),
        (0.13, 3.16),
        (0.1, 3.17),
    ]
    lathe("sleeve", smooth_profile(sleeve, 10), mats["silver"], 144)
    for height, size in ((2.24, 0.062), (2.9, 0.098), (3.13, 0.13)):
        torus(size, height, 0.014, mats["gold"], segments=200, twist=20)
    # The hand, cast in one piece: capsules, fused.
    bones = [
        ((0, 0, 3.12), (0, 0, 3.24), 0.075),
        ((0.02, 0, 3.24), (0.02, 0, 3.4), 0.088),
        ((-0.035, 0, 3.25), (-0.03, 0, 3.38), 0.08),
        # The pointing finger.
        ((0.055, -0.01, 3.4), (0.06, -0.012, 3.68), 0.037),
        ((0.06, -0.012, 3.68), (0.058, -0.012, 3.98), 0.031),
        # Three folded ones.
        ((0.0, -0.05, 3.44), (0.0, -0.1, 3.33), 0.038),
        ((-0.05, -0.045, 3.42), (-0.05, -0.095, 3.32), 0.036),
        ((-0.095, -0.035, 3.39), (-0.095, -0.08, 3.3), 0.032),
        # The thumb.
        ((0.09, -0.04, 3.24), (0.105, -0.09, 3.36), 0.034),
        ((0.105, -0.09, 3.36), (0.05, -0.115, 3.45), 0.029),
    ]
    parts = []
    for start, end, size in bones:
        a, b = Vector(start), Vector(end)
        for k in range(15):
            bpy.ops.mesh.primitive_uv_sphere_add(
                segments=20, ring_count=12, radius=size, location=a.lerp(b, k / 14)
            )
            parts.append(bpy.context.object)
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    hand = bpy.context.object
    fuse = hand.modifiers.new("fuse", "REMESH")
    fuse.mode = "VOXEL"
    fuse.voxel_size = 0.006
    fuse.use_smooth_shade = True
    soft = hand.modifiers.new("soft", "SMOOTH")
    soft.iterations = 6
    hand.data.materials.clear()
    hand.data.materials.append(mats["silver"])
    # A chain on the pommel's ring.
    points = [
        (0.05 * math.cos(a), 0, -0.045 + 0.05 * math.sin(a))
        for a in (2 * math.pi * k / 40 for k in range(40))
    ]
    tube(points, 0.012, mats["gold"], closed=True)
    # Lay it down: up becomes right.
    lay = Matrix.Rotation(math.pi / 2, 4, "Y")
    bpy.context.view_layer.update()
    for thing in bpy.context.scene.objects:
        if thing.type != "LIGHT":
            thing.matrix_world = lay @ thing.matrix_world


def materials():
    mats = fresh()
    mats["wood"] = material(
        "walnut", (0.3, 0.105, 0.035), metallic=0, roughness=0.3, coat=0.6, wood=True
    )
    mats["enamel"] = material(
        "blue enamel", (0.006, 0.022, 0.12), metallic=0, roughness=0.5, coat=0.1
    )
    mats["velvet"] = material(
        "velvet", (0.012, 0.03, 0.16), metallic=0, roughness=0.9, sheen=0.6
    )
    mats["pearl"] = material(
        "pearl", (0.85, 0.82, 0.76), metallic=0, roughness=0.25, coat=0.8
    )
    return mats


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--size", choices=DISCS)
    parser.add_argument("--part", choices=(*WORDS, "yad"))
    parser.add_argument("--samples", type=int, default=96)
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    for size, width in DISCS.items():
        if options.size not in (None, size) or options.part == "yad":
            continue
        shape = {"width": width, "sag": width / 2 * TILT, "scale": SCALES[size]}
        for part, words in WORDS.items():
            if options.part not in (None, part):
                continue
            above = part.startswith("top")
            build = build_top if above else build_bottom
            # A phone's disc is too small for words.
            build(width / 200, words if size == "wide" else "", materials())
            tall = round((ABOVE if above else BELOW) * width / 2)
            bottom = -shape["sag"] if above else shape["sag"] - tall
            render(
                shape,
                options.out / f"{part}-{size}",
                width + 4,
                bottom,
                tall,
                options.samples,
            )
    if options.part in (None, "yad"):
        build_yad(materials())
        shape = {"width": 200, "sag": 20, "scale": 2}
        render(shape, options.out / "yad", 420, -22, 44, options.samples, center=199)


if __name__ == "__main__":
    main()
