export type ShaderUniformSource =
  | { source: 'theme.token'; key: string; type: 'vec3' | 'float' }
  | { source: 'clock.localFrame' | 'clock.localSeconds' | 'clock.filmSeconds'; type: 'float'; scale?: number }
  | { source: 'camera.position'; type: 'vec3' }
  | { source: 'camera.view' | 'camera.projection'; type: 'mat4' }
  | { source: 'pass.viewProjection'; type: 'mat4'; pass: string }
  | { source: 'entity.data'; type: 'sampler2D'; group: string }
  | { source: 'pass.color' | 'pass.depth'; pass: string; type: 'sampler2D' }
  | { source: 'asset.texture'; texture: unknown; type: 'sampler2D' }

export interface CustomShaderSpec {
  fragment: string
  vertex?: string
  uniforms?: Record<string, ShaderUniformSource>
}

export interface ShaderInputs {
  instance: string
  token(name: string): string | undefined
  color(hex: string): unknown
  owns(texture: unknown): boolean
  camera: { position: unknown; matrixWorldInverse?: unknown; projectionMatrix?: unknown }
  entity(group: string): unknown
  resource(
    pass: string,
    source: 'pass.color' | 'pass.depth' | 'pass.viewProjection',
    name: string
  ): (() => unknown) | undefined
}

export type ShaderChannelPhase = 'entity-updated' | 'reflection-rendered'

/** One render attempt, not a numeric output frame: repeats of the same time get a new proof. */
export function beginShaderChannelFrame() {
  let phase = 0
  let open = true
  return {
    finish(next: ShaderChannelPhase) {
      const index = next === 'entity-updated' ? 1 : next === 'reflection-rendered' ? 2 : 0
      if (!open || index !== phase + 1)
        throw Object.assign(new Error('unexpected shader channel phase ' + next), { code: 'E_SHADER_BINDING' })
      phase = index
    },
    canRead(need: ShaderChannelPhase) {
      return open && phase >= (need === 'entity-updated' ? 1 : 2)
    },
    close() {
      open = false
    }
  }
}

type ShaderChannelFrame = ReturnType<typeof beginShaderChannelFrame>

export function bindShader(spec: CustomShaderSpec, inputs: ShaderInputs) {
  function reject(name: string, why: string): never {
    throw Object.assign(new Error(inputs.instance + ' ' + name + ': ' + why), { code: 'E_SHADER_BINDING' })
  }
  if (!spec || typeof spec.fragment !== 'string' || !spec.fragment.trim()) reject('fragment', 'source required')
  if (spec.vertex !== undefined && (typeof spec.vertex !== 'string' || !spec.vertex.trim()))
    reject('vertex', 'empty source')
  const sources = spec.uniforms === undefined ? {} : spec.uniforms
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) reject('uniforms', 'expected map')
  const uniforms: Record<string, { value: unknown }> = {}
  const clocks: Array<(local: number, absolute: number, fps: number) => void> = []
  let activeFrame: ShaderChannelFrame | undefined
  let disposed = false
  let usesDynamicChannels = false
  // The provider owns and updates the stable Three value. Reading the bound
  // uniform requires a receipt from this render's completed producer, not just a usable object.
  function borrow(name: string, stage: ShaderChannelPhase, read: (() => unknown) | undefined, source: string) {
    if (!read) reject(name, 'missing producer ' + source)
    usesDynamicChannels = true
    return {
      get value() {
        if (disposed) return reject(name, 'read after release of ' + source)
        if (!activeFrame?.canRead(stage)) return reject(name, source + ' not ready in this draw (' + stage + ')')
        return read!()
      }
    }
  }
  for (const [name, b] of Object.entries(sources)) {
    if (!/^u[A-Za-z0-9_]+$/.test(name) || !b || typeof b !== 'object') reject(name, 'invalid uniform')
    const check = (types: string[], ...keys: string[]) => {
      if (!types.includes(b.type) || Object.keys(b).some((k) => k !== 'type' && k !== 'source' && !keys.includes(k)))
        reject(name, 'invalid type or fields for ' + b.source)
    }
    let cell: { value: unknown } = { value: 0 }
    switch (b.source) {
      case 'theme.token': {
        check(['vec3', 'float'], 'key')
        if (typeof b.key !== 'string' || !b.key) reject(name, 'token key required')
        const raw = inputs.token(b.key)
        if (typeof raw !== 'string' || !raw.trim()) reject(name, 'missing token ' + b.key)
        if (b.type === 'vec3') {
          if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) reject(name, 'expected color token')
          cell.value = inputs.color(raw)
        } else {
          if (!Number.isFinite(Number(raw))) reject(name, 'expected numeric token')
          cell.value = Number(raw)
        }
        break
      }
      case 'clock.localFrame':
      case 'clock.localSeconds':
      case 'clock.filmSeconds': {
        check(['float'], 'scale')
        const scale = b.scale === undefined ? 1 : b.scale
        if (!Number.isFinite(scale)) reject(name, 'invalid scale')
        const source = b.source
        clocks.push((local, absolute, fps) => {
          if (source !== 'clock.localFrame' && !(Number.isFinite(fps) && fps > 0)) reject(name, 'missing timeline fps')
          const value =
            scale * (source === 'clock.localFrame' ? local : (source === 'clock.localSeconds' ? local : absolute) / fps)
          if (!Number.isFinite(value)) reject(name, 'invalid clock at frame ' + absolute)
          cell.value = value
        })
        break
      }
      case 'camera.position':
      case 'camera.projection':
      case 'camera.view':
        check([b.source === 'camera.position' ? 'vec3' : 'mat4'])
        cell.value =
          b.source === 'camera.position'
            ? inputs.camera.position
            : b.source === 'camera.view'
              ? inputs.camera.matrixWorldInverse
              : inputs.camera.projectionMatrix
        if (!cell.value) reject(name, 'missing camera value')
        break
      case 'entity.data': {
        check(['sampler2D'], 'group')
        if (typeof b.group !== 'string' || !b.group.trim()) reject(name, 'missing group')
        const entity = inputs.entity(b.group)
        cell = borrow(name, 'entity-updated', entity ? () => entity : undefined, b.source + ' ' + b.group)
        break
      }
      case 'asset.texture':
        check(['sampler2D'], 'texture')
        if (!inputs.owns(b.texture)) reject(name, 'texture not loaded by this instance')
        cell.value = b.texture
        break
      case 'pass.color':
      case 'pass.depth':
      case 'pass.viewProjection':
        check([b.source === 'pass.viewProjection' ? 'mat4' : 'sampler2D'], 'pass')
        if (typeof b.pass !== 'string' || !b.pass) reject(name, 'missing producer')
        cell = borrow(name, 'reflection-rendered', inputs.resource(b.pass, b.source, name), b.source + ' ' + b.pass)
        break
      default:
        reject(name, 'unknown input source')
    }
    uniforms[name] = cell
  }
  return {
    uniforms,
    useChannelFrame(frame: ShaderChannelFrame) {
      if (disposed) reject('uniforms', 'released binding cannot draw')
      if (usesDynamicChannels) activeFrame = frame
    },
    dispose() {
      disposed = true
      activeFrame = undefined
    },
    update(local: number, absolute: number, fps: number) {
      for (const update of clocks) update(local, absolute, fps)
    }
  }
}
