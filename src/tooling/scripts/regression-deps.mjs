import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { compileAssembly, loadTheme, buildHyperframesArgv } from '../../../packages/sdk/api/src/index.ts'
import { writeRegressionReport } from './regression-report.mjs'
import { pooledSpawnSync } from '../../../tests/helpers/render-lock.ts'
import { sampleFrames, compareSamples } from './seek-samples.mjs'

const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const sha = (data) => createHash('sha256').update(data).digest('hex')
const root = process.cwd()
mkdirSync('out', { recursive: true })
const dir = mkdtempSync(resolve('out/regression-'))
const registry = read('components/registry/index.json').entries
const matrix = read('tests/fixtures/assembly-matrix.json')
const evidence = { lockfile: sha(readFileSync('package-lock.json')), subjects: [] }
const report = {
  status: 'fail',
  hostChains: [],
  evidence
}
async function check(key, action) {
  try {
    await action()
    report[key] = { status: 'pass' }
  } catch (error) {
    report[key] = { status: 'fail' }
    console.error(error)
    process.exitCode = 1
  }
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
}
const jobs = []
await check('sequentialRerender', async () => {
  for (const id of ['layout.two-column', 'atom.dither', 'atom.halftone', 'shot.orbit']) {
    const entry = registry.find((e) => e.id === id)
    const row = matrix.find((e) => e.component === id)
    const base = 'dark-grid'
    const count = 24
    const doc = {
      assemblyVersion: 'qpa/1.1.0',
      composition: {
        id: id.replace('.', '-'),
        width: row.width,
        height: row.height,
        seed: 7,
        fps: 24,
        durationFrames: count
      },
      theme: { base },
      components: [
        {
          path: 'main',
          component: { id, version: entry.version },
          stage: entry.modality,
          startFrame: 0,
          durationFrames: count,
          slots: row.slots1
        }
      ]
    }
    const outDir = join(dir, id)
    mkdirSync(outDir)
    const { artifact, plan } = await compileAssembly(doc, { root, outDir, theme: loadTheme(root, base), themeId: base })
    const render = (label, range) => {
      const output = join(outDir, label)
      const argv = buildHyperframesArgv({
        compositionFile: artifact.entry,
        outDir: output,
        fps: plan.fps,
        workers: 1,
        envDrift: false,
        compositionWidth: row.width,
        compositionHeight: row.height,
        range
      })
      const res = pooledSpawnSync(join(root, 'node_modules/.bin/hyperframes'), argv, {
        cwd: root,
        encoding: 'utf8',
        timeout: 300000
      })
      writeFileSync(output + '.log', res.stdout + '\n' + res.stderr)
      assert.equal(res.status, 0, output + ' ' + String(res.error ?? res.stderr).slice(-500))
      const files = readdirSync(output)
        .filter((f) => f.endsWith('.png'))
        .sort()
      assert.equal(files.length, range ? 1 : count, output)
      return files.map((f) => sha(readFileSync(join(output, f))))
    }
    const first = render('first')
    assert.deepEqual(render('second'), first, id)
    const item = { id, frames: count, frameDigest: sha(first.join('')) }
    evidence.subjects.push(item)
    jobs.push({ item, render, first, plan })
    const chain = entry.modality === 'three' ? '3d' : entry.modality
    if (!report.hostChains.includes(chain)) report.hostChains.push(chain)
    console.log(id, 'sequential', count)
  }
})
await check('seek', () => {
  assert.equal(jobs.length, 4)
  for (const { item, render, first, plan } of jobs) {
    const frames = sampleFrames(plan, item.id === 'layout.two-column' ? 20 : 2)
    const samples = frames.map((frame) => ({
      frame,
      hash: render('seek-' + frame, { startFrame: frame, endFrame: frame })[0]
    }))
    compareSamples(first, frames, samples)
    item.seek = frames
    console.log(item.id, 'seek', frames.length)
  }
})
await check('spec', () => execFileSync('npm', ['run', 'spec:sync'], { stdio: 'inherit' }))
await check('validator', () =>
  execFileSync(process.execPath, ['--test', 'tests/unit/validator/**/*.test.ts'], { stdio: 'inherit' })
)
if (!process.exitCode) {
  report.status = 'pass'
  writeRegressionReport(dir, report)
}
