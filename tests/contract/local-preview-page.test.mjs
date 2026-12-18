import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import puppeteer from 'puppeteer-core'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { decodePng } from '@framegantry/raster'
import { findCaptureBrowser } from '../../packages/engine/runtime/src/render-env.ts'

const authoredRules = [
  { id: 'first-crossing', lineX: 200, target: 'gatePassed', value: true, reset: 'lap' },
  { id: 'take-permit', jumpBeforeX: 200, target: 'permit', value: true, reset: 'lap' },
  { id: 'certified-crossing', lineX: 200, requires: 'permit', target: 'certifiedPass', value: true, reset: 'lap' },
  {
    id: 'inspection-entry',
    enter: { body: 'conveyor-part', area: { x: 240, y: 24, width: 32, height: 20 } },
    target: 'partInside',
    value: true,
    reset: 'lap'
  }
]

async function compilePreview() {
  const root = process.cwd()
  mkdirSync(resolve('out'), { recursive: true })
  const outDir = mkdtempSync(resolve('out') + sep + 'local-preview-')
  const doc = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'preview-proof', width: 320, height: 180, fps: 8, durationFrames: 96, seed: 4 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'runner',
        startFrame: 7,
        durationFrames: 80,
        stage: 'pixi',
        slots: { rules: authoredRules },
        component: { id: 'shot.sprite-runner', version: '1.0.0' }
      }
    ]
  }
  const options = { root, outDir, themeId: doc.theme.base, theme: loadTheme(root, doc.theme.base) }
  const compiled = await compileAssembly(doc, { ...options, localPreviewInstance: 'runner' })
  assert.ok(compiled.localPreviewEntry)
  return { doc, options, compiled }
}

test('本地预览编译不改变捕获页或渲染计划', async () => {
  const { doc, options, compiled } = await compilePreview()
  const ordinary = await compileAssembly(doc, { ...options, outDir: options.outDir + '-ordinary' })
  assert.equal(readFileSync(compiled.artifact.entry, 'utf8'), readFileSync(ordinary.artifact.entry, 'utf8'))
  assert.deepEqual(compiled.plan, ordinary.plan)
  const preview = readFileSync(compiled.localPreviewEntry, 'utf8')
  assert.match(preview, /local-preview\.min\.js/)
  assert.doesNotMatch(preview, /window\.__timelines\s*=|data-composition-id="preview-proof"/)
  await assert.rejects(
    compileAssembly(doc, {
      ...options,
      outDir: options.outDir + '-invalid',
      localPreviewInstance: 'missing'
    }),
    /E_LOCAL_PREVIEW/
  )
})

test('真实键盘驱动独立精灵预览，普通捕获页不接收输入', { timeout: 45000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    const ordinary = await browser.newPage()
    for (const page of [view, ordinary]) await page.setViewport({ width: 320, height: 180 })
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    const select = (nth) => '[data-local-preview-controls] button:nth-of-type(' + nth + ')'
    const receipt = () => view.evaluate(() => window.__framegantryLocalPreview.receipt())
    assert.equal(await view.evaluate(() => document.activeElement === document.body), true)
    await view.keyboard.press('ArrowLeft')
    assert.deepEqual((await receipt()).decisions, [])
    await view.click(select(1))
    await view.keyboard.down('ArrowLeft')
    await view.keyboard.down('Space')
    await view.waitForFunction(() => {
      const r = window.__framegantryLocalPreview.receipt()
      return r.script.some((k) => k.left && k.jump) && r.ticksCommitted >= 4
    })
    await view.waitForFunction(() => {
      const timing = window.__framegantryLocalPreview.receipt().inputTiming
      return timing.filter((r) => r.outcome === 'submitted' && r.nextAnimationUs !== undefined).length >= 2
    })
    const samples = (await receipt()).inputTiming
    for (const row of samples) {
      assert.equal(row.outcome, 'submitted')
      assert.ok(row.frame >= row.tick)
      assert.ok(row.eventUs <= row.arrivalUs && row.arrivalUs <= row.submittedUs)
      assert.ok(row.submittedUs <= row.nextAnimationUs)
    }
    // Pause via the browser's real button, after a rendered left-pressed frame.
    await view.click(select(2))
    const paused = await receipt()
    const frame = paused.ticksCommitted - 1
    assert.ok(frame >= 3 && frame < 12)
    assert.ok(paused.script.some((k) => k.left && k.jump && k.frame <= frame))
    const clip = { x: 110, y: 27, width: 80, height: 61 }
    const interactive = decodePng(await view.screenshot({ clip })).data
    await new Promise((done) => setTimeout(done, 400))
    assert.equal((await receipt()).ticksCommitted, paused.ticksCommitted)
    assert.deepEqual((await receipt()).inputTiming, paused.inputTiming)
    await view.keyboard.up('ArrowLeft')
    await view.keyboard.up('Space')

    await ordinary.goto(pathToFileURL(compiled.artifact.entry).href)
    await ordinary.evaluate(async (f) => {
      await window.__ready
      window.__timelines['preview-proof'].time((f + 7) / 8)
    }, frame)
    const offline = decodePng(await ordinary.screenshot({ clip })).data
    assert.notDeepEqual(interactive, offline)
    await ordinary.keyboard.press('ArrowLeft')
    assert.deepEqual(decodePng(await ordinary.screenshot({ clip })).data, offline)
    assert.equal(await ordinary.evaluate(() => '__framegantryLocalPreview' in window), false)

    // Block the actual browser event loop long enough to exceed the eight-step
    // budget. The real preview reports remaining debt instead of dropping it.
    await view.evaluate(() => {
      const status = document.querySelector('[data-local-preview-controls] output')
      window.previewDebt = []
      const observer = new MutationObserver(() => {
        const match = /pending ticks (\d+)/.exec(status.textContent)
        if (match) window.previewDebt.push(Number(match[1]))
      })
      observer.observe(status, { childList: true })
    })
    await view.click(select(1))
    await view.evaluate(() => {
      const until = performance.now() + 1550
      while (performance.now() < until) {
        /* simulate a stall in the rendering event loop */
      }
    })
    await view.waitForFunction(() => window.previewDebt.some((n) => n > 0))
    await view.waitForFunction(() => window.previewDebt.at(-1) === 0)
    assert.ok((await receipt()).ticksCommitted > paused.ticksCommitted)

    await view.click(select(3))
    const stopped = await receipt()
    await view.keyboard.press('Space')
    assert.deepEqual(await receipt(), stopped)
  } finally {
    await browser.close()
  }
})

