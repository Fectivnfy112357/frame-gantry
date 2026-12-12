// shot.character-action：角色动作（关节骨架的动作循环）——批五「角色动作」那一档。
// 与 shot.character 的分工：那一枚是静姿微动，这一枚是完整的动作循环（摆臂 / 抬腿 / 躯干前倾）。
// 每个关节角都是 frameIndex 的正弦函数：循环长度写死在常量里，不累加、不读墙钟。
// 声明输入 label = 这次动作驱动哪个部件（arms / legs / torso / head）；未声明或未识别的值 = 全身循环。
const CYCLE = 48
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
    if (!three || !scene || !camera || !material) throw new Error('shot.character-action requires the three channel')
    opts.light('key')
    opts.light('fill')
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
    scene.add(root)

    camera.position.set(0.3, 0.45, 3.4)
    camera.lookAt(0, -0.05, 0)

    // 声明输入只在 mount 读一次：label 指定本次驱动哪个部件（不识别就回到全身循环）
    const raw = opts && opts.slots && typeof opts.slots.label === 'string' ? opts.slots.label : ''
    const driven = DRIVEN[raw.trim().toLowerCase() as keyof typeof DRIVEN] ?? 'all'
    el.__action = { root, torso, head, arms, legs, camera, driven }
  },

  drawAt(ctx: any) {
    const st = ctx.el && ctx.el.__action
    if (!st) return
    const t = ((ctx.frameIndex % CYCLE) / CYCLE) * Math.PI * 2
    const swing = Math.sin(t)
    const bounce = Math.cos(t * 2)
    const drive = st.driven
    // 只驱动 label 指定的那一组；未被驱动的部件每帧写回中立值（乱序 seek 也成立）
    const armSwing = drive === 'all' || drive === 'arms' ? swing : 0
    const legSwing = drive === 'all' || drive === 'legs' ? swing : 0
    const torsoBend = drive === 'all' || drive === 'torso' ? swing : 0
    const headTurn = drive === 'all' || drive === 'head' ? swing : 0
    st.arms[0].rotation.x = armSwing * 1.15
    st.arms[1].rotation.x = -armSwing * 1.15
    st.arms[0].rotation.z = -0.18
    st.arms[1].rotation.z = 0.18
    st.legs[0].rotation.x = -legSwing * 0.62
    st.legs[1].rotation.x = legSwing * 0.62
    st.root.position.y = (drive === 'all' || drive === 'torso' ? bounce : 0) * 0.06
    st.torso.rotation.x = 0.12 + torsoBend * 0.05
    st.head.rotation.y = headTurn * 0.25
    st.camera.position.z = 3.4 - Math.abs(swing) * 0.3
    st.camera.lookAt(0, -0.05, 0)
  }
}
