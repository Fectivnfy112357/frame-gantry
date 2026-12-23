import { checkWeatheredSurface } from '../materials/weathered-surface.ts'
import { invalid, type RayReflections } from './graph-plan.ts'

// 拷贝世界坐标和索引。BVH 排序只修改自己的索引，命中后仍能按原顶点插值 UV。
export function reflectionGeometry(T: any, spec: RayReflections) {
  const { staticMeshes, maxTriangles } = spec
  let vertices = 0,
    indices = 0
  const materials = new Map<any, number>()
  const maps: any[] = []
  for (const m of staticMeshes) {
    const g = m.geometry,
      p = g?.attributes.position,
      mat = m.material
    const n = g?.index?.count ?? p?.count,
      count = m.isInstancedMesh ? m.count : 1
    if (
      !p ||
      p.itemSize !== 3 ||
      !mat?.isMaterial ||
      m.isSkinnedMesh ||
      m.isBatchedMesh ||
      m.morphTargetInfluences ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > m.instanceMatrix?.count ||
      !n ||
      n % 3 ||
      g.drawRange.start !== 0 ||
      g.drawRange.count < n ||
      g.isInstancedBufferGeometry ||
      m.instanceColor
    )
      invalid('expected complete static triangle meshes')
    checkWeatheredSurface(mat, g)
    indices += count * n
    vertices += count * p.count
    if (
      !Number.isSafeInteger(indices) ||
      indices / 3 > maxTriangles ||
      !Number.isSafeInteger(vertices) ||
      vertices > 0xffffffff
    )
      invalid('reflection triangle budget exceeded')
    if (!materials.has(mat)) materials.set(mat, materials.size)
    const map = mat.emissiveMap
    if (map) {
      if (
        !map.isTexture ||
        map.isCubeTexture ||
        map.channel !== 0 ||
        !g.attributes.uv ||
        g.attributes.uv.count !== p.count
      )
        invalid('expected emissive texture with UV0')
      if (!maps.includes(map)) maps.push(map)
      if (maps.length > 4) invalid('at most four reflection emission maps')
    }
  }
  const pos = new Float32Array(vertices * 3),
    uvs = new Float32Array(vertices * 4),
    faces = new Uint32Array(indices)
  const matrix = new T.Matrix4(),
    v = new T.Vector3()
  let offset = 0,
    cursor = 0
  for (const m of staticMeshes) {
    const g = m.geometry,
      { position, uv } = g.attributes
    const id = materials.get(m.material)!
    m.updateWorldMatrix(true, false)
    for (let k = 0; k < (m.isInstancedMesh ? m.count : 1); k++) {
      if (m.isInstancedMesh) {
        m.getMatrixAt(k, matrix)
        matrix.premultiply(m.matrixWorld)
      } else matrix.copy(m.matrixWorld)
      if (!matrix.determinant()) invalid('singular reflection transform')
      for (let i = 0; i < position.count; i++) {
        const j = i + offset
        v.fromBufferAttribute(position, i)
          .applyMatrix4(matrix)
          .toArray(pos, 3 * j)
        if (uv) {
          uvs[4 * j] = uv.getX(i)
          uvs[4 * j + 1] = uv.getY(i)
        }
        uvs[4 * j + 2] = id
      }
      if (g.index)
        for (let i = 0; i < g.index.count; i++) {
          const a = g.index.getX(i)
          if (!Number.isInteger(a) || a < 0 || a >= position.count) invalid('invalid reflection index')
          faces[cursor++] = offset + a
        }
      else for (let i = 0; i < position.count; i++) faces[cursor++] = offset + i
      offset += position.count
    }
  }
  const surface = new Float32Array(8 * materials.size)
  for (const [m, id] of materials) {
    const j = 8 * id
    m.color?.toArray(surface, j)
    surface[j + 3] = maps.indexOf(m.emissiveMap)
    if (m.emissive)
      m.emissive
        .clone()
        .multiplyScalar(m.emissiveIntensity)
        .toArray(surface, j + 4)
  }
  if (!pos.every(Number.isFinite) || !uvs.every(Number.isFinite) || !surface.every(Number.isFinite))
    invalid('nonfinite reflection data')
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(pos, 3))
  geometry.setIndex(new T.BufferAttribute(faces, 1))
  return { geometry, uvs, surface, maps }
}

const vertexShader = `
 varying vec3 point,normalWorld;
 varying vec2 tex;
 uniform mat3 uvMatrix;
 void main(){
  vec3 objectNormal=normal;
  #include <defaultnormal_vertex>
  vec3 transformed=position;
  #include <project_vertex>
  point=cameraPosition+mvPosition.xyz*mat3(viewMatrix);
  normalWorld=transformedNormal*mat3(viewMatrix);
  tex=(uvMatrix*vec3(uv,1.)).xy;
 }`

