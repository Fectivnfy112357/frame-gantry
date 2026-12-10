/**
 * @framegantry/solid —— 程序化实体建模 + 关系装配 + 软件光栅（demo 能力族）。
 *
 * 六个能力族，各自只在一个目录里实现：
 *   mesh/      参数化原语与修改器栈（盒、柱、旋转体、放样、挤出、倒角、布尔、阵列、镜像）
 *   assembly/  场景装配（资产目录、关系摆放、命名锚点与插槽、人体尺度）
 *   look/      材质角色与光照预设（含曝光目标）
 *   camera/    语义机位（景别、朝向、俯仰、焦段）
 *   render/    软件光栅（阴影、玻璃、平面反射、自发光、曝光解算、招牌文字）
 *   diagnose/  不变量诊断（比例尺、穿模、悬空、法线、非流形、曝光、贴图密度）
 */
export * from './mesh/mesh.ts'
export * from './mesh/shapes.ts'
export * from './assembly/scale.ts'
export * from './assembly/scene.ts'
export * from './look/materials.ts'
export * from './look/lighting.ts'
export * from './camera/frame.ts'
export * from './render/engine.ts'
export * from './render/webgl-scene.ts'
export * from './render/webgl.ts'
export * from './render/quality.ts'
export * from './render/font.ts'
export * from './diagnose/checks.ts'
