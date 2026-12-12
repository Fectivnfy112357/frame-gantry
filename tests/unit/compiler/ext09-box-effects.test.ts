import test from 'node:test'
import assert from 'node:assert/strict'
import { attachBoxEffects } from '../../../packages/engine/compiler/src/adapters/box-effects.ts'

// UT-EXT-09-10：显式世界盒附件的**引擎侧判据**（EXT-09 的三维附件部分）。
// 正例：声明的遮挡盒进入切片着色参数（hasOccluder=1，遮挡盒范围进 hideLow/hideHigh），
//       且遮挡盒是**实体**（不进遮挡盒时只有体积与线网两个实体 + 一张切片面）。
// 反例：世界盒越界（越出相机远裁剪面 / 尺寸非法 / 颜色不是 #rrggbb）显式拒绝，
//       不静默降级成「什么都不画」。

interface Stub {
  Group: unknown
  BoxGeometry: unknown
  EdgesGeometry: unknown
  LineBasicMaterial: unknown
  LineSegments: unknown
  MeshBasicMaterial: unknown
  Mesh: unknown
  PlaneGeometry: unknown
  ShaderMaterial: unknown
  Vector3: unknown
  Color: unknown
  children: unknown[]
  materials: Array<Record<string, unknown>>
}

class Vec3 {
  x = 0
  y = 0
  z = 0
  constructor(x = 0, y = 0, z = 0) {
    this.x = x
    this.y = y
    this.z = z
  }
  set(x: number, y: number, z: number) {
    this.x = x
    this.y = y
    this.z = z
    return this
  }
}

class Col {
  value: string
  constructor(value: string) {
    this.value = value
  }
}

function stubThree(): Stub {
  const children: unknown[] = []
  const materials: Array<Record<string, unknown>> = []
  class Group {
    add(c: unknown) {
      children.push(c)
    }
  }
  const Mesh = class {
    position = new Vec3()
    renderOrder = 0
    geometry: unknown
    material: unknown
    constructor(geometry: unknown, material: unknown) {
      this.geometry = geometry
      this.material = material
      materials.push(material as Record<string, unknown>)
    }
  }
  const LineSegments = class {
    position = new Vec3()
    renderOrder = 0
    geometry: unknown
    material: unknown
    constructor(geometry: unknown, material: unknown) {
      this.geometry = geometry
      this.material = material
    }
  }
  const ShaderMaterial = class {
    spec: Record<string, unknown>
    constructor(spec: Record<string, unknown>) {
      this.spec = spec
      materials.push(spec)
    }
  }
  const LineBasicMaterial = class {
    spec: Record<string, unknown>
    constructor(spec: Record<string, unknown>) {
      this.spec = spec
      materials.push(spec)
    }
  }
  const MeshBasicMaterial = class {
    spec: Record<string, unknown>
    constructor(spec: Record<string, unknown>) {
      this.spec = spec
      materials.push(spec)
    }
  }
  class Geometry {
    disposed = 0
    dispose() {
      this.disposed++
    }
  }
  return {
    Group,
    BoxGeometry: Geometry,
    EdgesGeometry: Geometry,
    LineBasicMaterial,
    LineSegments,
    MeshBasicMaterial,
    Mesh,
    PlaneGeometry: Geometry,
    ShaderMaterial,
    Vector3: Vec3,
    Color: Col,
    children,
    materials
  }
}

const view: readonly [number, number, number, number] = [-2, -1, 2, 1]
const volume = { min: [-1, -1, 0.5] as const, max: [1, 1, 2] as const, color: '#38bdf8', density: 0.4 }
const occluder = { min: [-1, -1, 1.2] as const, max: [0, 1, 1.9] as const, color: '#94a3b8' }
const wire = { min: [-1, -1, 0.5] as const, max: [1, 1, 2] as const, color: '#e2e8f0' }

test('UT-EXT-09-10 显式世界盒：遮挡盒进入切片参数，越界世界盒显式拒绝', () => {
  const three = stubThree()
  const attached = attachBoxEffects(three as never, {
    volume,
    occluder,
    wire,
    view,
    eyeZ: 6,
    far: 120
  })
  assert.equal(three.children.length, 3, 'occluder mesh + wire edges + volume sheet')
  const shader = three.materials.find((m) => 'uniforms' in m)
  assert.ok(shader, 'the volume slice must carry a shader material')
  const uniforms = (shader as Record<string, { value: unknown }>).uniforms as Record<string, { value: unknown }>
  assert.equal(uniforms.hasOccluder?.value, 1, 'the declared occluder must reach the slice shader')
  const hideLow = uniforms.hideLow?.value as Vec3
  const hideHigh = uniforms.hideHigh?.value as Vec3
  assert.equal(hideLow.x, occluder.min[0])
  assert.equal(hideHigh.z, occluder.max[2], 'the occluder tail length must come from the declared occluder')
  assert.ok(typeof attached.dispose === 'function')

  // 反例：越出远裁剪面的世界盒必须拒绝，不静默忽略
  assert.throws(
    () =>
      attachBoxEffects(stubThree() as never, {
        volume: { ...volume, max: [1, 1, 200] as const },
        view,
        eyeZ: 6,
        far: 120
      }),
    /E_BOX_EFFECTS/
  )
  // 反例：非法颜色拒绝
  assert.throws(
    () =>
      attachBoxEffects(stubThree() as never, {
        volume: { ...volume, color: 'blue' },
        view,
        eyeZ: 6,
        far: 120
      }),
    /E_BOX_EFFECTS/
  )
  // 反例：非法密度拒绝
  assert.throws(
    () =>
      attachBoxEffects(stubThree() as never, {
        volume: { ...volume, density: -1 },
        view,
        eyeZ: 6,
        far: 120
      }),
    /E_BOX_EFFECTS/
  )
})
