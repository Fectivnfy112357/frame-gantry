import { writeFileSync, mkdirSync } from 'node:fs'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { projectSchema } from '../../../packages/engine/schema/src/project.ts'
import { manifestSchema } from '../../../packages/engine/schema/src/manifest.ts'
import { planSchema } from '../../../packages/engine/schema/src/plan.ts'
import {
  figureDocSchema,
  rasterChainDocSchema,
  shapeDocSchema,
  typeDocSchema
} from '../../../packages/engine/schema/src/docs/schemas.ts'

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

// 装配文档骨架（§4.3 C6）：四份落到 json-schema/docs/，与契约快照分开——
// 它们是「写文档时能校验什么」的外形，不是 planProject 的冻结契约。
const docsDir = new URL('docs/', outDir)
mkdirSync(docsDir, { recursive: true })
const docTargets = [
  ['shape-doc.schema.json', shapeDocSchema],
  ['figure-doc.schema.json', figureDocSchema],
  ['type-doc.schema.json', typeDocSchema],
  ['raster-chain-doc.schema.json', rasterChainDocSchema]
]
for (const [name, schema] of docTargets) {
  const json = zodToJsonSchema(schema, { name: name.replace('.schema.json', ''), $refStrategy: 'none' })
  writeFileSync(new URL(name, docsDir), JSON.stringify(json, null, 2) + '\n')
  console.log('wrote docs/' + name)
}
