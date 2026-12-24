"""Finds the yellow placement markers in a map picture and fits the world-to-picture transform.

A map picture is a top-down render with one yellow marker (a ring with an emblem inside) on every
placement spot. The game's scene positions (x, z) of the same spots map onto the markers by an
axis-aligned transform:

    px = sx * u + tx        py = sy * v + ty        with (u, v) = (x, z) or (z, x)

`detect_markers` reads the marker centres from the picture, `fit_world_to_pixel` finds the transform
(which of the two axis assignments and which signs) that puts the world points closest onto the
markers, and `apply` projects a world point with it.

The picture is rendered by a camera that looks down at an angle, so the row of a point also depends
on its height y: the fit is made on the placements (all at one height), and a point at another
height is moved along the rows by `height_scale` pixels per world unit (see `apply_at_height`).

Pixel coordinates are pixel indices: the centre of the top-left pixel is (0, 0). Marker centres and
the records written to the output are rounded to two decimals, so repeated runs give identical output.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import product
from typing import Any

from PIL import Image

Point = tuple[float, float]
Cell = tuple[int, int]

# A marker pixel is bright yellow: red and green both high and close to each other, blue far
# below them. Sand, grass, hay and lava stay out: they are orange, green, or not bright enough.
MIN_RED_GREEN = 200
MAX_RED_GREEN_GAP = 30
MIN_YELLOW_OVER_BLUE = 110
MIN_ALPHA = 128

# The emblem inside a marker is separated from its ring by a few dark pixels; growing the yellow
# pixels by this many pixels before labelling joins the two parts into one component.
MERGE_RADIUS = 2
# Yellow pixels (before growing) that a component needs to count as a marker. A marker has a few
# hundred; stray yellow details in the pictures have under a hundred.
MIN_MARKER_PIXELS = 150

COORDINATE_DECIMALS = 2
HEIGHT_DECIMALS = 4
# Scales are pixels per world unit; four decimals keep them exact enough to redo the fit.
SCALE_DECIMALS = 4

# Orientations tried by the fit as (swap, sign of sx, sign of sy). The first is the one the game's
# camera gives (x to the right, z upwards on the screen). A layout that is mirror-symmetric fits
# several orientations equally well; the earliest of those in this list wins.
ORIENTATIONS = (
    (False, 1, -1),
    (False, 1, 1),
    (False, -1, -1),
    (False, -1, 1),
    (True, 1, -1),
    (True, 1, 1),
    (True, -1, -1),
    (True, -1, 1),
)
# Marker centres are found to a fraction of a pixel, so two orientations whose mean errors (pixels)
# differ by less than this fit equally well. A wrong orientation of an asymmetric layout is off by
# many pixels.
TIE_TOLERANCE = 0.5
# A camera that looks straight down has equal scales; a fit of one is a little off equal by noise.
MAX_SCALE_RATIO = 1.05
# Matching points to markers and refitting converges in a few rounds; this only bounds the loop.
MAX_REFINEMENTS = 20
MIN_POINTS = 3


@dataclass(frozen=True)
class Calibration:
    """The fitted transform and how far the world points land from their markers (pixels).

    The field names are the keys of the JSON record the extractor writes.
    """

    swap: bool
    sx: float
    sy: float
    tx: float
    ty: float
    meanError: float
    maxError: float


# --- marker detection -------------------------------------------------------------------------


def yellow_cells(image: Image.Image) -> set[Cell]:
    """Pixels of the picture that have the marker colour."""
    rgba = image.convert("RGBA")
    width = rgba.width
    data = rgba.tobytes()
    cells: set[Cell] = set()
    for offset in range(0, len(data), 4):
        red, green, blue, alpha = data[offset : offset + 4]
        if (
            alpha >= MIN_ALPHA
            and red >= MIN_RED_GREEN
            and green >= MIN_RED_GREEN
            and abs(red - green) <= MAX_RED_GREEN_GAP
            and min(red, green) - blue >= MIN_YELLOW_OVER_BLUE
        ):
            row, column = divmod(offset // 4, width)
            cells.add((column, row))
    return cells


def grow(cells: set[Cell], radius: int) -> set[Cell]:
    """The cells and every cell within `radius` of them (a square neighbourhood)."""
    offsets = range(-radius, radius + 1)
    return {(x + dx, y + dy) for x, y in cells for dx in offsets for dy in offsets}


def connected_components(cells: set[Cell]) -> list[set[Cell]]:
    """Groups of cells that touch each other, diagonals included."""
    unvisited = set(cells)
    components: list[set[Cell]] = []
    while unvisited:
        start = unvisited.pop()
        component = {start}
        pending = [start]
        while pending:
            x, y = pending.pop()
            for dx, dy in product((-1, 0, 1), repeat=2):
                neighbour = (x + dx, y + dy)
                if neighbour in unvisited:
                    unvisited.remove(neighbour)
                    component.add(neighbour)
                    pending.append(neighbour)
        components.append(component)
    return components


def round_coordinate(value: float) -> float:
    """A picture coordinate with two decimals; "+ 0.0" turns a negative zero into a plain zero."""
    return round(value, COORDINATE_DECIMALS) + 0.0


def centroid(cells: Sequence[Cell]) -> Point:
    count = len(cells)
    return (
        round_coordinate(sum(x for x, _ in cells) / count),
        round_coordinate(sum(y for _, y in cells) / count),
    )


def detect_markers(image: Image.Image) -> list[Point]:
    """Centres of the yellow placement markers, left to right and then top to bottom."""
    yellow = yellow_cells(image)
    centres = []
    for component in connected_components(grow(yellow, MERGE_RADIUS)):
        pixels = component & yellow
        if len(pixels) >= MIN_MARKER_PIXELS:
            centres.append(centroid(list(pixels)))
    return sorted(centres)


# --- calibration ------------------------------------------------------------------------------


def apply(calibration: Calibration, x: float, z: float) -> Point:
    """Picture position of a world point."""
    u, v = (z, x) if calibration.swap else (x, z)
    return (calibration.sx * u + calibration.tx, calibration.sy * v + calibration.ty)


# --- height -----------------------------------------------------------------------------------


def height_scale(calibration: Calibration) -> float:
    """Pixels a point moves down the picture for each world unit it is lower (orthographic camera).

    A camera that looks down at an angle spreads x over |sx| pixels per unit, z over |sy| =
    |sx| sin(pitch) and height over |sx| cos(pitch), where sin(pitch) = |sy / sx|.
    """
    if calibration.swap:
        raise ValueError("the axes are swapped, so the scales do not describe a camera looking along z")
    ratio = abs(calibration.sy / calibration.sx)
    if ratio > MAX_SCALE_RATIO:
        raise ValueError(
            f"the row scale {abs(calibration.sy):.2f} exceeds the column scale {abs(calibration.sx):.2f}"
        )
    return abs(calibration.sx) * math.sqrt(max(0.0, 1 - ratio * ratio))


def apply_at_height(calibration: Calibration, x: float, y: float, z: float, y_ref: float) -> Point:
    """Picture position of a world point at height y; the calibration holds for height `y_ref`."""
    column, row = apply(calibration, x, z)
    return (column, row + height_scale(calibration) * (y_ref - y))


def reference_height(points: Sequence[dict[str, float]]) -> float:
    """Mean height of the {x, y, z} points the calibration was fitted on."""
    return round(sum(point["y"] for point in points) / len(points), HEIGHT_DECIMALS) + 0.0


# --- records ----------------------------------------------------------------------------------


def picture_position(calibration: Calibration, world: dict[str, float], y_ref: float) -> dict[str, float]:
    """{x, y} picture position of an {x, y, z} world position."""
    column, row = apply_at_height(calibration, world["x"], world["y"], world["z"], y_ref)
    return {"x": round_coordinate(column), "y": round_coordinate(row)}


def with_picture_positions(
    points: Sequence[dict[str, Any]], calibration: Calibration, y_ref: float
) -> list[dict[str, Any]]:
    """Copies of placements or lane points (each has `world`) that also carry their position `px`."""
    return [{**point, "px": picture_position(calibration, point["world"], y_ref)} for point in points]


def calibration_record(calibration: Calibration, y_ref: float) -> dict[str, Any]:
    """The calibration as written to the output: coordinates and errors in pixels, two decimals."""
    return {
        "swap": calibration.swap,
        "sx": round(calibration.sx, SCALE_DECIMALS) + 0.0,
        "sy": round(calibration.sy, SCALE_DECIMALS) + 0.0,
        "tx": round_coordinate(calibration.tx),
        "ty": round_coordinate(calibration.ty),
        "meanError": round_coordinate(calibration.meanError),
        "maxError": round_coordinate(calibration.maxError),
        "yRef": y_ref,
    }


def span(values: Sequence[float]) -> float:
    return max(values) - min(values)


def midpoint(values: Sequence[float]) -> float:
    return (max(values) + min(values)) / 2


def initial_axis(world: Sequence[float], pixels: Sequence[float], sign: int) -> tuple[float, float]:
    """(scale, offset) that lays the extent of the world values over the extent of the pixels."""
    scale = sign * span(pixels) / span(world)
    return scale, midpoint(pixels) - scale * midpoint(world)


def least_squares(world: Sequence[float], pixels: Sequence[float]) -> tuple[float, float]:
    """(scale, offset) of the line pixel = scale * world + offset closest to the pairs."""
    count = len(world)
    mean_world = sum(world) / count
    mean_pixel = sum(pixels) / count
    covariance = sum((w - mean_world) * (p - mean_pixel) for w, p in zip(world, pixels))
    variance = sum((w - mean_world) ** 2 for w in world)
    scale = covariance / variance
    return scale, mean_pixel - scale * mean_world


def match_nearest(predicted: Sequence[Point], markers: Sequence[Point]) -> list[int]:
    """For each predicted point the index of its marker: nearest pairs first, one marker per point."""
    pairs = sorted(
        (math.dist(point, marker), i, j)
        for i, point in enumerate(predicted)
        for j, marker in enumerate(markers)
    )
    assigned: dict[int, int] = {}
    taken: set[int] = set()
    for _, i, j in pairs:
        if i not in assigned and j not in taken:
            assigned[i] = j
            taken.add(j)
    return [assigned[i] for i in range(len(predicted))]


def fit_orientation(
    uv: Sequence[Point], markers: Sequence[Point], swap: bool, sign_x: int, sign_y: int
) -> Calibration:
    """The best transform of one orientation: start from the extents, then match and refit."""
    pixel_x = [marker[0] for marker in markers]
    pixel_y = [marker[1] for marker in markers]
    us = [u for u, _ in uv]
    vs = [v for _, v in uv]
    sx, tx = initial_axis(us, pixel_x, sign_x)
    sy, ty = initial_axis(vs, pixel_y, sign_y)

    pairing: list[int] | None = None
    for _ in range(MAX_REFINEMENTS):
        predicted = [(sx * u + tx, sy * v + ty) for u, v in uv]
        matched = match_nearest(predicted, markers)
        if matched == pairing:
            break
        pairing = matched
        sx, tx = least_squares(us, [pixel_x[j] for j in matched])
        sy, ty = least_squares(vs, [pixel_y[j] for j in matched])

    predicted = [(sx * u + tx, sy * v + ty) for u, v in uv]
    matched = match_nearest(predicted, markers)
    errors = [math.dist(point, markers[j]) for point, j in zip(predicted, matched)]
    return Calibration(swap, sx, sy, tx, ty, sum(errors) / len(errors), max(errors))


def check_fit_input(world: Sequence[Point], pixels: Sequence[Point]) -> None:
    if len(world) != len(pixels):
        raise ValueError(f"{len(world)} world points cannot be matched to {len(pixels)} markers")
    if len(world) < MIN_POINTS:
        raise ValueError(f"at least {MIN_POINTS} points are needed to fit, got {len(world)}")
    for name, values in (
        ("world x", [x for x, _ in world]),
        ("world z", [z for _, z in world]),
        ("marker x", [x for x, _ in pixels]),
        ("marker y", [y for _, y in pixels]),
    ):
        if span(values) == 0:
            raise ValueError(f"all points have the same {name}: the {name} axis cannot be fitted")


def fit_world_to_pixel(world: Sequence[Point], pixels: Sequence[Point]) -> Calibration:
    """The axis-aligned transform from (x, z) world points onto the marker centres.

    Each of the eight orientations (axes swapped or not, either sign on each axis) is fitted by
    matching every world point to its nearest marker and least squares. The orientation with the
    lowest mean error wins; of several within TIE_TOLERANCE of it, the earliest in ORIENTATIONS.
    """
    check_fit_input(world, pixels)
    candidates = [
        fit_orientation([(z, x) if swap else (x, z) for x, z in world], pixels, swap, sign_x, sign_y)
        for swap, sign_x, sign_y in ORIENTATIONS
    ]
    lowest = min(candidate.meanError for candidate in candidates)
    return next(candidate for candidate in candidates if candidate.meanError <= lowest + TIE_TOLERANCE)
