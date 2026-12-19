// 场景样板：地形、水面、天空、灯光、实体、相机由 assets/scene.json 描述。
// 构造器由宿主注入（ctx.scene3d，vendor/scene3d.min.js），组件不 import 能力包；
// 材质只写 token 名（在 scene.json 里），色值由主题在构造期解析，缺 token 直接报错。
//
// The private producer declaration is consumed by the compiler and mounted by
// the host before this component samples or draws the scene.
export { default as sceneInputBinding } from './scene-inputs.json'

export default {
  mount(el, opts, built) {
    if (!built || !opts.camera) throw new Error('shot.scene-gorge requires a prepared Three scene')
    opts.scene3d.camera.path(opts, built, (pose) => {
      el.__pose = pose
    })
    opts.onBeforePaintFromView(({ position }) => built.sky.mesh.position.set(position.x, position.y, position.z))
    el.__scene = built
    el.__pathFov = built.camera.fov
    if (built.terrain) {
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
  },

  // 位姿与水面相位都只由 frameIndex 算出（DET-008）：乱序 seek 与顺序渲染同帧同画面。
  drawAt(ctx) {
    const built = ctx.el && ctx.el.__scene
    const camera = ctx.camera
    if (!built || !camera) return
    if (built.water) built.water.setFrame(ctx.clock)
    const pose = ctx.el.__pose
    camera.position.set(pose.position[0], pose.position[1], pose.position[2])
    camera.lookAt(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2])
    if ('roll' in pose && pose.roll) camera.rotateZ((pose.roll * Math.PI) / 180)
    // 天空球跟随相机：球心不在相机上时，远离球心的那一侧会被远裁剪面切掉
    const fov = ctx.el.__pathFov ?? camera.fov
    if (fov !== camera.fov) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
  }
}
