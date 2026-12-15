type Reject = (field: string, reason: string) => never

export function partMarks(raw: unknown, reject: Reject) {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) return reject('marks', 'expected 1–8 surface marks')
  return raw.map((m, i) => {
    const path = 'marks/' + i
    if (
      !m ||
      typeof m !== 'object' ||
      Array.isArray(m) ||
      Object.keys(m).some((k) => !['start', 'end', 'from', 'to', 'width', 'gain'].includes(k))
    )
      return reject(path, 'expected start, end, from, to, width and gain')
    function coordinate(key: string, min: number, max: number, strict = false): number {
      const value = m[key]
      if (!Number.isFinite(value) || (strict ? value <= min : value < min) || value > max)
        return reject(path + '/' + key, 'coordinate out of range')
      return value
    }
    const start = coordinate('start', 0, 1)
    return {
      start,
      end: coordinate('end', start, 1, true),
      from: coordinate('from', -1, 1),
      to: coordinate('to', -1, 1),
      width: coordinate('width', 0, 1, true),
      gain: coordinate('gain', -1, 1)
    }
  })
}

// 有限扇区使用开曲线；整圈跨越起点时在末、首之间插值。
export function partProgression(raw: unknown, closed: boolean, reject: Reject) {
  if (raw === undefined) return () => ({ length: 1, width: 1, turn: 0 })
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 8)
    return reject('progression', 'expected 2–8 relative samples')
  const keys = raw.map((sample, index) => {
    const path = 'progression/' + index
    if (
      !sample ||
      typeof sample !== 'object' ||
      Array.isArray(sample) ||
      Object.keys(sample).some((key) => !['length', 'width', 'turn'].includes(key))
    )
      return reject(path, 'expected relative length, width or turn')
    function value(name: string, fallback: number, low: number, high: number) {
      const n = sample[name]
      if (n === undefined) return fallback
      if (typeof n !== 'number' || !Number.isFinite(n) || n < low || n > high)
        return reject(path + '/' + name, 'expected value in [' + low + ', ' + high + ']')
      return n
    }
    return { length: value('length', 1, 0.2, 2), width: value('width', 1, 0.2, 2), turn: value('turn', 0, -90, 90) }
  })
  return (t: number) => {
    const scaled = t * (closed ? keys.length : keys.length - 1)
    const i = Math.floor(scaled)
    const a = keys[i]!,
      b = keys[(i + 1) % keys.length]!
    const f = scaled - i
    return {
      length: a.length + (b.length - a.length) * f,
      width: a.width + (b.width - a.width) * f,
      turn: a.turn + (b.turn - a.turn) * f
    }
  }
}
