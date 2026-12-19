// 场景样板：地形、水面、天空、灯光、实体、相机由 assets/scene.json 描述。
// 构造器由宿主注入（ctx.scene3d，vendor/scene3d.min.js），组件不 import 能力包；
// 材质只写 token 名（在 scene.json 里），色值由主题在构造期解析，缺 token 直接报错。
//
// 资产路径写成字面量表：引用闭包 要求 required 资产在组件产物里出现（动态拼接的路径不算引用）。
const MODELS = {
  boulder: 'assets/boulder.model.json'
}

export default {
  async mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.scene-dunes requires the three channel')
    if (!opts.scene3d || typeof opts.scene3d.buildScene !== 'function')
      throw new Error('shot.scene-dunes requires ctx.scene3d.buildScene (vendor/scene3d.min.js)')

    const doc = await fetch(opts.asset('assets/scene.json')).then((r) => r.json())
    const models = {}
    for (const name of Object.keys(MODELS)) {
      models[name] = await fetch(opts.asset(MODELS[name])).then((r) => r.json())
    }

    const built = opts.scene3d.buildScene(doc, { models, clock: opts.clock })
    scene.add(built.root)
    if (built.root.userData.fog) scene.fog = built.root.userData.fog

    // 留痕：按可查询三角面取地表位置；未命中为 null，不夹到地图边缘。
    if (built.terrain) {
      const blocks = built.terrain.splitForDisplay(28)
      console.info('__renderSdk:scene-terrain-blocks ' + JSON.stringify(blocks.ids))
      const fineViewRange = 32 // Shot tuning in meters, not a global solver threshold.
      let previousDetail
      opts.onBeforePaintFromView(({ position, clip }) => {
        const detail = JSON.stringify(blocks.updateDetail(position, fineViewRange, clip))
        if (detail !== previousDetail) console.info('__renderSdk:scene-terrain-detail ' + detail)
        previousDetail = detail
      })
      const bounds = new opts.three.Box3().setFromObject(built.terrain.mesh)
      const hits = built.terrain.raySurface(
        [0, bounds.max.y, 0],
        [0, -1, 0],
        Math.max(Number.MIN_VALUE, bounds.max.y - bounds.min.y)
      )
      console.info(
        '__renderSdk:scene-terrain ' +
          JSON.stringify({
            heights: built.terrain.heights.length,
            segments: built.terrain.segments,
            digest: built.terrain.digest,
            sample: hits[0]?.worldPoint[1] ?? null
          })
      )
    }
    console.info(
      '__renderSdk:scene ' +
        JSON.stringify({
          digest: built.digest,
          terrain: Boolean(built.terrain),
          water: Boolean(built.water),
          entities: built.entities.map((e) => e.id),
          camera: built.camera.spec.type,
          durationFrames: built.durationFrames
        })
    )
    opts.onBeforePaintFromView(({ position }) => built.sky.mesh.position.set(position.x, position.y, position.z))
    el.__scene = built
  },

  // 位姿与水面相位都只由 frameIndex 算出（DET-008）：乱序 seek 与顺序渲染同帧同画面。
  drawAt(ctx) {
    const built = ctx.el && ctx.el.__scene
    const camera = ctx.camera
    if (!built || !camera) return
    if (built.water) built.water.setFrame(ctx.clock)
    const pose = built.camera.poseAt(ctx.frameIndex)
    camera.position.set(pose.position[0], pose.position[1], pose.position[2])
    camera.lookAt(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2])
    if ('roll' in pose && pose.roll) camera.rotateZ((pose.roll * Math.PI) / 180)
    // 天空球跟随相机：球心不在相机上时，远离球心的那一侧会被远裁剪面切掉
    if (built.camera.fov !== camera.fov) {
      camera.fov = built.camera.fov
      camera.updateProjectionMatrix()
    }
  }
}
