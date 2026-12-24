// Marker detection and world-to-picture calibration (scripts/map_calibration.py), and the
// extractor's calibration gate (require_calibration in scripts/extract-map-assets.py). The pictures
// are drawn by the Python driver below with Pillow, so nothing here needs the game or an image file;
// only the Python venv is required.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { runPython } from '../scripts/pipeline/tools.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const CALIBRATION = path.join(ROOT, 'scripts', 'map_calibration.py')
const EXTRACTOR = path.join(ROOT, 'scripts', 'extract-map-assets.py')

const POSITION_TOLERANCE = 0.5
const PICTURE_WIDTH = 512
const PICTURE_HEIGHT = 288

const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-calibration-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

// Draws synthetic map pictures, runs the detector and the fit on them and prints one JSON document.
// Bytecode writing is off: a .pyc next to a script would embed the absolute path of the checkout.
const DRIVER = `
import dataclasses, importlib.util, itertools, json, math, random, sys

sys.dont_write_bytecode = True
from PIL import Image, ImageDraw

def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module

calibration = load('map_calibration', sys.argv[1])
extractor = load('extractor', sys.argv[2])

SIZE = (512, 288)
MARKER = (255, 255, 66)
INNER = (30, 40, 50)
GROUND = (40, 60, 80)
# Deliberately irregular, so that no flip or swap of the layout reproduces it.
WORLD = [(-6, 2), (-3.5, 3.5), (-1, 1.5), (1.5, 3), (4, 2.5), (6, 0.5), (-5, -1.5), (-2, -3), (2.5, -2), (5.5, -3.5)]
MIN_SEPARATION = 30

def paint_marker(draw, cx, cy):
    # A ring with a separate emblem inside, like the game's placement marker; the emblem alone is
    # big enough to pass for a marker if it were not joined to its ring.
    draw.ellipse([cx - 15, cy - 15, cx + 15, cy + 15], fill=MARKER)
    draw.ellipse([cx - 11, cy - 11, cx + 11, cy + 11], fill=INNER)
    draw.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=MARKER)

def picture(centres, ground=None):
    image = Image.new('RGB', SIZE, GROUND)
    if ground:
        ground(image)
    draw = ImageDraw.Draw(image)
    for cx, cy in centres:
        paint_marker(draw, cx, cy)
    return image

def project(transform, points):
    swap, sx, sy, tx, ty = transform
    return [(sx * (z if swap else x) + tx, sy * (x if swap else z) + ty) for x, z in points]

def spread(centres):
    return min(math.dist(a, b) for a, b in itertools.combinations(centres, 2))

def listed(points):
    return [[round(x, 2), round(y, 2)] for x, y in points]

def fit_summary(world, markers):
    fit = calibration.fit_world_to_pixel(world, markers)
    return dataclasses.asdict(fit)

def refused(action):
    try:
        action()
    except ValueError as error:
        return str(error)
    return None

def outcome(action):
    try:
        value = action()
    except extractor.ExtractionError as error:
        return {'error': str(error)}
    return {'value': dataclasses.asdict(value) if dataclasses.is_dataclass(value) else value}

result = {}

# The camera's orientation: x to the right, z upwards.
plain = (False, 24, -24, 256, 144)
plain_centres = project(plain, WORLD)
assert spread(plain_centres) >= MIN_SEPARATION
plain_markers = calibration.detect_markers(picture(plain_centres))
result['plain'] = {
    'expected': listed(sorted(plain_centres)),
    'markers': listed(plain_markers),
    'fit': fit_summary(WORLD, plain_markers),
    'again': listed(calibration.detect_markers(picture(plain_centres))),
}

# Every orientation: swapped axes and flipped signs.
orientations = []
for swap, sign_x, sign_y in itertools.product((False, True), (1, -1), (1, -1)):
    transform = (swap, 24 * sign_x, 20 * sign_y, 256, 144)
    centres = project(transform, WORLD)
    assert spread(centres) >= MIN_SEPARATION, transform
    markers = calibration.detect_markers(picture(centres))
    fit = calibration.fit_world_to_pixel(WORLD, markers)
    orientations.append({
        'swap': swap, 'signX': sign_x, 'signY': sign_y,
        'fitSwap': fit.swap, 'fitSx': fit.sx, 'fitSy': fit.sy,
        'maxMiss': max(math.dist(calibration.apply(fit, x, z), c) for (x, z), c in zip(WORLD, centres)),
        'meanError': fit.meanError,
    })
result['orientations'] = orientations

# A layout that mirrors onto itself fits the flipped orientations just as well; markers drawn with
# flipped axes must still come out in the camera's orientation (x right, z up). One point moved by a
# pixel or so does not break the tie; one moved by five pixels does.
flipped = (False, -24, 24, 256, 144)
grid = [(x, z) for x in (-4, -2, 0, 2, 4) for z in (-1.5, 1.5)]

def nudged(dx):
    return [(x + dx, z) if (x, z) == (4, 1.5) else (x, z) for x, z in grid]

result['symmetric'] = fit_summary(grid, project(flipped, grid))
result['nearSymmetric'] = fit_summary(nudged(0.05), project(flipped, nudged(0.05)))
result['asymmetric'] = fit_summary(nudged(0.2), project(flipped, nudged(0.2)))

# Left to right first, then top to bottom.
column = [(100, 200), (300, 120), (100, 50)]
result['column'] = {'markers': listed(calibration.detect_markers(picture(column)))}

# Nine markers.
nine = calibration.detect_markers(picture(plain_centres[:9]))
result['nine'] = {
    'count': len(nine),
    'error': outcome(lambda: extractor.require_calibration('astralBattleground', nine, WORLD)),
}

# Backgrounds without the marker colour, and yellow specks that are too small to be a marker.
def clutter(image):
    rng = random.Random(7)
    palette = [(40, 60, 80), (60, 48, 32), (112, 112, 96), (90, 140, 60), (240, 176, 112), (128, 80, 48), (200, 60, 40)]
    pixels = image.load()
    for y in range(SIZE[1]):
        for x in range(SIZE[0]):
            r, g, b = rng.choice(palette)
            jitter = rng.randint(-10, 10)
            pixels[x, y] = (r + jitter, g + jitter, b + jitter)
    draw = ImageDraw.Draw(image)
    draw.ellipse([20, 20, 70, 70], fill=(255, 190, 40))
    draw.ellipse([440, 20, 490, 70], fill=(250, 245, 200))
    draw.ellipse([20, 220, 70, 270], fill=(230, 215, 120))
    draw.ellipse([440, 220, 490, 270], fill=(255, 255, 255))
    draw.rectangle([250, 5, 258, 13], fill=MARKER)

noise_only = calibration.detect_markers(picture([], clutter))
noise_with_markers = calibration.detect_markers(picture(plain_centres, clutter))
result['noise'] = {
    'noiseOnly': listed(noise_only),
    'withMarkers': listed(noise_with_markers),
}

# The extractor's gate on synthetic marker positions.
exact = plain_centres
shifted_one = [(x + 30, y) if i == 0 else (x, y) for i, (x, y) in enumerate(exact)]
alternating = [(x + (8 if i % 2 else -8), y) for i, (x, y) in enumerate(exact)]
good = extractor.require_calibration('islandHideout', exact, WORLD)
result['gate'] = {
    'good': dataclasses.asdict(good),
    'maxTooLarge': outcome(lambda: extractor.require_calibration('snowFort', shifted_one, WORLD)),
    'meanTooLarge': outcome(lambda: extractor.require_calibration('lavaDungeon', alternating, WORLD)),
    'tooMany': outcome(lambda: extractor.require_calibration('sunnyFarm', exact + [(10, 10)], WORLD)),
}

# Malformed input of the fit itself.
result['malformed'] = {
    'lengths': refused(lambda: calibration.fit_world_to_pixel(WORLD, plain_centres[:9])),
    'flat': refused(lambda: calibration.fit_world_to_pixel([(x, 1.0) for x, _ in WORLD], plain_centres)),
}

# Height: the camera looks down at an angle, so a lower point sits lower in the picture.
CAMERA = calibration.Calibration(False, 24.0, -18.0, 256.0, 144.0, 0.0, 0.0)
placements = [{'num': 0, 'world': {'x': 1.0, 'y': 0.5, 'z': 2.0}}, {'num': 1, 'world': {'x': 3.0, 'y': 0.52, 'z': -1.0}}]
y_ref = calibration.reference_height([p['world'] for p in placements])
lane_point = [{'world': {'x': 1.0, 'y': -0.5, 'z': 2.0}}]
untouched = json.dumps(placements)
lowered = calibration.with_picture_positions(lane_point, CAMERA, y_ref)
level = calibration.with_picture_positions(placements[:1], CAMERA, 0.5)
result['height'] = {
    'scale': calibration.height_scale(CAMERA),
    'yRef': y_ref,
    'flat': list(calibration.apply_at_height(CAMERA, 1.0, 0.5, 2.0, 0.5)),
    'plain': list(calibration.apply(CAMERA, 1.0, 2.0)),
    'lower': list(calibration.apply_at_height(CAMERA, 1.0, -0.5, 2.0, 0.5)),
    'higher': list(calibration.apply_at_height(CAMERA, 1.0, 1.5, 2.0, 0.5)),
    'lanePoint': lowered[0],
    'levelPoint': level[0],
    'inputsUntouched': json.dumps(placements) == untouched and 'px' not in lane_point[0],
    'record': calibration.calibration_record(CAMERA, y_ref),
    'swapped': refused(lambda: calibration.height_scale(dataclasses.replace(CAMERA, swap=True))),
    'steeper': refused(lambda: calibration.height_scale(dataclasses.replace(CAMERA, sy=-30.0))),
}
swapped_markers = project((True, 24, -20, 256, 144), WORLD)
result['gateSwapped'] = outcome(lambda: extractor.require_calibration('snowFort', swapped_markers, WORLD))

print(json.dumps(result))
`

