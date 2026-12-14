// 车站式泳馆。栈道、水池和跳台共享世界坐标；入水点来自指尖轨迹。
export default {
  mount(el, o) {
    const { three: T, scene, scene3d: k, fps } = o
    const frame = k.structure()
    const { box, beam, rail, stairs, place } = frame
    const steel = new T.MeshStandardMaterial({ color: o.material('color.muted').color })
    const trim = k.surface({ kind: 'metal', color: 'color.warning', wear: 0.12 })
    scene.fog = new T.FogExp2(o.material('color.text').color, 0.017)
    const wood = k.surface({ kind: 'wood', color: 'color.warning', scale: 3 })
    const stone = k.surface({ kind: 'stone', color: 'color.text' })
    const glass = k.surface({ kind: 'glass', color: 'color.surface' })
    const red = k.surface({ kind: 'cloth', color: 'color.danger' })
    const navy = k.surface({ kind: 'cloth', color: 'color.muted' })
    const skin = new T.MeshStandardMaterial({ color: o.material('color.success').color })
    const glow = new T.MeshBasicMaterial({ color: new T.Color(o.material('color.text').color).multiplyScalar(2) })
    const lamp = new T.SphereGeometry(0.1, 12, 8)
    const shade = new T.CylinderGeometry(0.07, 0.24, 0.12, 16)
    const arch = new T.TorusGeometry(0.79, 0.055, 6, 28, Math.PI)
    const key = o.light('key')
    key.position.set(-12, 9, 3)
    key.shadow.mapSize.set(2048, 2048)
    Object.assign(key.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 0.1, far: 42 })
    key.shadow.normalBias = 0.018
    for (const s of [-1, 1]) {
      box([s * 7.5, 0.16, -1], [3, 0.36, 29], stone)
      box([s * 8.6, 3.4, -1], [0.05, 6.2, 29], glass)
      box([s * 7.55, 3.5, -1], [2.5, 0.19, 29], wood)
      rail(
        [
          [s * 6.31, 3.6, -14],
          [s * 6.31, 3.6, 12]
        ],
        0.94,
        0.65,
        0.042,
        steel
      )
      for (let y = 1; y < 6; y += 0.8) box([s * 8.55, y, -1], [0.04, 0.025, 29], steel)
      for (let z = -14; z <= 13; z += 0.55) box([s * 8.54, 3.2, z], [0.04, 6.4, 0.024], steel)
      for (let x = 0.1; x < 8.6; x += 0.36) box([s * x, 8.4 - x * 0.28, -1], [0.035, 0.046, 29], steel)
      for (let z = -14; z < 14; z += 2.6) {
        box([s * 6, 3.38, z], [0.14, 6.76, 0.14], steel)
        for (const y of [1.4, 3.5, 5.27, 5.5, 6.52]) {
          box([s * 6, y, z], [0.24, 0.075, 0.24], trim)
        }
        for (const side of [-1, 1]) beam([s * 6, 5.2, z], [s * 6, 6.48, z + side * 1.24], [0.062, 0.055], steel)
        if (s === 1) {
          box([7.62, 1.68, z], [1.95, 2.76, 0.12], wood)
          box([7.62, 3.11, z], [1.95, 0.12, 2.6], stone)
          rail(
            [
              [6.68, 0.36, z],
              [6.68, 0.36, z + 2.45]
            ],
            0.82,
            0.36,
            0.04,
            wood
          )
        }
        box([s * 6, 0.68, z], [0.28, 1.4, 0.28], stone)
        beam([s * 8.6, 6, z], [0, 8.4, z], [0.1, 0.11], steel)
        beam([s * 6, 5.3, z], [s * 4.3, 7.19, z], [0.12, 0.12], steel)
        beam([s * 6, 5.7, z], [0, 6.8, z], [0.06, 0.07], steel)
        beam([s * 5, 6, z], [s * 4, 7.26, z], [0.065, 0.065], steel)
        if (s === 1) {
          box([0, 6.8, z], [0.03, 3.2, 0.03], steel)
          place(lamp, glow, [0, 5.2, z])
          place(shade, steel, [0, 5.32, z])
        }
      }
    }
    box([0, 3.6, -14], [18, 8, 0.35], stone)
    for (let x = -8; x <= 8; x += 2) {
      for (const y of [1.62, 4.75]) {
        box([x, y, -13.78], [1.65, 2.32, 0.08], steel)
        box([x, y, -13.69], [1.52, 2.23, 0.05], glass)
        for (const dx of [-0.46, 0, 0.46]) box([x + dx, y, -13.62], [0.03, 2.3, 0.045], stone)
        for (const dy of [-0.76, -0.32, 0.12, 0.56]) box([x, y + dy, -13.62], [1.58, 0.034, 0.04], stone)
        place(arch, trim, [x, y + 1.13, -13.64])
      }
    }
    box([0, 3.5, -12.9], [17, 0.18, 1.7], stone)
    rail(
      [
        [-8, 3.6, -12.1],
        [8, 3.6, -12.1]
      ],
      0.93,
      0.38,
      0.034,
      steel
    )
    for (const z of [4, -4, -11]) {
      box([0, 0.23, z + 0.62], [11.95, 0.24, 0.08], wood)
      for (const x of [-4, -1.42, 1.42, 4]) {
        box([x, 0.28, z + 0.68], [0.58, 0.055, 0.08], glow)
        beam([x - 0.7, -0.08, z + 0.66], [x - 0.25, 0.43, z + 0.66], [0.09, 0.11], wood)
        beam([x + 0.7, -0.08, z + 0.66], [x + 0.25, 0.43, z + 0.66], [0.09, 0.11], wood)
      }
      for (let i = 0; i < 66; i++) box([i * 0.18 - 5.85, 0.46, z], [0.174, 0.16, 1.22], wood)
      rail(
        [
          [-5.9, 0.54, z + 0.58],
          [5.9, 0.54, z + 0.58]
        ],
        0.82,
        0.88,
        0.04,
        steel
      )
      for (const x of [-5, -2, 2, 5]) box([x, 0.1, z], [0.27, 0.8, 1.2], wood)
    }
    stairs([-5, 0.34, -4.75], [-5, 2.58, -1.35], 0.92, 14, wood)
    for (const x of [-5.46, -4.54]) {
      rail(
        [
          [x, 0.34, -4.75],
          [x, 2.58, -1.35]
        ],
        0.84,
        0.62,
        0.045,
        steel
      )
      beam([x, 0, -1.35], [x, 2.6, -1.35], [0.14, 0.14], wood)
    }
    const launch = [-3.3, 2.58, -1.35]
    box([launch[0] - 1.12, launch[1] - 0.075, launch[2]], [2.5, 0.15, 0.96], wood)
    for (const z of [-1.76, -0.94]) {
      beam([-5, 0, z], [-3.7, 2.5, z], [0.15, 0.13], wood)
      beam([-5.6, 0.27, z], [-5.6, 2.72, z], [0.13, 0.13], wood)
      for (let i = 0; i < 10; i++) box([-5.3, 0.5 + i * 0.21, z], [0.64, 0.052, 0.1], wood)
    }
    scene.add(frame.build())
    const audience = k.crowd(
      Array.from({ length: 32 }, (_, i) => ({
        position:
          i >= 18
            ? i < 25
              ? [6.88, 3.6, -11 + (i - 18) * 2.1]
              : [-6 + (i - 25) * 1.93, 3.6, -12.72]
            : [-4.94 + (i % 6) * 1.74, 0.54, [4, -4, -11][Math.floor(i / 6)]],
        height: 1.46 + (i % 4) * 0.07,
        seed: i + 1,
        pose: i % 4 || i >= 18 ? 'stand' : 'walk',
        outfit: i % 3 ? navy : red,
        skin,
        ...(i % 4 || i >= 18
          ? {}
          : {
              speed: 0.38,
              path: [
                [0, 0, 0],
                [0.65, 0, 0.17],
                [1.35, 0, 0.08]
              ]
            })
      })).filter((_, i) => i !== 1 && i !== 2 && i !== 3 && i !== 6)
    )
    scene.add(audience.root)
    // 以髋为原点。关节采用局部旋转，伸展时指尖在 y=1.12。
    const rounded = new T.SphereGeometry(1, 10, 8)
    function athlete(suit) {
      const root = new T.Group()
      scene.add(root)
      function part(parent, mat, p, size) {
        const mesh = new T.Mesh(rounded, mat)
        mesh.position.set(...p)
        mesh.scale.set(...size)
        parent.add(mesh)
        return mesh
      }
      part(root, suit, [0, 0.22, 0], [0.142, 0.31, 0.195])
      part(root, skin, [0, 0.58, 0], [0.11, 0.16, 0.115])
      part(root, suit, [0, 0.655, 0], [0.115, 0.105, 0.118])
      const joints = [-1, 1].map((side) => {
        const arm = new T.Group(),
          leg = new T.Group()
        root.add(arm, leg)
        arm.position.set(0, 0.43, 0.17 * side)
        leg.position.set(0, 0.025, 0.084 * side)
        part(arm, skin, [0, 0.345, 0], [0.055, 0.345, 0.05])
        part(leg, suit, [0, -0.175, 0], [0.078, 0.205, 0.078])
        part(leg, skin, [0, -0.568, 0], [0.061, 0.31, 0.062])
        part(leg, skin, [0.06, -0.84, 0], [0.112, 0.045, 0.05])
        return { side, arm, leg }
      })
      return { root, joints }
    }
    const diver = athlete(red)
    const angle = (f) => -Math.PI * 0.88 * Math.min(1, Math.max(0, (f - 4) / 27))
    const trajectory = Array.from({ length: 50 }, (_, frame) => {
      const t = Math.max(0, frame - 4) / fps
      const x = launch[0] + 2.35 * t
      const y = launch[1] + 0.86 + 3.35 * t - 4.905 * t * t
      return { frame, position: [x - 1.12 * Math.sin(angle(frame)), y + 1.12 * Math.cos(angle(frame)), launch[2]] }
    })
    const dive = k.waterTrack('diver', 'pool', trajectory, 0, fps)
    const spray = k.spray(dive.entries, fps, 205, 0.012, stone)
    const mist = k.spray(dive.entries, fps, 67, 0.019, glass)
    scene.add(spray.root, mist.root)
    const swimmers = [
      [-3, 5.4],
      [1.5, 5.45],
      [3, 0.3],
      [-2, -8.5],
      [0.2, -9],
      [-0.64, 5],
      [4.1, -2.6]
    ].map(([x, z], i) => {
      const actor = athlete(i % 3 ? navy : red)
      actor.root.scale.setScalar(0.9)
      actor.root.rotation.set(0, -Math.PI * 0.5 + 0.19, -1.44, 'YXZ')
      const track = k.waterTrack(
        'lap' + i,
        'pool',
        [
          { frame: 0, position: [x, -0.04, z] },
          { frame: 71, position: [x + 0.42, -0.04, z + 2.14] }
        ],
        0,
        fps
      )
      return { actor, track, phase: i * 2.23 }
    })
    o.entityGroup({ id: 'laps', entities: swimmers.map(({ actor }, i) => ({ id: 'lap' + i, object: actor.root })) })
    const water = k.buildScene(
      {
        terrain: null,
        water: {
          level: 0,
          size: [12, 28],
          amplitude: 0.022,
          wavelength: 1.4,
          segments: 128,
          color: 'color.accent',
          reflection: { kind: 'planar', id: 'water' }
        },
        camera: { type: 'fixed', position: [-3, 5, 14.2], lookAt: [0, 2, -6], fov: 49 },
        sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.text', sun: { elevation: 32, azimuth: 25 } },
        entities: [],
        lights: [],
        timeline: { durationFrames: 72 }
      },
      {
        interactionGroup: 'laps',
        impacts: { entries: [...dive.entries, ...swimmers.flatMap((s) => s.track.wake(12, 0.2))], fps }
      }
    )
    scene.add(water.root)
    console.info('__renderSdk:contacts ' + JSON.stringify(dive.entries))
    el.sample = (f, t) => {
      audience.setTime(f / fps)
      const rotation = angle(f)
      const [x, y, z] = dive.at(f)
      diver.root.position.set(x + 1.12 * Math.sin(rotation), y - 1.12 * Math.cos(rotation), z)
      diver.root.rotation.z = rotation
      diver.root.visible = y > -2.5
      for (const { actor, track, phase } of swimmers) {
        actor.root.position.set(...track.at(f))
        const stroke = phase + (f / fps) * 4.6
        for (const { side, arm, leg } of actor.joints) {
          arm.rotation.z = stroke + (side > 0 ? Math.PI : 0)
          arm.rotation.x = side * 0.2
          leg.rotation.z = 0.23 * side * Math.sin(stroke * 2)
        }
      }
      mist.setFrame(f)
      spray.setFrame(f)
      water.water.setFrame(f)
      o.camera.position.set(-3 + t, 5 - t, 14.2 - 5 * t)
      o.camera.lookAt(0, 2, -6)
    }
  },
  drawAt({ el, frameIndex, frames }) {
    el.sample(frameIndex, frameIndex / Math.max(1, frames - 1))
  }
}
