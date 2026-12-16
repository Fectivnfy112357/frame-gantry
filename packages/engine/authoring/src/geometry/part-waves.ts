type Pair = [number, number]
type Reject = (path: string, reason: string) => never

// 承托空间的高度场与解析偏导必须共用同一相位，供轮廓、逆投影和附着同时查询。
export function surfaceWaves(raw: unknown, size: number, reject: Reject) {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || !raw.length || raw.length > 6) return reject('surfaceWaves', 'expected 1–6 waves')
  const terms = raw.map((w, i) => {
    const path = 'surfaceWaves/' + i
    if (
      !w ||
      typeof w !== 'object' ||
      Array.isArray(w) ||
      Object.keys(w).some((k) => !['height', 'period', 'angle', 'phase'].includes(k))
    )
      return reject(path, 'expected height, period, angle and optional phase')
    function value(key: string, min: number, max: number, fallback?: number): number {
      const v = w[key] === undefined ? fallback : w[key]
      if (!Number.isFinite(v) || v < min || v > max) return reject(path + '/' + key, 'wave value out of range')
      return v
    }
    const theta = (value('angle', -360, 360) * Math.PI) / 180
    const frequency = (2 * Math.PI) / (size * value('period', 0.04, 4))
    return {
      x: frequency * Math.cos(theta),
      y: frequency * Math.sin(theta),
      amp: size * value('height', -0.15, 0.15),
      phase: (value('phase', -360, 360, 0) * Math.PI) / 180
    }
  })
  return {
    identity: terms.map(({ x, y, amp, phase }) => [x, y, amp, phase]),
    slopeY: terms.reduce((sum, t) => sum + Math.abs(t.amp * t.y), 0),
    add(x: number, y: number, height: number, dx: number, dy: number): [number, number, number] {
      for (const t of terms) {
        const phase = t.x * x + t.y * y + t.phase
        const slope = t.amp * Math.cos(phase)
        height += t.amp * Math.sin(phase)
        dx += slope * t.x
        dy += slope * t.y
      }
      return [height, dx, dy]
    },
    // 按各波沿线段的二阶导数上界细分，防止长边跨过波峰却只投影两个端点。
    project(points: Pair[], screen: (x: number, y: number) => Pair, sn: number) {
      const out: Pair[] = []
      for (const [i, [x, y]] of points.entries()) {
        const [bx, by] = points[(i + 1) % points.length]!
        const dx = bx - x,
          dy = by - y
        let curvature = 0
        for (const t of terms) curvature += Math.abs(t.amp * sn) * (t.x * dx + t.y * dy) ** 2
        const steps = Math.max(1, Math.ceil(Math.sqrt(curvature)))
        if (out.length + steps > 4096) return reject('surfaceWaves', 'projected outline exceeds subdivision budget')
        for (let j = 0; j < steps; j++) out.push(screen(x + dx * (j / steps), y + dy * (j / steps)))
      }
      return out
    }
  }
}
