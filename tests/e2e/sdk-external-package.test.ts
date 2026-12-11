import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

test(
  'E2E-SDK-EXTERNAL-01 installs one SDK tarball and renders without project engine sources',
  { timeout: 300_000 },
  async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'framegantry-external-sdk-'))
    try {
      const packDir = join(tempRoot, 'pack')
      const projectRoot = join(tempRoot, 'project')
      await Promise.all([mkdir(packDir), mkdir(projectRoot)])
      const packed = spawnSync(process.execPath, ['src/tooling/scripts/package-sdk.mjs', packDir, '0.1.1-local.6'], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 180_000
      })
      assert.equal(packed.status, 0, packed.stdout + packed.stderr)
      const tarball = join(packDir, 'framegantry-sdk-0.1.1-local.6.tgz')

      await writeFile(join(projectRoot, 'package.json'), JSON.stringify({ private: true, type: 'module' }) + '\n')
      const install = spawnSync('npm', ['install', tarball, '--no-audit', '--no-fund'], {
        cwd: projectRoot,
        encoding: 'utf8',
        timeout: 180_000
      })
      assert.equal(install.status, 0, install.stdout + install.stderr)
      assert.equal(
        await exists(join(projectRoot, 'packages/engine')),
        false,
        'consumer project must not contain engine sources'
      )
      assert.equal(await exists(join(projectRoot, 'components')), false, 'built-in components must not need copying')

      const project = {
        id: 'external-sdk-e2e',
        fps: 24,
        width: 320,
        height: 240,
        durationFrames: 24,
        seed: 7,
        theme: { base: 'dark-grid' },
        timeline: [
          {
            id: 'main',
            component: { id: 'layout.title-card', version: '1.0.0' },
            startFrame: 0,
            durationFrames: 24,
            slots: { title: 'FrameGantry', kicker: 'SDK proof' }
          }
        ]
      }
      await writeFile(join(projectRoot, 'project.json'), JSON.stringify(project, null, 2) + '\n')
      const renderScript = [
        "import { readFile } from 'node:fs/promises'",
        "import { resolve } from 'node:path'",
        "import { run } from '@framegantry/sdk'",
        "const project = JSON.parse(await readFile('project.json', 'utf8'))",
        "const result = await run(project, { root: process.cwd(), outDir: resolve('out/render'), entry: 'render', workers: 1, envDrift: false, format: 'mp4' })",
        "console.log('RESULT_JSON:' + JSON.stringify({ exitCode: result.exitCode, framesCount: result.framesCount, status: result.fingerprint?.status, verdicts: result.verdicts.filter(v => v.status !== 'pass').map(v => ({ gateId: v.gateId, ruleId: v.ruleId, status: v.status })) }))"
      ].join(';')
      const rendered = spawnSync(process.execPath, ['--input-type=module', '-e', renderScript], {
        cwd: projectRoot,
        encoding: 'utf8',
        timeout: 180_000
      })
      assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr)
      const resultLine = rendered.stdout.split('\n').find((line) => line.startsWith('RESULT_JSON:'))
      assert.ok(resultLine, rendered.stdout + rendered.stderr)
      const result = JSON.parse(resultLine.slice('RESULT_JSON:'.length)) as {
        exitCode: number
        framesCount: number
        status: string
        verdicts: Array<{ gateId: string; ruleId: string; status: string }>
      }
      assert.equal(result.framesCount, 24)
      assert.equal(result.status, 'unverified')
      assert.equal(result.exitCode, 12)
      assert.ok(result.verdicts.some((v) => v.gateId === 'G21' && v.status === 'not-implemented'))
      assert.ok(
        !result.verdicts.some(
          (v) => (v.gateId === 'G3' && v.ruleId === 'G3/THEME-UNAVAILABLE') || v.ruleId === 'G20/COL-THEME-UNAVAILABLE'
        ),
        'packaged theme must be available without a project components directory'
      )
      const outputDir = join(projectRoot, 'out/render')
      assert.equal(
        (await readdir(join(outputDir, 'frames'))).filter((name) => /^frame_\d+\.png$/.test(name)).length,
        24
      )
      assert.ok((await readFile(join(outputDir, 'out.mp4'))).byteLength > 0)
      assert.ok((await readFile(join(outputDir, 'run-manifest.json'), 'utf8')).includes('"entry": "render"'))
    } finally {
      await rm(tempRoot, { recursive: true, force: true })
    }
  }
)

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}
