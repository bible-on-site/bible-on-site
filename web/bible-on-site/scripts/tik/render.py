"""Renders the silver case (תיק) of the tiqqun with Blender's Cycles."""

#     uv venv -p 3.11 tik && uv pip install -p tik/bin/python bpy==5.0.1 pillow
#     tik/bin/python scripts/tik/render.py OUT_DIR [--size wide] [--part top] [--samples 96]
#
# One unit is 100 CSS pixels. The camera is orthographic and looks slightly
# down, so the front of a ring hangs `sag` pixels below its sides. The heights
# of SHAPES are repeated in src/app/tiqqun/[unit]/tiqqun.module.css.

import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector
from PIL import Image

FONT = Path(__file__).parents[3] / "shared/branding/fonts/AlHeperekUI-SemiBold.ttf"
ABOVE = "וזאת התורה אשר שם משה לפני בני ישראל"
BELOW = "תורה צוה לנו משה מורשה קהלת יעקב"

SHAPES = {
    "wide": {
        "width": 1400,
        "sag": 64,
        "band": 72,
        "petal": 34,
        "roof": 300,
        "tip": 86,
        "step": 38,
        "lift": 46,
        "wall": 66,
        "lining": 30,
        "vines": 34,
        "plaque": 0.40,
        "spacing": 1.06,
        "lobes": 44,
        "rimon": 158,
        "tile": 132,
        "scale": 2,
    },
    "medium": {
        "width": 820,
        "sag": 56,
        "band": 66,
        "petal": 30,
        "roof": 290,
        "tip": 84,
        "step": 34,
        "lift": 40,
        "wall": 42,
        "lining": 16,
        "vines": 21,
        "plaque": 0.56,
        "spacing": 1.08,
        "lobes": 36,
        "rimon": 140,
        "tile": 120,
        "scale": 2,
    },
    "narrow": {
        "width": 380,
        "sag": 26,
        "band": 40,
        "petal": 15,
        "roof": 150,
        "tip": 50,
        "step": 20,
        "lift": 24,
        "wall": 18,
        "lining": 6,
        "vines": 14,
        "plaque": 0.95,
        "spacing": 1.34,
        "lobes": 30,
        "rimon": 80,
        "tile": 66,
        "scale": 3,
    },
}
# Radius (share of the case's) and height (share of the roof's), bottom up:
# a low shoulder, a neck, and the cone.
ROOF = [
    (0.965, 0),
    (0.95, 0.05),
    (0.92, 0.09),
    (0.86, 0.135),
    (0.74, 0.19),
    (0.6, 0.235),
    (0.49, 0.262),
    (0.455, 0.29),
    (0.40, 0.335),
    (0.31, 0.42),
    (0.235, 0.52),
    (0.17, 0.63),
    (0.11, 0.76),
    (0.062, 0.89),
    (0.03, 1),
]
WALL_RADIUS = 0.965


# --- materials -------------------------------------------------------------


