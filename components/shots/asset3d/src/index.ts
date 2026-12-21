// 3D 资产链路组件：真实 .glb 模型 + 真实贴图 + 真实 HDR 环境。
// 全部取用走 ctx.asset(logicalPath)（清单声明 → 编译器映射），组件不拼路径、不写绝对路径。
// 外观参数只能来自主题：材质走 opts.material(token)，灯光走 opts.light(kind)。
export default {
  // mount 是异步的：宿主必须等它落定才允许首帧
  async mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.asset3d requires the three channel')

    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    // 环境光照：HDR → PMREM → scene.environment（金属反射与柔和环境光）
    await opts.environment(opts.asset('assets/studio-sky.hdr'))

    const gltf = await opts.model(opts.asset('assets/knot-metal.glb'))
    const albedo = await opts.texture(opts.asset('assets/weave-albedo.png'), 'albedo')

    const root = gltf.scene
    root.traverse((node) => {
      if (!node || node.isMesh !== true) return
      node.castShadow = true
      node.receiveShadow = true
      const base = Array.isArray(node.material) ? node.material[0] : node.material
      if (!base) return
      const material = typeof base.clone === 'function' ? base.clone() : base
      material.map = albedo
      material.needsUpdate = true
      node.material = material
    })
    scene.add(root)

    // 地面与色环：颜色只从主题 token 来（不在源码里写字面色值）
    const ground = new three.Mesh(new three.PlaneGeometry(16, 16), opts.material('color.surface'))
    ground.receiveShadow = true
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -1.8
    scene.add(ground)

    // 自发光：受控可选档，值只接受主题颜色 token（这里用主题登记的 material.emissive）
    const ring = new three.Mesh(
      new three.TorusGeometry(2.0, 0.05, 12, 96),
      opts.material('color.accent', { emissive: 'material.emissive' })
    )
    ring.rotation.x = Math.PI / 2
    scene.add(ring)

    // 贴图槽：只接受受控加载器（opts.texture）返回的对象，组件不自己拼 URL、不自己设色彩空间
    const backdrop = new three.Mesh(new three.PlaneGeometry(3.2, 3.2), opts.material('color.text', { map: albedo }))
    backdrop.position.set(-2.6, 0.4, -1.4)
    scene.add(backdrop)

    el.__asset3d = { root, ring, camera }
  },

  // 运动由项目时钟的局部秒数算出，不保留跨帧累加状态。
  drawAt(ctx) {
    const st = ctx.el && ctx.el.__asset3d
    if (!st) return
    const spin = (ctx.clock.localFrame / ctx.clock.fps) * Math.PI
    st.root.rotation.y = spin
    st.root.rotation.z = spin * 0.4
    st.ring.rotation.z = spin * 0.6
    st.camera.position.set(Math.sin(spin) * 2.6, 1.2 + Math.sin(spin * 0.7) * 0.4, 5.2 - Math.cos(spin) * 1.2)
    st.camera.lookAt(0, 0, 0)
  }
}
