// shot.ink-landscape：水墨长卷镜头（纸色天幕 + 墨色山石 + 朱色旌旗 + 第三人称追随）。
// 引擎没有任何水墨/笔触材质：这里用「四色令牌 + 平涂墨块 + 纸色雾」逼近水獏的层次，
// 笔触本身的干湿浓淡、皴法与飞白做不到（记在缺口清单）。镜头是连续一镜到底的推轨，
// 场景沿 z 轴一次性排开，相机只沿 z 前进 —— 因此任意帧都能独立算出，不需要上一帧。
const SPEED = 0.245

function box(three, scene, mat, w, h, d, x, y, z, ry) {
  const m = new three.Mesh(new three.BoxGeometry(w, h, d), mat)
  m.position.set(x, y, z)
  if (ry) m.rotation.y = ry
  scene.add(m)
  return m
}

function peak(three, scene, mat, r, h, x, z, seg) {
  const m = new three.Mesh(new three.CylinderGeometry(r * 0.18, r, h, seg || 5, 1), mat)
  m.position.set(x, h / 2 - 0.4, z)
  scene.add(m)
  return m
}

/** 人形：躯干 + 头 + 四肢 + 长枪（朱色枪尖）。姿态由相位决定，纯函数。 */
function warrior(three, inkMat, accentMat, scale) {
  const root = new three.Group()
  const torso = new three.Mesh(new three.BoxGeometry(0.42, 0.62, 0.26), inkMat)
  torso.position.y = 0.72
  const head = new three.Mesh(new three.SphereGeometry(0.17, 12, 10), inkMat)
  head.position.y = 1.16
  root.add(torso, head)
  const arms = []
  const legs = []
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1
    const arm = new three.Group()
    arm.position.set(s * 0.26, 1.0, 0)
    const upper = new three.Mesh(new three.BoxGeometry(0.1, 0.44, 0.1), inkMat)
    upper.position.y = -0.22
    arm.add(upper)
    root.add(arm)
    arms.push(arm)
    const leg = new three.Group()
    leg.position.set(s * 0.13, 0.42, 0)
    const shin = new three.Mesh(new three.BoxGeometry(0.13, 0.56, 0.13), inkMat)
    shin.position.y = -0.28
    leg.add(shin)
    root.add(leg)
    legs.push(leg)
  }
  // 长枪：沿 -x 斜挑，枪尖独立上色
  const shaft = new three.Mesh(new three.BoxGeometry(0.055, 0.055, 2.9), inkMat)
  shaft.position.set(0.3, 0.95, -0.9)
  shaft.rotation.y = 0.18
  root.add(shaft)
  const tip = new three.Mesh(new three.ConeGeometry(0.075, 0.3, 6), accentMat)
  tip.position.set(0.42, 0.95, -2.32)
  tip.rotation.x = -Math.PI / 2
  root.add(tip)
  root.scale.setScalar(scale || 1)
  return { root, torso, head, arms, legs, spear: shaft }
}

