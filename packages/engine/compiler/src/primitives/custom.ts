/**
 * 自定义原语（受控入口）：项目级模块 → vendor 脚本 → 页面注册表。
 *
 * 约束与内置组件同一套：模块不得 import 运行层（@framegantry/*）与 Node 内置模块——
 * 组件靠宿主注入拿能力，原语也一样，不能靠模块依赖绕层。
 * 非法输入在编译期明确失败（PrimitiveModuleError），不产出一个「少一个原语」的页面。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

export const PRIMITIVES_VENDOR_FILE = 'vendor/primitives.min.js'

export class PrimitiveModuleError extends Error {
  readonly code: string
  readonly target: string
  constructor(code: string, target: string, detail: string) {
    super(code + ': ' + target + ' — ' + detail)
    this.name = 'PrimitiveModuleError'
    this.code = code
    this.target = target
  }
}

export interface PrimitiveModuleRef {
  /** 绝对路径（esbuild 入口） */
  abs: string
  /** 仓库相对路径（写进 HTML 与日志，证据可读） */
  rel: string
}

const ALLOWED_EXT = /\.(ts|mts|js|mjs)$/
const FORBIDDEN_IMPORT = /(?:from|import)\s*\(?\s*['"](node:|@framegantry\/)/

/**
 * 解析并校验自定义原语模块清单。
 * 顺序保持调用者给定顺序（同一份输入两次打包出同一份 HTML），重复路径去重而不是重复注册。
 */
export function resolvePrimitiveModules(root: string, list: readonly string[] = []): PrimitiveModuleRef[] {
  const out: PrimitiveModuleRef[] = []
  const seen = new Set<string>()
  for (const entry of list) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      throw new PrimitiveModuleError(
        'E_PRIM_MODULE_EMPTY_PATH',
        String(entry),
        'primitive module path must be a non-empty string'
      )
    }
    const abs = resolve(isAbsolute(entry) ? entry : join(root, entry))
    if (seen.has(abs)) continue
    if (!existsSync(abs)) {
      throw new PrimitiveModuleError(
        'E_PRIM_MODULE_MISSING',
        entry,
        'file not found (looked at ' +
          relOrSelf(root, abs) +
          '); pass a path relative to the repo root or an absolute path'
      )
    }
    if (!statSync(abs).isFile()) {
      throw new PrimitiveModuleError(
        'E_PRIM_MODULE_NOT_FILE',
        entry,
        'a primitive module must be a single file, not a directory'
      )
    }
    if (!ALLOWED_EXT.test(abs)) {
      throw new PrimitiveModuleError('E_PRIM_MODULE_EXT', entry, 'allowed extensions: .ts .mts .js .mjs')
    }
    const text = readFileSync(abs, 'utf8')
    const hit = text.match(FORBIDDEN_IMPORT)
    if (hit) {
      throw new PrimitiveModuleError(
        'E_PRIM_MODULE_FORBIDDEN_IMPORT',
        entry,
        'primitive modules may not import "' +
          hit[1] +
          '" (they run in the page and must not pull the runtime or Node builtins)'
      )
    }
    seen.add(abs)
    out.push({ abs, rel: relOrSelf(root, abs) })
  }
  return out
}

function relOrSelf(root: string, abs: string): string {
  const r = relative(root, abs)
  return r.startsWith('..') ? abs : r
}
