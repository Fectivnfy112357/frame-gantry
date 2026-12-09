/**
 * 全局 THREE 的再导出垫片（设计 §2.2 第 4 条：能力包不自带第二份 three）。
 *
 * three-bvh-csg / three-mesh-bvh 的源码里写的是 import ... from 'three'。
 * 打法：esbuild 用别名把 'three' 解析到本文件，这里从全局 window.THREE 取值再导出。
 * 这样 vendor 里只有一份 three（three.min.js），instanceof 判定与材质混用不会失效。
 *
 * 名称清单来自两个包的 import { ... } from 'three'（52 个），不是凭记忆列的。
 * 升级布尔库时必须重跑清单：新增的名字会在这里是 undefined，被 instanceof 检查打到。
 */
const T: any = (globalThis as any).THREE

export const BackSide = T.BackSide
export const BatchedMesh = T.BatchedMesh
export const Box3 = T.Box3
export const BufferAttribute = T.BufferAttribute
export const BufferGeometry = T.BufferGeometry
export const ByteType = T.ByteType
export const Color = T.Color
export const DataTexture = T.DataTexture
export const DataUtils = T.DataUtils
export const DoubleSide = T.DoubleSide
export const FloatType = T.FloatType
export const FrontSide = T.FrontSide
export const Group = T.Group
export const InstancedMesh = T.InstancedMesh
export const IntType = T.IntType
export const Intersection = T.Intersection
export const Line = T.Line
export const Line3 = T.Line3
export const LineBasicMaterial = T.LineBasicMaterial
export const LineLoop = T.LineLoop
export const LineSegments = T.LineSegments
export const Material = T.Material
export const MathUtils = T.MathUtils
export const Matrix3 = T.Matrix3
export const Matrix4 = T.Matrix4
export const Mesh = T.Mesh
export const MeshBasicMaterial = T.MeshBasicMaterial
export const MeshPhongMaterial = T.MeshPhongMaterial
export const NearestFilter = T.NearestFilter
export const Object3D = T.Object3D
export const Plane = T.Plane
export const Points = T.Points
export const REVISION = T.REVISION
export const RGBAFormat = T.RGBAFormat
export const RGBAIntegerFormat = T.RGBAIntegerFormat
export const RGFormat = T.RGFormat
export const RGIntegerFormat = T.RGIntegerFormat
export const Ray = T.Ray
export const Raycaster = T.Raycaster
export const RedFormat = T.RedFormat
export const RedIntegerFormat = T.RedIntegerFormat
export const ShortType = T.ShortType
export const SkinnedMesh = T.SkinnedMesh
export const Sphere = T.Sphere
export const SphereGeometry = T.SphereGeometry
export const Triangle = T.Triangle
export const UnsignedByteType = T.UnsignedByteType
export const UnsignedIntType = T.UnsignedIntType
export const UnsignedShortType = T.UnsignedShortType
export const Vector2 = T.Vector2
export const Vector3 = T.Vector3
export const Vector4 = T.Vector4
