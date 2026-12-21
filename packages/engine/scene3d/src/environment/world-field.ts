import { prepareWorldField, type WorldFieldSpec } from '@framegantry/raster/browser'

/** 一次挂载内复用同一纹理。数值通道以最近邻读取，线性插值由使用方按场坐标做。 */
export function mountedFields(three: any, retain?: (resource: { dispose(): void }) => void) {
  return function field(spec: WorldFieldSpec) {
    const source = prepareWorldField(spec)
    let texture: any,
      disposed = false
    function uploadAt(seconds: number) {
      if (disposed || !retain) throw Error('E_FIELD_TEXTURE: inactive owner')
      const { data, width, height, depth } = source.textureAt(seconds)
      if (!texture) {
        texture = new three.Data3DTexture(data, width, height, depth)
        texture.type = three.FloatType
        texture.format = three.RGBAFormat
        texture.colorSpace = three.NoColorSpace
        texture.generateMipmaps = false
        texture.flipY = false
        texture.minFilter = texture.magFilter = three.NearestFilter
        texture.addEventListener('dispose', () => {
          disposed = true
        })
        retain(texture)
      } else {
        if (
          texture.colorSpace !== three.NoColorSpace ||
          texture.type !== three.FloatType ||
          texture.format !== three.RGBAFormat
        )
          throw Error('E_FIELD_TEXTURE: changed encoding')
        texture.image.data.set(data)
      }
      texture.needsUpdate = true
      return texture
    }
    return Object.freeze({ ...source, uploadAt })
  }
}
