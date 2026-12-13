import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { scanDiskRefs } from '../../../packages/engine/gates/src/pre/reference-closure.ts'

/**
 * G9 引用扫描的正反例（51e3cbe 改动的判据依据）。
 *
 * 正例：真实素材引用——必须被收集，交给「必须声明在 manifest.assets[]」那条判据去核。
 * 反例：SVG 本地片段（url(#id)）与运行期模板拼接（url(#" + id + ")）、data:/blob: ——
 *       它们不是文件引用，收进来会让每个用渐变/遮罩的工程都报 REF-UNDECLARED。
 * 这条用例的意义：把「该核的仍然核」写死，改扫描器不能顺手把真引用也漏掉。
 */
function withWorkDir(files: Record<string, string>, fn: (dir: string) => void): void {
  mkdirSync('out', { recursive: true })
  const dir = mkdtempSync(join('out', 'referenceClosureGate-refs-'))
  try {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
    fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('UT-G09-REFS-01 真实素材引用（src/href/url）全部被收集', () => {
  withWorkDir(
    {
      'index.html': '<img src="./assets/a.png"><link href="./assets/b.hdr">',
      'index.css': '.x{background:url(./assets/c.png)} .y{background:url("./assets/d.png")}',
      'index.js': 'const e = "./assets/e.woff2";'
    },
    (dir) => {
      const refs = scanDiskRefs(dir)
        .map((r) => r.url)
        .sort()
      assert.ok(refs.includes('./assets/a.png'), 'src attribute')
      assert.ok(refs.includes('./assets/b.hdr'), 'href attribute')
      assert.ok(refs.includes('./assets/c.png'), 'css url()')
      assert.ok(refs.includes('./assets/d.png'), 'css url("")')
    }
  )
})

test('UT-G09-REFS-02 SVG 本地片段与运行期模板拼接不被当成素材引用', () => {
  withWorkDir(
    {
      'index.html': '<svg><rect fill="url(#vp-g3)"/></svg>',
      'index.js':
        'function paint(id){ return "url(#" + id + ")"; }\n' +
        'var d = "data:image/png;base64,AAA"; var b = "blob:http://x/1";'
    },
    (dir) => {
      const refs = scanDiskRefs(dir).map((r) => r.url)
      assert.equal(
        refs.some((u) => u.startsWith('#')),
        false,
        'fragment refs are in-document, not assets: ' + JSON.stringify(refs)
      )
      assert.equal(
        refs.some((u) => /[\s+]/.test(u)),
        false,
        'template expressions are not paths: ' + JSON.stringify(refs)
      )
      assert.equal(
        refs.some((u) => u.startsWith('data:') || u.startsWith('blob:')),
        false,
        'inline/binary URLs are not asset paths: ' + JSON.stringify(refs)
      )
    }
  )
})