test('浏览器窗口失焦时释放仍按住的键', { timeout: 15000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    await view.click('[data-local-preview-controls] button')
    assert.equal(await view.evaluate(() => document.hasFocus()), true)
    await view.keyboard.down('ArrowRight')
    await view.waitForFunction(() => window.__framegantryLocalPreview.receipt().script.some((k) => k.right))
    // A window-only blur can leave the active element unchanged and omit keyup.
    // Inject that lifecycle boundary while retaining the live browser event and render path.
    assert.ok(await view.evaluate(() => document.activeElement?.hasAttribute('aria-label')))
    await view.evaluate(() => window.dispatchEvent(new Event('blur')))
    assert.ok(await view.evaluate(() => document.activeElement?.hasAttribute('aria-label')))
    await view.waitForFunction(
      () => {
        const { script } = window.__framegantryLocalPreview.receipt()
        return script.length >= 2 && script.at(-1).right === false
      },
      { polling: 25, timeout: 2000 }
    )
    const { decisions } = await view.evaluate(() => window.__framegantryLocalPreview.receipt())
    assert.deepEqual(
      decisions.map(({ action, pressed, accepted }) => [action, pressed, accepted]),
      [
        ['right', true, true],
        ['right', false, true]
      ]
    )
  } finally {
    await browser.close()
  }
})

test('真实鼠标点选已绘制的精灵，空白与暂停拒绝', { timeout: 45000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    await view.setViewport({ width: 960, height: 240 })
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    const receipt = () => view.evaluate(() => window.__framegantryLocalPreview.receipt().picks)
    await view.mouse.click(134, 66)
    assert.equal((await receipt())[0]?.reason, 'paused')
    await view.click('[data-local-preview-controls] button:first-child')
    await view.mouse.click(40, 100)
    await view.mouse.click(134, 66)
    await view.waitForFunction(() => window.__framegantryLocalPreview.receipt().picks.length === 3)
    const [, blank, hit] = await receipt()
    assert.equal(blank.reason, 'no-object')
    assert.equal(hit.accepted, true)
    assert.equal(hit.target.objectId, 'runner/player')
    assert.equal(hit.target.generation, 0)
    assert.deepEqual(hit.seen.viewport, [320, 180])
    assert.ok(hit.tick > hit.seen.frame)
    assert.deepEqual(hit.target.localPoint, [14 - hit.seen.frame * 4, 6])
  } finally {
    await browser.close()
  }
})

