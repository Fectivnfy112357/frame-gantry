import { cameraOperations } from './camera/index.ts'
import { motionOperations } from './motion/index.ts'

export const domains = { camera: cameraOperations, motion: motionOperations }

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
