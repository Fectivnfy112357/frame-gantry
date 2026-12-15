import { RefuseError } from '@framegantry/schema/internal/errors'
import { createDomainScheduler, type ResolvedDomainNode } from '@framegantry/authoring/internal'
import { prepareDeclaredSolvers, type SolverInterpretation } from './domain-solve.ts'
import { resolveDomainBindings, type Producer, type Consumer } from './bindings.ts'

export function createDomainMount(solveRequirements: SolverInterpretation['solveRequirements']) {
  const candidates: ResolvedDomainNode[] = []
  const consumers: Array<{ node: ResolvedDomainNode; consume: (value: unknown) => void }> = []
  const dynamic: Array<{ node: ResolvedDomainNode; consume: (value: unknown) => void; index: number }> = []
  const publicOutputs: Producer[] = []
  const bindings: Consumer[] = []
  let resolved: ReturnType<typeof resolveDomainBindings> | undefined
  const scheduler = createDomainScheduler()
  let disposed = false
  let started = false
  let prepared: Awaited<ReturnType<typeof prepareDeclaredSolvers>> | undefined
  const key = (identity: ResolvedDomainNode['identity']) =>
    JSON.stringify([identity.instancePath, identity.objectId, identity.resultName])
  function add(candidate: ResolvedDomainNode, consume: (value: unknown) => void) {
    if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
    candidates.push(candidate)
    consumers.push({ node: candidate, consume })
  }
  function publish(producer: Producer) {
    if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
    publicOutputs.push(producer)
  }
  return {
    add,
    publish,
    forInstance(instancePath: string) {
      function requireOwner(path: string) {
        if (path !== instancePath) throw new Error('E_DOMAIN_SCOPE: ' + instancePath + ' cannot register for ' + path)
      }
      return Object.freeze({
        add(candidate: ResolvedDomainNode, consume: (value: unknown) => void) {
          requireOwner(candidate.identity.instancePath)
          for (const dep of candidate.dependencies) requireOwner(dep.instancePath)
          add(
            {
              ...candidate,
              identity: { ...candidate.identity },
              dependencies: candidate.dependencies.map((dep) => ({ ...dep }))
            },
            consume
          )
        },
        publish(producer: Producer) {
          requireOwner(producer.ref.instancePath)
          for (const dep of producer.dependencies) requireOwner(dep.instancePath)
          publish({
            ...producer,
            ref: { ...producer.ref },
            dependencies: producer.dependencies.map((dep) => ({ ...dep }))
          })
        }
      })
    },
    mountRefusal(cause: unknown, instancePath: string, dependents: readonly string[]) {
      const match = cause instanceof Error ? /^(E_DOMAIN_[A-Z0-9_]+):\s*(.*)$/.exec(cause.message) : null
      if (!match) return undefined
      const [, code, description] = match
      const original = cause instanceof RefuseError ? cause.detail : undefined
      return Object.assign(
        new RefuseError(code!, {
          what: instancePath + ': ' + (original?.what ?? description),
          why: original?.why ?? 'mount cannot establish the declared domain result',
          alternatives: original?.alternatives ?? ['check the operation, resource and result reference']
        }),
        { code, cause, dependents }
      )
    },
    bind(consumer: Consumer) {
      if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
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
    async dispose() {
      if (disposed) return
      disposed = true
      resolved = undefined
      prepared = undefined
      consumers.length = dynamic.length = candidates.length = publicOutputs.length = bindings.length = 0
      await scheduler.dispose()
    },
    async prepare() {
      if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
      started = true
      let nextBindings: ReturnType<typeof resolveDomainBindings>
      let next: Awaited<ReturnType<typeof prepareDeclaredSolvers>>
      try {
        nextBindings = resolveDomainBindings(publicOutputs, bindings)
        next = await prepareDeclaredSolvers({ solveRequirements }, candidates, scheduler)
      } catch (error) {
        if (error instanceof RefuseError) throw Object.assign(error, { code: error.reason })
        if (!(error instanceof Error) || !error.message.startsWith('E_DOMAIN_')) throw error
        const [reason, ...detail] = error.message.split(':')
        throw Object.assign(
          new RefuseError(reason!, {
            what: detail.join(':'),
            why: '挂载时无法建立可用的领域结果',
            alternatives: ['核对来源、活动区间和求解要求']
          }),
          { code: reason, cause: error }
        )
      }
      if (disposed) throw new Error('E_DOMAIN_STALE: mount disposed')
      const staticConsumers = consumers.filter(({ node }) => node.execution.level === 'L0')
      const values = staticConsumers.map(({ node }) => next.readPrepared(node.identity))
      staticConsumers.forEach(({ consume }, i) => consume(values[i]))
      const positions = new Map(next.identities.map((id, i) => [key(id), i]))
      for (const item of consumers)
        if (item.node.execution.level !== 'L0')
          dynamic.push({ ...item, index: positions.get(key(item.node.identity))! })
      prepared = next
      resolved = nextBindings
      return next
    },
    sample(seconds: number) {
      if (!prepared) throw new Error('E_DOMAIN_NOT_READY: mount not prepared')
      resolved!.beginSample()
      const active = dynamic.filter(
        ({ node }) =>
          node.execution.level !== 'L0' && seconds >= node.window.fromSeconds && seconds < node.window.toSeconds
      )
      if (!active.length) return
      prepared.sample(
        seconds,
        (values) => values,
        (values) => {
          for (const { index, consume } of active) consume(values[index])
        },
        true
      )
    }
  }
}