test('真实精灵在点选与采用之间离开视口时保留身份', { timeout: 45000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    await view.setViewport({ width: 960, height: 240 })
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    // Control only the preview clock so the real browser click lands between
    // the last partly visible frame and the first fully clipped frame.
    await view.evaluate(() => {
      let ms = 0
      let id = 0
      const queued = new Map()
      Object.defineProperty(performance, 'now', { value: () => ms, configurable: true })
      window.requestAnimationFrame = (callback) => {
        queued.set(++id, callback)
        return id
      }
      window.cancelAnimationFrame = (request) => queued.delete(request)
      window.advancePreview = (frame) => {
        ms = frame * 125
        const scheduled = [...queued.keys()]
        for (const request of scheduled) {
          const callback = queued.get(request)
          queued.delete(request)
          callback?.(ms)
        }
        return window.__framegantryLocalPreview.receipt().ticksCommitted
      }
      document.querySelector('[data-local-preview-controls] button:first-child').click()
      for (const frame of [0, 8, 16, 24, 32, 40, 48]) window.advancePreview(frame)
    })
    assert.equal(await view.evaluate(() => window.__framegantryLocalPreview.receipt().ticksCommitted), 49)
    // Paint the pending compositor frame before hit-testing with a real mouse.
    await view.screenshot({ clip: { x: 316, y: 64, width: 4, height: 7 } })
    await view.mouse.click(317, 66)
    assert.equal(await view.evaluate(() => window.advancePreview(49)), 50)
    await view.mouse.click(317, 66)
    const [shown, clipped] = await view.evaluate(() => window.__framegantryLocalPreview.receipt().picks)
    assert.equal(shown?.accepted, true)
    assert.equal(shown.seen.frame, 48)
    assert.equal(shown.tick, 49)
    assert.deepEqual(shown.target, { objectId: 'runner/player', generation: 0, localPoint: [5, 6] })
    assert.equal(clipped?.reason, 'no-object')
  } finally {
    await browser.close()
  }
})

test('预览规则采用真实键盘输入并在首次越线后绘制可见结果', { timeout: 20000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    await view.setViewport({ width: 960, height: 240 })
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    const receipt = () => view.evaluate(() => window.__framegantryLocalPreview.receipt())
    const marker = () => view.screenshot({ clip: { x: 200, y: 44, width: 2, height: 8 } })
    const before = await marker()
    await view.click('[data-local-preview-controls] button:first-child')
    await view.keyboard.down('ArrowLeft')
    await view.waitForFunction(() => window.__framegantryLocalPreview.receipt().ticksCommitted >= 23)
    assert.deepEqual((await receipt()).rules, [])
    assert.deepEqual(await marker(), before)
    await view.keyboard.up('ArrowLeft')
    await view.waitForFunction(() =>
      window.__framegantryLocalPreview.receipt().rules.some(({ rule }) => rule === 'first-crossing')
    )
    assert.notDeepEqual(await marker(), before)
    const first = await receipt()
    const release = first.decisions.find((decision) => decision.action === 'left' && !decision.pressed)
    assert.ok(release?.accepted)
    assert.deepEqual(
      first.rules.filter(({ rule }) => rule === 'first-crossing'),
      [{ frame: release.tick, rule: 'first-crossing', target: 'gatePassed', value: true }]
    )
    await view.keyboard.down('ArrowLeft')
    await view.waitForFunction(
      (tick) => window.__framegantryLocalPreview.receipt().ticksCommitted >= tick,
      {},
      release.tick + 3
    )
    await view.keyboard.up('ArrowLeft')
    await view.waitForFunction(
      (tick) => window.__framegantryLocalPreview.receipt().ticksCommitted >= tick,
      {},
      release.tick + 6
    )
    assert.deepEqual(
      (await receipt()).rules.filter(({ rule }) => rule === 'first-crossing'),
      first.rules.filter(({ rule }) => rule === 'first-crossing')
    )
  } finally {
    await browser.close()
  }
})

