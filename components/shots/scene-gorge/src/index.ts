// 场景样板：地形、水面、天空、灯光、实体、相机由 assets/scene.json 描述。
// 构造器由宿主注入（ctx.scene3d，vendor/scene3d.min.js），组件不 import 能力包；
// 材质只写 token 名（在 scene.json 里），色值由主题在构造期解析，缺 token 直接报错。
//
// The component's actual asset readers and the compiler use the same binding.
import SCENE_INPUTS from './scene-inputs.json'

export default {
  async mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.scene-gorge requires the three channel')
    if (!opts.scene3d || typeof opts.scene3d.buildScene !== 'function')
      throw new Error('shot.scene-gorge requires ctx.scene3d.buildScene (vendor/scene3d.min.js)')

    const doc = await fetch(opts.asset(SCENE_INPUTS.scene)).then((r) => r.json())
    const models = {
      spire: await fetch(opts.asset(SCENE_INPUTS.models.spire)).then((r) => r.json()),
      boulder: await fetch(opts.asset(SCENE_INPUTS.models.boulder)).then((r) => r.json())
    }

    const built = opts.scene3d.buildScene(doc, { models, clock: opts.clock })
    opts.scene3d.camera.path(opts, built, (pose) => {
      el.__pose = pose
    })
    scene.add(built.root)
    if (built.root.userData.fog) scene.fog = built.root.userData.fog
    el.__scene = built
    el.__pathFov = built.camera.fov
    if (built.terrain)
      console.info(
        '__renderSdk:scene-terrain ' +
          JSON.stringify({
            heights: built.terrain.heights.length,
            segments: built.terrain.segments,
            digest: built.terrain.digest,
            sample: built.terrain.heightAt(0, 0)
          })
      )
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
    // 天空球跟随相机：球心不在相机上时，远离球心的那一侧会被远裁剪面切掉
    built.sky.mesh.position.set(pose.position[0], pose.position[1], pose.position[2])
    const fov = ctx.el.__pathFov ?? camera.fov
    if (fov !== camera.fov) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
  }
}
