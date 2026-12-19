import type { AssemblyDoc } from '@framegantry/schema'
import type { ResultRef } from '@framegantry/schema/internal/results'
import type { checkResultDeclarations } from './result-declarations.ts'

export type SubjectFocusIntent = {
  from: number
  to: number
  owner: string
  ordered: { ref: ResultRef; name: string }[]
  aperture: number
  range: number
}

type SceneInstance = {
  instancePath: string
  startFrame: number
  endFrame: number
  capabilities: { requiresThree?: boolean }
}

/** The focus declaration is a new consumer; authored outputs keep their existing ResultRef shape. */
export function prepareSubjectFocus(
  plan: NonNullable<AssemblyDoc['camera']>['plan'],
  instances: readonly SceneInstance[],
  declarations: ReturnType<typeof checkResultDeclarations>['outputsByInstance']
): SubjectFocusIntent[] {
  return (plan?.shots ?? []).flatMap(({ span: [from, to], dof }, shot) => {
    if (!dof || !('subjects' in dof)) return []
    const { subjects, aperture, range } = dof
    const owner = subjects[0]?.instancePath
    const scene = instances.find((entry) => entry.instancePath === owner)
    const where = '/camera/plan/shots/' + shot + '/dof/subjects'
    if (!owner || !scene?.capabilities.requiresThree || scene.startFrame > from || scene.endFrame < to)
      throw new Error('E_DOMAIN_CAMERA_FOCUS_SOURCE: ' + where + ' needs a single Three producer covering this shot')
    const seen = new Set<string>()
    const ordered = subjects.map((ref, i) => {
      const id = JSON.stringify([ref.objectId, ref.resultName])
      const outputs = declarations[owner]
      const output = outputs && Object.hasOwn(outputs, ref.resultName) ? outputs[ref.resultName] : undefined
      if (
        seen.has(id) ||
        ref.instancePath !== owner ||
        output?.kind !== 'screenProjection' ||
        (output.objectIds && !output.objectIds.includes(ref.objectId))
      )
        throw new Error(
          'E_DOMAIN_CAMERA_FOCUS_SOURCE: ' + where + '/' + i + ' is duplicate, undeclared or on another canvas'
        )
      seen.add(id)
      return { ref, name: '@camera-focus/' + shot + '/' + i }
    })
    return [{ from, to, owner, ordered, aperture, range }]
  })
}