test('无证越线和在线右侧按空格均无效，返回左侧领证后重新越线才放行', { timeout: 25000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    await view.setViewport({ width: 960, height: 240 })
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    const receipt = () => view.evaluate(() => window.__framegantryLocalPreview.receipt())
    const marker = () => view.screenshot({ clip: { x: 204, y: 44, width: 2, height: 8 } })
    const before = await marker()
    const afterNextInput = async (action, pressed, key) => {
      const counts = (await receipt()).script.length
      if (pressed) await view.keyboard.down(key)
      else await view.keyboard.up(key)
      await view.waitForFunction(
        (field, level, length) => {
          const { script } = window.__framegantryLocalPreview.receipt()
          return script.length > length && script.at(-1)[field] === level
        },
        { timeout: 5000 },
        action,
        pressed,
        counts
      )
    }
    await view.click('[data-local-preview-controls] button:first-child')
    await view.waitForFunction(() =>
      window.__framegantryLocalPreview.receipt().rules.some(({ rule }) => rule === 'first-crossing')
    )
    await afterNextInput('jump', true, 'Space')
    await afterNextInput('jump', false, 'Space')
    assert.deepEqual(
      (await receipt()).rules.filter(({ rule }) => rule !== 'inspection-entry').map(({ rule }) => rule),
      ['first-crossing']
    )
    assert.deepEqual(await marker(), before)
    await afterNextInput('left', true, 'ArrowLeft')
    await afterNextInput('jump', true, 'Space')
    await afterNextInput('jump', false, 'Space')
    assert.deepEqual(
      (await receipt()).rules.filter(({ rule }) => rule !== 'inspection-entry').map(({ rule }) => rule),
      ['first-crossing', 'take-permit']
    )
    assert.deepEqual(await marker(), before)
    await afterNextInput('left', false, 'ArrowLeft')
    const result = await receipt()
    assert.deepEqual(
      result.rules.filter(({ rule }) => rule !== 'inspection-entry').map(({ rule }) => rule),
      ['first-crossing', 'take-permit', 'certified-crossing']
    )
    assert.equal(result.rules.find(({ rule }) => rule === 'certified-crossing').frame, result.script.at(-1).frame)
    assert.notDeepEqual(await marker(), before)
  } finally {
    await browser.close()
  }
})

test('质检工件的真实画面完整入区才改变质检框，独立于角色越线', { timeout: 25000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    await view.setViewport({ width: 960, height: 240 })
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    const outline = () => view.screenshot({ clip: { x: 240, y: 24, width: 20, height: 2 } })
    const dark = await outline()
    await view.click('[data-local-preview-controls] button:first-child')
    await view.waitForFunction(() =>
      window.__framegantryLocalPreview.receipt().rules.some(({ rule }) => rule === 'inspection-entry')
    )
    assert.notDeepEqual(await outline(), dark)
    const { rules } = await view.evaluate(() => window.__framegantryLocalPreview.receipt())
    assert.deepEqual(rules, [
      { frame: 20, rule: 'first-crossing', target: 'gatePassed', value: true },
      { frame: 25, rule: 'inspection-entry', target: 'partInside', value: true }
    ])
  } finally {
    await browser.close()
  }
})

test('预览换圈清除标线状态，保留上圈凭据并允许新圈首次结算', { timeout: 25000 }, async () => {
  const { compiled } = await compilePreview()
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  try {
    const view = await browser.newPage()
    await view.setViewport({ width: 960, height: 240 })
    await view.goto(pathToFileURL(compiled.localPreviewEntry).href)
    await view.evaluate(() => window.__ready)
    const border = () => view.screenshot({ clip: { x: 240, y: 24, width: 20, height: 2 } })
    const dark = await border()
    await view.click('[data-local-preview-controls] button:first-child')
    await view.waitForFunction(() => window.__framegantryLocalPreview.receipt().rules.length === 2)
    assert.notDeepEqual(await border(), dark)
    await view.waitForFunction(() => window.__framegantryLocalPreview.receipt().lap === 1)
    const wrapped = await view.evaluate(() => window.__framegantryLocalPreview.receipt())
    assert.ok(wrapped.ticksCommitted <= 70)
    assert.equal(wrapped.rules.length, 2)
    assert.deepEqual(await border(), dark)
    await view.waitForFunction(() => window.__framegantryLocalPreview.receipt().rules.length === 4)
    const again = await view.evaluate(() => window.__framegantryLocalPreview.receipt().rules)
    assert.deepEqual(again.slice(0, 2), wrapped.rules)
    assert.deepEqual(
      again.slice(2).map(({ frame, lap }) => [frame, lap]),
      [
        [72, 1],
        [77, 1]
      ]
    )
    assert.notDeepEqual(await border(), dark)
  } finally {
    await browser.close()
  }
})

