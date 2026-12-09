/**
 * 几何摘要（设计 §4.6「两次构造哈希一致」的唯一观测手段）。
 *
 * 纯 JS 的 FNV-1a：不用 node:crypto —— 这份代码也会被打进 vendor，在页面里跑；
 * 它不是密码学哈希，只用来比较「同一文档两次构造的几何是否同形」。
 *
 * 取数口径：按遍历顺序（构造顺序即顶点顺序）拼接每个 Mesh 的
 * position 顶点、index 索引；InstancedMesh 另加 instanceMatrix。
 * 因此「同一版本的构造器产出稳定顶点顺序」是这条摘要成立的前提。
 */
const FN_OFFSET = 0x811c9dc5
const FN_PRIME = 0x01000193

function fnv1a(bytes: Uint8Array, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i] as number
    h = Math.imul(h, FN_PRIME) >>> 0
  }
  return h >>> 0
}

function hex8(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0')
}

/**
 * 一段数据的字节视图。float 类型必须按 IEEE754 位模式取字节：
 * 用 setUint32(小数) 会把它截断成整数，1.2 与 1.0 就会撞成同一个摘要（实测踩过）。
 */
function floatBytes(numbers: ArrayLike<number>): Uint8Array {
  const typed = new Float32Array(numbers.length)
  for (let i = 0; i < numbers.length; i++) typed[i] = numbers[i] as number
  return new Uint8Array(typed.buffer)
}

function uintBytes(numbers: ArrayLike<number>): Uint8Array {
  const typed = new Uint32Array(numbers.length)
  for (let i = 0; i < numbers.length; i++) typed[i] = numbers[i] as number
  return new Uint8Array(typed.buffer)
}

export interface DigestableObject {
  isMesh?: boolean
  isInstancedMesh?: boolean
  geometry?: {
    attributes?: Record<string, { array?: ArrayLike<number> }>
    index?: { array?: ArrayLike<number> } | null
  }
  instanceMatrix?: { array?: ArrayLike<number> }
  children?: DigestableObject[]
}

export function geometryDigest(root: DigestableObject): string {
  const parts: Uint8Array[] = []
  const visit = (obj: DigestableObject) => {
    if (obj.isMesh) {
      const pos = obj.geometry?.attributes?.position?.array
      if (pos) {
        parts.push(new Uint8Array([1]))
        parts.push(uintBytes([pos.length]))
        parts.push(floatBytes(pos))
      }
      const idx = obj.geometry?.index?.array
      if (idx) {
        parts.push(new Uint8Array([2]))
        parts.push(uintBytes([idx.length]))
        parts.push(uintBytes(idx))
      }
      if (obj.isInstancedMesh && obj.instanceMatrix?.array) {
        const m = obj.instanceMatrix.array
        parts.push(new Uint8Array([3]))
        parts.push(uintBytes([m.length]))
        parts.push(floatBytes(m))
      }
    }
    for (const c of obj.children ?? []) visit(c)
  }
  visit(root)
  let a = FN_OFFSET
  let b = FN_OFFSET ^ 0x9e3779b9
  for (const part of parts) {
    a = fnv1a(part, a)
    b = fnv1a(part, b)
  }
  const count = parts.length
  return hex8(a) + hex8(b) + String(count).padStart(4, '0')
}
