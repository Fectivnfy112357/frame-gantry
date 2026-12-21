import test from 'node:test'
import assert from 'node:assert/strict'
import blacksilent from '../../../components/shots/blacksilent/src/index.ts'
import orbit from '../../../components/shots/orbit/src/index.ts'
import prop from '../../../components/shots/prop/src/index.ts'

// 四枚随包组件的声明输入（清单 inputs[name=label]）必须真的改变画面。
// 这一条盯的是一类已被漏过的缺陷：清单声明了 label、实现从不读 opts.slots，
// 于是 A/B 两臂逐帧字节相同——门禁与用例全绿也发现不了。这里用最小替身驱动 mount/drawAt，
// 只断言「读了 label 且落到状态上」，不做像素与语义判读（那些在安装态证据里）。

class Geometry {
  kind: string
  args: any[]
  constructor(kind: string, ...args: any[]) {
    this.kind = kind
    this.args = args
  }
}

function fakeThree() {
  const created: any[] = []
  const vec = (x = 0, y = 0, z = 0) => ({
    x,
    y,
    z,
    set(nx: number, ny: number, nz: number) {
      this.x = nx
      this.y = ny
      this.z = nz
    }
  })
  const mesh = (geometry: any, material: any) => ({
    geometry,
    material,
    children: [] as any[],
    position: vec(),
    rotation: vec(),
    castShadow: false,
    receiveShadow: false,
    add(...objects: any[]) {
      this.children.push(...objects)
    }
  })
  const three = {
    Mesh: function Mesh(geometry: any, material: any) {
      return mesh(geometry, material)
    },
    Group: function Group() {
      const group = mesh(null, null)
      created.push(group)
      return group
    },
    BoxGeometry: class extends Geometry {
      constructor(...a: any[]) {
        super('Box', ...a)
      }
    },
    SphereGeometry: class extends Geometry {
      constructor(...a: any[]) {
        super('Sphere', ...a)
      }
    },
    TorusGeometry: class extends Geometry {
      constructor(...a: any[]) {
        super('Torus', ...a)
      }
    },
    CylinderGeometry: class extends Geometry {
      constructor(...a: any[]) {
        super('Cylinder', ...a)
      }
    },
    ConeGeometry: class extends Geometry {
      constructor(...a: any[]) {
        super('Cone', ...a)
      }
    },
    PlaneGeometry: class extends Geometry {
      constructor(...a: any[]) {
        super('Plane', ...a)
      }
    }
  }
  const scene = {
    children: [] as any[],
    add(o: any) {
      this.children.push(o)
    }
  }
  const camera = { position: vec(), lookAt() {} }
  const opts = {
    three,
    scene,
    camera,
    material: () => ({}),
    light: () => ({ position: { set() {}, copy() {} } }),
    slots: {} as Record<string, unknown>
  }
  return { three, scene, camera, opts, created }
}

function fakeDom() {
  const nodes = new Map()
  const create = (spec: any) => {
    const node: any = { spec, sets: [] }
    if (spec.id) nodes.set(spec.id, node)
    return { id: spec.id ?? null, set: (next: any) => node.sets.push(next) }
  }
  return {
    nodes,
    box: (spec: any) => create(spec),
    text: (spec: any) => create(spec),
    get: (id: string) => {
      const node = nodes.get(id)
      return node ? { set: (next: any) => node.sets.push(next) } : null
    }
  }
}

test('UT shot.blacksilent：label 画成文字，声明黑场把它与色带一起隐藏', () => {
  const dom = fakeDom()
  const el = {}
  blacksilent.mount(el, { dom, slots: { label: 'HERO' } })
  const label = dom.nodes.get('label')
  assert.equal(label?.spec.text, 'HERO', '声明输入必须落到画面上，而不是只存在于清单')
  assert.equal(label?.spec.color, 'color.text', '文字颜色走主题 token')

  blacksilent.drawAt({ el, frameIndex: 0, dom })
  assert.deepEqual(label?.sets.at(-1), { visible: true })
  blacksilent.drawAt({ el, frameIndex: 130, dom })
  assert.deepEqual(label?.sets.at(-1), { visible: false }, '黑场里文字必须一起消失')
  assert.deepEqual(dom.nodes.get('top').sets.at(-1), { visible: false })
})

test('UT shot.orbit：label 换被环绕的主体形态，未识别回方块', () => {
  const subjectOf = (label: string | undefined) => {
    const { opts } = fakeThree()
    if (label !== undefined) opts.slots.label = label
    const el: any = {}
    orbit.mount(el, opts)
    return el.__orbit.body.geometry.kind
  }
  assert.equal(subjectOf('torus'), 'Torus')
  assert.equal(subjectOf('sphere'), 'Sphere')
  assert.equal(subjectOf(undefined), 'Box', '未声明时回到默认主体')
  assert.equal(subjectOf('nope'), 'Box', '词表外的值回落默认')
})

test('UT shot.prop：label 换顶件形态且保留投影', () => {
  const topOf = (label: string | undefined) => {
    const { opts } = fakeThree()
    if (label !== undefined) opts.slots.label = label
    const el: any = {}
    prop.mount(el, opts)
    return el.__prop.head
  }
  const sphere = topOf('sphere')
  assert.equal(sphere.geometry.kind, 'Sphere')
  assert.equal(sphere.castShadow, true, '换顶件不得丢投影')
  const cone = topOf(undefined)
  assert.equal(cone.geometry.kind, 'Cone', '未声明时回到默认顶件')
  assert.equal(topOf('nope').geometry.kind, 'Cone', '词表外的值也回到默认顶件')
})
