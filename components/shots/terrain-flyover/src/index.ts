// shot.terrain-flyover：地形飞越（高度场 + 低空推进）——三维镜头那一档的「地形 + 飞越」。
// 高度由格号求值；每格沿 z 的平移按局部秒数和速度取模，不依赖上一帧。
const GRID = 9
const SPAN = 20
const SPEED = 2.16

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    const spatial = opts && opts.scene3d
    if (!three || !scene || !camera || !material || !spatial)
      throw new Error('shot.terrain-flyover requires the three channel')
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    // 天幕：一整块背板，避免画面以外露黑
    const sky = new three.Mesh(new three.PlaneGeometry(60, 30), material('color.muted'))
    sky.position.set(0, 4, -SPAN)
    scene.add(sky)

    const cells = []
    for (let ix = 0; ix < GRID; ix++) {
      for (let iz = 0; iz < GRID; iz++) {
        const h = 0.4 + Math.abs(Math.sin(ix * 0.9) * Math.cos(iz * 0.7)) * 1.9
        const cell = new three.Mesh(
          new three.BoxGeometry(SPAN / GRID - 0.1, h, SPAN / GRID - 0.1),
          material('color.muted')
        )
        cell.position.set((ix - (GRID - 1) / 2) * (SPAN / GRID), h / 2 - 1.1, iz * (SPAN / GRID) - SPAN * 0.6)
        cell.receiveShadow = true
        cell.castShadow = true
        scene.add(cell)
        cells.push({ mesh: cell, baseZ: cell.position.z, surfaceId: 'cell-' + (ix * GRID + iz) })
      }
    }

    // A conservative clearance envelope stays valid as cells translate along Z.
    // Sample the actual cell tops at mount, not the procedural height formula.
    const ground = spatial.geom.query(cells.map(({ mesh, surfaceId }) => ({ mesh, surfaceId })))
    const envelope = Math.max(
      ...cells.map(({ mesh, surfaceId }) => {
        mesh.updateWorldMatrix(true, false)
        const x = mesh.matrixWorld.elements[12]
        const y = mesh.matrixWorld.elements[13]
        const z = mesh.matrixWorld.elements[14]
        const [hit] = ground.ray({ origin: [x, y + 10, z], direction: [0, -1, 0], maxDistance: 20 }, surfaceId)
        if (!hit) throw new Error('E_FLYOVER_CLEARANCE: ' + surfaceId)
        return hit.worldPoint[1]
      })
    )
    const clearance = Math.max(1.35, envelope + 0.35)
    camera.position.set(0, clearance, 6.2)
    camera.lookAt(0, 0.2, -2)
    el.__flyover = { cells, camera, clearance }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__flyover
    if (!st) return
    const seconds = ctx.clock.localFrame / ctx.clock.fps
    // 每格沿 z 前进：位置 = 初值 + 局部秒数 × 速度，取模回到起点
    for (let i = 0; i < st.cells.length; i++) {
      const c = st.cells[i]
      const z = ((((c.baseZ + seconds * SPEED) % SPAN) + SPAN) % SPAN) - SPAN * 0.6
      c.mesh.position.z = z
    }
    const bob = Math.sin(((seconds % 2) / 2) * Math.PI * 2) * 0.12
    st.camera.position.y = st.clearance + bob
    st.camera.position.x = Math.sin(((seconds % 4) / 4) * Math.PI * 2) * 0.6
    st.camera.lookAt(0, 0.2, -2)
  }
}
