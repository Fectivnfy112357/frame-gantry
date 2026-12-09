/**
 * scene3d 的 vendor 落点（设计 §2.2）：scene3d.min.js 与 three.min.js 分开注入，
 * 但 scene3d 内部的 'three' 一律别名到全局那一份（three-global-shim.ts）。
 */
export const SCENE3D_VENDOR_FILE = 'vendor/scene3d.min.js'
export const SCENE3D_ADAPTER_ENTRY = 'packages/engine/scene3d/src/vendor-entry.ts'
export const SCENE3D_THREE_SHIM = 'packages/engine/scene3d/src/three-global-shim.ts'
