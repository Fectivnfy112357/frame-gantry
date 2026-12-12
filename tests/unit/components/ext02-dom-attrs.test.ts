import test from 'node:test'
import assert from 'node:assert/strict'
import { DOM_ATOM_PAGE_INLINE } from '../../../packages/engine/compiler/src/dom-atom.ts'

// UT-EXT-02：HTML 元素上的 SVG 属性不许静默无效。
// width/height 走盒模型尺寸（style）；其余 SVG 专用属性在 HTML 元素上显式拒绝。

function api() {
  const made: Array<{ tag: string; el: any }> = []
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
      made.push({ tag, el: e })
      return e
    },
    createElementNS: (_ns: string, tag: string) => {
      const e = el()
      made.push({ tag, el: e })
      return e
    }
  }
  const make = new Function('document', 'return ' + DOM_ATOM_PAGE_INLINE) as (doc: unknown) => any
  return { dom: make(fake)({ appendChild() {} }, {}), made }
}

test('UT-EXT-02-05 SVG 几何错投在创建和补丁时都拒绝', () => {
  const { dom } = api()
  assert.throws(() => dom.tree({ tag: 'circle', attrs: { width: 24 } }), /E_DOM_ATTR_UNKNOWN/)
  const rect = dom.tree({ tag: 'rect', attrs: { width: 24 } })
  assert.throws(() => rect.set({ attrs: { r: 4 } }), /E_DOM_ATTR_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'path', attrs: { dx: 2 } }), /E_DOM_ATTR_UNKNOWN/)
})

test('UT-EXT-02-01 HTML 元素上的 width/height 走盒模型尺寸，不 setAttribute', () => {
  const { dom, made } = api()
  dom.tree({ tag: 'div', attrs: { width: 120, height: 40 } })
  const div = made.filter((m) => m.tag === 'div').pop()
  assert.ok(div)
  assert.equal(div.el.style.width, '120px')
  assert.equal(div.el.style.height, '40px')
  assert.equal(div.el.attrs.width, undefined, 'HTML 元素上不得再写同名属性（不生效也不报错的老毛病）')
})

test('UT-EXT-02-02 HTML 元素上的 stroke/fill 显式拒绝，不静默无效', () => {
  const { dom } = api()
  assert.throws(() => dom.tree({ tag: 'div', attrs: { stroke: 'color.accent' } }), /E_DOM_ATTR_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'span', style: { fill: 'color.text' } }), /E_DOM_ATTR_UNKNOWN/)
  assert.throws(() => dom.tree({ tag: 'div', style: { stroke: 'color.accent' } }), /E_DOM_ATTR_UNKNOWN/)
})

test('UT-EXT-02-03 SVG 元素上的 width/height 仍走 attrs（语义不变）', () => {
  const { dom, made } = api()
  dom.tree({ tag: 'rect', attrs: { width: 10, height: 6 } })
  const rect = made.filter((m) => m.tag === 'rect').pop()
  assert.ok(rect)
  assert.equal(rect.el.attrs.width, '10')
  assert.equal(rect.el.attrs.height, '6')
  assert.equal(rect.el.style.width, undefined)
})

test('UT-EXT-02-04 box()/text() 的 width/height 走盒模型；SVG 几何键在 HTML 上仍拒绝', () => {
  const { dom, made } = api()
  dom.box({ id: 'b', width: 30, height: 12 })
  const box = made.filter((m) => m.tag === 'div').pop()
  assert.ok(box)
  assert.equal(box.el.style.width, '30px')
  assert.equal(box.el.style.height, '12px')
  assert.throws(() => dom.box({ id: 'c', viewBox: '0 0 10 10' }), /E_DOM_ATTR_UNKNOWN/)
})