test('从真实下载的结算前后记录冷恢复，新分支不重复结算且拒绝不同产物', { timeout: 25000 }, async () => {
  const { doc, options, compiled } = await compilePreview()
  const subtitle = await compileAssembly(
    {
      ...doc,
      components: [
        {
          path: 'caption',
          stage: 'dom',
          component: { id: 'hud.subtitle-bar', version: '1.0.0' },
          slots: { text: 'New caption' }
        },
        ...doc.components
      ]
    },
    { ...options, outDir: options.outDir + '-caption', localPreviewInstance: 'runner' }
  )
  const different = await compileAssembly(
    {
      ...doc,
      components: doc.components.map((c) => ({
        ...c,
        slots: { rules: authoredRules.map((rule) => (rule.id === 'first-crossing' ? { ...rule, lineX: 204 } : rule)) }
      }))
    },
    { ...options, outDir: options.outDir + '-another-preview', localPreviewInstance: 'runner' }
  )
  const executablePath = findCaptureBrowser(process.env, homedir())
  assert.ok(executablePath)
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--use-gl=angle', '--use-angle=gl-egl']
  })
  const open = async (entry) => {
    const page = await browser.newPage()
    await page.setViewport({ width: 960, height: 240 })
    await page.goto(pathToFileURL(entry).href)
    await page.evaluate(() => window.__ready)
    await page.evaluate(() => {
      let ms = 0
      let id = 0
      const queued = new Map()
      Object.defineProperty(performance, 'now', { value: () => ms, configurable: true })
      window.requestAnimationFrame = (callback) => {
        queued.set(++id, callback)
        return id
      }
      window.cancelAnimationFrame = (request) => queued.delete(request)
      window.stepPreview = (count) => {
        for (let i = 0; i < count; i++) {
          ms += 125
          for (const request of [...queued.keys()]) {
            const callback = queued.get(request)
            queued.delete(request)
            callback?.(ms)
          }
        }
      }
    })
    return page
  }
  const play = (page) => page.click('[data-local-preview-controls] button:first-child')
  const step = (page, frames) => page.evaluate((count) => window.stepPreview(count), frames)
  const receipt = (page) => page.evaluate(() => window.__framegantryLocalPreview.receipt())
  const outline = (page) => page.screenshot({ clip: { x: 240, y: 24, width: 20, height: 2 } })
  const restore = async (page, file, text) => {
    const input = await page.$('[aria-label="Restore restart point"]')
    assert.ok(input)
    await input.uploadFile(file)
    await page.waitForFunction(
      (expected) => document.querySelector('[data-local-preview-controls] output').textContent.includes(expected),
      {},
      text
    )
  }
  const save = async (page, folder) => {
    mkdirSync(folder)
    const session = await page.createCDPSession()
    try {
      await session.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: folder })
      await page.click('[data-local-preview-controls] button:nth-of-type(5)')
      const file = resolve(folder, 'preview-restart.json')
      for (let i = 0; i < 60; i++) {
        try {
          if (readFileSync(file, 'utf8')) return file
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
        }
        await new Promise((done) => setTimeout(done, 25))
      }
      assert.fail('restart file not downloaded')
    } finally {
      await session.detach()
    }
  }
  try {
    const live = await open(compiled.localPreviewEntry)
    await play(live)
    await step(live, 18)
    const early = await receipt(live)
    assert.deepEqual(early.rules, [])
    const beforePixels = await outline(live)
    const before = await save(live, options.outDir + '-before')
    await step(live, 9)
    const late = await receipt(live)
    assert.equal(late.rules.length, 2)
    const afterPixels = await outline(live)
    assert.notDeepEqual(afterPixels, beforePixels)
    const after = await save(live, options.outDir + '-after')

    const fork = await open(compiled.localPreviewEntry)
    await restore(fork, before, 'Restored ' + early.ticksCommitted + ' ticks')
    assert.equal((await receipt(fork)).inheritedTicks, early.ticksCommitted)
    assert.deepEqual(await outline(fork), beforePixels)
    assert.deepEqual((await receipt(fork)).rules, [])
    await play(fork)
    await fork.keyboard.down('ArrowLeft')
    await step(fork, 10)
    assert.deepEqual((await receipt(fork)).rules, [])
    assert.deepEqual((await receipt(live)).rules, late.rules)

    const restored = await open(compiled.localPreviewEntry)
    await restore(restored, after, 'Restored ' + late.ticksCommitted + ' ticks')
    assert.deepEqual((await receipt(restored)).rules, late.rules)
    assert.deepEqual(await outline(restored), afterPixels)
    await play(restored)
    await step(restored, 4)
    assert.deepEqual((await receipt(restored)).rules, late.rules)

    const revisedCaption = await open(subtitle.localPreviewEntry)
    await restore(revisedCaption, after, 'Restored ' + late.ticksCommitted + ' ticks')
    assert.deepEqual((await receipt(revisedCaption)).rules, late.rules)
    assert.equal((await receipt(revisedCaption)).inheritedTicks, late.ticksCommitted)
    const mismatch = await open(different.localPreviewEntry)
    await restore(mismatch, after, 'incompatible preview')
    assert.equal((await receipt(mismatch)).ticksCommitted, 0)
  } finally {
    await browser.close()
  }
})
