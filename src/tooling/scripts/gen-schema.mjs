import { writeFileSync, mkdirSync } from 'node:fs'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { projectSchema } from '../../../packages/engine/schema/src/project.ts'
import { manifestSchema } from '../../../packages/engine/schema/src/manifest.ts'
import { planSchema } from '../../../packages/engine/schema/src/plan.ts'

const outDir = new URL('../../../packages/engine/schema/src/json-schema/', import.meta.url)
mkdirSync(outDir, { recursive: true })

const targets = [
  ['project.schema.json', projectSchema],
  ['manifest.schema.json', manifestSchema],
  ['plan.schema.json', planSchema]
]

for (const [name, schema] of targets) {
  const json = zodToJsonSchema(schema, { name: name.replace('.schema.json', ''), $refStrategy: 'none' })
  writeFileSync(new URL(name, outDir), JSON.stringify(json, null, 2) + '\n')
  console.log('wrote', name)
}