/** 墨弧：环面的一段，砍击时张开（不是贴图，是真实几何）。 */
function arc(three, scene, mat) {
  const m = new three.Mesh(new three.TorusGeometry(1.5, 0.055, 6, 22, Math.PI * 0.75), mat)
  m.visible = false
  scene.add(m)
  return m
}

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.ink-landscape requires the three channel')

    const key = opts.light('key')
    opts.light('fill')
    opts.light('ambient')
    if (key && key.shadow) key.castShadow = false

    const inkMat = material('color.text')
    const accentMat = material('color.accent')
    const mutedMat = material('color.muted')
    if (!inkMat || !accentMat || !mutedMat) throw new Error('shot.ink-landscape theme tokens unresolved')
    // 纸色：只有 color.surface 同时充当「纸」与天幕
    const paperMat = material('color.surface')
    const paperColor = paperMat.color.clone()

    // 纸色雾：远景墨块化开成留白 —— 水墨空间感的主要来源
    scene.fog = new three.Fog(paperColor, 18, 96)

    // 不铺地面整板：水墨的「纸」就是留白本身。铺板会把纸色压成中灰，
    // 也让地平线出现一条本不存在的硬边（这是本次复刻发现的表现力缺口，记在缺口清单）。

    // 道：两侧墨色碎石与草簇，沿 z 等距排开（间距是常量，位置由序号算出）
    for (let i = 0; i < 150; i++) {
      const z = -4 - i * 6.2
      const side = i % 2 === 0 ? -1 : 1
      const w = 0.5 + (i % 5) * 0.22
      box(
        three,
        scene,
        i % 7 === 0 ? accentMat : inkMat,
        w,
        0.12 + (i % 3) * 0.08,
        0.5,
        side * (2.6 + (i % 4) * 0.5),
        0.08,
        z
      )
      if (i % 3 === 0) peak(three, scene, inkMat, 0.16, 0.7, side * (3.4 + (i % 3)), z - 1.2, 4)
    }

    // 近景框景：贴镜头两侧的低矮墨块，压住画面四角（水墨手卷的「框」）
    for (let i = 0; i < 40; i++) {
      const z = -6 - i * 22
      const side = i % 2 === 0 ? -1 : 1
      peak(three, scene, inkMat, 1.1 + (i % 3) * 0.5, 2.2 + (i % 4) * 1.1, side * (4.2 + (i % 3) * 1.6), z, 4)
    }

    // 两侧山体：高矮交替的石笋群（水墨里最典型的竖构图）
    for (let i = 0; i < 34; i++) {
      const z = -10 - i * 27
      const side = i % 2 === 0 ? -1 : 1
      const h = 7 + ((i * 7) % 11)
      peak(
        three,
        scene,
        i % 6 === 0 ? mutedMat : inkMat,
        2.4 + (i % 4) * 0.8,
        h,
        side * (9 + (i % 3) * 3),
        z,
        5 + (i % 3)
      )
      peak(three, scene, inkMat, 1.6 + (i % 3) * 0.5, h * 0.62, side * (5.6 + (i % 2) * 1.4), z + 6, 5)
    }

    // 关门（三座）：门柱 + 横梁 + 朱色旌旗
    const gates = [-34, -168, -236]
    for (const gz of gates) {
      for (let s = -1; s <= 1; s += 2) {
        box(three, scene, inkMat, 0.42, 5.4, 0.42, s * 4.2, 2.7, gz)
        box(three, scene, accentMat, 0.9, 2.6, 0.06, s * (4.2 - 1.1), 3.4, gz + 0.1)
      }
      box(three, scene, inkMat, 9.6, 0.4, 0.5, 0, 5.5, gz)
      box(three, scene, inkMat, 8.2, 0.26, 0.4, 0, 4.9, gz)
    }

    // 木桥（两处）：桥面 + 栏杆柱
    const bridges = [-104, -212]
    for (const bz of bridges) {
      // 桥面用纸色，板缝用墨线：水墨里的桥是「线」不是「块」
      box(three, scene, paperMat, 5.4, 0.24, 22, 0, 0.52, bz)
      for (let k = 0; k < 24; k++) {
        box(three, scene, inkMat, 5.4, 0.26, 0.1, 0, 0.53, bz + 10.5 - k * 0.9)
      }
      for (let k = 0; k < 12; k++) {
        const z = bz + 10 - k * 1.8
        for (let s = -1; s <= 1; s += 2) box(three, scene, inkMat, 0.16, 1.5, 0.16, s * 2.55, 1.3, z)
      }
    }

    // 战斗台：只留一圈墨点围出的石坪边界（不铺圆盘，保持纸底）
    const arenas = [-70, -190, -250]
    for (const az of arenas) {
      for (let k = 0; k < 20; k++) {
        const a = (k / 20) * Math.PI * 2
        box(three, scene, inkMat, 0.55 + (k % 3) * 0.12, 0.16, 0.4, Math.cos(a) * 8.6, 0.08, az + Math.sin(a) * 8.6, a)
      }
    }

    const hero = warrior(three, inkMat, accentMat, 1)
    scene.add(hero.root)

    // 敌手：沿路成组出现，相位错开
    const foes = []
    for (let i = 0; i < 22; i++) {
      const f = warrior(three, inkMat, accentMat, 0.86 + (i % 3) * 0.06)
      const group = Math.floor(i / 4)
      const angle = ((i % 4) / 4) * Math.PI * 2
      f.baseZ = arenas[group % arenas.length] - 1.5 + Math.cos(angle) * 2.4
      f.baseX = Math.sin(angle) * 2.4
      f.phase = i * 0.7
      f.root.position.set(f.baseX, 0, f.baseZ)
      f.root.rotation.y = Math.PI
      scene.add(f.root)
      foes.push(f)
    }

    // 墨弧与飞墨
    const arcs = []
    for (let i = 0; i < 5; i++) arcs.push(arc(three, scene, inkMat))
    const drops = []
    for (let i = 0; i < 26; i++) {
      const d = new three.Mesh(new three.SphereGeometry(0.05 + (i % 3) * 0.02, 6, 5), accentMat)
      d.visible = false
      scene.add(d)
      drops.push(d)
    }

    camera.position.set(0, 3.2, 7)
    camera.lookAt(0, 1.2, -3)
    el.__ink = {
      offset: typeof (opts && opts.slots && opts.slots.offset) === 'number' ? opts.slots.offset : 0,
      camera,
      hero,
      foes,
      arcs,
      drops,
      arenas
    }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__ink
    if (!st) return
    // offset：只用于「抽点取样」（先看某几秒的构图，而不必跑完整片）；渲染正式片时为 0
    const f = ctx.frameIndex + st.offset
    const camZ = -f * SPEED
    const cam = st.camera
    // 机位：低空追随，横向摇摆与起伏由帧号推
    cam.position.set(Math.sin(f * 0.017) * 0.62, 3.15 + Math.sin(f * 0.031) * 0.16, camZ + 7)
    cam.lookAt(Math.sin(f * 0.012) * 0.5, 1.2, camZ - 3)

    // 主角：始终在镜头前方 6 个单位，跑动 / 挥枪交替
    const hero = st.hero
    hero.root.position.set(Math.sin(f * 0.02) * 0.42, 0, camZ - 1.2)
    hero.root.rotation.y = Math.PI + Math.sin(f * 0.02) * 0.08
    const run = Math.sin(f * 0.22)
    hero.arms[0].rotation.x = run * 0.9
    hero.arms[1].rotation.x = -run * 0.9
    hero.legs[0].rotation.x = -run * 0.85
    hero.legs[1].rotation.x = run * 0.85
    hero.torso.rotation.x = 0.12
    hero.root.position.y = Math.abs(Math.sin(f * 0.22)) * 0.09
    // 挥枪：每 34 帧一次突刺
    const thrust = (f % 34) / 34
    hero.spear.rotation.x = thrust < 0.35 ? -0.35 * Math.sin((thrust / 0.35) * Math.PI) : 0

    // 敌手：按组靠近 → 交手中被击退
    for (let i = 0; i < st.foes.length; i++) {
      const fo = st.foes[i]
      const dist = Math.abs(fo.baseZ - camZ)
      const visible = dist < 46
      fo.root.visible = visible
      if (!visible) continue
      const beat = Math.sin(f * 0.1 + fo.phase) * 0.18
      fo.root.position.z = fo.baseZ + beat
      fo.root.position.x = fo.baseX + Math.cos(f * 0.08 + fo.phase) * 0.14
      fo.arms[0].rotation.x = Math.sin(f * 0.18 + fo.phase) * 1.1
      fo.arms[1].rotation.x = -Math.sin(f * 0.18 + fo.phase) * 1.1
      // 被击倒：每组第 3、4 人靠近后侧翻
      const knocked = (f + i * 13) % 220 < 26 && dist < 8
      fo.root.rotation.x = knocked ? Math.min(1.45, ((f + i * 13) % 220) * 0.09) : 0
    }

    // 墨弧：在最近竞技台附近循环张开
    for (let i = 0; i < st.arcs.length; i++) {
      const a = st.arcs[i]
      const arena = st.arenas[i % st.arenas.length]
      const near = camZ - arena
      const active = near > -22 && near < 6
      a.visible = active
      if (!active) continue
      const p = ((f + i * 9) % 44) / 44
      a.position.set(Math.sin(i * 2.1) * 1.6, 0.9 + p * 0.9, arena + Math.cos(i * 1.7) * 1.4)
      a.rotation.set(p * 2.4, i * 0.9, p * 3.1)
      a.scale.setScalar(0.55 + p * 0.85)
    }

    // 飞墨：击中时溅出的墨点
    for (let i = 0; i < st.drops.length; i++) {
      const d = st.drops[i]
      const cycle = (f + i * 7) % 70
      const arena = st.arenas[i % st.arenas.length]
      const near = camZ - arena
      const on = near > -16 && near < 2 && cycle < 22
      d.visible = on
      if (!on) continue
      const t = cycle / 22
      const ang = i * 1.7
      d.position.set(
        Math.cos(ang) * (0.6 + t * 3.4),
        1.0 + Math.sin(t * Math.PI) * 1.6,
        arena + Math.sin(ang) * (0.6 + t * 3.4)
      )
      d.scale.setScalar(1 - t * 0.6)
    }
  }
}
