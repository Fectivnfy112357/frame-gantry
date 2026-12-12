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
