import test from 'node:test'
import assert from 'node:assert/strict'
import { DOM_ATOM_PAGE_INLINE } from '../../../packages/engine/compiler/src/dom-atom.ts'

// UT-QC-17：dom.declared-tree 的两条底层语义——路径采样的 S 反射、节点顶层键的封闭性。
// 这两条都是「错了不会抛错、只会画歪」的类型：S 不反射时笔头会在后半周期离开笔画（复核在
// brush-stroke 上实测到 12–32 px 的脱离），顶层键写错一层则静默落回 0,0。

function api() {
  const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, textContent: '' })
  const fake = { createElement: el, createElementNS: el }
  const make = new Function('document', 'return ' + DOM_ATOM_PAGE_INLINE)
  return make(fake)({ appendChild() {} }, {})
}

test('UT-QC-17 samplePath：S 的第一控制点是上一段第二控制点的反射', () => {
  const dom = api()
  // 两段镜像曲线：C 段控制点 (0,10)/(10,10)，S 段应当关于 y=0 镜像（控制点 (10,-10)/(20,-10)）
  const curve = dom.samplePath('M0 0 C 0 10, 10 10, 10 0 S 20 -10, 20 0', 32)
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i <= 32; i++) {
    const p = curve.at((curve.length * i) / 32)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  assert.ok(Math.abs(curve.at(curve.length).x - 20) < 0.01, '终点 x 必须落在声明端点')
  assert.ok(maxY > 6.5, 'C 段向上拱起（反射对照的另一半）: ' + maxY.toFixed(2))
  assert.ok(minY < -6.5, 'S 段必须镜像向下拱起；不反射时只会到约 -3.75: ' + minY.toFixed(2))
})

test('UT-QC-17 dom.tree：节点顶层键封闭，未知键抛错而不是静默忽略', () => {
  const dom = api()
  assert.throws(() => dom.tree({ tag: 'div', bogus: 1 }), /E_DOM_SPEC_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'section' }), /E_DOM_TAG_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'div', style: { bogus: 1 } }), /E_DOM_STYLE_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'circle', attrs: { bogus: 1 } }), /E_DOM_ATTR_UNKNOWN/)
})

