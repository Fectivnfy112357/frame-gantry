import test from 'node:test'
import assert from 'node:assert/strict'
import { renderHostHtml } from '@framegantry/compiler'
import { EASE_NAMES, ease as detEase } from '@framegantry/det'
import type { RenderPlan } from '@framegantry/schema'

/**
 * SIL-EASE-01：ctx.ease 的静默降级（§4.3 C7）。
 *
 * 缺陷原状：宿主的 ease 只有两个实现——linear 与 inOut；任何别的名字都得到 inOut。
 * 于是一个写错的名字（或一个合法的 quad-out）表现成「动效不够快」，成片里查不出来。
 *
 * 这条用例不问「HTML 里写了什么」，而是把注入的 ctx.ease 真正取出来执行：
 * 逐名与 det.ease 对账，并显式证明「不再得到 inOut」。
 */

function plan(): RenderPlan {
  return {
    planVersion: '0.3.0',
    sdkVersion: '0.1.1',
    fps: 24,
    compositionId: 'c',
    compositionWidth: 640,
    compositionHeight: 480,
    outputWidth: 640,
    outputHeight: 480,
    reproStrategy: 'none',
    durationFrames: 48,
    seed: 1,
    components: [],
    cuts: [],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [] },
    thresholds: {},
    assets: [],
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  } as unknown as RenderPlan
}

/** 旧实现（要证明它已经不在）：非 linear 一律 inOut。 */
const inOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)

function hostEase(): (name: string, t: number) => number {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      {
        instancePath: 'shot.open',
        componentId: 'shot.open',
        globalName: '__c0',
        startFrame: 0,
        endFrame: 47,
        instanceSeed: 7,
        slots: {},
        allowedTokens: [],
        layer: 3
      }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  // 宿主把 ctx.ease 写成一行对象字面量成员；取出那一行，在 Node 里重建同一个函数
  const m = html.match(/ease: (function \(name, t\) \{[^\n]*\}),/)
  assert.ok(m, 'host must inject ctx.ease as a one-line member: ' + html.slice(0, 200))
  const PRIM_NS = { det: { ease: detEase } }
  return new Function('PRIM_NS', 'return ' + m[1])(PRIM_NS) as (name: string, t: number) => number
}

test('SIL-EASE-01 逐个具名缓动与 det.ease 相等，且不再静默得到 inOut', () => {
  const fn = hostEase()
  const t = 0.3
  // 正例：闭集里每个名字都等于 det.ease
  for (const name of EASE_NAMES) {
    assert.equal(fn(name, t), detEase(name, t), 'ctx.ease("' + name + '") must equal det.ease')
  }
  // 反例：凡是 det.ease 与 inOut 给出不同值的名字，宿主也不得退化成 inOut。
  // 排除项是数学事实：linear 与 quad-in-out 本来就等于那两条式子，不能拿它们当反例。
  // linear 也被排除：它和 inOut 在 t≠0/0.5/1 时本就不同，但不是「降级」的证据（旧实现里它是唯一正确项）
  const mustDiffer = EASE_NAMES.filter((n) => n !== 'linear' && detEase(n, t) !== inOut(t))
  assert.equal(mustDiffer.length, 8, 'the closed set has 8 names that inOut cannot mimic at t=0.3')
  for (const name of mustDiffer) {
    assert.notEqual(fn(name, t), inOut(t), 'ctx.ease("' + name + '") must not fall back to inOut')
  }
  // 未知名字：抛错（不返回值）
  assert.throws(() => fn('wobble', t), /E_EASE_UNKNOWN/)
})

test('SIL-EASE-02 宿主不再自带 inOut 降级表（缺陷源已删除）', () => {
  const html = renderHostHtml({ plan: plan(), instances: [], scriptFiles: [], extraCss: '' })
  assert.equal(/function easeInOut/.test(html), false, 'the inOut fallback table must be gone')
  assert.equal(/easeLinear/.test(html), false, 'the linear-only shortcut must be gone')
})

test('SIL-EASE-03 正向夹具：同一条断言能抓住旧实现（证明用例不是空操作）', () => {
  // 用旧实现构造一个「宿主」：如果断言对新代码成立而对旧代码也成立，这条用例就没有判据
  const legacy = (name: string, t: number) => (name === 'linear' ? t : inOut(t))
  let caught = 0
  for (const name of EASE_NAMES) {
    if (name === 'linear') continue
    if (legacy(name, 0.3) !== detEase(name, 0.3)) caught += 1
  }
  // 9 个非 linear 名字里有 8 个与 inOut 不同；quad-in-out 本来就是 inOut 那条曲线，
  // 所以它「相等」是数学事实，不是空过——判据落在其余 8 个名字上。
  assert.ok(caught >= 8, 'legacy host must fail the equality check for 8 named easings, caught ' + caught)
  let legacyThrew = false
  try {
    legacy('wobble', 0.3)
  } catch {
    legacyThrew = true
  }
  assert.equal(legacyThrew, false, 'the legacy host silently returned a number for unknown names — that is the defect')
})
