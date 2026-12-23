import { parametricGeometry } from './parametric.ts'
import { bindSkin } from './skin.ts'

type Scope = {
  readScene?: () => unknown
  retainResource?: (resource: { dispose(): void }) => void
}

export function mountedMeshTools(T: any, { readScene, retainResource }: Scope) {
  return {
    parametric(input: Parameters<typeof parametricGeometry>[1]) {
      const scene = readScene?.()
      if (!readScene || !scene || !retainResource) throw Error('E_PARAMETRIC: inactive owner')
      const geometry = parametricGeometry(T, input)
      try {
        if (readScene() !== scene) throw Error('E_PARAMETRIC: stale mount')
        retainResource(geometry)
        return { geometry }
      } catch (error) {
        geometry.dispose()
        throw error
      }
    },
    skin(input: Parameters<typeof bindSkin>[1]) {
      if (!readScene || !retainResource) throw Error('E_SKIN: inactive owner')
      return bindSkin(T, input, readScene, retainResource)
    }
  }
}