let report = null
before(async () => {
  if (!hasVenv) return
  const driver = path.join(tempDir, 'calibration-check.py')
  fs.writeFileSync(driver, DRIVER)
  const { stdout } = await runPython(driver, [CALIBRATION, EXTRACTOR])
  report = JSON.parse(stdout)
})

const needsVenv = skipUnless(hasVenv ? true : null, 'requires the Python venv')

function assertClose(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= POSITION_TOLERANCE, `${label}: ${actual} is not within ${POSITION_TOLERANCE} of ${expected}`)
}

test('ten yellow circles give ten centres, left to right and then top to bottom', needsVenv, () => {
  const { expected, markers } = report.plain
  assert.equal(markers.length, 10)
  markers.forEach(([x, y], index) => {
    assertClose(x, expected[index][0], `marker ${index} x`)
    assertClose(y, expected[index][1], `marker ${index} y`)
  })
})

test('a mirror-symmetric layout resolves to the camera orientation', needsVenv, () => {
  for (const name of ['symmetric', 'nearSymmetric']) {
    const fit = report[name]
    assert.equal(fit.swap, false, name)
    assert.ok(fit.sx > 0, `${name}: sx ${fit.sx}`)
    assert.ok(fit.sy < 0, `${name}: sy ${fit.sy}`)
    assert.ok(fit.meanError < 0.5, `${name}: mean error ${fit.meanError}`)
  }
})

