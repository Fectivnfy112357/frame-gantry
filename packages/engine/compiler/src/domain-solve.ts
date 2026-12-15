import { createDomainScheduler, type ResolvedDomainNode } from '@framegantry/authoring/internal'
import type { AssemblyNode } from '@framegantry/schema'

export interface SolverInterpretation {
  solveRequirements: Array<{
    instancePath: string
    declaredPath: string
    pointer: string
    solve: NonNullable<AssemblyNode['solve']>
  }>
}
export interface SolverFault {
  code: 'E_DOMAIN_OUTPUT'
  pointer: string
  stage: 'bind'
  what: string
  why: string
  alternatives: string[]
}

/** 按规范实例解析节点声明；只接受唯一可执行结果，不把声明悄悄丢弃。 */
export async function prepareDeclaredSolvers(
  interpretation: SolverInterpretation,
  candidates: readonly ResolvedDomainNode[],
  scheduler = createDomainScheduler(),
  makeRefusal: (fault: SolverFault) => Error = (fault) => new Error(fault.code + ': ' + fault.what + ': ' + fault.why)
) {
  const key = (identity: ResolvedDomainNode['identity']) =>
    JSON.stringify([identity.instancePath, identity.objectId, identity.resultName])
  const all = new Map(candidates.map((candidate) => [key(candidate.identity), candidate]))
  if (all.size !== candidates.length) throw new Error('E_DOMAIN_OUTPUT: duplicate candidates')
  const selected = new Map<string, ResolvedDomainNode>()
  const include = (candidate: ResolvedDomainNode, declared = false) => {
    const id = key(candidate.identity)
    if (selected.has(id)) {
      if (declared) selected.set(id, candidate)
      return
    }
    selected.set(id, candidate)
    for (const dependency of candidate.dependencies) {
      const input = all.get(key(dependency))
      if (!input) throw new Error('E_DOMAIN_OUTPUT: missing dependency ' + key(dependency))
      include(input)
    }
  }
  for (const requirement of interpretation.solveRequirements) {
    const matches = candidates.filter((candidate) => candidate.identity.instancePath === requirement.instancePath)
    const names = matches.map((candidate) => candidate.identity.objectId + '/' + candidate.identity.resultName).sort()
    const refuse = (why: string): never => {
      throw makeRefusal({
        code: 'E_DOMAIN_OUTPUT',
        pointer: requirement.pointer,
        stage: 'bind',
        what: requirement.instancePath + ' candidates: ' + (names.join(', ') || '(none)'),
        why,
        alternatives: names.length ? names : ['移除求解要求或选择公开可求解结果的组件']
      })
    }
    if (matches.length !== 1) refuse(matches.length ? '求解输出不唯一' : '没有可定位的求解输出')
    const candidate = matches[0]!
    if (candidate.execution.level !== requirement.solve.level) refuse('候选结果不支持 ' + requirement.solve.level)
    let execution = candidate.execution
    if (execution.level === 'L1') execution = { ...execution, maxError: requirement.solve.errorBound! }
    if (execution.level === 'L2') execution = { ...execution, budgetMs: requirement.solve.budgetMs! }
    include({ ...candidate, execution }, true)
  }
  for (const candidate of candidates) include(candidate)
  return scheduler.prepare([...selected.values()])
}
