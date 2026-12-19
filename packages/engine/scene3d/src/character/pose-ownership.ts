type Node = InstanceType<(typeof import('three'))['Object3D']>
type Access = 'write' | 'fixed'

type Reader = { owner: string; access: Access; name: string }
const live = new WeakMap<object, Set<Reader>>()

/** A hard constraint's prepared base is as exclusive against pose writers as its actuated joints. */
export function claimPose(
  owner: string,
  requested: readonly { node: Node; access: Access; name: string }[],
  lifetime: readonly Node[]
) {
  const claims = new Map<Node, Reader>()
  for (const { node, access, name } of requested)
    if (access === 'write' || !claims.has(node)) claims.set(node, { owner, access, name })
  const conflicts: string[] = []
  for (const [node, current] of claims)
    for (const previous of live.get(node) ?? []) {
      if (previous.access === 'fixed' && current.access === 'fixed') continue
      const pair = [previous, current].sort((a, b) =>
        a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : a.access < b.access ? -1 : a.access > b.access ? 1 : 0
      )
      conflicts.push(
        JSON.stringify({
          joint: node.name || pair[0]!.name,
          owners: pair.map(({ owner, access }) => ({ owner, access }))
        })
      )
    }
  if (conflicts.length) throw Error('E_CHARACTER_POSE_OWNERSHIP: ' + conflicts.sort()[0])
  for (const [node, claim] of claims) {
    const prior = live.get(node) ?? new Set()
    prior.add(claim)
    live.set(node, prior)
  }
  let active = true
  const watched = new Set(lifetime)
  function retire() {
    if (!active) return
    active = false
    for (const node of watched) node.removeEventListener('removed', retire)
    for (const [node, claim] of claims) {
      const records = live.get(node)
      records?.delete(claim)
      if (!records?.size) live.delete(node)
    }
  }
  for (const node of watched) node.addEventListener('removed', retire)
  return {
    verify() {
      if (!active) throw Error('E_CHARACTER_POSE_OWNERSHIP: retired binding for ' + owner)
    },
    release: retire
  }
}

export function attachedAncestors(nodes: readonly Node[]): Node[] {
  const watched = new Set<Node>()
  for (const node of nodes) {
    for (let current: Node | null = node; current && !('isScene' in current); current = current.parent) {
      if (watched.has(current)) break
      watched.add(current)
    }
  }
  return [...watched]
}
