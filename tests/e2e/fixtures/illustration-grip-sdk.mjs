import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/(?:compiler|scene3d|three|puppeteer|hyperframes)/i.test(specifier))
      throw new Error('standalone illustration requested a Three/assembly dependency: ' + specifier)
    return nextResolve(specifier, context)
  }
})
const { illustrate, prepareIllustration } = await import('@framegantry/sdk/illustrate')

const width = 160
const height = 192
const size = Math.min(width, height)
const deg = Math.PI / 180
const palette = { primary: '#5990d2', secondary: '#50529c', positive: '#31f44d', warning: '#faac44' }
const torsoRoot = [0.44, 0.29]
const shoulder = [0.45, 0.32]
const parent = (chain, segment, at = 1) => ({ chain, segment, at })
const section = (id, chain, segment, material, width) => ({
  id,
  link: { chain, segment },
  profile: [1, 1],
  width,
  material
})

function author(walking, prop) {
  const elbow = walking ? 8 : 15
  const wrist = walking ? -35 : -39
  const armLength = 0.13
  const forearmLength = 0.17
  const linkages = [
    { id: 'body', root: torsoRoot, segments: [{ id: 'torso', angle: 90, length: 0.32 }] },
    {
      id: 'arm',
      root: shoulder,
      segments: [
        { id: 'upper', angle: elbow, length: armLength },
        { id: 'forearm', parent: 'upper', angle: wrist, length: forearmLength }
      ]
    },
    {
      id: 'left',
      root: parent('body', 'torso'),
      segments: [{ id: 'leg', angle: walking ? 56 : 82, length: 0.31 }]
    },
    {
      id: 'right',
      root: parent('body', 'torso'),
      segments: [{ id: 'leg', angle: walking ? 123 : 99, length: 0.31 }]
    }
  ]
  const surfaceGroups = [
    section('body', 'body', 'torso', 'primary', 0.11),
    section('upper-arm', 'arm', 'upper', 'secondary', 0.055),
    section('wrist', 'arm', 'forearm', 'secondary', 0.05),
    section('left-leg', 'left', 'leg', 'secondary', 0.054),
    section('right-leg', 'right', 'leg', 'secondary', 0.054)
  ]
  // This is authoring data for an ordinary occupant and a folded umbrella:
  // prop pose binds to the existing wrist regardless of motion or paint.
  if (prop !== 0)
    surfaceGroups.push(
      {
        id: 'umbrella-grip',
        attach: { group: 'wrist', at: 1, across: 0 },
        partTurn: 180,
        length: 0.15,
        width: 0.022,
        profile: [1, 1],
        lift: prop,
        material: 'positive'
      },
      {
        id: 'umbrella-fabric',
        attach: { group: 'umbrella-grip', at: 0.85 },
        length: 0.13,
        width: 0.038,
        profile: [1, 0.15],
        lift: Math.sign(prop) * 0.01,
        material: 'warning'
      }
    )
  const elbowX = shoulder[0] * width + armLength * size * Math.cos(elbow * deg)
  const elbowY = shoulder[1] * height + armLength * size * Math.sin(elbow * deg)
  const axis = [(elbow + wrist) * deg, forearmLength * size]
  const grip = [elbowX + axis[1] * Math.cos(axis[0]), elbowY + axis[1] * Math.sin(axis[0])]
  return {
    grip,
    axis,
    input: { width, height, slots: { surfaceTilt: 0, linkages, surfaceGroups }, seed: 29, colors: palette }
  }
}

function picture(input) {
  const png = illustrate(input)
  assert.deepEqual(prepareIllustration(input).paint(), png)
  const decoded = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    { input: png, maxBuffer: width * height * 4 + 65536 }
  )
  assert.equal(decoded.status, 0, decoded.stderr.toString())
  assert.equal(decoded.stdout.length, width * height * 4)
  return { png, rgba: decoded.stdout }
}

function compareOutsideProp(a, b) {
  // All lower body pixels and their transparent boundary are kept; no
  // refitting or reseeding the body because the accessory changed.
  const lowerBody = Math.round(height * 0.59) * width * 4
  assert.deepEqual(a.rgba.subarray(lowerBody), b.rgba.subarray(lowerBody))
}
function greenAround(image, x, y, radius) {
  let pixels = 0
  for (let j = Math.round(y) - radius; j <= Math.round(y) + radius; j++) {
    for (let i = Math.round(x) - radius; i <= Math.round(x) + radius; i++) {
      const at = (j * width + i) * 4
      const [r, g, b, a] = image.rgba.subarray(at, at + 4)
      if (a > 220 && g > 95 && g > r + 30 && g > b + 30) pixels++
    }
  }
  return pixels
}

const target = join(process.cwd(), 'out', 'illustration-grip-sdk')
mkdirSync(target, { recursive: true })
const results = []
const legs = []
for (const walking of [false, true]) {
  const pose = walking ? 'walking' : 'stopped'
  const empty = author(walking, 0)
  const front = author(walking, 0.12)
  const back = author(walking, -0.12)
  const views = [empty, front, back].map(({ input }) => picture(input))
  assert.deepEqual(front.grip, empty.grip)
  views.forEach(({ png }, i) =>
    writeFileSync(join(target, pose + '-' + ['free', 'held', 'held-behind'][i] + '.png'), png)
  )
  assert.notDeepEqual(views[0].png, views[1].png)
  compareOutsideProp(views[0], views[1])
  compareOutsideProp(views[0], views[2])
  const lower = views[0].rgba.subarray(Math.round(height * 0.59) * width * 4)
  assert.ok(
    lower.some((alpha, i) => i % 4 === 3 && alpha > 220),
    'the pose produced actual leg pixels'
  )
  legs.push(lower)
  const [angle] = front.axis
  const position = [front.grip[0] - 5 * Math.cos(angle), front.grip[1] - 5 * Math.sin(angle)]
  const visible = greenAround(views[1], ...position, 2)
  const hidden = greenAround(views[2], ...position, 2)
  assert.ok(visible > 0, 'the mounted handle is painted close to the authored wrist: ' + pose)
  assert.equal(hidden, 0, 'the same handle loses the depth test against the arm: ' + pose)
  results.push({ pose, wrist: front.grip, heldPixels: visible, behindPixels: hidden })
}
assert.notDeepEqual(legs[0], legs[1], 'walking and stopped have distinct lower body shapes')
console.log(JSON.stringify(results))
