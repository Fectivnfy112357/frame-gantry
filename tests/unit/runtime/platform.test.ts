import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BrowserPlatform } from '@puppeteer/browsers'
import { CAPTURE_BROWSER, findCaptureBrowser, graphicsFlags } from '@framegantry/runtime'

test('按平台选择硬件后端，隔离不同系统及版本的浏览器缓存', () => {
  mkdirSync('out', { recursive: true })
  const home = mkdtempSync(resolve('out/平台 cache-'))
  const shell = 'chrome-headless-shell'
  for (const [os, platform, folder, backend] of [
    ['win32', BrowserPlatform.WIN64, 'win64', 'd3d11'],
    ['darwin', BrowserPlatform.MAC_ARM, 'mac-arm64', 'metal'],
    ['darwin', BrowserPlatform.MAC, 'mac-x64', 'metal'],
    ['linux', BrowserPlatform.LINUX, 'linux64', 'gl-egl']
  ] as const) {
    assert.deepEqual(graphicsFlags(os), ['--use-gl=angle', '--use-angle=' + backend])
    assert.equal(findCaptureBrowser({}, home, platform), null)
    for (const version of ['100.0.0.1', CAPTURE_BROWSER.version]) {
      const dir = join(home, '.cache/hyperframes/chrome', shell, platform + '-' + version, shell + '-' + folder)
      mkdirSync(dir, { recursive: true })
      const bin = join(dir, shell + (os === 'win32' ? '.exe' : ''))
      writeFileSync(bin, '')
      assert.equal(findCaptureBrowser({}, home, platform), bin)
      assert.equal(findCaptureBrowser({ HYPERFRAMES_BROWSER_PATH: home }, home, platform), home)
    }
  }
})
