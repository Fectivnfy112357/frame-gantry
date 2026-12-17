import {
  beamPose,
  compareWaterEmissions,
  dropletSample,
  routeSamples,
  waterEventLedger,
  type WaterContactSource
} from './motion.ts'
import { prepareEffectWindow } from './environment/effect-window.ts'
import type { DomainContact } from '@framegantry/schema'
import type { Vec3 } from './model-doc.ts'
import type { ReflectionHooks } from './scene-doc.ts'

/** 静态件一次入组。活动件由作者挂在独立节点，避免实例化后丢失变换。 */
export function createStaging(T: any, batch: (meshes: any[]) => any, graphics?: ReflectionHooks) {
  function structure() {
    const meshes: any[] = []
    const unit = new T.BoxGeometry()
    function place(geometry: any, material: any, p: Vec3) {
      const mesh = new T.Mesh(geometry, material)
      mesh.position.set(...p)
      mesh.castShadow = mesh.receiveShadow = !material.transparent
      meshes.push(mesh)
      return mesh
    }
    function box(p: Vec3, size: Vec3, material: any) {
      const mesh = place(unit, material, p)
      mesh.scale.set(...size)
      return mesh
    }
    function beam(from: Vec3, to: Vec3, section: [number, number], material: any) {
      const pose = beamPose(T, from, to, section)
      const mesh = place(unit, material, [0, 0, 0])
      mesh.applyMatrix4(pose)
      return mesh
    }
    function rail(path: Vec3[], height: number, spacing: number, width: number, material: any, closed = false) {
      if (!(height > 0 && Number.isFinite(height))) throw new Error('E_RAIL_HEIGHT')
      const points = routeSamples(path, spacing, closed)
      const raised = ([x, y, z]: Vec3): Vec3 => [x, y + height, z]
      for (const p of points) beam(p, raised(p), [width, width], material)
      // 保留原路线折点，不能用立柱间的弦替代转角。
      const route = closed ? [...path, path[0]!] : path
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1]!,
          b = route[i]!
        if (a.some((v, k) => v !== b[k])) beam(raised(a), raised(b), [width, width], material)
      }
    }
    function stairs(a: Vec3, b: Vec3, width: number, count: number, material: any) {
      const dx = b[0] - a[0],
        dz = b[2] - a[2],
        run = Math.hypot(dx, dz),
        rise = (b[1] - a[1]) / count
      if (
        !Number.isSafeInteger(count) ||
        count < 1 ||
        !Number.isFinite(run + rise + width) ||
        !run ||
        !rise ||
        width <= 0
      )
        throw new Error('E_STAIRS')
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count
        box(
          [a[0] + dx * t, a[1] + rise * (i + 0.5), a[2] + dz * t],
          [width, Math.abs(rise), run / count],
          material
        ).rotation.y = Math.atan2(dx, dz)
      }
    }
    return { place, box, beam, rail, stairs, build: () => batch(meshes) }
  }
  function spray(
    sources: Array<{ contacts: DomainContact[]; source: WaterContactSource }>,
    fps: number,
    count: number,
    radius: number,
    material: any
  ) {
    if (
      !(
        Array.isArray(sources) &&
        Number.isSafeInteger(count) &&
        count > 0 &&
        fps > 0 &&
        radius > 0 &&
        Number.isFinite(fps + radius)
      ) ||
      sources.some(
        (group) => !group || !Array.isArray(group.contacts) || typeof group.source?.isInitialOverlap !== 'function'
      )
    )
      throw new Error('E_SPRAY_INPUT')
    const ledger = waterEventLedger()
    const entries = sources
      .flatMap(({ contacts, source }) =>
        contacts.flatMap((contact) => {
          const { initial, duplicate, scope } = ledger.admit(source, contact)
          return contact.kind === 'enter' && !initial && !duplicate
            ? [{ contact, seconds: contact.seconds, scope, emissionIndex: 0 }]
            : []
        })
      )
      .sort(compareWaterEmissions)
      .map(({ contact }) => contact)
    const active = prepareEffectWindow(
      entries.map((value) => ({
        value,
        start: value.seconds,
        lifetime: (2 * Math.abs(value.relativeVelocity[1])) / 9.81
      }))
    )
    const capacity = active.peak * count
    if (!Number.isSafeInteger(capacity * 16)) throw new Error('E_SPRAY_INPUT: instance capacity is not representable')
    const root = new T.InstancedMesh(new T.SphereGeometry(radius, 7, 5), material, capacity)
    root.frustumCulled = false
    const m = new T.Matrix4()
    const up = new T.Vector3(0, 1, 0)
    const tangent = new T.Vector3()
    const stretch = new T.Vector3()
    const orientation = new T.Quaternion()
    function setFrame(f: number) {
      let n = 0
      active.forEachAt(f / fps, (entry, seconds) => {
        for (let i = 0; i < count; i++) {
          const drop = dropletSample(entry, i, seconds)
          if (!drop) continue
          tangent.set(...drop.velocity)
          const speed = tangent.length()
          orientation.setFromUnitVectors(up, speed > 0 ? tangent.normalize() : up)
          const r = 0.72 + ((i * 37) % 53) / 44
          // 运动方向的短拖尾，近顶点时回到近球形。
          stretch.set(r, r + Math.min(2.6, speed / (radius * fps * 6)), r)
          m.makeRotationFromQuaternion(orientation)
            .scale(stretch)
            .setPosition(...drop.position)
          root.setMatrixAt(n++, m)
        }
      })
      root.count = n
      root.instanceMatrix.clearUpdateRanges()
      if (n > 0) {
        root.instanceMatrix.addUpdateRange(0, n * 16)
        root.instanceMatrix.needsUpdate = true
      }
    }
    root.count = 0
    return { root, setFrame }
  }
  function polishedFloor(id: string, size: [number, number], tint: string) {
    if (!graphics) throw new Error('E_FLOOR_REFLECTION')
    const mesh = new T.Mesh(new T.PlaneGeometry(...size).rotateX(-Math.PI / 2), null)
    graphics.planarReflection({ id, surface: mesh, normal: [0, 1, 0] })
    mesh.material = graphics.shader({
      vertex:
        'varying vec3 vWorld; void main(){vec4 p=modelMatrix*vec4(position,1.); vWorld=p.xyz; gl_Position=projectionMatrix*viewMatrix*p;}',
      fragment: `varying vec3 vWorld;
     uniform sampler2D uReflection;
     uniform mat4 uReflectedVP;
     uniform vec3 uTint;
     void main(){
       vec4 p=uReflectedVP*vec4(vWorld,1.);
       vec2 uv=p.xy/p.w*.5+.5;
       vec2 edge=min(uv,1.-uv);
       float amount=smoothstep(0.,.05,min(edge.x,edge.y));
       float grazing=1.-abs(normalize(cameraPosition-vWorld).y);
       vec3 c=mix(uTint,texture2D(uReflection,clamp(uv,0.,1.)).rgb,amount*(.22+.45*grazing*grazing));
       gl_FragColor=vec4(c,1.);
       #include <tonemapping_fragment>
       #include <colorspace_fragment>
     }`,
      uniforms: {
        uTint: { source: 'theme.token', key: tint, type: 'vec3' },
        uReflection: { source: 'pass.color', pass: id, type: 'sampler2D' },
        uReflectedVP: { source: 'pass.viewProjection', pass: id, type: 'mat4' }
      }
    })
    return mesh
  }
  return { structure, spray, polishedFloor }
}
