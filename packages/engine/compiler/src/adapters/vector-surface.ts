import { renderVectorAtoms, type Rect, type VectorAtom } from './vector-atom.ts'

type LayerInput = Readonly<{
  width: number
  height: number
  atoms: readonly VectorAtom[]
  clip?: Rect
  mask?: readonly VectorAtom[]
}>

async function rasterize({ width, height, atoms, clip, mask }: LayerInput): Promise<HTMLCanvasElement> {
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0) || width * height > 4194304)
    throw new Error('E_VECTOR_SURFACE_SIZE: invalid local surface size')
  const source = renderVectorAtoms(width, height, atoms, clip, undefined, mask)
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('E_VECTOR_SURFACE_CONTEXT: 2D raster unavailable')
    ctx.drawImage(image, 0, 0)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 局部透明图层经原子 SVG 光栅化后由 Pixi 合成。 */
export async function pixiVectorLayer(
  pixi: { Texture: { from: (canvas: HTMLCanvasElement) => any }; Sprite: new (texture: any) => any },
  input: LayerInput
) {
  const texture = pixi.Texture.from(await rasterize(input))
  const object = new pixi.Sprite(texture)
  return {
    object,
    dispose() {
      object.destroy()
      texture.destroy(true)
    }
  }
}

/** 每设计单位对应一个纹理像素，原点是平面中心。 */
export async function threeVectorLayer(
  three: {
    CanvasTexture: new (canvas: HTMLCanvasElement) => any
    PlaneGeometry: new (w: number, h: number) => any
    MeshBasicMaterial: new (options: Record<string, unknown>) => any
    Mesh: new (g: any, m: any) => any
    SRGBColorSpace: string
    NearestFilter: unknown
  },
  input: LayerInput
) {
  const texture = new three.CanvasTexture(await rasterize(input))
  texture.colorSpace = three.SRGBColorSpace
  texture.minFilter = three.NearestFilter
  texture.magFilter = three.NearestFilter
  texture.generateMipmaps = false
  const geometry = new three.PlaneGeometry(input.width, input.height)
  const material = new three.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false
  })
  return {
    object: new three.Mesh(geometry, material),
    dispose() {
      material.dispose()
      geometry.dispose()
      texture.dispose()
    }
  }
}
