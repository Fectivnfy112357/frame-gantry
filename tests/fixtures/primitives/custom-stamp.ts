// 项目级自定义原语样例（夹具）：默认导出 { name, kind, fn }。
// 命名空间不得占用内置的 draw/composite/audio/det。
export default {
  name: 'sample.stamp',
  kind: 'draw',
  fn(seed) {
    const s = Number(seed) >>> 0
    return { r: (s * 2654435761 >>> 24) & 0xff, g: (s * 40503 >>> 24) & 0xff, b: (s * 2246822507 >>> 24) & 0xff }
  }
}
