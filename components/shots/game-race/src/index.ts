// P6 三维游戏样板：一条 10 秒竞速片段（设计 §6、§12.1「P6 三维游戏」）。
//
// 结构：
//   mount  读场景描述（assets/scene.json，含 game 段）与两个模型描述 → ctx.scene3d.buildScene 构造 + 烘焙
//   drawAt 逐帧查烘焙表：实体位姿、轮子自转、相机位姿、水面相位、HUD 读数
//
// 为什么 drawAt 里不推进一步物理：顺序渲染时状态恰好是对的，但独立 seek 第 100 帧时没有前 99 帧，
// 任意帧取回就会分叉（§6.2）。所以物理只在 mount 期烘焙一次，drawAt 是纯查表。
//
// 资产路径写成字面量表：G9 要求 required 资产在组件产物里出现（动态拼接的路径不算引用）。
const ASSETS = {
  scene: 'assets/scene.json',
  kart: 'assets/kart.model.json',
  pylon: 'assets/pylon.model.json'
}

// HUD 走 DOM 覆盖层（§6.10）：读数 = 帧号的纯函数，排版交给 DOM。
// 外观只写 var(--token)：字面色值与数值型样式会被 G29 的主题审计判成 LINT-THEME-001/003。
const HUD_HTML =
  '<div class="game-hud" style="position:absolute;left:18px;top:10px;font-family:var(--type-family-body);background:var(--color-surface);color:var(--color-text);white-space:nowrap">' +
  '<div class="game-hud-row"><strong class="game-hud-speed" style="color:var(--color-accent)">0</strong>' +
  '<span class="game-hud-unit" style="color:var(--color-muted)"> km/h</span></div>' +
  '<div class="game-hud-label" style="color:var(--color-muted)">NITRO</div>' +
  '<div style="width:120px;height:4px;background:var(--color-muted)">' +
  '<div class="game-hud-nitro" style="width:0%;height:4px;background:var(--color-accent)"></div></div>' +
  '<div class="game-hud-label" style="color:var(--color-muted)">TRACK</div>' +
  '<div style="width:120px;height:4px;background:var(--color-muted)">' +
  '<div class="game-hud-progress" style="width:0%;height:4px;background:var(--color-accent)"></div></div>' +
  '</div>'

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

    const built = opts.scene3d.buildScene(doc, { models, fps: opts.fps })
    if (!built.game) throw new Error('shot.game-race requires a game block in the scene doc')
    scene.add(built.root)
    if (built.root.userData.fog) scene.fog = built.root.userData.fog

    const vehicleId = built.game.spec.vehicle.entity
    const kart = built.entities.find((e) => e.id === vehicleId)
    if (!kart) throw new Error('shot.game-race: vehicle entity ' + vehicleId + ' was not built')
    // 轮子是模型节点：模型构造器把 node.id 写在对象名上（getObjectByName 能取到）
    const wheels = []
    for (const node of built.game.spec.vehicle.wheelNodes) {
      const w = kart.object.getObjectByName(node)
      if (w) wheels.push(w)
    }

    el.insertAdjacentHTML('beforeend', HUD_HTML)
    const hud = {
      speed: el.querySelector('.game-hud-speed'),
      nitro: el.querySelector('.game-hud-nitro'),
      progress: el.querySelector('.game-hud-progress')
    }
    if (!hud.speed || !hud.nitro || !hud.progress) throw new Error('shot.game-race: HUD overlay failed to mount')

    // 留痕（不进判据）：烘焙摘要把「同一输入两次烘焙是否一致」变成一次哈希比较；
    // 地形摘要证明物理读的是渲染网格那一份 heights（§6.5）。
    console.info(
      '__renderSdk:scene-game ' +
        JSON.stringify({
          digest: built.game.table.digest,
          mode: built.game.table.mode,
          stride: built.game.table.stride,
          framesStored: built.game.table.framesStored,
          durationFrames: built.game.table.durationFrames,
          entities: built.game.table.entityIds,
          overrides: built.game.table.overrides.length,
          terrainDigest: built.terrain ? built.terrain.digest : null
        })
    )
    console.info(
      '__renderSdk:scene-game-hud-samples ' +
        JSON.stringify([0, 60, 120, 180, 239].map((f) => built.game.table.hudAt(f)))
    )

    el.__race = { built, hud, wheels }
  },

  // 位姿、轮转、相机、水面相位与 HUD 全部只由 frameIndex 算出（DET-008）：
  // 乱序 seek 与顺序渲染同帧同画面；drawAt 不写任何跨帧变量。
  drawAt(ctx) {
    const race = ctx.el && ctx.el.__race
    if (!race) return
    const built = race.built
    const table = built.game.table
    const camera = ctx.camera
    const f = ctx.frameIndex

    if (built.water) built.water.setFrame(f)

    // 实体位姿：烘焙表里 rotation = [pitch, heading, roll]，因此 Euler order 用 YXZ
    for (const pose of table.poseAt(f)) {
      const e = built.entities.find((x) => x.id === pose.id)
      if (!e) continue
      e.object.position.set(pose.position[0], pose.position[1], pose.position[2])
      e.object.rotation.order = 'YXZ'
      e.object.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2])
    }

    // 轮子自转：节点自带 rotation.z = π/2（轴沿 X），再叠一圈绕 X 的自转
    const spin = table.wheelSpinAt(f)
    for (const w of race.wheels) w.rotation.x = spin

    // 相机：烘焙跟随轨（§6.7「一起烘焙」）与场景相机轨按 camera 事件切换
    const cam = table.cameraAt(f)
    const pose = cam.kind === 'chase' ? { position: cam.position, lookAt: cam.lookAt } : built.camera.poseAt(f)
    camera.position.set(pose.position[0], pose.position[1], pose.position[2])
    camera.lookAt(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2])
    built.sky.mesh.position.set(pose.position[0], pose.position[1], pose.position[2])
    if (built.camera.fov !== camera.fov) {
      camera.fov = built.camera.fov
      camera.updateProjectionMatrix()
    }

    const hud = table.hudAt(f)
    race.hud.speed.textContent = String(Math.round(hud.speedKmh))
    race.hud.nitro.style.width = (hud.nitro * 100).toFixed(1) + '%'
    race.hud.progress.style.width = (hud.progress * 100).toFixed(1) + '%'
  }
}
