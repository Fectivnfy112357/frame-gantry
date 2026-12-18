import assert from 'node:assert/strict'
import test from 'node:test'
import component from '../../../components/effects/brush-stroke/src/index.ts'
import { DOM_ATOM_PAGE_INLINE } from '../../../packages/engine/compiler/src/dom-atom.ts'

function mount(width: number, height: number, rect = null as { w: number; h: number } | null) {
  function make() {
    return {
      style: {},
      attrs: {} as Record<string, string>,
      textContent: '',
      appendChild() {},
      setAttribute(k: string, v: string) {
        this.attrs[k] = v
      }
    }
  }
  const document = { createElement: make, createElementNS: make }
  const nodes: Record<string, { el: any }> = {}
  const dom = new Function('document', 'return ' + DOM_ATOM_PAGE_INLINE)(document)(make(), nodes)
  const sample = dom.samplePath
  let calls = 0
  dom.samplePath = (...input: unknown[]) => {
    calls++
    return sample(...input)
  }
  const el: Record<string, any> = {}
  component.mount(el, { dom, rect, composition: { width, height }, slots: { text: 'curve' } })
  return {
    draw(seconds: number, fps: number, instanceStartFrame: number) {
      const localFrame = seconds * fps
      component.drawAt({
        dom,
        el,
        frameIndex: localFrame,
        theme: { 'line.width.brush': '4' },
        clock: { localFrame, fps, instanceStartFrame, projectSeconds: (localFrame + instanceStartFrame) / fps }
      })
      return {
        stroke: { ...nodes.stroke!.el.attrs },
        display: nodes.stroke!.el.style.display,
        head: { ...nodes.head!.el.attrs },
        text: nodes.meta!.el.textContent
      }
    },
    nodes,
    sampleCalls: () => calls
  }
}

test('mounted brush path, head and caption share exact local seconds at different source rates', () => {
  const wide = mount(320, 240)
  assert.equal(wide.sampleCalls(), 1)
  const first = wide.draw(0.375, 24, 13)
  assert.deepEqual(wide.draw(0.375, 60, 40), first)
  assert.ok(first.stroke['stroke-dashoffset'] > 0)
  assert.equal(first.text, 'curve · stroke 38%')
  const reset = wide.draw(1, 24, 13)
  assert.equal(reset.display, 'none')
  assert.equal(reset.text, 'curve · stroke 0%')
  assert.deepEqual(reset, wide.draw(0, 60, 2))
  assert.notDeepEqual(wide.draw(23 / 24, 24, 13), reset)
  assert.deepEqual(wide.draw(0.375, 24, 13), first)
  assert.equal(wide.sampleCalls(), 1)
})

test('the real SVG draw coordinates fit a narrow instance rect without changing the path parameterization', () => {
  const narrow = mount(320, 240, { w: 92, h: 182 })
  const wide = mount(320, 240)
  const { attrs, style } = narrow.nodes.ink!.el
  assert.equal(attrs.viewBox, '0 0 300 130')
  assert.ok(Number(attrs.width) + parseFloat(style.left) <= 92)
  assert.ok(Number(attrs.height) + parseFloat(style.top) <= 182)
  assert.deepEqual(narrow.draw(0.375, 60, 50), wide.draw(0.375, 24, 0))
})
