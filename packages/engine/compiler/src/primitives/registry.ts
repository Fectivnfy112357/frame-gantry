/**
 * 原语注册表（development §3.5 的 registerAtom 落地）。
 *
 * 分工口径由 doc/development.md §3.5 裁定：绘制动词（形状、渐变、遮罩、变换、排版度量）、
 * 相机与合成（视差、摇移、转场、遮罩揭示）、音频（cue、节拍、混音增益）、确定性基础
 * （种子、时间函数、缓动、弹簧）都是**原语**，不进 timeline、不占 registry 索引；只有
 * 「需要占帧区间并按自身时长动画」的能力才另建 granularity: atom 组件（既有 6 枚栅格原子）。
 *
 * 非法输入一律显式失败（PrimitiveError），不静默回落：未知名字不返回 undefined 装扮成 null 函数，
 * 保留命名空间不许被自定义原语覆盖，重名不静默覆盖既有实现。
 */

export type PrimitiveKind = 'draw' | 'composite' | 'audio' | 'determinism'

export const PRIMITIVE_KINDS: readonly PrimitiveKind[] = ['draw', 'composite', 'audio', 'determinism']

/** 内置命名空间。自定义原语不得占用这四个前缀，否则「用内置名覆盖内置实现」会变成静默替换。 */
export const RESERVED_PRIMITIVE_NAMESPACES: readonly string[] = ['draw', 'composite', 'audio', 'det']

/** 名字 = 命名空间.成员；两段都是小写字母数字与连字符，只允许一层点（多层会让命名空间摊平有歧义）。 */
export const PRIMITIVE_NAME_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)$/

export type PrimitiveFn = (...args: never[]) => unknown

export interface PrimitiveSpec {
  readonly name: string
  readonly kind: PrimitiveKind
  readonly fn: PrimitiveFn
  /** 一行说明，进 specs() 输出；不参与渲染 */
  readonly summary?: string
}

export class PrimitiveError extends Error {
  readonly code: string
  readonly primitiveName: string
  constructor(code: string, primitiveName: string, detail: string) {
    super(code + ': ' + primitiveName + ' — ' + detail)
    this.name = 'PrimitiveError'
    this.code = code
    this.primitiveName = primitiveName
  }
}

export function namespaceOf(name: string): string {
  const at = name.indexOf('.')
  return at < 0 ? name : name.slice(0, at)
}

export interface RegisterOptions {
  /** 内置注册时为 true：允许占用保留命名空间；自定义注册为 false。 */
  allowReservedNamespace?: boolean
  /** 允许覆盖同名实现（只有内置重建时用；默认 false）。 */
  overwrite?: boolean
}

export class PrimitiveRegistry {
  private readonly map = new Map<string, PrimitiveSpec>()
  private readonly allowReserved: boolean

  constructor(specs: readonly PrimitiveSpec[] = [], opts: RegisterOptions = {}) {
    this.allowReserved = opts.allowReservedNamespace === true
    for (const s of specs) this.register(s, { allowReservedNamespace: this.allowReserved })
  }

  register(spec: PrimitiveSpec, opts: RegisterOptions = {}): void {
    const name = String((spec && (spec as { name?: unknown }).name) ?? '')
    if (!PRIMITIVE_NAME_RE.test(name)) {
      throw new PrimitiveError(
        'E_PRIM_INVALID_NAME',
        name || '<empty>',
        'expected "<namespace>.<member>" in lower-kebab-case, e.g. draw.shape'
      )
    }
    const allowReserved = opts.allowReservedNamespace ?? this.allowReserved
    const ns = namespaceOf(name)
    if (!allowReserved && RESERVED_PRIMITIVE_NAMESPACES.includes(ns)) {
      throw new PrimitiveError(
        'E_PRIM_RESERVED_NAMESPACE',
        name,
        'namespace "' + ns + '" is reserved for built-ins (' + RESERVED_PRIMITIVE_NAMESPACES.join(', ') + ')'
      )
    }
    const kind = (spec as { kind?: unknown }).kind
    if (typeof kind !== 'string' || !PRIMITIVE_KINDS.includes(kind as PrimitiveKind)) {
      throw new PrimitiveError(
        'E_PRIM_UNKNOWN_KIND',
        name,
        'kind must be one of ' + PRIMITIVE_KINDS.join('|') + ', got ' + String(kind)
      )
    }
    if (typeof spec.fn !== 'function') {
      throw new PrimitiveError('E_PRIM_NOT_FUNCTION', name, 'fn must be a function')
    }
    if (this.map.has(name) && opts.overwrite !== true) {
      throw new PrimitiveError(
        'E_PRIM_DUPLICATE',
        name,
        'already registered; a custom primitive must not shadow an existing one'
      )
    }
    this.map.set(name, spec)
  }

  /** 未注册的名字返回 null（显式缺席）；调用方必须自己决定怎么失败，不得当「无操作」继续。 */
  get(name: string): PrimitiveSpec | null {
    return this.map.get(name) ?? null
  }

  has(name: string): boolean {
    return this.map.has(name)
  }

  /** 按名字排序的清单：同一组输入两次取到同一顺序（确定性）。 */
  names(): string[] {
    return [...this.map.keys()].sort()
  }

  kindOf(name: string): PrimitiveKind | null {
    return this.map.get(name)?.kind ?? null
  }

  specs(): PrimitiveSpec[] {
    return this.names().map((n) => this.map.get(n) as PrimitiveSpec)
  }
}

/**
 * 把注册表摊成命名空间对象：draw.shape(...)、det.rng(...)、my.stamp(...)。
 * 调用入口与注册名一致，避免「注册名一套、调用名另一套」的映射漂移。
 */
export function createPrimitiveNamespace(registry: PrimitiveRegistry): Record<string, Record<string, PrimitiveFn>> {
  const out: Record<string, Record<string, PrimitiveFn>> = {}
  for (const name of registry.names()) {
    const spec = registry.get(name) as PrimitiveSpec
    const at = name.indexOf('.')
    const ns = name.slice(0, at)
    const member = name.slice(at + 1)
    if (!out[ns]) out[ns] = {}
    out[ns][member] = spec.fn
  }
  return out
}