test('a layout that is clearly not symmetric keeps the orientation it was drawn with', needsVenv, () => {
  const fit = report.asymmetric
  assert.equal(fit.swap, false)
  assert.ok(fit.sx < 0, `sx ${fit.sx}`)
  assert.ok(fit.sy > 0, `sy ${fit.sy}`)
  assert.ok(fit.meanError < 0.01, `mean error ${fit.meanError}`)
})

test('markers in one column are ordered top to bottom', needsVenv, () => {
  const { markers } = report.column
  assert.equal(markers.length, 3)
  const [[x0, y0], [x1, y1], [x2, y2]] = markers
  assert.deepEqual([x0, x1, x2].map(Math.round), [100, 100, 300])
  assert.deepEqual([y0, y1, y2].map(Math.round), [50, 200, 120])
})

test('centres have two decimals and detection repeats exactly', needsVenv, () => {
  const { markers, again } = report.plain
  assert.deepEqual(markers, again)
  for (const value of markers.flat()) assert.equal(value, Math.round(value * 100) / 100)
})

test('the known transform is recovered within half a pixel', needsVenv, () => {
  const { fit } = report.plain
  assert.equal(fit.swap, false)
  assertClose(fit.sx, 24, 'sx')
  assertClose(fit.sy, -24, 'sy')
  assertClose(fit.tx, 256, 'tx')
  assertClose(fit.ty, 144, 'ty')
  assert.ok(fit.meanError < 1, `mean error ${fit.meanError}`)
  assert.ok(fit.maxError < 1.5, `max error ${fit.maxError}`)
})

