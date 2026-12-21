type Release = (value: unknown) => void | Promise<void>
type Retirement = { value: unknown; release: Release }

export const isDomainResource = (value: unknown): value is object =>
  (typeof value === 'object' && value !== null) || typeof value === 'function'

/** Owns release queues and leases; the scheduler decides which selections are obsolete. */
export function createDomainRetirement(hooks: {
  collectObsolete(): readonly { value: unknown; release?: Release }[]
  hasCurrentValue(value: object): boolean
  onClose(): void
}) {
  const borrows = new Map<object, number>()
  const delayedReleaseErrors: unknown[] = []
  const retired: Retirement[] = []
  const approvedRetirements: Retirement[] = []
  const released = new WeakSet<object>()
  async function releaseOnce(item: Retirement) {
    if (isDomainResource(item.value)) {
      if (released.has(item.value)) return
      released.add(item.value)
    }
    const completion = item.release(item.value)
    if (!disposalSettled && disposal !== undefined && completion === disposal)
      throw new Error('E_DOMAIN_RELEASE_CYCLE: a release cannot await its own scheduler disposal')
    // Only the exact closing promise is detectable here; a release must not
    // indirectly await its owner through another promise either.
    await completion
  }
  let closed = false
  let disposal: Promise<void> | undefined
  let disposalSettled = false
  const activeRetirements = new Set<Promise<void>>()
  function trackRetirement(work: () => Promise<void>) {
    // Register before invoking user release hooks. The tracking observer
    // removes settled work; the returned promise still belongs to its caller.
    let resolve!: () => void
    let reject!: (error: unknown) => void
    const job = new Promise<void>((accepted, refused) => {
      resolve = accepted
      reject = refused
    })
    activeRetirements.add(job)
    const forget = () => {
      activeRetirements.delete(job)
    }
    void job.then(forget, forget)
    // Keep the resource marked released before yielding to another producer.
    void work().then(resolve, reject)
    return job
  }
  function retire(value: unknown, release?: Release) {
    if (release) retired.push({ value, release })
  }
  function claimRetired() {
    for (const item of hooks.collectObsolete()) retire(item.value, item.release)
    approvedRetirements.unshift(...retired.splice(0).reverse())
    return claimApproved()
  }
  function releaseUnpublished(value: unknown, release: Release) {
    // A retired alias already carries the original host's disposal responsibility.
    if (isDomainResource(value) && retired.some((entry) => entry.value === value)) return
    const item = { value, release }
    if (isDomainResource(value) && (borrows.has(value) || hooks.hasCurrentValue(value)))
      approvedRetirements.unshift(item)
    else return trackRetirement(() => releaseOnce(item))
  }
  function borrow(values: ReadonlySet<object>) {
    for (const value of values) borrows.set(value, (borrows.get(value) ?? 0) + 1)
    const endBorrow = async () => {
      for (const value of values) {
        const count = borrows.get(value)!
        if (count === 1) borrows.delete(value)
        else borrows.set(value, count - 1)
      }
      await reclaimApproved()
    }
    return (cleanup: Promise<unknown> | undefined) => {
      if (!cleanup) return endBorrow()
      // A deadline bounds reporting, not how long cooperative cancellation
      // may continue to use inputs. Keep the original lease through settlement.
      void cleanup.then(endBorrow, endBorrow).catch((error) => delayedReleaseErrors.push(error))
    }
  }
  function claimApproved() {
    return { pending: approvedRetirements.splice(0), errors: delayedReleaseErrors.splice(0) }
  }
  function runClaim({ pending, errors }: ReturnType<typeof claimApproved>) {
    if (!pending.length && !errors.length) return Promise.resolve()
    return trackRetirement(() => releaseBatch(pending, errors))
  }
  function reclaimApproved() {
    return runClaim(claimApproved())
  }
  function releaseRetired() {
    if (disposal) {
      // A timed-out producer can return its still-valid borrow after close.
      // A follow-up drain can report a late release failure, never claim
      // ownership of the closing batch or change its already settled result.
      if (disposalSettled && delayedReleaseErrors.length)
        return runClaim({ pending: [], errors: delayedReleaseErrors.splice(0) })
      return disposal
    }
    return runClaim(claimRetired())
  }
  async function releaseBatch(pending: Retirement[], errors: unknown[]) {
    // Entries enter this queue only after a host commit, or if they were never published.
    // Completion of a borrow may reclaim those entries, not a newer pending host binding.
    for (const item of pending) {
      if (isDomainResource(item.value)) {
        if (retired.some((entry) => entry.value === item.value) || hooks.hasCurrentValue(item.value)) {
          // A re-adopted object needs fresh approval after its latest host binding is replaced.
          retired.push(item)
          continue
        }
        if (borrows.has(item.value)) {
          approvedRetirements.push(item)
          continue
        }
      }
      try {
        await releaseOnce(item)
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw new AggregateError(errors, 'E_DOMAIN_RELEASE: result retirement failed')
  }
  return {
    get closed() {
      return closed
    },
    hasReleased: (value: unknown) => isDomainResource(value) && released.has(value),
    borrow,
    retire,
    releaseUnpublished,
    releaseRetired,
    dispose() {
      if (disposal) return disposal
      closed = true
      hooks.onClose()
      // Wait for owners that already started or claimed a release, as well as
      // this disposal's own drain. Timed-out work with a live borrow retains
      // its lease and reclaims separately when it eventually settles.
      const pending = [...activeRetirements]
      const closeClaim = claimRetired()
      // The close owns the queue synchronously. Publish its promise before
      // invoking release hooks; later public drains observe the same result.
      disposal = Promise.resolve().then(async () => {
        const results = await Promise.allSettled([...pending, runClaim(closeClaim)])
        const errors = results.flatMap((result) => {
          if (result.status === 'fulfilled') return []
          const error = result.reason
          return error instanceof AggregateError && error.message.startsWith('E_DOMAIN_RELEASE:')
            ? error.errors
            : [error]
        })
        if (errors.length) throw new AggregateError(errors, 'E_DOMAIN_RELEASE: scheduler disposal failed')
      })
      const settled = () => {
        disposalSettled = true
      }
      void disposal.then(settled, settled)
      return disposal
    }
  }
}
