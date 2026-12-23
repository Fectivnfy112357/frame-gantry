// 组件只提交图案、滤色函数和动态 uniform 引用。引擎保留着色器入口与内置绑定。
export type Appearance = { fragment: string; uniforms?: Record<string, { value: unknown }> }
export type Pattern = Appearance & { offset?: string }

export function appearance(input: Pattern, entry: 'fgFilter' | 'fgPaint', fail: (reason: string) => never) {
  function source(s: string, fn: string) {
    if (
      typeof s !== 'string' ||
      !new RegExp('\\b' + fn + '\\s*\\(').test(s) ||
      /\bmain\s*\(|\bgl_FragDepth\b|#\s*include/.test(s)
    )
      fail('expected ' + fn + ' function')
    return s
  }
  if (!input || typeof input !== 'object') fail('invalid ' + entry)
  const fragment = source(input.fragment, entry)
  if (entry === 'fgFilter' && input.offset !== undefined) fail('unexpected vertex offset')
  const offset = input.offset === undefined ? 'vec3 fgOffset(){return vec3(0.);}' : source(input.offset, 'fgOffset')
  const uniforms = input.uniforms === undefined ? {} : input.uniforms
  if (!uniforms || typeof uniforms !== 'object' || Array.isArray(uniforms)) fail('invalid uniform map')
  for (const [key, slot] of Object.entries(uniforms)) {
    if (
      !/^[A-Za-z_]\w*$/.test(key) ||
      /^(?:fg|gl_|__)/.test(key) ||
      [
        'frontColor',
        'frontDepth',
        'backColor',
        'backDepth',
        'coatField',
        'coatings',
        'viewMatrix',
        'projectionMatrix',
        'cameraPosition',
        'modelMatrix',
        'modelViewMatrix',
        'normalMatrix',
        'isOrthographic'
      ].includes(key) ||
      !slot ||
      typeof slot !== 'object' ||
      !Object.hasOwn(slot, 'value')
    )
      fail('invalid or reserved uniform ' + key)
  }
  return { fragment, offset, uniforms: { ...uniforms } }
}

const attributes = `
varying vec3 fgWorld,fgNormal,fgRest,fgInstance;
`
const placed = `
#include <project_vertex>
fgNormal=normalize(transformedNormal*mat3(viewMatrix));
fgWorld=cameraPosition+mvPosition.xyz*mat3(viewMatrix);
fgRest=position;
#if defined(USE_INSTANCING_COLOR) || defined(USE_BATCHING_COLOR) || defined(USE_COLOR)
 fgInstance=vColor.rgb;
#else
 fgInstance=vec3(1.);
#endif
vec3 fgDelta=fgOffset();
fgWorld+=fgDelta;
mvPosition.xyz+=mat3(viewMatrix)*fgDelta;
gl_Position=projectionMatrix*mvPosition;
`
export function injectPattern(shader: any, pattern: ReturnType<typeof appearance>, fail: (reason: string) => never) {
  const { fragment, offset, uniforms } = pattern
  for (const key of Object.keys(uniforms)) if (key in shader.uniforms) fail('uniform collision ' + key)
  const project = '#include <project_vertex>',
    color = '#include <color_fragment>',
    normal = '#include <normal_fragment_maps>',
    output = '#include <opaque_fragment>'
  if (
    !shader.vertexShader.includes(project) ||
    ![color, normal, output].every((chunk) => shader.fragmentShader.includes(chunk))
  )
    fail('missing pattern chunks')
  Object.assign(shader.uniforms, uniforms)
  shader.vertexShader = attributes + offset + '\n' + shader.vertexShader.replace(project, () => placed)
  shader.fragmentShader =
    attributes +
    fragment +
    '\n' +
    shader.fragmentShader
      .replace(color, '')
      .replace(
        normal,
        `
      vec3 fgN=normalize(fgNormal),fgGlow=vec3(0.);
      float fgVisibility=1.;
      fgPaint(diffuseColor.rgb,fgN,fgGlow,fgVisibility);
      normal=normalize(mat3(viewMatrix)*fgN);
    `
      )
      .replace(output, 'outgoingLight=outgoingLight*fgVisibility+fgGlow;\n' + output)
}
