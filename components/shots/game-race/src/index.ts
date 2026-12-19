// 三维游戏样板：一条 10 秒竞速片段。
//
// 结构：
//   mount  读场景描述（assets/scene.json，含 game 段）与两个模型描述 → scene3d.buildScene 构造场景，motion.vehicle 注册烘焙；
//          HUD 用 ctx.dom 声明成元素树
//   drawAt 逐帧查烘焙表：实体位姿、轮子自转、相机位姿、水面相位、HUD 读数
//
// 为什么 drawAt 里不推进一步物理：顺序渲染时状态恰好是对的，但独立 seek 第 100 帧时没有前 99 帧，
// 任意帧取回就会分叉。所以物理只在 mount 期烘焙一次，drawAt 是纯查表。
//
// 资产路径写成字面量表：引用闭包 要求 required 资产在组件产物里出现（动态拼接的路径不算引用）。
const ASSETS = {
  scene: 'assets/scene.json',
  kart: 'assets/kart.model.json',
  pylon: 'assets/pylon.model.json'
}

// HUD 走 DOM 覆盖层：读数 = 帧号的纯函数，排版交给 DOM 原子。
// 外观只写主题令牌：字面色值与数值型样式会被 主题审计判成 LINT-THEME-001/003。
function hudTree(dom) {
  dom.tree({
    id: 'gameHud',
    style: {
      x: 18,
      y: 10,
      font: 'type.family.body',
      background: 'color.surface',
      color: 'color.text',
      whiteSpace: 'nowrap'
    },
    children: [
      {
        id: 'row',
        children: [
          { id: 'speed', tag: 'strong', text: '0', style: { color: 'color.accent' } },
          { id: 'unit', tag: 'span', text: ' km/h', style: { color: 'color.muted' } }
        ]
      },
      { id: 'nitroLabel', text: 'NITRO', style: { color: 'color.muted' } },
      {
        id: 'nitroTrack',
        style: { w: 120, h: 4, background: 'color.muted' },
        children: [{ id: 'nitro', style: { w: '0%', h: 4, background: 'color.accent' } }]
      },
      { id: 'trackLabel', text: 'TRACK', style: { color: 'color.muted' } },
      {
        id: 'progressTrack',
        style: { w: 120, h: 4, background: 'color.muted' },
        children: [{ id: 'progress', style: { w: '0%', h: 4, background: 'color.accent' } }]
      }
    ]
  })
}

export default {
  async mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.game-race requires the three channel')
    if (!opts.scene3d || typeof opts.scene3d.buildScene !== 'function')
      throw new Error('shot.game-race requires ctx.scene3d.buildScene (vendor/scene3d.min.js)')
    // fps 的唯一来源是计划（宿主 ctx.fps）：烘焙的固定步长 dt = 1/fps，缺了就明确失败
    if (typeof opts.fps !== 'number' || !(opts.fps > 0))
      throw new Error('shot.game-race requires ctx.fps (the project fps) to bake at a fixed step')

    const doc = await fetch(opts.asset(ASSETS.scene)).then((r) => r.json())
    const models = {
      kart: await fetch(opts.asset(ASSETS.kart)).then((r) => r.json()),
      pylon: await fetch(opts.asset(ASSETS.pylon)).then((r) => r.json())
    }

    const built = opts.scene3d.buildScene(doc, { models, clock: opts.clock })
    if (!built.gameSpec) throw new Error('shot.game-race requires a game block in the scene doc')
    opts.onBeforePaintFromView(({ position }) => built.sky.mesh.position.set(position.x, position.y, position.z))
    scene.add(built.root)
    if (built.root.userData.fog) scene.fog = built.root.userData.fog

    const vehicleId = built.gameSpec.vehicle.entity
    const kart = built.entities.find((e) => e.id === vehicleId)
    if (!kart) throw new Error('shot.game-race: vehicle entity ' + vehicleId + ' was not built')
    // 轮子是模型节点：模型构造器把 node.id 写在对象名上（getObjectByName 能取到）
    const wheels = []
    for (const node of built.gameSpec.vehicle.wheelNodes) {
      const w = kart.object.getObjectByName(node)
      if (w) wheels.push(w)
    }

    if (!opts.dom) throw new Error('shot.game-race requires the dom channel for its HUD overlay')
    hudTree(opts.dom)
    if (!opts.dom.get('speed') || !opts.dom.get('nitro') || !opts.dom.get('progress'))
      throw new Error('shot.game-race: HUD overlay failed to mount')

    const race = (el.__race = { built, wheels, kart: kart.object })
    const adopt = (sample) => {
      if (!race.sample)
        console.info(
          '__renderSdk:scene-game ' +
            JSON.stringify({ digest: sample.digest, bytes: sample.bytes, terrainDigest: built.terrain?.digest })
        )
      race.sample = sample
    }
    if (opts.localVehiclePreview) {
      el.vehiclePreview = opts.scene3d.localVehicle(built, opts.clock, adopt)
    } else opts.scene3d.motion.vehicle(opts, built, adopt)
  },

  // 位姿、轮转、相机、水面相位与 HUD 全部只由 frameIndex 算出（DET-008）：
  // 乱序 seek 与顺序渲染同帧同画面；drawAt 不写任何跨帧变量。
  drawAt(ctx) {
    const race = ctx.el && ctx.el.__race
    if (!race) return
    const built = race.built
    const { root, spin, camera: cam, hud } = race.sample
    const camera = ctx.camera
    const f = ctx.frameIndex

    if (built.water) built.water.setFrame(ctx.clock)

    race.kart.position.fromArray(root.position)
    race.kart.quaternion.fromArray(root.quaternion)

    // 轮子自转：节点自带 rotation.z = π/2（轴沿 X），再叠一圈绕 X 的自转
    for (const w of race.wheels) w.rotation.x = spin

    // 相机：烘焙跟随轨与场景相机轨按 camera 事件切换
    const pose = cam.kind === 'chase' ? { position: cam.position, lookAt: cam.lookAt } : built.camera.poseAt(f)
    camera.position.set(pose.position[0], pose.position[1], pose.position[2])
    camera.lookAt(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2])
    if ('roll' in pose && pose.roll) camera.rotateZ((pose.roll * Math.PI) / 180)
    if (built.camera.fov !== camera.fov) {
      camera.fov = built.camera.fov
      camera.updateProjectionMatrix()
    }

    const dom = ctx.dom
    if (!dom) return
    const speed = dom.get('speed')
    if (speed) speed.set({ text: String(Math.round(hud.speedKmh)) })
    const nitro = dom.get('nitro')
    if (nitro) nitro.set({ w: (hud.nitro * 100).toFixed(1) + '%' })
    const progress = dom.get('progress')
    if (progress) progress.set({ w: (hud.progress * 100).toFixed(1) + '%' })
  }
}
