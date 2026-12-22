import { motionSolve } from '@framegantry/authoring'
import { rootSampleAt, solveLocalPose } from '@framegantry/scene3d'
import * as T from 'three'

const { sin, cos, exp, PI, log } = Math
const tracks = []
function channel(target, values, fn = (x) => x) {
  tracks.push({ target, interp: 'monotone', keys: values.map(([t, x]) => ({ at: (t + 1) * 30, value: fn(x) })) })
}
// 距离用对数插值，过门时留出相机净空。
channel(
  'radius',
  [
    [-1, 11.85],
    [0, 12.45],
    [1.7, 13.8],
    [2.7, 15.35],
    [3.55, 18.6],
    [4.3, 23],
    [5.1, 34],
    [6.1, 71],
    [7, 161],
    [8, 315],
    [9.5, 644],
    [11, 701],
    [13, 739],
    [15, 764]
  ],
  log
)
channel('az', [
  [-1, 25],
  [0, 22],
  [1.7, 15],
  [3, 6],
  [4.1, 0],
  [5, -4],
  [6, -13],
  [7, -24],
  [8, -33],
  [9.5, -35],
  [11, -30],
  [13, -21],
  [15, -15]
])
channel('eye', [
  [-1, 4.68],
  [0, 4.45],
  [1.8, 4.05],
  [3.1, 3.2],
  [4.1, 2.6],
  [5.2, 3.2],
  [6, 2],
  [7, -17],
  [8, -64],
  [9.5, -107],
  [11, -127],
  [13, -133],
  [15, -145]
])
channel('look', [
  [-1, 5.7],
  [0, 5.53],
  [1.8, 5.19],
  [3.2, 4.1],
  [4.1, 3.65],
  [5.2, 5],
  [6, 1],
  [7, -28],
  [8, -65],
  [9.5, -56],
  [11, -44],
  [13, -36],
  [15, -30]
])
channel('pan', [
  [-1, -0.3],
  [0, 0],
  [2, 0],
  [4, 0],
  [5.2, 0],
  [6.7, -6],
  [8, -38],
  [9, -14],
  [10, -5],
  [11, -4],
  [13, 13],
  [15, 23]
])
channel('lens', [
  [-1, 56],
  [0, 55],
  [2.5, 54],
  [4, 61],
  [6, 65],
  [8, 62],
  [10, 60],
  [13, 59],
  [15, 59]
])
channel('heave', [
  [-1, 0],
  [2.25, 0],
  [2.95, 0.52],
  [3.7, -0.13],
  [4.7, 0.18],
  [6, 1.2],
  [7.7, 6],
  [9, 3],
  [10.6, -5],
  [12.4, 3],
  [14.7, 9]
])
channel('veil', [
  [-1, 0],
  [12.52, 0],
  [13.87, 1],
  [14, 1],
  [14.97, 0],
  [15, 0]
])
channel('blow', [
  [-1, 0],
  [9.3, 0],
  [9.75, 1],
  [10.55, 0.8],
  [12.65, 0]
])
export const bell = 1.82,
  samples = [],
  keys = []
const zero = [0, 0, 0]
function pose(time, position) {
  const root = rootSampleAt('whale', time, () => ({ position, velocity: [-24, 0, 0] }), [0, 0, 0, 1])
  const joints = [],
    ends = [],
    pivots = []
  function add(pivot, parent, offset, rotation, angularVelocity) {
    const id = 'bone' + joints.length
    pivots.push(pivot)
    joints.push({
      id,
      parent,
      localPosition: offset,
      localRotation: rotation.toArray(),
      localVelocity: zero,
      angularVelocity
    })
    ;[zero, [1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((localPosition, i) =>
      ends.push({ id: id + '-' + i, joint: id, localPosition, localVelocity: zero })
    )
  }
  const axis = new T.Vector3(0, 0, 1),
    roll = new T.Vector3(1, 0, 0)
  let last = 0,
    velocity = 0
  for (let i = 0; i < 9; i++) {
    const phase = time * 1.46 - i * 0.345 - 1.22,
      amp = 0.71 * (i / 8) ** 1.06,
      angle = sin(phase) * amp,
      v = cos(phase) * amp * 1.46
    const rotation = new T.Quaternion().setFromAxisAngle(axis, angle - last)
    const twist = i === 8 ? 0.42 : 0
    rotation.multiply(new T.Quaternion().setFromAxisAngle(roll, twist * sin(phase - 0.55)))
    add([21 * i, -89, 0], i ? 'bone' + (i - 1) : null, i ? [21, 0, 0] : [0, -89, 0], rotation, [
      twist * 1.46 * cos(phase - 0.55),
      0,
      v - velocity
    ])
    last = angle
    velocity = v
  }
  for (const side of [-1, 1]) {
    const at = [-66, -102, 27 * side],
      phase = time * 1.01 + 0.8 + 0.24 * side
    add(at, null, at, new T.Quaternion().setFromAxisAngle(roll, -side * 0.27 * sin(phase)), [
      -side * 0.2727 * cos(phase),
      0,
      0
    ])
  }
  const { endpoints } = solveLocalPose(T, root, zero, joints, ends)
  return pivots.map((pivot, j) => {
    const [p, x, y, z] = endpoints.slice(4 * j, 4 * j + 4).map((e) => new T.Vector3(...e.worldPoint))
    const matrix = new T.Matrix4()
      .makeBasis(x.sub(p), y.sub(p), z.sub(p))
      .setPosition(p.sub(new T.Vector3(...position)))
    return matrix
      .multiply(new T.Matrix4().makeTranslation(...pivot.map((v) => -v)))
      .toArray()
      .map((v) => +v.toFixed(7))
  })
}
for (let i = 0; i <= 450; i++) {
  const time = i / 30,
    t = time >= 14 ? time - 15 : time
  const solve = (s) =>
    motionSolve(
      { tracks },
      { fps: 30, projectSeconds: s + 1, localFrame: (s + 1) * 30, instanceStartFrame: 0, validFrames: 481 }
    )
  const m = solve(t),
    d = exp(m.radius),
    a = t - bell,
    j = a < 0 ? 0 : sin(26 * a) * exp(-a * 2.7) * 0.063
  const dy = m.eye + j - m.look - m.heave
  const position = [-24 * time, m.heave, 0]
  keys.push({ frame: i * 4, position })
  if (i < 450)
    samples.push({
      t,
      pan: m.pan,
      look: m.look,
      veil: solve(time).veil,
      blow: m.blow,
      age: a,
      radius: Math.hypot(d, dy),
      yaw: m.az,
      pitch: (Math.atan2(dy, d) * 180) / PI,
      fov: m.lens,
      roll: j * 5 + sin(t * 1.14) * 0.38 + 2.5 * exp(-(((t - 7.5) / 1.42) ** 2)),
      bones: pose(time, position)
    })
}
// 从同一轨道重投影前一帧，分段和单帧捕获均无需缓存上一次的播放状态。
for (const [i, m] of samples.entries()) {
  const prev = i === 0 || i === 420 ? m : samples[i - 1]
  const lens = new T.PerspectiveCamera(prev.fov, 9 / 16, 0.05, 10500)
  const target = new T.Vector3(prev.pan, prev.look, 0)
  lens.position.setFromSphericalCoords(prev.radius, ((90 - prev.pitch) * PI) / 180, (prev.yaw * PI) / 180).add(target)
  lens.lookAt(target)
  lens.rotateZ((prev.roll * PI) / 180)
  lens.updateMatrixWorld()
  m.previous = lens.projectionMatrix.clone().multiply(lens.matrixWorldInverse).toArray()
}
