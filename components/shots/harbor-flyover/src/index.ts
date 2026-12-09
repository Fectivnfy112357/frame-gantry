// shot.harbor-flyover：海港遗迹飞越（崖壁 + 渡槽 + 灯塔 + 巨像 + 舟船 + 水面）。
// 参考片是「白模 → 上色」的一镜到底：这里用每个网格的材质色在 72~150 帧之间从纸色插值到目标令牌色，
// 同一套几何先当白模再当彩模 —— 不换材质、不换镜头。
// 河道与相机都用 frameIndex 的纯函数表达（乱序 seek 与顺序渲染同帧同画面）。
const CLAY_END = 72
const COLOR_END = 150

function smooth(t) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.harbor-flyover requires the three channel')
    const key = opts.light('key')
    opts.light('fill')
    opts.light('ambient')
    if (key && key.shadow) key.castShadow = false

    const stone = material('color.surface')
    const shadow = material('color.text')
    const roof = material('color.accent')
    const water = material('color.muted')
    if (!stone || !shadow || !roof || !water) throw new Error('shot.harbor-flyover theme tokens unresolved')
    const clayColor = stone.color.clone()
    scene.fog = new three.Fog(clayColor, 60, 190)

    const parts = []
    function add(mesh, target) {
      mesh.castShadow = false
      mesh.receiveShadow = false
      scene.add(mesh)
      parts.push({ mat: mesh.material, target: target.color.clone() })
      return mesh
    }
    function put(geo, mat, x, y, z, rx, ry, rz) {
      const m = new three.Mesh(geo, mat)
      m.position.set(x, y, z)
      if (rx) m.rotation.x = rx
      if (ry) m.rotation.y = ry
      if (rz) m.rotation.z = rz
      return m
    }

    // 湾心：所有布局以 (0, -30) 为基准。尺度按「相机在圈内、崖壁在圈外 2 倍半径」定，
    // 第一版把崖壁放在 40 而相机轨道在 30，结果灯塔顶满画面 —— 这是取样帧才看出来的。
    const CZ = -30

    // 水面
    const pool = put(new three.PlaneGeometry(260, 300), water, 0, -1.6, CZ, -Math.PI / 2, 0, 0)
    add(pool, water)

    // 环抱的崖壁：外圈高、内圈低，正前与正后留缺口给渡槽与航道
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2
      if (Math.abs(Math.sin(a)) > 0.93) continue
      const r = 62 + (i % 4) * 8
      const h = 26 + (i % 5) * 9
      const cliff = put(
        new three.CylinderGeometry(r * 0.07, r * 0.11, h, 6, 1),
        stone,
        Math.cos(a) * r,
        h / 2 - 4,
        CZ + Math.sin(a) * r,
        0,
        a,
        0
      )
      add(cliff, stone)
      for (let k = 0; k < 3; k++) {
        const bush = put(
          new three.SphereGeometry(2 + (k % 2) * 1.2, 7, 5),
          shadow,
          Math.cos(a) * r + Math.cos(k * 2.1) * 5,
          h - 6,
          CZ + Math.sin(a) * r + Math.sin(k * 2.1) * 5
        )
        add(bush, shadow)
      }
    }

    // 渡槽：六孔石桥横跨湾口（桥墩 + 桥面 + 折线拱腹）
    const AQ_Z = CZ - 30
    for (let i = -3; i <= 3; i++) {
      add(put(new three.BoxGeometry(4, 17, 5), stone, i * 17, 5, AQ_Z), stone)
    }
    add(put(new three.BoxGeometry(112, 3, 7), stone, 0, 14, AQ_Z), stone)
    add(put(new three.BoxGeometry(112, 1.8, 8.4), roof, 0, 15.8, AQ_Z), roof)
    for (let i = -3; i < 3; i++) {
      for (let k = 0; k < 3; k++) {
        const t = (k + 0.5) / 3
        const bx = i * 17 + 8.5
        const ang = Math.PI * (0.2 + t * 0.6)
        add(
          put(
            new three.BoxGeometry(6.4, 1.1, 5),
            stone,
            bx + (t - 0.5) * 13 * Math.cos(ang),
            11.8 + Math.sin(ang) * 2,
            AQ_Z,
            0,
            0,
            -Math.cos(ang) * 0.55
          ),
          stone
        )
      }
    }

    // 灯塔：湾心小岛上的锥台塔身 + 灯室 + 火焰
    add(put(new three.CylinderGeometry(5, 6.4, 1.6, 16), stone, -16, -1, CZ + 8), stone)
    add(put(new three.CylinderGeometry(1.3, 2.8, 8, 10, 1), stone, -16, 4.4, CZ + 8), stone)
    add(put(new three.CylinderGeometry(1.8, 1.6, 1.8, 10, 1), shadow, -16, 9.4, CZ + 8), shadow)
    const flame = put(new three.SphereGeometry(0.9, 12, 10), roof, -16, 10.6, CZ + 8)
    flame.material = material('color.accent', { emissive: 'color.accent' }) || roof
    add(flame, roof)

    // 巨像：从崖壁里探出的头 + 肩 + 前伸的手臂
    const SX = 34
    const SZ = CZ - 6
    add(put(new three.SphereGeometry(8, 22, 18), stone, SX, 7, SZ), stone)
    add(put(new three.SphereGeometry(2.8, 12, 10), stone, SX - 3, 12.4, SZ + 4.6), stone)
    add(put(new three.BoxGeometry(17, 9, 13), stone, SX + 2, -0.4, SZ - 2), stone)
    const arm = put(new three.CylinderGeometry(1.9, 2.4, 18, 8, 1), stone, SX - 10.5, 3.4, SZ + 5)
    arm.rotation.set(0, 0.45, 1.2)
    add(arm, stone)
    for (let i = 0; i < 18; i++) {
      const a = i * 1.7
      add(
        put(
          new three.SphereGeometry(1.3 + (i % 3) * 0.5, 6, 5),
          shadow,
          SX + Math.cos(a) * 5.8,
          7 + Math.sin(a * 1.3) * 4.2,
          SZ + Math.sin(a) * 5.8
        ),
        shadow
      )
    }

    // 舟船：船体 + 帆，围绕水道缓慢漂移
    const boats = []
    for (let i = 0; i < 7; i++) {
      const hull = put(new three.BoxGeometry(2.6, 0.55, 1.1), shadow, 0, -1.2, 0)
      const sail = put(new three.PlaneGeometry(1.5, 2.2), stone, 0, 0.2, 0)
      const mast = put(new three.BoxGeometry(0.12, 2.4, 0.12), shadow, 0, 0.6, 0)
      const g = new three.Group()
      g.add(hull, sail, mast)
      scene.add(g)
      parts.push({ mat: hull.material, target: shadow.color.clone() })
      parts.push({ mat: sail.material, target: stone.color.clone() })
      parts.push({ mat: mast.material, target: shadow.color.clone() })
      boats.push({ g, phase: i * 0.9, radius: 6 + (i % 3) * 3.4 })
    }

    camera.position.set(0, 44, 22)
    camera.lookAt(0, 6, CZ - 8)
    el.__harbor = {
      offset: typeof (opts && opts.slots && opts.slots.offset) === 'number' ? opts.slots.offset : 0,
      camera,
      parts,
      clayColor,
      boats,
      flame
    }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__harbor
    if (!st) return
    // offset：只用于「抽点取样」（先看某几秒的构图，而不必跑完整片）；渲染正式片时为 0
    const f = ctx.frameIndex + st.offset
    const cam = st.camera

    // 白模 → 彩模：材质色在 72..150 帧之间插值（几何不变）
    const t = smooth((f - CLAY_END) / (COLOR_END - CLAY_END))
    for (const p of st.parts) {
      if (!p.mat || !p.mat.color) continue
      p.mat.color.copy(st.clayColor).lerp(p.target, t)
    }
    // 火焰：起色后才亮，亮度按帧闪
    if (st.flame && st.flame.material) {
      st.flame.visible = t > 0.4
      st.flame.scale.setScalar(0.85 + 0.25 * Math.abs(Math.sin(f * 0.21)) * t)
    }

    // 机位分三段：高空降入 → 环抱崖壁环绕 → 推向水面（始终在崖壁圈内）
    const CZ = -30
    const u = f / 758
    const a1 = smooth(u / 0.22)
    const a2 = smooth((u - 0.22) / 0.55)
    const a3 = smooth((u - 0.77) / 0.23)
    const orbit = -0.55 + a2 * 1.35 + a3 * 0.4
    const radius = 52 - a1 * 16 - a2 * 6 - a3 * 12
    const height = 44 - a1 * 26 - a2 * 8 - a3 * 6
    cam.position.set(Math.sin(orbit) * radius, height, CZ + Math.cos(orbit) * radius)
    cam.lookAt(Math.sin(orbit + 0.9) * 22, 6 - a2 * 1.5 - a3 * 2.5, CZ - 8)
    cam.rotation.z = Math.sin(f * 0.011) * 0.03

    // 舟船漂移
    for (let i = 0; i < st.boats.length; i++) {
      const b = st.boats[i]
      const ang = f * 0.0045 + b.phase
      b.g.position.set(
        Math.cos(ang) * (b.radius * 1.6),
        -1.1 + Math.sin(f * 0.05 + b.phase) * 0.08,
        -24 + Math.sin(ang) * b.radius * 1.4
      )
      b.g.rotation.y = -ang + Math.PI / 2
      b.g.rotation.z = Math.sin(f * 0.05 + b.phase) * 0.06
    }
  }
}
