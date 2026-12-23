import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { engineComponentRoot, fixtureTheme } from '../helpers/engine-fixtures.ts'
import { findCaptureBrowser, EXPECTED_GL_FLAGS } from '@framegantry/runtime'
import puppeteer from 'puppeteer-core'

const root = fileURLToPath(new URL('../../', import.meta.url))

const MIME: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.json': 'application/json'
}

/**
 * 完成判据①：only-a 时 B 组件的模块请求与资产链请求都为 0。
 * 两处证据：① 编译产物的闭包只有 1 项；② 真浏览器经本地 HTTP 服务器加载时，
 * 服务器日志与页面 PerformanceObserver 两侧都没有出现未引用组件的请求。
 */
test('CT-CLOSURE-01 only-a：闭包只有 1 项，B 组件模块与资产请求均为 0', async () => {
  const outDir = join(root, 'out/gates/only-a')
  const input = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies/contract-a.json'), 'utf8'))
  input.components = [{ path: 'probe', stage: 'dom', component: { id: 'effect.engine-probe', version: '1.0.0' } }]
  const c = await compileAssembly(input, {
    root,
    outDir,
    packagedComponentRoot: engineComponentRoot,
    theme: fixtureTheme(input.theme.base),
    themeId: input.theme.base
  })

  assert.equal(c.artifact.componentClosure.length, 1, 'closure must contain only the referenced component')
  assert.equal(c.artifact.componentClosure[0]!.id, 'effect.engine-probe')
  assert.ok(
    !existsSync(join(outDir, 'components', 'render-probe@1.0.0.js')),
    'unreferenced component bundle must not be emitted'
  )

  const serverLog: string[] = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = decodeURIComponent(url.pathname)
    serverLog.push(pathname)
    const file = join(outDir, pathname === '/' ? 'index.html' : pathname)
    if (!existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404
      res.end('nf')
      return
    }
    res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream')
    res.end(readFileSync(file))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as { port: number }).port

  const browserPath = findCaptureBrowser(
    process.env as Record<string, string | undefined>,
    process.env.HOME ?? process.env.USERPROFILE
  )
  assert.ok(browserPath, 'capture browser must exist on this machine')
  const browser = await puppeteer.launch({
    executablePath: browserPath!,
    headless: 'shell',
    args: [...EXPECTED_GL_FLAGS, '--no-sandbox', '--disable-dev-shm-usage']
  })
  let pageSide!: string[]
  try {
    const page = await browser.newPage()
    await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0', timeout: 30000 })
    pageSide = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((e) => new URL((e as PerformanceResourceTiming).name).pathname)
        .filter((p) => !p.startsWith('/favicon'))
    )
  } finally {
    await browser.close().catch(() => undefined)
    server.close()
  }

  const logged = serverLog.filter((p) => !p.startsWith('/favicon'))
  assert.ok(logged.includes('/index.html'), 'index.html must be requested: ' + logged.join(','))
  assert.ok(
    logged.some((p) => p.endsWith('/engine-probe@1.0.0.js')),
    'referenced component must be requested: ' + logged.join(',')
  )
  assert.ok(
    !logged.some((p) => /render-probe@/.test(p)),
    'B component module must not be requested: ' + logged.join(',')
  )
  assert.ok(!logged.some((p) => p.startsWith('/assets/')), 'no asset chain requests expected: ' + logged.join(','))

  // 导航文档本身走 navigation timing，不在 resource 列表里：两侧都排除后再比。
  const onlyA = new Set(logged.filter((p) => p !== '/index.html'))
  assert.deepEqual([...pageSide].sort(), [...onlyA].sort(), 'page observer and server log must agree')
})
