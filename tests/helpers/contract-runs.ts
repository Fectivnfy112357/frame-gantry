import { currentComponentDigest } from '@framegantry/compiler'
import { digestOf } from '@framegantry/schema'
import { listComponents } from '@framegantry/registry'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
export const sampleRuns = (dir?: string) =>
  ['dark-grid', 'light-editorial'].flatMap((theme) =>
    ['a', 'b'].map((subject) => ({
      theme,
      subject,
      passed: true,
      contentDigest: digestOf(subject),
      themeDigest: digestOf(theme),
      sceneDigest: digestOf(subject),
      pixelDigest: digestOf([theme, subject]),
      moduleDigest: dir ? currentComponentDigest(dir) : digestOf('test-module'),
      verdicts: ['G3/THEME-GUARD-OK=pass']
    }))
  )
export const samplePublish = (root: string) => ({
  baseline: { available: true },
  contractTests: listComponents(root).map((c) => {
    const { id, version } = JSON.parse(readFileSync(join(c.dir, 'manifest.json'), 'utf8'))
    return { componentId: id, version, runs: sampleRuns(c.dir) }
  })
})
