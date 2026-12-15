import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { ResolvedComposition } from '@framegantry/registry'
import type { AssemblyFault } from '@framegantry/schema'

const kind = z.enum(['attachPoint', 'screenProjection'])
const declarations = z.strictObject({
  inputs: z.record(z.string().min(1), z.strictObject({ kind, required: z.boolean() })).optional(),
  outputs: z
    .record(z.string().min(1), z.strictObject({ kind, objectIds: z.array(z.string().min(1)).min(1).optional() }))
    .optional()
})
type Declarations = z.infer<typeof declarations>
export type ResultInputs = Record<string, { kind: z.infer<typeof kind>; required: boolean }>

/** 只读组件随包声明，不加载组件代码。对象集合若依赖资产，按已声明的结果名延后到挂载。 */
export function checkResultDeclarations({ instances, componentDirs }: ResolvedComposition): {
  faults: AssemblyFault[]
  byInstance: Record<string, ResultInputs>
} {
  const byPath = new Map(instances.map((instance) => [instance.instancePath, instance]))
  const parsed = new Map<string, Declarations>()
  const faults: AssemblyFault[] = []
  const byInstance: Record<string, ResultInputs> = Object.create(null)
  for (const consumer of instances) {
    for (const [name, ref] of Object.entries(consumer.resultRefs ?? {})) {
      const source = byPath.get(ref.instancePath)
      const what =
        consumer.instancePath + '/' + name + ' -> ' + ref.instancePath + '/' + ref.objectId + '/' + ref.resultName
      function reject(code: string, why: string, alternative: string) {
        faults.push({ code, stage: 'bind', pointer: '/components', what, why, alternatives: [alternative] })
      }
      function load(id: string) {
        const prior = parsed.get(id)
        if (prior) return prior
        const dir = componentDirs.get(id)
        if (!dir) return {}
        const file = join(dir, 'src', 'domain-results.json')
        let value: Declarations = {}
        try {
          value = declarations.parse(JSON.parse(readFileSync(file, 'utf8')))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            reject('E_DOMAIN_DECLARATION', String(error), 'fix the component result declaration for ' + id)
          }
        }
        parsed.set(id, value)
        return value
      }
      const consumerDecl = load(consumer.id)
      const input = Object.hasOwn(consumerDecl.inputs ?? {}, name) ? consumerDecl.inputs![name] : undefined
      const sourceDecl = source ? load(source.id) : {}
      const output = Object.hasOwn(sourceDecl.outputs ?? {}, ref.resultName)
        ? sourceDecl.outputs![ref.resultName]
        : undefined
      if (input) (byInstance[consumer.instancePath] ??= Object.create(null))[name] = input
      if (!input || !output || (output.objectIds && !output.objectIds.includes(ref.objectId))) {
        reject(
          'E_DOMAIN_MISSING',
          'reference is not declared by both components',
          'choose a declared input and public output'
        )
      } else if (input.kind !== output.kind) {
        reject(
          'E_DOMAIN_KIND',
          'consumer expects ' + input.kind + ' but producer declares ' + output.kind,
          'choose a result in the required coordinate space'
        )
      } else if (
        input.required &&
        source &&
        (source.startFrame > consumer.startFrame || source.endFrame < consumer.endFrame)
      ) {
        reject(
          'E_DOMAIN_TIME',
          'source instance cannot cover the required consumer window',
          'align the instance windows'
        )
      }
    }
  }
  return { faults, byInstance }
}
