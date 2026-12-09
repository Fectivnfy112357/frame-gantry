/**
 * three 没有随包的类型声明（本仓也没有安装 @types/three）。
 * 这里只声明模块存在：three 的用法在 scene3d 里是结构化的（ThreeLike 由构造器注入），
 * 测试只用真实运行时对象做几何断言，不用 three 的类型系统。
 */
declare module 'three' {
  const value: any
  export = value
}
declare module 'three/examples/jsm/geometries/RoundedBoxGeometry.js' {
  const RoundedBoxGeometry: any
  export { RoundedBoxGeometry }
}
declare module 'three-bvh-csg' {
  export const Brush: any
  export const Evaluator: any
  export const ADDITION: any
  export const SUBTRACTION: any
  export const INTERSECTION: any
}
