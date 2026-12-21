import { RefuseError } from '@framegantry/schema/internal/errors'
import { createDomainScheduler, type ResolvedDomainNode } from '@framegantry/authoring/internal'
import { prepareDeclaredSolvers, type SolverInterpretation } from './domain-solve.ts'
import { resolveDomainBindings, type Producer, type Consumer, type orderReferences } from './bindings.ts'

export function createDomainMount(
  solveRequirements: SolverInterpretation['solveRequirements'],
  captureAssets: (instancePath: string) => ReadonlyArray<{ id: string; digest: string }> = () => []
) {
  const consumers: Array<{ node: ResolvedDomainNode; consume: (value: unknown) => void }> = []
  const dynamic: Array<{ node: ResolvedDomainNode; consume: (value: unknown) => void; index: number }> = []
  const publicOutputs: Producer[] = []
  const bindings: Consumer[] = []
  let resolved: ReturnType<typeof resolveDomainBindings> | undefined
  const scheduler = createDomainScheduler()
  let disposal: Promise<void> | undefined
  let disposed = false
  let started = false
  let sampling = false
  let prepared: Awaited<ReturnType<typeof prepareDeclaredSolvers>> | undefined
  const key = (identity: ResolvedDomainNode['identity']) =>
    JSON.stringify([identity.instancePath, identity.objectId, identity.resultName])
  function assertLive() {
    if (disposed) throw new Error('E_DOMAIN_STALE: mount disposed')
  }
  function deliver(consume: (value: unknown) => void, value: unknown) {
    assertLive()
    consume(value)
    assertLive()
  }
  function add(candidate: ResolvedDomainNode, consume: (value: unknown) => void) {
    if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
    consumers.push({ node: candidate, consume })
  }
  function publish(producer: Producer) {
    if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
    publicOutputs.push(producer)
  }
  async function prepareSnapshot(instanceShutters?: ReadonlySet<string>) {
    const items = consumers
    // 动态节点也可以只在挂载时注册，不能仅依靠装配里显式声明的 solve。
    // 这些节点跟随全片采样时钟，不能在实例快门的另一时刻消费。
    if (instanceShutters?.size) {
      for (const { node } of items) {
        const path = node.identity.instancePath
        if (node.execution.level !== 'L0' && instanceShutters.has(path))
          throw Object.assign(new Error('E_EXPOSURE_INSTANCE: dynamic solver on ' + path), {
            code: 'E_EXPOSURE_INSTANCE'
          })
      }
    }
    let nextBindings: ReturnType<typeof resolveDomainBindings>
    let next: Awaited<ReturnType<typeof prepareDeclaredSolvers>>
    try {
      nextBindings = resolveDomainBindings(publicOutputs, bindings)
      next = await prepareDeclaredSolvers(
        { solveRequirements },
        items.map(({ node }) => ({
          ...node,
          cache: {
            ...node.cache,
            // Capture after real mount-time reads have completed, including
            // asynchronous asset preparation after a node was registered.
            assets: (node.cache.assets.length ? node.cache.assets : captureAssets(node.identity.instancePath)).map(
              (asset) => ({ ...asset })
            )
          }
        })),
        scheduler
      )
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
    assertLive()
    const statics = new Map(
      items.filter(({ node }) => node.execution.level === 'L0').map((item) => [key(item.node.identity), item])
    )
    // Delivery must use the accepted dependency order, not registration order.
    // Otherwise a view may try to acquire resources its producer hasn't mounted.
    const staticConsumers = next.identities.flatMap((identity) => {
      const item = statics.get(key(identity))
      return item ? [item] : []
    })
    const values = staticConsumers.map(({ node }) => next.readPrepared(node.identity))
    for (const [i, { consume }] of staticConsumers.entries()) deliver(consume, values[i])
    await scheduler.releaseRetired()
    assertLive()
    const itemsByKey = new Map(items.map((item) => [key(item.node.identity), item]))
    dynamic.length = 0
    for (const [index, identity] of next.identities.entries()) {
      const id = key(identity)
      const item = itemsByKey.get(id)!
      if (item.node.execution.level !== 'L0') dynamic.push({ ...item, index })
    }
    prepared = next
    resolved = nextBindings
    return next
  }
  return {
    add,
    publish,
    forInstance(instancePath: string) {
      function requireOwner(path: string) {
        if (path !== instancePath) throw new Error('E_DOMAIN_SCOPE: ' + instancePath + ' cannot register for ' + path)
      }
      function ownedNode(node: ResolvedDomainNode): ResolvedDomainNode {
        requireOwner(node.identity.instancePath)
        for (const dep of node.dependencies) requireOwner(dep.instancePath)
        return {
          ...node,
          identity: { ...node.identity },
          dependencies: node.dependencies.map((dep) => ({ ...dep })),
          window: { ...node.window },
          cache: { ...node.cache, assets: node.cache.assets.map((asset) => ({ ...asset })) },
          control: node.control.map((claim) => ({ ...claim })),
          execution:
            node.execution.level === 'L1'
              ? { ...node.execution, error: { ...node.execution.error } }
              : { ...node.execution }
        }
      }
      return Object.freeze({
        add(candidate: ResolvedDomainNode, consume: (value: unknown) => void) {
          add(ownedNode(candidate), consume)
        },
        publish(producer: Producer) {
          requireOwner(producer.ref.instancePath)
          for (const dep of producer.dependencies) requireOwner(dep.instancePath)
          publish({
            ...producer,
            ref: { ...producer.ref },
            window: { ...producer.window },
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
    order(paths: readonly string[], extra: Parameters<typeof orderReferences>[1] = []) {
      if (!resolved) throw new Error('E_DOMAIN_NOT_READY: bindings not ready')
      return bindings.length || extra.length ? resolved.order(paths, extra) : [...paths]
    },
    read(instancePath: string, name: string, seconds: number) {
      if (!resolved) throw new Error('E_DOMAIN_NOT_READY: bindings not ready')
      const value = resolved.read(instancePath, name, seconds)
      assertLive()
      return value
    },
    resetViewReads() {
      assertLive()
      if (sampling || !resolved) throw new Error('E_DOMAIN_NOT_READY: cannot begin view observation')
      resolved.beginSample()
    },
    readCertifiedView(instancePath: string, name: string, seconds: number, certify: (result: unknown) => boolean) {
      if (sampling || !resolved) throw new Error('E_DOMAIN_NOT_READY: cannot observe adopted views')
      const value = resolved.read(instancePath, name, seconds, certify)
      assertLive()
      return value
    },
    dispose() {
      if (disposal) return disposal
      disposed = true
      resolved = undefined
      prepared = undefined
      consumers.length = dynamic.length = publicOutputs.length = bindings.length = 0
      // Close immediately, but let the synchronous reader that requested
      // disposal finish before its borrowed resources can be released.
      disposal = Promise.resolve().then(() => scheduler.dispose())
      return disposal
    },
    prepare(instanceShutters?: ReadonlySet<string>) {
      if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
      started = true
      return prepareSnapshot(instanceShutters)
    },
    sample(seconds: number) {
      if (!prepared) throw new Error('E_DOMAIN_NOT_READY: mount not prepared')
      if (sampling) throw new Error('E_DOMAIN_SAMPLE: reentrant host sample')
      resolved!.beginSample()
      const active = dynamic.filter(({ node }) => seconds >= node.window.fromSeconds && seconds < node.window.toSeconds)
      if (!active.length) return
      sampling = true
      try {
        prepared.sample(
          seconds,
          (values) => values,
          (values) => {
            for (const { index, consume } of active) deliver(consume, values[index])
          },
          true
        )
      } finally {
        sampling = false
      }
    }
  }
}
export { prepareVehicleCapture } from './vehicle-capture.ts'

export { prepareSceneProducer } from './scene-production.ts'
