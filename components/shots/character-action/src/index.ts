// shot.character-action：角色动作（关节骨架的动作循环）。
// 与 shot.character 的分工：那一枚是静姿微动，这一枚是完整的动作循环（摆臂 / 抬腿 / 躯干前倾）。
// 每个关节角都由项目时钟的局部秒数求值，不累加、不读墙钟。
// 声明输入 label = 这次动作驱动哪个部件（arms / legs / torso / head）；未声明或未识别的值 = 全身循环。
const CYCLE_SECONDS = 2
const DRIVEN = {
  arm: 'arms',
  arms: 'arms',
  leg: 'legs',
  legs: 'legs',
  torso: 'torso',
  body: 'torso',
  head: 'head',
  all: 'all'
}

export default {
  mount(el: any, opts: any) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    const character = opts && opts.scene3d && opts.scene3d.character
    if (!three || !scene || !camera || !material || !character)
      throw new Error('shot.character-action requires the Three character channel')
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    const floor = new three.Mesh(new three.PlaneGeometry(16, 16), material('color.surface'))
    floor.receiveShadow = true
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -1.2
    scene.add(floor)

    const root = new three.Group()
    const torso = new three.Mesh(new three.BoxGeometry(0.62, 0.82, 0.34), material('color.accent'))
    torso.castShadow = true
    const head = new three.Mesh(new three.SphereGeometry(0.26, 20, 16), material('color.text'))
    head.position.y = 0.62
    head.castShadow = true
    const shoulderBar = new three.Mesh(new three.BoxGeometry(0.96, 0.14, 0.22), material('color.muted'))
    shoulderBar.position.y = 0.38
    shoulderBar.castShadow = true
    root.add(torso, head, shoulderBar)

    const arms = []
    for (let i = 0; i < 2; i++) {
      const joint = new three.Group()
      joint.position.set(i === 0 ? -0.48 : 0.48, 0.38, 0)
      const upper = new three.Mesh(new three.BoxGeometry(0.16, 0.6, 0.16), material('color.text'))
      upper.position.y = -0.3
      upper.castShadow = true
      joint.add(upper)
      root.add(joint)
      arms.push(joint)
    }
    const legs = []
    for (let i = 0; i < 2; i++) {
      const joint = new three.Group()
      joint.position.set(i === 0 ? -0.17 : 0.17, -0.41, 0)
      const thigh = new three.Mesh(new three.BoxGeometry(0.2, 0.72, 0.2), material('color.muted'))
      thigh.position.y = -0.36
      thigh.castShadow = true
      joint.add(thigh)
      root.add(joint)
      legs.push(joint)
    }
    const subject = new three.Group()
    subject.add(root)
    scene.add(subject)

    camera.position.set(0.3, 0.45, 3.4)
    camera.lookAt(0, -0.05, 0)

    // 声明输入只在 mount 读一次：label 指定本次驱动哪个部件（不识别就回到全身循环）
    const raw = opts && opts.slots && typeof opts.slots.label === 'string' ? opts.slots.label : ''
    const driven = DRIVEN[raw.trim().toLowerCase() as keyof typeof DRIVEN] ?? 'all'
    arms[0].rotation.z = -0.18
    arms[1].rotation.z = 0.18
    torso.rotation.x = 0.12
    const frameTime = opts.clock.validFrames / opts.clock.fps
    const phaseAt = (seconds: number) => (seconds / CYCLE_SECONDS) * Math.PI * 2
    const q = (x: number, y = 0, z = 0) => new three.Quaternion().setFromEuler(new three.Euler(x, y, z))
    const channels = {
      arms: ['shoulderL', 'shoulderR'],
      legs: ['thighL', 'thighR'],
      torso: ['chest'],
      head: ['head']
    }
    const actions = {
      arms: (swing: number) => ({ shoulderL: q(swing * 1.15, 0, -0.18), shoulderR: q(-swing * 1.15, 0, 0.18) }),
      legs: (swing: number) => ({ thighL: q(-swing * 0.62), thighR: q(swing * 0.62) }),
      torso: (swing: number) => ({ chest: q(0.12 + swing * 0.05) }),
      head: (swing: number) => ({ head: q(0, swing * 0.25) })
    }
    const apply = character.bindClips(
      'figure',
      {
        shoulderL: arms[0],
        shoulderR: arms[1],
        thighL: legs[0],
        thighR: legs[1],
        chest: torso,
        head
      },
      (Object.keys(channels) as Array<keyof typeof channels>)
        .filter((id) => driven === 'all' || driven === id)
        .map((id) => ({
          id,
          from: 0,
          to: frameTime,
          joints: channels[id],
          mode: 'override',
          weight: () => 1,
          sample: (seconds: number) => actions[id](Math.sin(phaseAt(seconds)))
        }))
    )
    el.__action = { root, apply, phaseAt, bounce: driven === 'all' || driven === 'torso' }
  },

  drawAt(ctx: any) {
    const st = ctx.el && ctx.el.__action
    if (!st) return
    const seconds = ctx.clock.localFrame / ctx.clock.fps
    st.apply(seconds)
    st.root.position.y = st.bounce ? Math.cos(st.phaseAt(seconds) * 2) * 0.06 : 0
  }
}
