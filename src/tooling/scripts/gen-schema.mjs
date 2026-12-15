import { writeFileSync, mkdirSync } from 'node:fs'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { projectSchema } from '../../../packages/engine/schema/src/project.ts'
import { manifestSchema } from '../../../packages/engine/schema/src/manifest.ts'
import { planSchema } from '../../../packages/engine/schema/src/plan.ts'
import { resultSchemas } from '../../../packages/engine/schema/src/results.ts'
import {
  audioScoreDocSchema,
  cameraDocSchema,
  characterDocSchema,
  figureDocSchema,
  motionDocSchema,
  playDocSchema,
  rasterChainDocSchema,
  shapeDocSchema,
  stageDocSchema,
  timelineDocSchema,
  typeDocSchema
} from '../../../packages/engine/schema/src/docs/schemas.ts'

const outDir = new URL('../../../packages/engine/schema/src/json-schema/', import.meta.url)
mkdirSync(outDir, { recursive: true })

const targets = [
  ['project.schema.json', projectSchema],
  ['manifest.schema.json', manifestSchema],
  ['plan.schema.json', planSchema]
]

for (const [key, schema] of Object.entries(resultSchemas)) targets.push(['results-' + key + '.schema.json', schema])

for (const [name, schema] of targets) {
  // 项目时间线可递归；none 会把子节点生成成任意值，必须保留根引用。
  const json = zodToJsonSchema(schema, {
    name: name.replace('.schema.json', ''),
    $refStrategy: name === 'project.schema.json' ? 'root' : 'none'
  })
  writeFileSync(new URL(name, outDir), JSON.stringify(json, null, 2) + '\n')
  console.log('wrote', name)
}

// 装配文档骨架：四份落到 json-schema/docs/，与契约快照分开——
// 它们是「写文档时能校验什么」的外形，不是 planProject 的冻结契约。
const docsDir = new URL('docs/', outDir)
mkdirSync(docsDir, { recursive: true })
const docTargets = [
  ['shape-doc.schema.json', shapeDocSchema],
  ['figure-doc.schema.json', figureDocSchema],
  ['type-doc.schema.json', typeDocSchema],
  ['raster-chain-doc.schema.json', rasterChainDocSchema],
  // ModelDoc 扩字段不另生成（它的可执行校验在 scene3d），其余七份按 kind 各一份
  ['character-doc.schema.json', characterDocSchema],
  ['timeline-doc.schema.json', timelineDocSchema],
  ['camera-doc.schema.json', cameraDocSchema],
  ['stage-doc.schema.json', stageDocSchema],
  ['motion-doc.schema.json', motionDocSchema],
  ['audio-score-doc.schema.json', audioScoreDocSchema],
  ['play-doc.schema.json', playDocSchema]
]
for (const [name, schema] of docTargets) {
  const json = zodToJsonSchema(schema, { name: name.replace('.schema.json', ''), $refStrategy: 'none' })
  writeFileSync(new URL(name, docsDir), JSON.stringify(json, null, 2) + '\n')
  console.log('wrote docs/' + name)
}
