/**
 * 场景/游戏文档共用的校验原语（设计 §5.7「结构错误明确拒绝」）。
 *
 * 单独成文件的原因：scene 文档与 game 文档都要用同一套数值/向量/未知字段判据，
 * 复制一份就会漂移；而错误类型只能有一个，否则调用方按 `code` 判错会漏掉另一半。
 * 本模块不 import three，也不 import 包内其它文件（避免与 scene-doc 形成环）。
 */

/** 结构错误：文档是内容，结构不成立时明确拒绝并给出指针，不做尽力解析。 */
export class SceneDocError extends Error {
  code: string
  pointer: string
  constructor(code: string, pointer: string, message: string) {
    super(code + ' at ' + (pointer || '/') + ': ' + message)
    this.code = code
    this.pointer = pointer
  }
}

/** 语义 token 名：形如 color.surface / material.roughness */
export const TOKEN = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/
/** 实体 / 灯光 id：字母或下划线开头 */
export const ID = /^[A-Za-z_][A-Za-z0-9_-]*$/

export function fail(code: string, pointer: string, message: string): never {
  throw new SceneDocError(code, pointer, message)
}

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function onlyKeys(o: Record<string, unknown>, allowed: string[], where: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) fail('E_SCENE_UNKNOWN_FIELD', where + '/' + k, 'unknown field')
  }
}

export function num(v: unknown, where: string, extra: { positive?: boolean; min?: number; max?: number } = {}): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('E_SCENE_NUMBER', where, 'expected a finite number')
  if (extra.positive === true && v <= 0) fail('E_SCENE_NUMBER', where, 'expected a positive number, got ' + v)
  if (extra.min !== undefined && v < extra.min)
    fail('E_SCENE_NUMBER', where, 'expected >= ' + extra.min + ', got ' + v + '; lower the value or widen the range')
  if (extra.max !== undefined && v > extra.max)
    fail('E_SCENE_NUMBER', where, 'expected <= ' + extra.max + ', got ' + v + '; lower the value or widen the range')
  return v
}

export function int(v: unknown, where: string, min: number, max: number): number {
  const n = num(v, where, { min, max })
  if (!Number.isInteger(n))
    fail('E_SCENE_NUMBER', where, 'expected an integer in [' + min + ',' + max + '], got ' + n + '; change it')
  return n
}

export function vec(v: unknown, len: 2 | 3, where: string): number[] {
  if (!Array.isArray(v) || v.length !== len)
    fail('E_SCENE_VECTOR', where, 'expected ' + len + ' numbers, got ' + JSON.stringify(v))
  return v.map((x, i) => num(x, where + '[' + i + ']'))
}

export function rgbLike(s: string): boolean {
  return /^#/.test(s) || /^0x/i.test(s) || /^(rgb|hsl)a?\(/i.test(s)
}

/** 色值只允许 token 名：写死色值会让换主题不变（设计 §5.2 材质行）。 */
export function token(v: unknown, where: string): string {
  if (typeof v !== 'string' || v.length === 0)
    fail('E_SCENE_TOKEN', where, 'expected a semantic token name such as color.surface')
  if (rgbLike(v)) fail('E_SCENE_COLOR_LITERAL', where, 'literal colour ' + v + ' is forbidden; use a token')
  if (!TOKEN.test(v)) fail('E_SCENE_TOKEN', where, 'expected a token like color.surface, got ' + v)
  return v
}
