// glb.mjs 的类型声明。tsconfig 的 allowJs 关闭，.mjs 不参与类型检查；
// 但测试会 import 它，所以补一份手写声明，避免隐式 any。
export declare const GLB_MAGIC: number
export declare const CHUNK_JSON: number
export interface GlbCounts {
  nodes: number
  meshes: number
  materials: number
  animations: number
}
export interface ParsedGlb {
  version: number
  bytes: number
  generator: string | null
  binBytes: number
  counts: GlbCounts
}
export declare function parseGlb(buffer: Buffer): ParsedGlb
export declare function assertStructure(parsed: ParsedGlb, expect: Record<string, number>, label: string): string[]
