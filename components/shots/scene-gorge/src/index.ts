// 场景样板：地形、水面、天空、灯光、实体、相机由 assets/scene.json 描述。
// 构造器由宿主注入（ctx.scene3d，vendor/scene3d.min.js），组件不 import 能力包；
// 材质只写 token 名（在 scene.json 里），色值由主题在构造期解析，缺 token 直接报错。
//
// 资产路径写成字面量表：引用闭包 要求 required 资产在组件产物里出现（动态拼接的路径不算引用）。
const MODELS = {
  spire: 'assets/spire.model.json',
  boulder: 'assets/boulder.model.json'
}

export default {
  async mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.scene-gorge requires the three channel')
    if (!opts.scene3d || typeof opts.scene3d.buildScene !== 'function')
      throw new Error('shot.scene-gorge requires ctx.scene3d.buildScene (vendor/scene3d.min.js)')

    const doc = await fetch(opts.asset('assets/scene.json')).then((r) => r.json())
    const models = {}
    for (const name of Object.keys(MODELS)) {
      models[name] = await fetch(opts.asset(MODELS[name])).then((r) => r.json())
    }

    const checked = opts.scene3d.validateScene(doc)
    const window = {
      fromSeconds: opts.clock.instanceStartFrame / opts.fps,
      toSeconds: (opts.clock.instanceStartFrame + opts.frames) / opts.fps
    }
    const address = (objectId) => ({ instancePath: opts.instancePath, objectId, resultName: 'resource' })
    function bindInput(objectId, file, value) {
      const identity = address(objectId)
      const inputVersion = JSON.stringify(value)
      opts.domain.add(
        {
          identity,
          internal: true,
          inputVersion,
          cache: {
            seed: null,
            units: 'm',
            stepSeconds: null,
            assets: [{ id: file, digest: inputVersion }],
            solverVersion: 'gorge-input-v1'
          },
          dependencies: [],
          control: [],
          window,
          execution: { level: 'L0', prepare: () => value }
        },
        () => {}
      )
      return identity
    }
    const terrain = bindInput('terrain', 'assets/scene.json#terrain', doc.terrain ?? null)
    const modelNames = Object.keys(MODELS).sort()
    const definitions = modelNames.map((name) => bindInput('model-' + name, MODELS[name], models[name]))
    const { terrain: _terrain, camera: cameraInput, ...topology } = doc
    el.__pathFov = checked.camera.fov
    opts.domain.add(
      {
        identity: address('world'),
        internal: true,
        inputVersion: JSON.stringify({ ...topology, camera: cameraInput }),
        cache: {
          seed: null,
          units: 'm',
          stepSeconds: null,
          assets: [{ id: 'assets/scene.json#layout', digest: JSON.stringify(topology) }],
          solverVersion: 'gorge-world-v1'
        },
        dependencies: [terrain, ...definitions],
        control: [],
        window,
        execution: {
          level: 'L0',
          prepare([surface, ...parts]) {
            const modelDocs = Object.fromEntries(modelNames.map((name, index) => [name, parts[index]]))
            return opts.scene3d.buildScene(
              { ...topology, camera: cameraInput, ...(surface ? { terrain: surface } : {}) },
              { models: modelDocs, clock: opts.clock }
            )
          }
        }
      },
      (built) => {
        scene.add(built.root)
        if (built.root.userData.fog) scene.fog = built.root.userData.fog
        el.__scene = built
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
      }
    )
    opts.scene3d.camera.path(
      opts,
      {
        durationFrames: opts.frames,
        camera: { spec: checked.camera }
      },
      (pose) => {
        el.__pose = pose
      }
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
