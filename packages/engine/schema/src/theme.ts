import { z } from 'zod'

export type TokenRef = string
export type TokenGroup = 'primitive' | 'semantic'

export interface Theme {
  id: string
  /** primitive：不可语义化的原值；semantic：引用 primitive 或字面值 */
  primitives: Record<string, string>
  semantic: Record<string, string>
  variants?: Record<string, string>
  /** 主题自带的字体声明；src 相对主题目录。文件缺失时 就绪检查 必须发现（SIL-05）。 */
  fonts?: Array<{ family: string; src: string; weight?: string; style?: string }>
}

export type ThemeOverride = string | { value: string; reason: string }
export type ThemeOverrides = Record<string, ThemeOverride>

export interface ResolvedTheme {
  id: string
  tokens: Record<string, string>
  /** 解析链，用于循环检测与差异定位 */
  chains?: Record<string, string[]>
}

export const themeSchema = z.strictObject({
  id: z.string().min(1),
  primitives: z.record(z.string(), z.string()),
  semantic: z.record(z.string(), z.string()),
  variants: z.record(z.string(), z.string()).optional(),
  fonts: z
    .array(
      z.strictObject({
        family: z.string().min(1),
        src: z.string().min(1),
        weight: z.string().optional(),
        style: z.string().optional()
      })
    )
    .optional()
})