// UT-QC-18：SVG 文本叶——`text` 在 tag 闭集内，x/y/textAnchor 只在 SVG 元素上走属性；
// HTML 元素上的 x/y 仍是 CSS 位置（扩了 SVG 文本不能顺带改掉 box/text 的定位语义）。
test('UT-QC-18 dom.tree：SVG text 叶与 x/y 的属性/样式分流', () => {
  interface Made {
    kind: string
    tag: string
    el: any
  }
  const made: Made[] = []
  const el = (): any => ({
    style: {} as Record<string, string>,
    attrs: {} as Record<string, string>,
    setAttribute(k: string, v: string) {
      this.attrs[k] = v
    },
    appendChild() {},
    textContent: ''
  })
  const fake = {
    createElement: (tag: string) => {
      const e = el()
      made.push({ kind: 'html', tag, el: e })
      return e
    },
    createElementNS: (_ns: string, tag: string) => {
      const e = el()
      made.push({ kind: 'svg', tag, el: e })
      return e
    }
  }
  const make = new Function('document', 'return ' + DOM_ATOM_PAGE_INLINE) as (doc: unknown) => any
  const dom = make(fake)({ appendChild() {} }, {})

  const handle = dom.tree({
    tag: 'svg',
    attrs: { width: 120, height: 40 },
    style: { x: 10, y: 34 },
    children: [
      {
        id: 'cap',
        tag: 'text',
        attrs: { x: 60, y: 30, textAnchor: 'middle' },
        style: { fill: 'color.text' },
        text: 'alpha'
      }
    ]
  })
  assert.ok(handle, 'svg 根返回句柄')
  const textNode = made.find((m) => m.tag === 'text')
  assert.ok(textNode, 'text 叶必须真的被创建（在 tag 闭集内）')
  assert.equal(textNode.kind, 'svg')
  assert.equal(textNode.el.attrs.x, '60')
  assert.equal(textNode.el.attrs.y, '30')
  assert.equal(textNode.el.attrs['text-anchor'], 'middle', 'textAnchor 落成 SVG 属性名')
  assert.equal(textNode.el.textContent, 'alpha')
  assert.equal(textNode.el.style.left, undefined, 'SVG 文本不能把 x 当 CSS left')

  // 同一次调用里 HTML 元素仍走 CSS 位置
  dom.tree({ id: 'b', tag: 'div', style: { x: 10, y: 20 } })
  const div = made.filter((m) => m.tag === 'div').pop()
  assert.ok(div)
  assert.equal(div.el.style.left, '10px')
  assert.equal(div.el.style.top, '20px')

  // 回归：<svg> 根上的 x/y 仍是 CSS 位置（既有 28 枚声明组件的定位靠它）。
  // 这一条是实测抓到的：把 SVG_ONLY 的无条件分流上去后，svg 根从 left/top 变成 x/y 属性，
  // 4 枚组件的逐帧哈希相对上一候选全部变了。
  const svgRoot = made.filter((m) => m.tag === 'svg').pop()
  if (svgRoot) {
    assert.equal(svgRoot.el.style.left, '10px', 'svg 根的 x 必须仍落 left')
    assert.equal(svgRoot.el.style.top, '34px', 'svg 根的 y 必须仍落 top')
    assert.equal(svgRoot.el.attrs.x, undefined, 'svg 根不得把 x 写成属性')
  }

  // 封闭性：SVG 之外的标签不接受 SVG 专用属性，未知属性仍抛错
  assert.throws(() => dom.tree({ tag: 'div', attrs: { textAnchor: 'middle' } }), /E_DOM_ATTR_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'text', attrs: { bogus: 1 } }), /E_DOM_ATTR_UNKNOWN/)

  // 排版属性只在文本叶上成立：写到 rect 上必须失败，而不是静默生成一个不生效的 text-anchor
  assert.throws(() => dom.tree({ tag: 'rect', attrs: { textAnchor: 'middle' } }), /E_DOM_ATTR_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'rect', attrs: { fontSize: 12 } }), /E_DOM_ATTR_UNKNOWN/)

  // 几何属性在任意 SVG 元素上成立（rect/text 的 x/y 就是属性）
  const rect = dom.tree({ tag: 'rect', attrs: { x: 3, y: 4, width: 10, height: 6 } })
  const rectNode = made.filter((m) => m.tag === 'rect').pop()
  assert.ok(rect && rectNode)
  assert.equal(rectNode.el.attrs.x, '3')
  assert.equal(rectNode.el.attrs.width, '10')

  // rect 的 style.x/y 仍是 CSS 位置（attribute 只对 attrs 通道开放，样式通道不改既有语义）
  dom.tree({ tag: 'rect', attrs: { width: 4, height: 4 }, style: { x: 11, y: 12 } })
  const rectStyled = made.filter((m) => m.tag === 'rect').pop()
  assert.ok(rectStyled)
  assert.equal(rectStyled.el.style.left, '11px')
  assert.equal(rectStyled.el.style.top, '12px')
  assert.equal(rectStyled.el.attrs.x, undefined, 'rect 的 style.x 不得改写成属性')

  // text 的 dx/dy 走属性（排版偏移），且 DOM 侧没有对应 CSS 写法
  dom.tree({ tag: 'text', attrs: { x: 1, y: 2, dx: 3, dy: 4 }, text: 'shift' })
  const textShift = made.filter((m) => m.tag === 'text').pop()
  assert.ok(textShift)
  assert.equal(textShift.el.attrs.dx, '3')
  assert.equal(textShift.el.attrs.dy, '4')

  // 补丁路径同一套分流（逐帧改 x/y 不能变成改 left/top）
  const cap = dom.get('cap')
  cap.set({ attrs: { x: 24, y: 12 } })
  assert.equal(textNode.el.attrs.x, '24')
})

test('UT-DOM-ZERO-01 初始和更新时零坐标仍定位，普通行内文字保持流式', () => {
  const styles: Record<string, string>[] = []
  const dom = new Function('document', 'return ' + DOM_ATOM_PAGE_INLINE)({
    createElement() {
      const style = {}
      styles.push(style)
      return { style, appendChild() {}, setAttribute() {} }
    }
  })({ appendChild() {} }, {})
  dom.tree({
    tag: 'div',
    style: { x: 0, bottom: 0 },
    children: [{ id: 'word', tag: 'span', style: { center: false } }]
  })
  assert.equal(styles[0]?.position, 'absolute')
  assert.equal(styles[0]?.bottom, '0px')
  assert.equal(styles[1]?.position, undefined)
  dom.get('word').set({ y: 0 })
  assert.equal(styles[1]?.position, 'absolute')
  assert.equal(styles[1]?.top, '0px')
})