function reflectionShader(glsl: any, count: number) {
  return `
 precision highp usampler2D;
 ${glsl.common_functions}
 ${glsl.bvh_struct_definitions}
 ${glsl.bvh_ray_functions}
 uniform BVH tree;
 uniform sampler2D coordinates,surfaces;
 uniform float strength,reach;
 varying vec3 point,normalWorld;
 varying vec2 tex;
 #ifdef RIPPLE
 uniform sampler2D ripples;
 uniform float normalScale;
 #endif
 ${Array.from({ length: count }, (_, i) => 'uniform sampler2D source' + i + ';').join('\n')}
 void main(){
  vec3 viewDir=normalize(point-cameraPosition);
  vec3 n=normalize(normalWorld);
  if(dot(n,viewDir)>0.)n=-n;
  #ifdef RIPPLE
   vec3 dx=dFdx(point),dy=dFdy(point);
   vec2 a=dFdx(tex),b=dFdy(tex);
   vec3 tangent=dx*b.y-dy*a.y, bitangent=dy*a.x-dx*b.x;
   vec2 delta=texture2D(ripples,tex).xy*2.-1.;
   n=normalize(n+normalScale*(tangent*delta.x+bitangent*delta.y)*inversesqrt(max(1.e-16,max(dot(tangent,tangent),dot(bitangent,bitangent)))));
  #endif
  vec3 ray=reflect(viewDir,n);
  uvec4 face=uvec4(0);vec3 hitNormal=vec3(0.),weight=vec3(0.);
  float side=0.,distanceHit=0.;
  if(!bvhIntersectFirstHit(tree,point+.012*n,ray,face,hitNormal,weight,side,distanceHit)||distanceHit>=reach)discard;
  vec3 attr=textureSampleBarycoord(coordinates,weight,face.xyz).xyz;
  uint j=uint(attr.z+.5)*2u;
  vec4 base=texelFetch1D(surfaces,j);
  vec3 emission=texelFetch1D(surfaces,j+1u).rgb;
  ${Array.from({ length: count }, (_, i) => 'if(base.w==' + i + '.) emission*=textureLod(source' + i + ',attr.xy,0.).rgb;').join('\n')}
  float f=1.-clamp(dot(-viewDir,n),0.,1.);
  float influence=strength*(.42+.58*f*f)*(1.-smoothstep(.45*reach,reach,distanceHit));
  vec3 reflected=base.rgb*(.13+.12*abs(hitNormal.y))+emission;
  gl_FragColor=vec4(reflected,influence);
 }`
}

// 镜面接收网格借用主场景的几何。深度测试保留前方遮挡，未命中时保留原有环境光。
export function rayReflections(T: any, scene: any, spec: RayReflections) {
  if (!T.MeshBVHUniformStruct || !T.BVHShaderGLSL) invalid('compile with rayReflections enabled')
  const { geometry, uvs, surface, maps } = reflectionGeometry(T, spec)
  const layer = new T.Scene()
  const tree = new T.MeshBVHUniformStruct(),
    coordinates = new T.FloatVertexAttributeTexture(),
    surfaces = new T.FloatVertexAttributeTexture()
  const resources = [geometry, tree, coordinates, surfaces]
  const dispose = () => {
    for (const r of resources) r.dispose()
    layer.clear()
  }
  try {
    tree.updateFrom(new T.MeshBVH(geometry, { maxLeafSize: 6, maxDepth: 48, verbose: false }))
    coordinates.updateFrom(new T.BufferAttribute(uvs, 4))
    surfaces.updateFrom(new T.BufferAttribute(surface, 4))
    const fragmentShader = reflectionShader(T.BVHShaderGLSL, maps.length)
    const update = spec.receivers.map(({ mesh, strength, normalScale }) => {
      if (
        !mesh.geometry?.attributes.normal ||
        !mesh.material?.depthWrite ||
        mesh.isSkinnedMesh ||
        mesh.isBatchedMesh ||
        mesh.morphTargetInfluences
      )
        invalid('expected depth-writing reflection receiver with normals')
      const normalMap = normalScale ? mesh.material.normalMap : null
      if (normalScale && (!normalMap || !mesh.geometry.attributes.uv)) invalid('expected normal map with UV0')
      if (normalMap?.matrixAutoUpdate) normalMap.updateMatrix()
      const material = new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: mesh.material.side,
        defines: normalMap ? { RIPPLE: 1 } : {},
        uniforms: {
          tree: { value: tree },
          coordinates: { value: coordinates },
          surfaces: { value: surfaces },
          strength: { value: strength },
          reach: { value: spec.maxDistance },
          normalScale: { value: normalScale ?? 0 },
          ripples: { value: normalMap },
          uvMatrix: { value: normalMap?.matrix ?? new T.Matrix3() },
          ...Object.fromEntries(maps.map((t, i) => ['source' + i, { value: t }]))
        }
      })
      resources.push(material)
      const proxy = mesh.isInstancedMesh
        ? new T.InstancedMesh(mesh.geometry, material, mesh.instanceMatrix.count)
        : new T.Mesh(mesh.geometry, material)
      if (mesh.isInstancedMesh) resources.push(proxy)
      proxy.matrixAutoUpdate = false
      proxy.frustumCulled = false
      layer.add(proxy)
      let version = -1
      return () => {
        let m = mesh
        while (m && m !== scene && m.visible) m = m.parent
        proxy.visible = m === scene
        proxy.layers.mask = mesh.layers.mask
        proxy.matrix.copy(mesh.matrixWorld)
        proxy.matrixWorldNeedsUpdate = true
        if (mesh.isInstancedMesh) {
          proxy.count = mesh.count
          if (version !== mesh.instanceMatrix.version) {
            proxy.instanceMatrix.array.set(mesh.instanceMatrix.array)
            proxy.instanceMatrix.needsUpdate = true
            version = mesh.instanceMatrix.version
          }
        }
      }
    })
    return {
      dispose,
      draw(renderer: any, camera: any) {
        if (!camera.isPerspectiveCamera || camera.isArrayCamera)
          invalid('ray reflections require perspective projection')
        for (const f of update) f()
        renderer.render(layer, camera)
      }
    }
  } catch (e) {
    dispose()
    throw e
  }
}