test('swapped axes and every sign combination are told apart', needsVenv, () => {
  assert.equal(report.orientations.length, 8)
  for (const entry of report.orientations) {
    const label = JSON.stringify({ swap: entry.swap, signX: entry.signX, signY: entry.signY })
    assert.equal(entry.fitSwap, entry.swap, `${label}: swap`)
    assert.equal(Math.sign(entry.fitSx), entry.signX, `${label}: sign of sx`)
    assert.equal(Math.sign(entry.fitSy), entry.signY, `${label}: sign of sy`)
    assert.ok(entry.maxMiss <= 1, `${label}: a point misses by ${entry.maxMiss}`)
    assert.ok(entry.meanError < 1, `${label}: mean error ${entry.meanError}`)
  }
})

test('a picture with nine markers yields nine, and the gate names the map', needsVenv, () => {
  assert.equal(report.nine.count, 9)
  assert.match(report.nine.error.error, /astralBattleground/)
  assert.match(report.nine.error.error, /\b9\b/)
})

test('more than ten markers are refused with the map name', needsVenv, () => {
  assert.match(report.gate.tooMany.error, /sunnyFarm/)
})

test('warm decoys and small yellow specks produce no marker', needsVenv, () => {
  assert.deepEqual(report.noise.noiseOnly, [])
  assert.equal(report.noise.withMarkers.length, 10)
  assert.ok(report.noise.withMarkers.every(([x, y]) => x > 0 && x < PICTURE_WIDTH && y > 0 && y < PICTURE_HEIGHT))
})

test('the gate returns the calibration of a good set of markers', needsVenv, () => {
  const { good } = report.gate
  assert.equal(good.swap, false)
  assert.ok(good.meanError < 0.01 && good.maxError < 0.01, JSON.stringify(good))
})

test('the gate refuses a calibration over the mean or the max error limit', needsVenv, () => {
  const { maxTooLarge, meanTooLarge } = report.gate
  assert.match(maxTooLarge.error, /snowFort/)
  assert.match(maxTooLarge.error, /max error/)
  assert.match(meanTooLarge.error, /lavaDungeon/)
  assert.match(meanTooLarge.error, /mean error/)
})

test('a point lower than the placements moves down the picture by the height scale per unit', needsVenv, () => {
  const { height } = report
  // sin(pitch) = 18 / 24, so a unit of height spans 24 * cos(pitch) = 24 * sqrt(1 - 0.5625) pixels.
  const scale = 24 * Math.sqrt(1 - 0.5625)
  assert.ok(Math.abs(height.scale - scale) < 1e-9, `scale ${height.scale}`)
  assert.deepEqual(height.flat, height.plain)
  assert.ok(Math.abs(height.lower[0] - height.plain[0]) < 1e-9, 'a lower point stays in its column')
  assert.ok(Math.abs(height.lower[1] - (height.plain[1] + scale * 1)) < 1e-9, `lower ${height.lower}`)
  assert.ok(Math.abs(height.higher[1] - (height.plain[1] - scale * 1)) < 1e-9, `higher ${height.higher}`)
})

test('picture positions: placements at the reference height do not move, a lane point does', needsVenv, () => {
  const { height } = report
  assert.equal(height.yRef, 0.51)
  assert.deepEqual(height.levelPoint.px, { x: 280, y: 108 })
  const shift = height.scale * (0.51 - -0.5)
  assert.equal(height.lanePoint.px.x, 280)
  assert.equal(height.lanePoint.px.y, Math.round((108 + shift) * 100) / 100)
  assert.equal(height.inputsUntouched, true)
})

test('the calibration record keeps its keys and adds the reference height', needsVenv, () => {
  assert.deepEqual(Object.keys(report.height.record), ['swap', 'sx', 'sy', 'tx', 'ty', 'meanError', 'maxError', 'yRef'])
  assert.equal(report.height.record.yRef, 0.51)
})

test('the height scale is refused for swapped axes and for a row scale above the column scale', needsVenv, () => {
  assert.match(report.height.swapped, /swapped/)
  assert.match(report.height.steeper, /row scale/)
  assert.match(report.gateSwapped.error, /snowFort/)
  assert.match(report.gateSwapped.error, /swapped/)
})

test('the fit refuses lists of different length and a flat axis', needsVenv, () => {
  assert.match(report.malformed.lengths, /10.*9|9.*10/)
  assert.match(report.malformed.flat, /axis/)
})
