import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import test from 'node:test'

test(
  'installed standalone SDK reuses illustration geometry across independent palette swaps',
  { timeout: 240_000 },
  () => {
    const temp = mkdtempSync(join(tmpdir(), 'framegantry-prepared-illustration-'))
    try {
      const root = fileURLToPath(new URL('../../', import.meta.url))
      const packed = join(temp, 'pack')
      const project = join(temp, 'consumer')
      mkdirSync(packed)
      mkdirSync(project)
      execFileSync(process.execPath, ['src/tooling/scripts/package-sdk.mjs', packed, '1.0.0-local.dev'], { cwd: root })
      writeFileSync(join(project, 'package.json'), '{"private":true,"type":"module"}')
      execFileSync(
        'npm',
        ['install', '--offline', '--no-fund', '--no-audit', join(packed, 'framegantry-sdk-1.0.0-local.dev.tgz')],
        {
          cwd: project
        }
      )

      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import assert from 'node:assert/strict'
      import { registerHooks } from 'node:module'
      import { writeFileSync } from 'node:fs'
      registerHooks({ resolve(specifier, context, nextResolve) {
        if (/(three|compiler|puppeteer|hyperframes)/i.test(specifier))
          throw new Error('unexpected render dependency: ' + specifier)
        return nextResolve(specifier, context)
      } })
      const { illustrate, prepareIllustration } = await import('@framegantry/sdk/illustrate')
      const input = { width: 120, height: 160, slots: { count: 9, finish: 'relief' }, colors: { primary: '#113344' } }
      const snapshot = structuredClone(input)
      const prepared = prepareIllustration(input)
      const baseline = prepared.paint()
      assert.deepEqual(baseline, illustrate(snapshot))
      Object.defineProperty(input.slots, 'count', { get() { throw new Error('shape revisited') } })
      input.colors.primary = '#000000'
      const warm = prepared.paint({ primary: '#ff3377' })
      assert.deepEqual(warm, illustrate({ ...snapshot, colors: { primary: '#ff3377' } }))
      assert.notDeepEqual(warm, baseline)
      assert.deepEqual(prepared.paint(), baseline)
      assert.throws(() => prepared.paint({ count: '#000000' }), /E_AUTHORING_ILLUSTRATION/)
      writeFileSync('baseline.png', baseline)
      writeFileSync('warm.png', warm)
    `
        ],
        { cwd: project }
      )
      const decode = (file: string) => PNG.sync.read(readFileSync(join(project, file)))
      const first = decode('baseline.png')
      const second = decode('warm.png')
      assert.ok(first.data.some((value, index) => index % 4 === 3 && value === 255))
      assert.deepEqual(
        first.data.filter((_, i) => i % 4 === 3),
        second.data.filter((_, i) => i % 4 === 3)
      )
      assert.notDeepEqual(first.data, second.data)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  }
)
