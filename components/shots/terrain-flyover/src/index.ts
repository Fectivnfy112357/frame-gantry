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
    if (!three || !scene || !camera || !material) throw new Error('shot.terrain-flyover requires the three channel')
    opts.light('key')
    opts.light('fill')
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
        cells.push({ mesh: cell, baseZ: cell.position.z })
      }
    }

    camera.position.set(0, 1.35, 6.2)
    camera.lookAt(0, 0.2, -2)
    el.__flyover = { cells, camera }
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
    st.camera.position.y = 1.35 + bob
    st.camera.position.x = Math.sin(((seconds % 4) / 4) * Math.PI * 2) * 0.6
    st.camera.lookAt(0, 0.2, -2)
  }
}
