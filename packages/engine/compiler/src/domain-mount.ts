import type { ResolvedDomainNode } from '@framegantry/authoring/internal'
import { prepareDeclaredSolvers, type SolverInterpretation } from './domain-solve.ts'

export function createDomainMount(solveRequirements: SolverInterpretation['solveRequirements']) {
  const candidates: ResolvedDomainNode[] = []
  const consumers: Array<{ identity: ResolvedDomainNode['identity']; consume: (value: unknown) => void }> = []
  let started = false
  return {
    add(candidate: ResolvedDomainNode, consume: (value: unknown) => void) {
      if (started) throw new Error('E_DOMAIN_MOUNT: already preparing')
      candidates.push(candidate)
      consumers.push({ identity: candidate.identity, consume })
    },
    async prepare() {
      if (started) throw new Error('E_DOMAIN_MOUNT: already preparing')
      started = true
      const prepared = await prepareDeclaredSolvers({ solveRequirements }, candidates)
      const values = consumers.map(({ identity }) => prepared.readPrepared(identity))
      consumers.forEach(({ consume }, i) => consume(values[i]))
      return prepared
    }
  }
}
