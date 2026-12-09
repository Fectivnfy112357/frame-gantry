// dataviz.relation-graph：关系图（节点 + 边 + 沿边流动的包）——流程与关系表达的通用件。
// 节点坐标是几何常量；活跃边按帧轮转，包在活跃边上按帧内进度插值。
// 采样区在右上角 60x40：图压在 x<236，右边界安全。
const NODES = [
  { x: 40, y: 46 },
  { x: 104, y: 22 },
  { x: 104, y: 92 },
  { x: 168, y: 58 },
  { x: 208, y: 108 }
]
const EDGES = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 3],
  [3, 4]
]

export default {
  mount(el) {
    let edges = ''
    for (let i = 0; i < EDGES.length; i++) {
      const a = NODES[EDGES[i][0]]
      const b = NODES[EDGES[i][1]]
      edges +=
        '<line class="edge" data-e="' +
        i +
        '" x1="' +
        a.x +
        '" y1="' +
        a.y +
        '" x2="' +
        b.x +
        '" y2="' +
        b.y +
        '"' +
        ' style="stroke:var(--color-muted)" stroke-width="1"></line>'
    }
    let nodes = ''
    for (let i = 0; i < NODES.length; i++) {
      nodes +=
        '<circle class="node" data-n="' +
        i +
        '" cx="' +
        NODES[i].x +
        '" cy="' +
        NODES[i].y +
        '" r="9"' +
        ' style="fill:var(--color-surface);stroke:var(--color-text)" stroke-width="1"></circle>'
    }
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<svg class="graph" width="236" height="140" style="position:absolute;left:10px;top:34px">' +
      edges +
      nodes +
      '<circle class="packet" cx="40" cy="46" r="3" style="fill:var(--color-accent)"></circle>' +
      '</svg>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const active = f % EDGES.length
    const idx = EDGES[active]
    const a = NODES[idx[0]]
    const b = NODES[idx[1]]
    const edges = ctx.el.querySelectorAll('.edge')
    for (let i = 0; i < edges.length; i++) {
      edges[i].style.stroke = i === active ? 'var(--color-accent)' : 'var(--color-muted)'
      edges[i].style.opacity = i === active ? '1' : '0.45'
    }
    const nodes = ctx.el.querySelectorAll('.node')
    for (let i = 0; i < nodes.length; i++)
      nodes[i].style.stroke = i === idx[0] || i === idx[1] ? 'var(--color-accent)' : 'var(--color-text)'
    const packet = ctx.el.querySelector('.packet')
    if (packet) {
      const t = (f % 8) / 8
      packet.setAttribute('cx', String(a.x + (b.x - a.x) * t))
      packet.setAttribute('cy', String(a.y + (b.y - a.y) * t))
    }
  }
}
