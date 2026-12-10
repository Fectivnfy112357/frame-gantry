/**
 * @framegantry/authoring —— 作者面工具链。
 *
 * 四个能力族，每族一个落点（不要在多处各有一份实现）：
 *   一 相对定位  layout/anchor.ts（命名锚点）+ layout/frame.ts（坐标系 / 命名单位 / 对齐到格）
 *   二 轮廓形体  form/profile.ts（剖面）、form/taper.ts（束带）、form/shapes.ts（基础形）
 *   三 音调角色  tone/roles.ts（角色 → 点径 + 相邻点径差）
 *   四 诊断      diagnose.ts（特征尺度 / 相邻可辨 / 轮廓闭合 / 遮挡顺序）
 * 装配与出图在 sketch.ts：作者文档（无坐标）→ 解算 → 诊断 → 既有音调直通与网点屏。
 *
 * 既有能力（几何、解算、音调直通、栅格化）在各自的模块里，这里只做聚合导出。
 */
export * from './layout/anchor.ts'
export * from './layout/frame.ts'
export * from './form/profile.ts'
export * from './form/taper.ts'
export * from './form/shapes.ts'
export * from './tone/roles.ts'
export * from './diagnose.ts'
export * from './sketch.ts'
export * from './geometry/path.ts'
export * from './geometry/measure.ts'
export * from './geometry/offset.ts'
export * from './solve.ts'
export * from './tone.ts'
export * from './check.ts'
