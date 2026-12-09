// shot.coast-flythrough：海岸城镇低空飞越（软件透视，单画布自绘）。
// 全部几何与配色都由程序推出：没有贴图、没有外部素材，也没有任何参考画面的像素。
// 相机沿一条关键帧轨迹推进（高空掠过海岸 → 贴水面 → 穿墙入城 → 拔高退出），
// 投影是标准针孔相机 + 地平线偏移；物体按 Z 从远到近绘制。
type RGB = [number, number, number]

function rgbOf(hex: unknown): RGB {
  const s = String(hex ?? '')
    .trim()
    .replace('#', '')
  const f =
    s.length === 3
      ? s
          .split('')
          .map((c) => c + c)
          .join('')
      : s
  const v = parseInt(f.slice(0, 6), 16) || 0
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function mixTo(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t))
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

function byte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
}

function ink8(c: RGB, alpha: number): string {
  return '#' + byte(c[0]) + byte(c[1]) + byte(c[2]) + byte(Math.max(0, Math.min(1, alpha)) * 255)
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function hash(n: number): number {
  const x = Math.sin(n * 127.1) * 43758.5453
  return x - Math.floor(x)
}

type Cam = { x: number; y: number; z: number; yaw: number; pitch: number }

const KEYS: Array<{ t: number; c: Cam }> = [
  { t: 0.0, c: { x: -30, y: 17, z: 88, yaw: 0.14, pitch: 0.19 } },
  { t: 0.18, c: { x: -14, y: 9, z: 62, yaw: 0.07, pitch: 0.1 } },
  { t: 0.36, c: { x: -3, y: 2.6, z: 34, yaw: 0.01, pitch: 0.01 } },
  { t: 0.54, c: { x: 0, y: 2.1, z: 8, yaw: 0.0, pitch: -0.03 } },
  { t: 0.72, c: { x: 1, y: 3.0, z: -16, yaw: -0.03, pitch: 0.0 } },
  { t: 0.86, c: { x: 4, y: 8.0, z: -26, yaw: -0.08, pitch: 0.06 } },
  { t: 1.0, c: { x: 16, y: 17, z: -34, yaw: -0.16, pitch: 0.17 } }
]

function camAt(t: number): Cam {
  for (let i = 1; i < KEYS.length; i++) {
    const a = KEYS[i - 1]
    const b = KEYS[i]
    if (!a || !b) continue
    if (t <= b.t) {
      const k = (t - a.t) / (b.t - a.t)
      const e = k * k * (3 - 2 * k)
      return {
        x: lerp(a.c.x, b.c.x, e),
        y: lerp(a.c.y, b.c.y, e),
        z: lerp(a.c.z, b.c.z, e),
        yaw: lerp(a.c.yaw, b.c.yaw, e),
        pitch: lerp(a.c.pitch, b.c.pitch, e)
      }
    }
  }
  const last = KEYS[KEYS.length - 1]
  return last ? last.c : { x: 0, y: 6, z: 20, yaw: 0, pitch: 0 }
}

export default {
  mount(el: HTMLElement) {
    const canvas = document.createElement('canvas')
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    el.appendChild(canvas)
    ;(el as unknown as Record<string, any>).__coast = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__coast
    if (!st) return
    const canvas = st.canvas as HTMLCanvasElement
    const g = st.g as CanvasRenderingContext2D | null
    if (!g) return
    const el = ctx.el as HTMLElement
    const w = el.clientWidth || 1920
    const h = el.clientHeight || 1080
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const s = ctx.slots || {}
    const theme = ctx.theme
    const span = typeof s.span === 'number' ? s.span : 387
    const local = (ctx.frameIndex as number) + (typeof s.phase === 'number' ? s.phase : 0)
    // 入退场：宿主在节点区间之外不再调用 drawAt，画面上会残留最后一帧（引擎没有实例卸载）。
    const _el = ctx.el as HTMLElement
    const _from = typeof s.fadeIn === 'number' ? s.fadeIn : -1e9
    const _to = typeof s.fadeOut === 'number' ? s.fadeOut : 1e9
    const _a = Math.max(0, Math.min(1, (local - _from) / 8, (_to - 1 - local) / 10))
    const _aText = _a.toFixed(3)
    if (_el.style.opacity !== _aText) _el.style.opacity = _aText
    if (_a <= 0) return
    const t = Math.max(0, Math.min(1, local / span))

    const sky = mixTo(rgbOf(theme['color.accent']), [255, 255, 255], 0.78)
    const skyDeep = mixTo(rgbOf(theme['color.muted']), [200, 220, 255], 0.42)
    const sea = mixTo(rgbOf(theme['color.muted']), [20, 90, 130], 0.55)
    const seaDeep = mixTo(sea, [0, 30, 60], 0.45)
    const land = mixTo(rgbOf(theme['color.muted']), [40, 90, 50], 0.5)
    const stone = mixTo(rgbOf(theme['color.surface']), [150, 140, 120], 0.45)
    const roof = mixTo(rgbOf(theme['color.accent']), [120, 40, 30], 0.55)
    const ink = rgbOf(theme['color.text'])
    const paper = rgbOf(theme['color.surface'])
    const sand = mixTo(rgbOf(theme['color.surface']), roof, 0.22)

    const cam = camAt(t)
    const f0 = 1180
    const cx = w * 0.5
    const horizon = h * 0.5 + cam.pitch * h

    const proj = (X: number, Y: number, Z: number): { x: number; y: number; s: number; z: number } | null => {
      const dx = X - cam.x
      const dz = Z - cam.z
      const cr = Math.cos(cam.yaw)
      const sr = Math.sin(cam.yaw)
      const rx = dx * cr - dz * sr
      // 前进方向是 -z：相机前方的物体 dz 为负，取反后 rz>0 才是「在画面前面」
      const rz = -(dx * sr + dz * cr)
      if (rz <= 0.8) return null
      return { x: cx + (rx * f0) / rz, y: horizon + ((cam.y - Y) * f0) / rz, s: f0 / rz, z: rz }
    }

    // 天空
    const skyGrad = g.createLinearGradient(0, 0, 0, Math.max(1, horizon))
    skyGrad.addColorStop(0, ink8(mixTo(skyDeep, [90, 130, 200], 0.3), 1))
    skyGrad.addColorStop(1, ink8(sky, 1))
    g.fillStyle = skyGrad
    g.fillRect(0, 0, w, Math.max(1, horizon))

    // 太阳：随相机朝向做视差
    const sunT = 0.5 - (cam.yaw - KEYS[0]!.c.yaw) * 0.6
    const sunX = w * sunT
    const sunY = horizon - h * 0.2
    const sunR = h * 0.28
    const sunGrad = g.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR)
    sunGrad.addColorStop(0, ink8(mixTo(paper, [255, 255, 255], 1), 0.85))
    sunGrad.addColorStop(0.12, ink8(sky, 0.6))
    sunGrad.addColorStop(1, ink8(sky, 0))
    g.fillStyle = sunGrad
    g.fillRect(sunX - sunR, sunY - sunR, sunR * 2, sunR * 2)

    // 远山：两条锯齿脊线
    for (let ridge = 0; ridge < 2; ridge++) {
      const baseY = horizon - h * (0.02 + ridge * 0.015)
      const amp = h * (0.2 - ridge * 0.07)
      const haze = 0.55 - ridge * 0.28
      g.beginPath()
      g.moveTo(-40, baseY + 6)
      for (let i = 0; i <= 26; i++) {
        const px = (w + 80) * (i / 26) - 40
        const nx = i / 26
        const peak = Math.abs(Math.sin(nx * 9.3 + ridge * 2.1)) * 0.55 + hash(i * 3.7 + ridge * 11) * 0.45
        const jitter = Math.sin((local / 90) * Math.PI * 2 + i) * 3
        g.lineTo(px, baseY - peak * amp + jitter)
      }
      g.lineTo(w + 40, baseY + 6)
      g.closePath()
      g.fillStyle = ink8(mixTo(skyDeep, mixTo(paper, [255, 255, 255], 0.4), 0.5), haze)
      g.fill()
    }

    // 海面
    const seaGrad = g.createLinearGradient(0, horizon, 0, h)
    seaGrad.addColorStop(0, ink8(mixTo(sea, sky, 0.35), 1))
    seaGrad.addColorStop(0.35, ink8(sea, 1))
    seaGrad.addColorStop(1, ink8(seaDeep, 1))
    g.fillStyle = seaGrad
    g.fillRect(0, Math.max(0, horizon), w, h - Math.max(0, horizon))

    // 海面高光带
    for (let i = 0; i < 26; i++) {
      const nz = 3 + i * 2.4
      const p = proj(sunT * 90 - 45 + Math.sin(local / 30 + i) * 2, -0.05, cam.z + nz)
      if (!p) continue
      const wid = p.s * (1.6 + (i % 4) * 0.7)
      g.fillStyle = ink8(mixTo(paper, [255, 255, 255], 0.6), 0.1 + ((i * 7) % 5) * 0.03)
      g.fillRect(p.x - wid / 2, p.y, wid, Math.max(1, p.s * 0.14))
    }

    type Item = { z: number; draw: () => void }
    const items: Item[] = []

    // 海岸与城墙：一段沿 X 的长墙 + 两座塔
    const wallZ = -13
    for (let i = -6; i < 6; i++) {
      const x0 = i * 7
      const x1 = x0 + 7
      if (x0 >= -7 && x0 < 7) continue
      const a = proj(x0, 3.4, wallZ)
      const b = proj(x1, 3.4, wallZ)
      const c = proj(x1, 0, wallZ)
      const d = proj(x0, 0, wallZ)
      if (!a || !b || !c || !d) continue
      const zc = (a.z + b.z) / 2
      items.push({
        z: zc,
        draw: () => {
          g.beginPath()
          g.moveTo(a.x, a.y)
          g.lineTo(b.x, b.y)
          g.lineTo(c.x, c.y)
          g.lineTo(d.x, d.y)
          g.closePath()
          g.fillStyle = ink8(mixTo(stone, sea, 0.18), 1)
          g.fill()
          g.fillStyle = ink8(mixTo(stone, ink, 0.18), 0.5)
          g.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.max(1, a.s * 0.1))
        }
      })
    }
    for (let side = 0; side < 2; side++) {
      const tz = wallZ
      const tx = side === 0 ? -8.5 : 8.5
      const a = proj(tx, 8.5, tz)
      const b = proj(tx, 0, tz)
      if (!a || !b) continue
      items.push({
        z: (a.z + b.z) / 2,
        draw: () => {
          const wHalf = a.s * 0.9
          g.fillStyle = ink8(mixTo(stone, ink, 0.12), 1)
          g.fillRect(a.x - wHalf, a.y, wHalf * 2, b.y - a.y)
          g.fillStyle = ink8(roof, 1)
          g.beginPath()
          g.moveTo(a.x - wHalf * 1.3, a.y)
          g.lineTo(a.x, a.y - wHalf * 1.1)
          g.lineTo(a.x + wHalf * 1.3, a.y)
          g.closePath()
          g.fill()
        }
      })
    }

    // 城内房子：按 Z 从远到近
    for (let i = 0; i < 35; i++) {
      const bx = -40 + (i % 7) * 11.5 + hash(i * 2.3) * 3
      const bz = wallZ - 3 - Math.floor(i / 7) * 11 - hash(i * 5.1) * 3
      const bh = 2.2 + hash(i * 7.7) * 2.6
      const bw = 2.6 + hash(i * 9.1) * 1.2
      const a = proj(bx, bh, bz)
      const b = proj(bx + bw, bh, bz)
      const c = proj(bx + bw, 0, bz)
      const d = proj(bx, 0, bz)
      if (!a || !b || !c || !d) continue
      const zc = (a.z + b.z) / 2
      items.push({
        z: zc,
        draw: () => {
          g.beginPath()
          g.moveTo(a.x, a.y)
          g.lineTo(b.x, b.y)
          g.lineTo(c.x, c.y)
          g.lineTo(d.x, d.y)
          g.closePath()
          g.fillStyle = ink8(mixTo(paper, mixTo(stone, ink, 0.2), 0.45), 1)
          g.fill()
          g.beginPath()
          g.moveTo(a.x, a.y)
          g.lineTo(b.x, b.y)
          g.lineTo((a.x + b.x) / 2, a.y - a.s * 1.15)
          g.closePath()
          g.fillStyle = ink8(mixTo(roof, [255, 255, 255], 0.04 + (i % 3) * 0.05), 1)
          g.fill()
          if (a.s > 12) {
            g.fillStyle = ink8(ink, 0.28)
            g.fillRect(
              a.x + (b.x - a.x) * 0.32,
              a.y + (c.y - a.y) * 0.4,
              Math.max(1, a.s * 0.16),
              Math.max(1, a.s * 0.3)
            )
          }
        }
      })
    }

    // 近岸地块（左侧悬崖 / 绿地）

    // 城内地面：一整块高出水面约 1.2 的地块，托住房子（否则房子像浮在水上）
    const groundNear = proj(-46, 1.2, wallZ - 2)
    const groundFarL = proj(-46, 1.2, wallZ - 58)
    const groundFarR = proj(46, 1.2, wallZ - 58)
    const groundNearR = proj(46, 1.2, wallZ - 2)
    if (groundNear && groundFarL && groundFarR && groundNearR) {
      items.push({
        z: 1e6,
        draw: () => {
          g.beginPath()
          g.moveTo(groundNear.x, groundNear.y)
          g.lineTo(groundFarL.x, groundFarL.y)
          g.lineTo(groundFarR.x, groundFarR.y)
          g.lineTo(groundNearR.x, groundNearR.y)
          g.closePath()
          g.fillStyle = ink8(mixTo(land, sand, 0.55), 1)
          g.fill()
        }
      })
    }

    items.sort((p, q) => q.z - p.z)
    for (const it of items) it.draw()

    // 船与尾迹（在相机前方一点，始终可见）
    const boatZ = cam.z - 5.4
    const boatX = cam.x + Math.sin(local / 60) * 0.9
    const bp = proj(boatX, 0.5, boatZ)
    if (bp) {
      const sc = bp.s
      g.fillStyle = ink8(mixTo(ink, [70, 60, 50], 0.5), 1)
      g.beginPath()
      g.moveTo(bp.x - sc * 0.5, bp.y)
      g.lineTo(bp.x + sc * 0.5, bp.y)
      g.lineTo(bp.x + sc * 0.34, bp.y + sc * 0.26)
      g.lineTo(bp.x - sc * 0.34, bp.y + sc * 0.26)
      g.closePath()
      g.fill()
      g.fillStyle = ink8(ink, 0.75)
      g.fillRect(bp.x - sc * 0.06, bp.y - sc * 0.42, sc * 0.12, sc * 0.42)
      g.beginPath()
      g.arc(bp.x, bp.y - sc * 0.5, sc * 0.11, Math.PI * 2, false)
      g.fill()

      // 双尾迹：两条从船尾向画面下方张开的亮线
      for (let side = -1; side <= 1; side += 2) {
        const tail = proj(boatX + side * 0.9, 0.1, boatZ + 3.4)
        if (!tail) continue
        g.beginPath()
        g.moveTo(bp.x + side * sc * 0.3, bp.y + sc * 0.24)
        g.lineTo(tail.x, tail.y)
        g.strokeStyle = ink8(mixTo(paper, [255, 255, 255], 0.8), 0.72)
        g.lineWidth = Math.max(1.4, sc * 0.06)
        g.stroke()
        for (let k = 1; k <= 5; k++) {
          const q = proj(boatX + side * (0.2 + k * 0.35), 0.1, boatZ + k * 0.6)
          if (!q) continue
          g.fillStyle = ink8(mixTo(paper, [255, 255, 255], 0.9), 0.5 - k * 0.06)
          g.beginPath()
          g.arc(q.x, q.y, Math.max(1.2, q.s * 0.05), Math.PI * 2, false)
          g.fill()
        }
      }
    }

    // 近景飞沫：贴着画面下缘的高速颗粒
    for (let i = 0; i < 26; i++) {
      const seed = i * 13.7
      const ph = (local * (0.03 + hash(seed) * 0.02) + hash(seed + 3)) % 1
      const px = ((hash(seed + 7) + ph * 0.7) % 1) * w
      const py = h * (0.72 + hash(seed + 11) * 0.3) - ph * h * 0.1
      const len = 30 + hash(seed + 13) * 90
      g.beginPath()
      g.moveTo(px, py)
      g.lineTo(px + len * 0.9, py - len * 0.16)
      g.strokeStyle = ink8(mixTo(paper, [255, 255, 255], 0.9), 0.16 + hash(seed + 17) * 0.2)
      g.lineWidth = 1.4 + hash(seed + 19) * 1.6
      g.stroke()
    }
  }
}
