type Node = { parent?: Node | null }

/** Freeze the path to this draw's scene, not just the closest parent. */
export function paintAncestry(object: Node, scene: Node): readonly Node[] | null {
  const path: Node[] = []
  const seen = new Set<Node>([object])
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (seen.has(parent)) return null
    path.push(parent)
    if (parent === scene) return path
    seen.add(parent)
  }
  return null
}

export function hasPaintAncestry(object: Node, scene: Node, path: readonly Node[]) {
  let cursor: Node | undefined | null = object
  for (const ancestor of path) {
    cursor = cursor?.parent
    if (cursor !== ancestor) return false
  }
  return cursor === scene
}