def material(
    name,
    color,
    metallic=1.0,
    roughness=0.2,
    tarnish=0.0,
    grain=0.0,
    coat=0.0,
    sheen=0.0,
    wood=False,
):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes["Principled BSDF"]
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Coat Weight"].default_value = coat
    shader.inputs["Sheen Weight"].default_value = sheen
    base = nodes.new("ShaderNodeRGB")
    base.outputs[0].default_value = (*color, 1)
    out = base.outputs[0]
    coords = nodes.new("ShaderNodeTexCoord").outputs["Object"]
    if wood:
        stretch = nodes.new("ShaderNodeMapping")
        stretch.inputs["Scale"].default_value = (30, 30, 2)
        links.new(coords, stretch.inputs[0])
        rings = nodes.new("ShaderNodeTexNoise")
        rings.inputs["Scale"].default_value = 1.5
        links.new(stretch.outputs[0], rings.inputs["Vector"])
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.inputs[7].default_value = (*[c * 0.35 for c in color], 1)
        links.new(rings.outputs[0], mix.inputs[0])
        links.new(out, mix.inputs[6])
        out = mix.outputs[2]
    if tarnish:
        # Silver darkens where a cloth does not reach it.
        hollow = nodes.new("ShaderNodeAmbientOcclusion")
        hollow.inputs["Distance"].default_value = 0.14
        hollow.samples = 8
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.25
        ramp.color_ramp.elements[0].color = (
            *[c * (1 - tarnish) for c in (1, 0.95, 0.88)],
            1,
        )
        ramp.color_ramp.elements[1].position = 0.85
        links.new(hollow.outputs["AO"], ramp.inputs[0])
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1
        links.new(out, mix.inputs[6])
        links.new(ramp.outputs[0], mix.inputs[7])
        out = mix.outputs[2]
    links.new(out, shader.inputs["Base Color"])
    if grain:
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 5
        noise.inputs["Detail"].default_value = 4
        links.new(coords, noise.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = grain
        bump.inputs["Distance"].default_value = 0.05
        links.new(noise.outputs[0], bump.inputs["Height"])
        links.new(bump.outputs[0], shader.inputs["Normal"])
        # Wear: some patches are duller than others.
        wear = nodes.new("ShaderNodeMapRange")
        wear.inputs["To Min"].default_value = roughness * 0.75
        wear.inputs["To Max"].default_value = roughness * 1.35
        links.new(noise.outputs[0], wear.inputs[0])
        links.new(wear.outputs[0], shader.inputs["Roughness"])
    return mat


def make_materials():
    return {
        "silver": material(
            "silver", (0.86, 0.865, 0.88), roughness=0.19, tarnish=0.8, grain=0.12
        ),
        "gold": material(
            "gold", (0.93, 0.62, 0.23), roughness=0.2, tarnish=0.6, grain=0.08
        ),
        "letters": material(
            "letters", (1.0, 0.74, 0.32), metallic=0.45, roughness=0.35
        ),
        "enamel": material(
            "enamel", (0.004, 0.085, 0.075), metallic=0, roughness=0.5, coat=0.1
        ),
        "lining": material(
            "lining", (0.005, 0.085, 0.075), metallic=0, roughness=0.9, sheen=0.08
        ),
        "wood": material(
            "wood", (0.42, 0.19, 0.07), metallic=0, roughness=0.35, coat=0.4, wood=True
        ),
    }


# --- meshes ----------------------------------------------------------------


def mesh(name, vertices, faces, mat, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.materials.append(mat)
    if smooth:
        data.polygons.foreach_set("use_smooth", [True] * len(data.polygons))
    data.update()
    thing = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(thing)
    return thing


def grid(name, rows, mat, close=False):
    """A surface through rows of points of equal length."""
    width = len(rows[0])
    faces = []
    for i in range(len(rows) - 1):
        for j in range(width if close else width - 1):
            k = (j + 1) % width
            faces.append(
                (i * width + j, i * width + k, (i + 1) * width + k, (i + 1) * width + j)
            )
    return mesh(name, [p for row in rows for p in row], faces, mat)


def ring_point(turn, radius, height):
    """`turn` 0 faces the reader and grows to their right."""
    return (radius * math.sin(turn), -radius * math.cos(turn), height)


def lathe(
    name, profile, mat, segments=360, shape=None, center=(0, 0, 0), start=0.0, end=None
):
    close = end is None
    count = segments if close else segments + 1
    span = 2 * math.pi if close else end - start
    turns = [start + span * j / segments for j in range(count)]
    rows = []
    for i, (radius, height) in enumerate(profile):
        row = []
        for turn in turns:
            r = shape(radius, turn, i / (len(profile) - 1)) if shape else radius
            x, y, z = ring_point(turn, r, height)
            row.append((x + center[0], y + center[1], z + center[2]))
        rows.append(row)
    return grid(name, rows, mat, close)


def smooth_profile(points, steps=12):
    """Catmull-Rom through the points."""
    pts = [points[0], *points, points[-1]]
    out = []
    for a, b, c, d in zip(pts, pts[1:], pts[2:], pts[3:], strict=False):
        for s in range(steps):
            t = s / steps
            out.append(
                tuple(
                    0.5
                    * (
                        2 * q
                        + (r - p) * t
                        + (2 * p - 5 * q + 4 * r - s_) * t * t
                        + (3 * q - p - 3 * r + s_) * t**3
                    )
                    for p, q, r, s_ in zip(a, b, c, d, strict=False)
                )
            )
    return [*out, points[-1]]


def torus(radius, height, thick, mat, center=(0, 0, 0), segments=360, twist=0):
    """A ring around the case; with a twist it is a rope."""
    points = []
    for i in range(17):
        a = 2 * math.pi * i / 16
        row = []
        for j in range(segments):
            turn = 2 * math.pi * j / segments
            fat = thick * (
                1 + (0.22 * abs(math.sin(twist * turn / 2 + a)) - 0.1 if twist else 0)
            )
            x, y, z = ring_point(
                turn, radius + fat * math.cos(a), height + fat * math.sin(a)
            )
            row.append((x + center[0], y + center[1], z + center[2]))
        points.append(row)
    return grid("ring", points, mat, close=True)


BALL = {}


def ball(position, size, mat, stretch=(1, 1, 1), turn=0.0, lean=0.0):
    """An ellipsoid; `turn` faces it outwards and `lean` tilts it on the case."""
    if mat.name not in BALL:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=16)
        source = bpy.context.object
        source.data.polygons.foreach_set(
            "use_smooth", [True] * len(source.data.polygons)
        )
        source.data.materials.append(mat)
        BALL[mat.name] = source.data
        bpy.data.objects.remove(source)
    thing = bpy.data.objects.new("ball", BALL[mat.name])
    thing.matrix_world = (
        Matrix.Translation(position)
        @ Matrix.Rotation(turn, 4, "Z")
        @ Matrix.Rotation(-lean, 4, "Y")
        @ Matrix.Diagonal((*[size * s for s in stretch], 1))
    )
    bpy.context.collection.objects.link(thing)
    return thing


def tube(points, thick, mat, closed=False):
    curve = bpy.data.curves.new("tube", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = thick
    curve.bevel_resolution = 4
    line = curve.splines.new("POLY")
    line.points.add(len(points) - 1)
    for point, position in zip(line.points, points, strict=False):
        point.co = (*position, 1)
    line.use_cyclic_u = closed
    line.use_smooth = True
    curve.materials.append(mat)
    thing = bpy.data.objects.new("tube", curve)
    bpy.context.collection.objects.link(thing)
    return thing


# --- the parts of the case ---------------------------------------------------


def relief(shape, mats, radius, low, high, skip):
    """Vines, leaves and pomegranates beaten out of a band."""
    middle, tall = (low + high) / 2, high - low
    unit = 2 * math.pi / (2 * shape["vines"])
    count = 2 * shape["vines"]

    def swing(turn):
        return 0.2 * tall * math.sin(2 * math.pi * turn / unit)

    steps = count * 20
    for side in (-1, 1):
        turns = [side * (skip + (1.75 - skip) * i / steps) for i in range(steps + 1)]
        tube(
            [ring_point(turn, radius, middle + swing(turn)) for turn in turns],
            tall * 0.04,
            mats["silver"],
        )
    for i in range(count):
        turn = unit * (i + 0.5)
        near = (turn + math.pi) % (2 * math.pi) - math.pi
        if abs(near) < skip or abs(near) > 1.75:
            continue
        across = unit * radius
        # A pomegranate where the vine crosses the middle, with its crown.
        ball(
            ring_point(turn, radius, middle),
            tall * 0.19,
            mats["silver"],
            (1, 0.55, 1),
            turn,
        )
        ball(
            ring_point(turn, radius + tall * 0.1, middle),
            tall * 0.075,
            mats["gold"],
            (1, 0.8, 1),
            turn,
        )
        for k in range(10):
            a = 2 * math.pi * k / 10
            ball(
                ring_point(
                    turn + tall * 0.235 * math.cos(a) / radius,
                    radius,
                    middle + tall * 0.235 * math.sin(a),
                ),
                tall * 0.036,
                mats["silver"],
            )
        for side, up in ((-1, 1), (1, -1)):
            spot = turn + side * unit * 0.3
            ball(
                ring_point(spot, radius, middle + up * tall * 0.27),
                1,
                mats["silver"],
                (min(across * 0.17, tall * 0.2), tall * 0.06, tall * 0.085),
                spot,
                -side * up * 0.6,
            )
        ball(
            ring_point(turn + unit / 2, radius, middle),
            tall * 0.07,
            mats["gold"],
            (1, 0.8, 1),
            turn,
        )


def inscription(text, shape, mats, radius, low, high):
    """Gold letters on an enamel plaque that follows the drum."""
    middle, tall = (low + high) / 2, high - low
    half = shape["plaque"]
    point = tall * 0.4 / radius
    outline = []
    rows = []
    for i in range(121):
        turn = -half - point + (2 * (half + point)) * i / 120
        inside = min(1, (half + point - abs(turn)) / point)
        reach = 0.36 * tall * max(inside, 0.001) ** 0.7
        outline.append((turn, reach))
        rows.append(
            [
                ring_point(turn, radius + 0.02, middle + reach * s / 4)
                for s in range(-4, 5)
            ]
        )
    grid("plaque", rows, mats["enamel"])
    edge = [ring_point(t, radius + 0.025, middle + r) for t, r in outline]
    edge += [ring_point(t, radius + 0.025, middle - r) for t, r in reversed(outline)]
    tube(edge, tall * 0.03, mats["gold"], closed=True)

    curve = bpy.data.curves.new("letters", "FONT")
    curve.font = bpy.data.fonts.load(str(FONT))
    curve.body = text[::-1]  # Blender lays letters out from left to right.
    curve.align_x = "CENTER"
    curve.extrude = 0.012 * tall
    curve.bevel_depth = 0.003
    # Letters near the sides of a narrow case are seen edge on.
    curve.space_character = shape["spacing"]
    curve.resolution_u = 6
    thing = bpy.data.objects.new("letters", curve)
    bpy.context.collection.objects.link(thing)
    data = bpy.data.meshes.new_from_object(
        thing.evaluated_get(bpy.context.evaluated_depsgraph_get())
    )
    bpy.data.objects.remove(thing)
    xs = [v.co.x for v in data.vertices]
    ys = [v.co.y for v in data.vertices]
    size = min(
        1.8 * half * radius / (max(xs) - min(xs)), 0.56 * tall / (max(ys) - min(ys))
    )
    x0, y0 = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    for v in data.vertices:
        x, y, z = (v.co.x - x0) * size, (v.co.y - y0) * size, v.co.z
        v.co = ring_point(x / radius, radius + 0.022 + z, middle + y)
    data.materials.clear()
    data.materials.append(mats["letters"])
    letters = bpy.data.objects.new("letters", data)
    bpy.context.collection.objects.link(letters)


def petals(shape, mats, radius, low, tall):
    unit = 2 * math.pi / (2 * shape["vines"])
    for i in range(2 * shape["vines"]):
        middle = unit * (i + 0.5)
        near = (middle + math.pi) % (2 * math.pi) - math.pi
        if abs(near) > 1.8:
            continue
        rows, rim = [], []
        for s in range(13):
            v = s / 12
            half = (
                0.5 * unit * (1 - v**2.6) ** 0.62 * (1 + 0.06 * math.sin(math.pi * v))
            )
            row = []
            for q in range(-6, 7):
                u = q / 6
                bulge = tall * (0.16 * (1 - u * u) * (1 - v * 0.6) - 0.1 * v * v)
                row.append(
                    ring_point(middle + half * u, radius + bulge, low + tall * v)
                )
            rows.append(row)
            rim.append((row[0], row[-1]))
        grid("petal", rows, mats["silver"])
        tube(
            [a for a, _ in rim] + [b for _, b in reversed(rim)],
            tall * 0.035,
            mats["silver"],
        )
        ball(
            ring_point(middle, radius + tall * 0.13, low + tall * 0.42),
            tall * 0.12,
            mats["gold"],
            turn=middle,
        )


def bell(position, size, mats):
    profile = smooth_profile(
        [
            (0.05, 0),
            (0.3, -0.06),
            (0.42, -0.35),
            (0.5, -0.7),
            (0.72, -1),
            (0.66, -1.02),
            (0.45, -0.75),
        ],
        6,
    )
    lathe(
        "bell",
        [(r * size, z * size) for r, z in profile],
        mats["gold"],
        40,
        center=position,
    )
    torus(0.71 * size, -0.98 * size, 0.05 * size, mats["gold"], position, 40)
    ball(Vector(position) + Vector((0, 0, -1.05 * size)), 0.17 * size, mats["silver"])
    torus(0.07 * size, 0.06 * size, 0.035 * size, mats["gold"], position, 20)


def crown(at, s, low, mats):
    """An open gold crown, `low` and its own measures in shares of `s`."""
    high = low + 0.13
    torus(0.082 * s, low * s, 0.014 * s, mats["gold"], at, 120, twist=24)
    points = 7
    rows = []
    for i in range(9):
        v = i / 8
        row = []
        for j in range(points * 16):
            turn = 2 * math.pi * j / (points * 16)
            peak = 1 - abs(((points * turn / (2 * math.pi)) % 1) * 2 - 1)
            row.append(
                tuple(
                    at
                    + Vector(
                        ring_point(
                            turn,
                            (0.078 + 0.04 * v * v) * s,
                            (low + (high - low) * v * (0.42 + 0.58 * peak**1.2)) * s,
                        )
                    )
                )
            )
        rows.append(row)
    points_ring = grid("crown", rows, mats["gold"], close=True)
    solid = points_ring.modifiers.new("thick", "SOLIDIFY")
    solid.thickness = 0.012 * s
    for k in range(points):
        turn = 2 * math.pi * (k + 0.5) / points
        ball(
            at + Vector(ring_point(turn, 0.119 * s, (high + 0.008) * s)),
            0.014 * s,
            mats["silver"],
        )


def rimon(position, tall, mats):
    """A silver pomegranate on a turned shaft, crowned, with bells on chains."""
    at = Vector(position)
    s = tall
    shaft = smooth_profile(
        [
            (0.17, 0),
            (0.175, 0.02),
            (0.12, 0.05),
            (0.085, 0.09),
            (0.08, 0.17),
            (0.12, 0.2),
            (0.125, 0.215),
            (0.075, 0.24),
            (0.07, 0.29),
            (0.1, 0.33),
            (0.1, 0.4),
        ],
        8,
    )
    lathe("shaft", [(r * s, z * s) for r, z in shaft], mats["silver"], 96, center=at)
    torus(0.125 * s, 0.207 * s, 0.013 * s, mats["gold"], at, 120, twist=30)
    # The fruit, in lobes.
    middle, size = 0.535, 0.225
    body = []
    for i in range(49):
        a = -math.pi / 2 + math.pi * i / 48
        body.append(
            (
                max(size * math.cos(a), 0.004) * s,
                (middle + size * 0.98 * math.sin(a)) * s,
            )
        )
    lathe(
        "fruit",
        body,
        mats["silver"],
        288,
        center=at,
        shape=lambda r, turn, _: r * (0.93 + 0.075 * abs(math.cos(6 * turn)) ** 0.6),
    )
    torus(size * 0.965 * s, middle * s, 0.017 * s, mats["gold"], at, 240, twist=60)
    for k in range(24):
        turn = 2 * math.pi * k / 24
        for up in (-1, 1):
            ball(
                at
                + Vector(ring_point(turn, size * 0.96 * s, (middle + up * 0.034) * s)),
                0.011 * s,
                mats["silver"],
            )
    crown(at, s, middle + size * 0.93, mats)
    # Bells around it, each on its chain.
    for k in range(8):
        turn = 2 * math.pi * (k + 0.5) / 8
        for link in range(6):
            ball(
                at
                + Vector(
                    ring_point(
                        turn, (size + 0.012) * s, (middle - 0.03 - link * 0.02) * s
                    )
                ),
                0.0085 * s,
                mats["gold"],
                (0.8, 0.8, 1.2),
            )
        bell(
            at + Vector(ring_point(turn, (size + 0.012) * s, (middle - 0.155) * s)),
            0.09 * s,
            mats,
        )


def build_top(shape, mats):
    radius = shape["width"] / 200
    band, petal, roof = shape["band"] / 100, shape["petal"] / 100, shape["roof"] / 100
    # The coronet: a recessed band between two mouldings.
    lathe(
        "coronet",
        [
            (r * radius, z * band)
            for r, z in [
                (0.92, 0.0),
                (0.99, 0.0),
                (0.996, 0.02),
                (0.996, 0.1),
                (0.99, 0.12),
                (0.98, 0.13),
                (0.98, 0.87),
                (0.99, 0.88),
                (0.996, 0.9),
                (0.996, 0.98),
                (0.99, 1.0),
                (0.92, 1.0),
            ]
        ],
        mats["silver"],
        720,
    )
    ropes = int(radius * 60)
    torus(
        radius * 0.994,
        band * 0.06,
        band * 0.06,
        mats["gold"],
        segments=2400,
        twist=ropes,
    )
    torus(
        radius * 0.994,
        band * 0.94,
        band * 0.06,
        mats["gold"],
        segments=2400,
        twist=ropes,
    )
    relief(
        shape,
        mats,
        radius * 0.98,
        band * 0.12,
        band * 0.88,
        shape["plaque"] + 0.4 * band / radius,
    )
    inscription(ABOVE, shape, mats, radius * 0.98, band * 0.08, band * 0.92)
    petals(shape, mats, radius * 0.975, band, petal)
    # The roof, beaten in lobes that run up to the tip.
    profile = smooth_profile([(r * radius, band + z * roof) for r, z in ROOF], 16)
    profile.append((0.001, band + roof))
    lobes = shape["lobes"]

    def flute(r, turn, _):
        depth = (
            0.05
            * min(1, r / (0.12 * radius))
            * min(1, max(0, (0.97 * radius - r) / (0.08 * radius)))
        )
        return r * (1 - depth * (1 - abs(math.cos(lobes * turn / 2)) ** 0.7))

    lathe("roof", profile, mats["silver"], lobes * 24, shape=flute)
    for index, thick in ((6, 0.05), (7, 0.035), (9, 0.04), (11, 0.035)):
        r, z = ROOF[index]
        size = thick * (0.6 + 0.4 * radius / 7)
        torus(
            r * radius,
            band + z * roof,
            size,
            mats["gold"],
            segments=900,
            twist=int(r * radius * 55),
        )
        if index in (6, 9):
            beads = int(2 * math.pi * r * radius / (size * 2.6))
            for k in range(beads):
                turn = 2 * math.pi * k / beads
                ball(
                    ring_point(
                        turn, r * radius + size * 0.8, band + z * roof - size * 1.7
                    ),
                    size * 0.85,
                    mats["silver"],
                )
    rimon((0, 0, band + roof - 0.02), shape["tip"] / 100 * 1.0, mats)
    spot = 0.93 * radius
    for side in (-1, 1):
        turn = side * math.asin(0.84 / 0.93)
        x, y, _ = ring_point(turn, spot, 0)
        rimon((x, y, band + 0.06 * roof), shape["rimon"] / 100, mats)


def opening(shape):
    """The angle where the wall ends and the case is open."""
    outer = WALL_RADIUS * shape["width"] / 2
    return math.asin((shape["width"] / 2 - shape["wall"]) / outer)


def build_wall(shape, mats, low, high):
    """The shell of the case behind the scroll and up to its opening."""
    radius = shape["width"] / 200 * WALL_RADIUS
    edge = opening(shape)
    thick = 0.012 * radius
    heights = [low, high]
    lathe(
        "shell",
        [(radius, z) for z in heights],
        mats["silver"],
        240,
        start=edge,
        end=2 * math.pi - edge,
    )
    lathe(
        "lining",
        [(radius - thick, z) for z in reversed(heights)],
        mats["lining"],
        240,
        start=edge,
        end=2 * math.pi - edge,
    )
    tile = shape["tile"] / 100
    for side in (-1, 1):
        # A gold moulding along the opening, and carving behind it.
        rim = ring_point(side * edge, radius - thick / 2, 0)
        tube([(rim[0], rim[1], z) for z in heights], thick * 0.95, mats["gold"])
        # Columns of vines, evenly spaced around the wall.
        arc = 0.15
        for column in range(8):
            middle = edge + arc * (column + 0.62)
            if middle > 1.4:
                break  # The silhouette stays smooth.
            line = ring_point(side * (edge + arc * (column + 1.12)), radius, 0)
            tube([(line[0], line[1], z) for z in heights], thick * 0.22, mats["silver"])
            reach = arc * 0.3
            steps = int((high - low) / tile * 40)
            start = low
            tube(
                [
                    ring_point(
                        side
                        * (
                            middle
                            + reach
                            * math.sin(
                                2
                                * math.pi
                                * ((start + (high - low) * i / steps) / tile)
                            )
                        ),
                        radius,
                        start + (high - low) * i / steps,
                    )
                    for i in range(steps + 1)
                ],
                thick * 0.2,
                mats["silver"],
            )
            half = tile / 2
            for k in range(math.floor(low / half), math.ceil(high / half) + 1):
                z = k * half
                way = 1 if k % 2 == 0 else -1
                ball(
                    ring_point(side * middle, radius, z),
                    arc * radius * 0.2,
                    mats["silver"],
                    (1, 0.35, 1),
                    side * middle,
                )
                ball(
                    ring_point(side * middle, radius + arc * radius * 0.06, z),
                    arc * radius * 0.08,
                    mats["gold"],
                    turn=side * middle,
                )
                for up in (-1, 1):
                    ball(
                        ring_point(
                            side * (middle - way * up * reach * 0.35),
                            radius,
                            z + up * half * 0.34,
                        ),
                        1,
                        mats["silver"],
                        (arc * radius * 0.09, thick * 0.4, arc * radius * 0.21),
                        side * middle,
                        side * way * up * 0.6,
                    )


def scroll_shadow(shape, low):
    """The scroll itself is drawn by the page; here it only casts its shadow."""
    radius = shape["width"] / 200
    half = radius - (shape["wall"] + shape["lining"]) / 100
    thing = mesh(
        "scroll",
        [(-half, 0, low), (half, 0, low), (half, 0, low + 6), (-half, 0, low + 6)],
        [(0, 1, 2, 3)],
        bpy.data.materials["wood"],
    )
    thing.visible_camera = False
    thing.visible_glossy = False


def build_base(shape, mats):
    radius = shape["width"] / 200
    band, step = shape["band"] / 100, shape["step"] / 100
    lathe("floor", [(0.001, 0), (0.94 * radius, 0)], mats["lining"], 360)
    lathe(
        "ledge",
        [
            (r * radius, z)
            for r, z in [
                (0.935, 0.0),
                (0.94, 0.02),
                (0.978, 0.02),
                (0.985, 0.01),
                (0.987, -0.03),
            ]
        ],
        mats["silver"],
        720,
    )
    lathe(
        "drum",
        [
            (r * radius, -z * band)
            for r, z in [
                (0.985, 0.03),
                (0.985, 0.1),
                (0.972, 0.13),
                (0.972, 0.87),
                (0.982, 0.9),
                (0.985, 1.0),
            ]
        ],
        mats["silver"],
        720,
    )
    ropes = int(radius * 60)
    torus(
        radius * 0.986,
        -band * 0.06,
        band * 0.06,
        mats["gold"],
        segments=2400,
        twist=ropes,
    )
    torus(
        radius * 0.986,
        -band * 0.95,
        band * 0.06,
        mats["gold"],
        segments=2400,
        twist=ropes,
    )
    relief(
        shape,
        mats,
        radius * 0.972,
        -band * 0.88,
        -band * 0.12,
        shape["plaque"] + 0.4 * band / radius,
    )
    inscription(BELOW, shape, mats, radius * 0.972, -band * 0.92, -band * 0.08)
    # The foot swells in lobes and ends in a plain plinth.
    lobes = shape["vines"] * 8
    swell = []
    for i in range(17):
        a = math.pi * i / 16
        swell.append(
            (
                (0.972 + 0.02 * (1 - math.cos(a)) / 2 + 0.006 * math.sin(a)) * radius,
                -band - step * 0.72 * i / 16,
            )
        )
    lathe(
        "foot",
        swell,
        mats["silver"],
        lobes * 12,
        shape=lambda r, turn, t: (
            r
            - 0.02
            * radius
            / 4
            * math.sin(math.pi * t)
            * (1 - abs(math.cos(lobes * turn / 2)) ** 0.6)
        ),
    )
    lathe(
        "plinth",
        [
            (r * radius, -band - z * step)
            for r, z in [
                (0.975, 0.7),
                (0.992, 0.72),
                (0.999, 0.78),
                (0.999, 0.97),
                (0.99, 1.0),
            ]
        ],
        mats["gold"],
        720,
    )
    build_wall(shape, mats, 0, 5)
    lathe("ceiling", [(0.001, 5), (0.97 * radius, 5)], mats["lining"], 90)
    scroll_shadow(shape, shape["lift"] / 100)


def build_stave(shape, mats):
    """Model the wooden disc and stave of a roller in a brass socket."""
    # Drawn at 84 pixels wide; the page fits it to the roll.
    lift = shape["lift"] / 100
    lathe(
        "disc",
        smooth_profile(
            [
                (0.001, lift - 0.02),
                (0.36, lift - 0.02),
                (0.41, lift - 0.03),
                (0.42, lift - 0.07),
                (0.4, lift - 0.11),
                (0.3, lift - 0.13),
                (0.12, lift - 0.14),
            ],
            6,
        ),
        mats["wood"],
        160,
    )
    lathe("stave", [(0.12, lift - 0.1), (0.115, 0.0)], mats["wood"], 80)
    lathe(
        "socket",
        smooth_profile(
            [
                (0.12, 0.1),
                (0.15, 0.115),
                (0.18, 0.1),
                (0.18, 0.05),
                (0.21, 0.03),
                (0.25, 0.0),
            ],
            6,
        ),
        mats["gold"],
        120,
    )


# --- light and camera --------------------------------------------------------


def softbox(position, size, power, color=(1, 1, 1)):
    light = bpy.data.lights.new("box", "AREA")
    light.shape = "RECTANGLE"
    light.size, light.size_y = size
    light.energy = power
    light.color = color
    thing = bpy.data.objects.new("box", light)
    thing.location = position
    thing.rotation_euler = (-Vector(position)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(thing)


def light_room():
    world = bpy.data.worlds.new("room")
    bpy.context.scene.world = world
    world.use_nodes = True
    nodes, links = world.node_tree.nodes, world.node_tree.links
    # Around the reader: a dim warm hall, lighter above, crimson cloth below.
    coords = nodes.new("ShaderNodeTexCoord")
    split = nodes.new("ShaderNodeSeparateXYZ")
    links.new(coords.outputs["Generated"], split.inputs[0])
    shift = nodes.new("ShaderNodeMapRange")
    shift.inputs["From Min"].default_value = -1
    links.new(split.outputs[2], shift.inputs[0])
    ramp = nodes.new("ShaderNodeValToRGB")
    stops = ramp.color_ramp
    stops.elements[0].color = (0.05, 0.008, 0.012, 1)
    stops.elements[1].color = (0.55, 0.56, 0.6, 1)
    for position, color in (
        (0.42, (0.09, 0.02, 0.025, 1)),
        (0.5, (0.16, 0.13, 0.12, 1)),
        (0.65, (0.3, 0.29, 0.29, 1)),
    ):
        stops.elements.new(position).color = color
    links.new(shift.outputs[0], ramp.inputs[0])
    links.new(ramp.outputs[0], nodes["Background"].inputs[0])
    nodes["Background"].inputs[1].default_value = 0.5
    softbox((-14, -16, 13), (9, 14), 5200, (1, 0.97, 0.92))
    softbox((17, -10, 8), (3, 16), 2600, (0.92, 0.96, 1))
    softbox((3, -20, 4), (2.2, 12), 1100)
    softbox((0, 4, 22), (18, 8), 1200)
    softbox((-6, -18, -9), (12, 3), 500, (1, 0.8, 0.7))


def render(shape, path, width, bottom, height, samples, center=0.0):
    """Frames `width` x `height` pixels; `bottom` is measured from the axis."""
    scene = bpy.context.scene
    tilt = math.asin(shape["sag"] / (shape["width"] / 2))
    camera = bpy.data.cameras.new("eye")
    camera.type = "ORTHO"
    camera.ortho_scale = max(width, height) / 100
    camera.clip_end = 200
    eye = bpy.data.objects.new("eye", camera)
    scene.collection.objects.link(eye)
    ahead = Vector((0, math.cos(tilt), -math.sin(tilt)))
    up = Vector((0, math.sin(tilt), math.cos(tilt)))
    eye.location = (
        up * ((bottom + height / 2) / 100) + Vector((center / 100, 0, 0)) - ahead * 60
    )
    eye.rotation_euler = (math.pi / 2 - tilt, 0, 0)
    scene.camera = eye
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.render.film_transparent = True
    scene.render.resolution_x = round(width * shape["scale"])
    scene.render.resolution_y = round(height * shape["scale"])
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    raw = path.with_suffix(".png")
    scene.render.filepath = str(raw)
    bpy.ops.render.render(write_still=True)
    Image.open(raw).save(path.with_suffix(".webp"), quality=78, method=6)


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    BALL.clear()
    light_room()
    return make_materials()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--size", choices=SHAPES)
    parser.add_argument("--part", choices=("top", "base", "wall", "stave"))
    parser.add_argument("--samples", type=int, default=96)
    parser.add_argument("--scale", type=float)
    options = parser.parse_args(sys.argv[1:])
    options.out.mkdir(parents=True, exist_ok=True)
    for size, shape in SHAPES.items():
        if options.size not in (None, size):
            continue
        if options.scale:
            shape["scale"] = options.scale

        def wanted(part):
            return options.part in (None, part)

        tall = {
            "top": shape["tip"] + shape["roof"] + shape["band"] + shape["sag"],
            "base": shape["lift"] + shape["sag"] + shape["band"] + shape["step"],
        }
        if wanted("top"):
            build_top(shape, fresh())
            render(
                shape,
                options.out / f"top-{size}",
                shape["width"],
                -shape["sag"],
                tall["top"],
                options.samples,
            )
        if wanted("base"):
            build_base(shape, fresh())
            render(
                shape,
                options.out / f"base-{size}",
                shape["width"],
                shape["lift"] - tall["base"],
                tall["base"],
                options.samples,
            )
        if wanted("wall"):
            build_wall(
                shape, fresh(), -12 * shape["tile"] / 100, 12 * shape["tile"] / 100
            )
            across = shape["wall"] + shape["lining"]
            for name, side in (("left", -1), ("right", 1)):
                render(
                    shape,
                    options.out / f"wall-{name}-{size}",
                    across,
                    shape["lift"],  # Where the picture of the base ends.
                    shape["tile"],
                    options.samples,
                    side * (shape["width"] / 2 - across / 2),
                )
        if wanted("stave"):
            build_stave(shape, fresh())
            render(
                shape,
                options.out / f"stave-{size}",
                92,
                -8,
                shape["lift"] + 14,
                options.samples,
            )


if __name__ == "__main__":
    main()
