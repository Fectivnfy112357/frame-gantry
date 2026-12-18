import { RefuseError } from '@framegantry/schema/internal/errors'
import { createDomainScheduler, type ResolvedDomainNode } from '@framegantry/authoring/internal'
import { prepareDeclaredSolvers, type SolverInterpretation } from './domain-solve.ts'
import { resolveDomainBindings, type Producer, type Consumer } from './bindings.ts'

export function createDomainMount(
  solveRequirements: SolverInterpretation['solveRequirements'],
  captureAssets: (instancePath: string) => ReadonlyArray<{ id: string; digest: string }> = () => []
) {
  let consumers: Array<{ node: ResolvedDomainNode; consume: (value: unknown) => void }> = []
  const dynamic: Array<{ node: ResolvedDomainNode; consume: (value: unknown) => void; index: number }> = []
  const publicOutputs: Producer[] = []
  const bindings: Consumer[] = []
  let resolved: ReturnType<typeof resolveDomainBindings> | undefined
  const scheduler = createDomainScheduler()
  let disposal: Promise<void> | undefined
  let disposed = false
  let started = false
  let preparing = false
  let sampling = false
  const delivered = new Map<string, string>()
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
  async function prepareSnapshot(items: typeof consumers) {
    preparing = true
    // 新版等待或失败期间，不能让旧结果再次进入绘制。
    prepared = undefined
    resolved = undefined
    try {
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
      const changed = staticConsumers.filter(
        ({ node }) => delivered.get(key(node.identity)) !== next.versionOf(node.identity)
      )
      const values = changed.map(({ node }) => next.readPrepared(node.identity))
      for (const [i, { consume }] of changed.entries()) deliver(consume, values[i])
      await scheduler.releaseRetired()
      assertLive()
      const itemsByKey = new Map(items.map((item) => [key(item.node.identity), item]))
      dynamic.length = 0
      for (const [index, identity] of next.identities.entries()) {
        const id = key(identity)
        const item = itemsByKey.get(id)!
        if (item.node.execution.level === 'L0') delivered.set(id, next.versionOf(identity)!)
        else dynamic.push({ ...item, index })
      }
      consumers = items
      prepared = next
      resolved = nextBindings
      return next
    } catch (error) {
      // A failed prepare may already have replaced scheduler resources or called some
      // consumers. Content equality alone is not proof the next view holds the new objects.
      delivered.clear()
      throw error
    } finally {
      preparing = false
    }
  }
  /** 由宿主切换已登记结果的输入快照。引用拓扑或实例窗口变化走重新装配。 */
  function revise(replacements: readonly ResolvedDomainNode[]) {
    if (!started || preparing || sampling || disposed) throw new Error('E_DOMAIN_MOUNT: cannot revise now')
    const patches = new Map(replacements.map((node) => [key(node.identity), node]))
    if (patches.size !== replacements.length) throw new Error('E_DOMAIN_DUPLICATE: revision patches')
    const next = consumers.map((existing) => {
      const id = key(existing.node.identity)
      const node = patches.get(id)
      if (!node) return existing
      patches.delete(id)
      if (
        existing.node.window.fromSeconds !== node.window.fromSeconds ||
        existing.node.window.toSeconds !== node.window.toSeconds ||
        existing.node.execution.level !== node.execution.level ||
        JSON.stringify(existing.node.dependencies.map(key)) !== JSON.stringify(node.dependencies.map(key))
      )
        throw new Error('E_DOMAIN_REBIND: revision must reassemble changed topology ' + id)
      return { node, consume: existing.consume }
    })
    if (patches.size) throw new Error('E_DOMAIN_MISSING: cannot revise an undeclared result')
    return prepareSnapshot(next)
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
        revise(replacements: readonly ResolvedDomainNode[]) {
          if (!replacements.length) return Promise.resolve()
          // 组件只能获知是否提交成功，不能取得宿主快照。
          return revise(replacements.map(ownedNode)).then(() => undefined)
        },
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
    order(paths: readonly string[]) {
      if (!resolved) throw new Error('E_DOMAIN_NOT_READY: bindings not ready')
      return bindings.length ? resolved.order(paths) : [...paths]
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
      delivered.clear()
      // Close immediately, but let the synchronous reader that requested
      // disposal finish before its borrowed resources can be released.
      disposal = Promise.resolve().then(() => scheduler.dispose())
      return disposal
    },
    prepare() {
      if (started || disposed) throw new Error('E_DOMAIN_MOUNT: already preparing or disposed')
      started = true
      return prepareSnapshot(consumers)
    },
    revise,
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
