import { cameraOperations } from './camera/index.ts'
import { motionOperations } from './motion/index.ts'
import { geometryOperations } from './geometry/index.ts'

/** Scheduled operations require a matching production SceneDoc component. */
export const domains = { camera: cameraOperations, motion: motionOperations }
const componentDomains = { geom: geometryOperations }

export function bindComponentDomains(three: any) {
  return { geom: bindDomain(componentDomains.geom, three) }
}

export function describeComponentDomains() {
  return Object.entries(componentDomains).flatMap(([domain, members]) => {
    bindDomain(members, {})
    return Object.entries(members).flatMap(([member, operation]) => {
      if (!('developer' in operation)) return []
      const name = domain + '.' + member
      if (operation.developer.entry !== 'ctx.scene3d.' + name || !operation.resources.includes('requiresThree'))
        throw Error('E_DOMAIN_RESOURCE: developer entry ' + name)
      return [{ name, ...operation.developer, resources: operation.resources }]
    })
  })
}

interface Operation {
  resources: string[]
  bind: (three: any) => unknown
}

export function bindDomain<D extends Record<string, Operation>>(members: D, three: any) {
  const entries = Object.entries(members).map(([name, op]) => {
    if (!op.resources?.includes('requiresThree') || !three)
      throw new Error('E_DOMAIN_RESOURCE: ' + name + ' requiresThree')
    const fn = op.bind?.(three)
    if (typeof fn !== 'function') throw new Error('E_DOMAIN_BIND: ' + name + ' missing operation')
    return [name, fn]
  })
  return Object.fromEntries(entries) as { [K in keyof D]: ReturnType<D[K]['bind']> }
}
