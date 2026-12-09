// shot.airscape：手绘风低空飞行（丘陵 + 花树 + 瀑布 + 鸟居 + 水面 + 双翼机）。
// 引擎没有任何「手绘/水彩」着色能力：这里用四色令牌平涂 + 泛光逼近厚涂的层次，
// 笔触边缘的抖线、颜色溢出与纸张吸水纹理做不到（记在缺口清单）。
// 世界沿 z 轴一次排开，相机与飞机一起沿 -z 前进，横滚由帧号的正弦决定。
const SPAN = 900
const SPEED = 0.62

function hill(three, scene, mat, x, y, z, rx, ry, rz, sx, sy, sz) {
  const m = new three.Mesh(new three.SphereGeometry(1, 14, 10), mat)
  m.position.set(x, y, z)
  m.scale.set(sx, sy, sz)
  if (rx) m.rotation.x = rx
  if (ry) m.rotation.y = ry
  if (rz) m.rotation.z = rz
  scene.add(m)
  return m
}

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.airscape requires the three channel')
    const key = opts.light('key')
    opts.light('fill')
    opts.light('ambient')
    if (key && key.shadow) key.castShadow = false

    const sky = material('color.surface')
    const foliage = material('color.muted')
    const accent = material('color.accent')
    const ink = material('color.text')
    if (!sky || !foliage || !accent || !ink) throw new Error('shot.airscape theme tokens unresolved')
    scene.fog = new three.Fog(sky.color.clone(), 90, 460)

    // 远山：一排半透明的淡丘（体量感靠层叠，不靠贴图）
    for (let i = 0; i < 14; i++) {
      const z = -60 - i * 62
      const side = i % 2 === 0 ? -1 : 1
      const m = hill(
        three,
        scene,
        sky,
        side * (34 + (i % 3) * 12),
        -6 + (i % 4) * 3,
        z,
        0,
        0,
        0,
        30,
        14 + (i % 3) * 6,
        26
      )
      m.material = sky
    }
    // 近处丘陵：三层不同高度，裹住航线
    for (let i = 0; i < 26; i++) {
      const z = -30 - i * 34
      const side = i % 2 === 0 ? -1 : 1
      hill(
        three,
        scene,
        foliage,
        side * (40 + (i % 4) * 12),
        -20 + (i % 3) * 2,
        z,
        0,
        i * 0.7,
        0,
        26 + (i % 3) * 8,
        14 + (i % 3) * 5,
        22
      )
      // 花树：密集成团的小球，朱色，长在坡顶外沿
      if (i % 2 === 1) {
        for (let k = 0; k < 7; k++) {
          const a = k * 1.4 + i
          hill(
            three,
            scene,
            accent,
            side * (34 + (i % 4) * 10) + Math.cos(a) * 3.4,
            -6 + (k % 3) * 1.6,
            z + Math.sin(a) * 3.4,
            0,
            0,
            0,
            2.4,
            1.9,
            2.4
          )
        }
      }
    }
    // 地面 / 水田：一整块纸色底板压低地平线
    const floor = new three.Mesh(new three.PlaneGeometry(240, SPAN), foliage)
    floor.rotation.x = -Math.PI / 2
    floor.position.set(0, -9.4, -SPAN / 2)
    scene.add(floor)

    // 水面：三处池，池边压深色土
    for (let i = 0; i < 5; i++) {
      const z = -90 - i * 130
      const pond = new three.Mesh(new three.CylinderGeometry(16 + (i % 3) * 4, 16 + (i % 3) * 4, 0.3, 18), sky)
      pond.position.set((i % 2 === 0 ? -1 : 1) * 22, -9.05, z)
      scene.add(pond)
    }

    // 鸟居：两根朱柱 + 上下两道横梁（第二根略短，形成笠木）
    const torii = function (x, z, s) {
      const g = new three.Group()
      const post = new three.BoxGeometry(0.7 * s, 9 * s, 0.7 * s)
      for (let k = -1; k <= 1; k += 2) {
        const p = new three.Mesh(post, accent)
        p.position.set(k * 3.1 * s, 4.5 * s, 0)
        g.add(p)
      }
      const top = new three.Mesh(new three.BoxGeometry(9.4 * s, 0.8 * s, 1.1 * s), accent)
      top.position.y = 9.2 * s
      const mid = new three.Mesh(new three.BoxGeometry(7.6 * s, 0.55 * s, 0.9 * s), accent)
      mid.position.y = 7.4 * s
      g.add(top, mid)
      g.position.set(x, -9, z)
      scene.add(g)
      return g
    }
    for (let i = 0; i < 7; i++) torii((i % 2 === 0 ? -1 : 1) * (9 + (i % 3) * 4), -70 - i * 105, 0.85 + (i % 3) * 0.25)

    // 塔：叠层塔身 + 出檐
    for (let t = 0; t < 3; t++) {
      const z = -180 - t * 210
      const x = (t % 2 === 0 ? -1 : 1) * 20
      for (let k = 0; k < 5; k++) {
        const body = new three.Mesh(new three.BoxGeometry(6 - k * 0.7, 2.6, 6 - k * 0.7), ink)
        body.position.set(x, -6 + k * 3.1, z)
        scene.add(body)
        const eave = new three.Mesh(new three.BoxGeometry(8 - k * 0.7, 0.5, 8 - k * 0.7), sky)
        eave.position.set(x, -4.7 + k * 3.1, z)
        scene.add(eave)
      }
    }

    // 瀑布：一道竖直纸色长条 + 落点泡沫
    for (let i = 0; i < 3; i++) {
      const z = -140 - i * 190
      const x = (i % 2 === 0 ? 1 : -1) * 26
      const fall = new three.Mesh(new three.BoxGeometry(4.5, 26, 1.2), sky)
      fall.position.set(x, 4, z)
      scene.add(fall)
      for (let k = 0; k < 6; k++) {
        const foam = new three.Mesh(new three.SphereGeometry(1.5 + (k % 3) * 0.6, 8, 6), sky)
        foam.position.set(x + Math.cos(k * 2.2) * 3, -8.4, z + Math.sin(k * 2.2) * 2)
        scene.add(foam)
      }
    }

    // 双翼机：机身 + 上下翼 + 翼间支柱 + 起落架 + 尾翼 + 螺旋桨 + 飞行员 + 围巾
    const plane = new three.Group()
    const box3 = function (w, h, d, mat, x, y, z) {
      const m = new three.Mesh(new three.BoxGeometry(w, h, d), mat)
      m.position.set(x, y, z)
      plane.add(m)
      return m
    }
    box3(1.35, 1.15, 5.6, accent, 0, 0, 0)
    box3(8.6, 0.24, 1.7, sky, 0, 1.0, -0.3)
    box3(7.2, 0.22, 1.6, sky, 0, -0.72, -0.2)
    for (let s = -1; s <= 1; s += 2) {
      box3(0.14, 1.8, 0.14, ink, s * 3.1, 0.14, -0.3)
      box3(0.14, 1.8, 0.14, ink, s * 1.7, 0.14, -0.3)
      const wheel = new three.Mesh(new three.CylinderGeometry(0.42, 0.42, 0.2, 10), ink)
      wheel.position.set(s * 0.9, -1.5, 0.5)
      wheel.rotation.z = Math.PI / 2
      plane.add(wheel)
      box3(0.12, 1.0, 0.12, ink, s * 0.9, -0.95, 0.5)
    }
    box3(2.7, 0.2, 1.1, sky, 0, 0.25, 2.6)
    box3(0.2, 1.2, 1.0, accent, 0, 0.8, 2.6)
    const cowl = new three.Mesh(new three.CylinderGeometry(0.72, 0.72, 0.7, 12), ink)
    cowl.position.set(0, 0, -2.9)
    cowl.rotation.x = Math.PI / 2
    plane.add(cowl)
    const prop = new three.Mesh(new three.BoxGeometry(4.6, 0.16, 0.1), ink)
    prop.position.set(0, 0, -3.25)
    plane.add(prop)
    const pilot = new three.Mesh(new three.SphereGeometry(0.52, 12, 10), sky)
    pilot.position.set(0, 0.9, 0.6)
    plane.add(pilot)
    box3(0.9, 0.18, 0.34, ink, 0, 1.02, 1.0)
    const scarf = new three.Mesh(new three.BoxGeometry(0.44, 0.14, 1.9), accent)
    scarf.position.set(0, 0.8, 1.8)
    plane.add(scarf)
    plane.scale.setScalar(0.92)
    scene.add(plane)

    // 太阳：自发光球，泛光档取主题 post.bloom.*
    const sun = new three.Mesh(
      new three.SphereGeometry(6, 16, 12),
      material('color.surface', { emissive: 'color.surface' }) || sky
    )
    sun.position.set(40, 30, -420)
    scene.add(sun)

    camera.position.set(0, 3.2, 9)
    camera.lookAt(0, 1, -6)
    el.__air = {
      offset: typeof (opts && opts.slots && opts.slots.offset) === 'number' ? opts.slots.offset : 0,
      camera,
      plane,
      prop,
      sun
    }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__air
    if (!st) return
    // offset：只用于「抽点取样」（先看某几秒的构图，而不必跑完整片）；渲染正式片时为 0
    const f = ctx.frameIndex + st.offset
    const camZ = -f * SPEED
    const bank = Math.sin(f * 0.012) * 0.42 + Math.sin(f * 0.037) * 0.12
    const climb = Math.sin(f * 0.008) * 1.6

    // 机身：在相机前方固定距离，姿态由帧号推
    const p = st.plane
    p.position.set(Math.sin(f * 0.009) * 1.2, 3.2 + climb + Math.sin(f * 0.06) * 0.12, camZ - 15)
    p.rotation.set(Math.sin(f * 0.03) * 0.04, bank * 0.5, bank)
    // 螺旋桨高速旋转（每帧转过 1.4 弧度，帧间必然不同）
    st.prop.rotation.z = f * 1.4

    st.camera.position.set(
      Math.sin(f * 0.009) * 1.2 + Math.sin(bank) * 2.4,
      9.4 + climb + Math.sin(f * 0.06) * 0.24,
      camZ + 4.2
    )
    st.camera.lookAt(Math.sin(f * 0.009) * 1.2, 3.4 + climb, camZ - 26)
    st.camera.rotation.z = bank * 0.55

    st.sun.position.set(38 + Math.sin(f * 0.004) * 6, 28, camZ - 420)
  }
}
