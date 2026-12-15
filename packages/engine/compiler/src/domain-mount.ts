import type { ResolvedDomainNode } from '@framegantry/authoring/internal'
import { prepareDeclaredSolvers, type SolverInterpretation } from './domain-solve.ts'
import { resolveDomainBindings, type Producer, type Consumer } from './bindings.ts'

export function createDomainMount(solveRequirements: SolverInterpretation['solveRequirements']) {
  const candidates: ResolvedDomainNode[] = []
  const consumers: Array<{ node: ResolvedDomainNode; consume: (value: unknown) => void }> = []
  const publicOutputs: Producer[] = []
  const bindings: Consumer[] = []
  let resolved: ReturnType<typeof resolveDomainBindings> | undefined
  let started = false
  let prepared: Awaited<ReturnType<typeof prepareDeclaredSolvers>> | undefined
  const key = (identity: ResolvedDomainNode['identity']) =>
    JSON.stringify([identity.instancePath, identity.objectId, identity.resultName])
  return {
    add(candidate: ResolvedDomainNode, consume: (value: unknown) => void) {
      if (started) throw new Error('E_DOMAIN_MOUNT: already preparing')
      candidates.push(candidate)
      consumers.push({ node: candidate, consume })
    },
    publish(producer: Producer) {
      if (started) throw new Error('E_DOMAIN_MOUNT: already preparing')
      publicOutputs.push(producer)
    },
    bind(consumer: Consumer) {
      if (started) throw new Error('E_DOMAIN_MOUNT: already preparing')
      bindings.push(consumer)
    },
    order(paths: readonly string[]) {
      if (!resolved) throw new Error('E_DOMAIN_NOT_READY: bindings not ready')
      return bindings.length ? resolved.order(paths) : [...paths]
    },
    read(instancePath: string, name: string, seconds: number) {
      if (!resolved) throw new Error('E_DOMAIN_NOT_READY: bindings not ready')
      return resolved.read(instancePath, name, seconds)
    },
    async prepare() {
      if (started) throw new Error('E_DOMAIN_MOUNT: already preparing')
      started = true
      const nextBindings = resolveDomainBindings(publicOutputs, bindings)
      const next = await prepareDeclaredSolvers({ solveRequirements }, candidates)
      const staticConsumers = consumers.filter(({ node }) => node.execution.level === 'L0')
      const values = staticConsumers.map(({ node }) => next.readPrepared(node.identity))
      staticConsumers.forEach(({ consume }, i) => consume(values[i]))
      prepared = next
      resolved = nextBindings
      return next
    },
    sample(seconds: number) {
      if (!prepared) throw new Error('E_DOMAIN_NOT_READY: mount not prepared')
      const active = consumers.filter(
        ({ node }) =>
          node.execution.level !== 'L0' && seconds >= node.window.fromSeconds && seconds < node.window.toSeconds
      )
      if (!active.length) return
      const positions = new Map(prepared.identities.map((identity, index) => [key(identity), index]))
      prepared.sample(
        seconds,
        (values) => values,
        (values) => {
          for (const { node, consume } of active) consume(values[positions.get(key(node.identity))!])
        },
        true
      )
    }
  }
}
